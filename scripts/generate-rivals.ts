// npm run rivals:generate — build the bundled rival pool (content/rivals.json, DESIGN.md 6.1).
//
// Plays seeded whole runs with the sensible bot (scripts/lib/bots.ts) for every character,
// with no rivals of their own (every Rival node holds an elite, so the pool never depends on an
// earlier pool), and records each run's shareable snapshots: the deck, starting bonus and reload
// at the first fight of rows 4 to 8 on every floor. For each floor, row and character it keeps up
// to PER_SLOT snapshots, gives each an original display name, and writes the file. Later floors may
// have fewer where runs rarely reach them.
//
// Which snapshots are kept, per floor and row:
// - Playable decks only: at least MIN_DECK cards, and no card that fizzles on every one of the
//   first three passes (the deck can play its own cards).
// - Typical strength: each candidate is fought, as a rival at the rules' health for its floor and
//   row, by a fixed panel of the other candidates recorded at that floor and row (as players at
//   PANEL_HEALTH of 60 health). Its lethality is the average health it takes from the panel (a kill
//   counts all of it). For each character, the TYPICAL_SHARE of its candidates nearest the median
//   lethality of the slot's candidates are eligible, so no character's bundled decks are much
//   deadlier or much tamer to face than another's (DESIGN.md 6.1: a Rival node costs about what an
//   elite costs, whoever the rival is).
// - Variety: among the eligible, the median-sized deck first, then each time the deck least like
//   those already kept.
// - Reference characters: the panel and the median come from the first three characters' candidates
//   only (Kessa, Orrin, Nettle, the characters the pool was first made for), and every character's
//   candidates are measured against that same panel and median. Characters added later are chosen the
//   same way without moving the yardstick, so the entries already in the pool stay exactly as they
//   were. The file lists the reference characters' entries first, slot by slot, then each later
//   character's in the same order, and display names follow the file order.
//
// The contributed pool (content/rivals-contributed.json) is never read or written here.
//
// Deterministic: the same code and content always write the same file (no clock, no Math.random;
// the runs, the choice and the names all come from fixed seeds). Every snapshot is validated
// before writing, and the file is validated again as content when the run module loads.
//
// Environment: RUNS (runs per character, default 240), THREADS (worker threads, default: CPUs, max 8).

import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { BUNDLED_PER_SLOT, rivalKey, validateRivalPool, type RivalSnapshot } from '../src/run';
import { createRng, defaultContent, instanceCardId, shuffled, simulateBattle } from '../src/sim';
import type { CharacterId } from '../src/sim';
import { CHARACTERS, playBotRun, runSeed } from './lib/bots';
import { combatant, lethalityOf } from './lib/lethality';

/** The first seed of the generating runs (runSeed spreads the rest). */
const GEN_SEED = 6_100_001;
/** Snapshots kept per floor, row and character, at most (contributed decks take these places first; see combineRivalPools). */
const PER_SLOT = BUNDLED_PER_SLOT;
const OUT = new URL('../content/rivals.json', import.meta.url);
/** The fewest cards a bundled deck may have. */
const MIN_DECK = 4;
/** Opponents in the panel that measures a candidate's lethality, at most. */
const PANEL_SIZE = 24;
/** The share of a character's candidates (nearest the slot's median lethality) eligible for the pool. */
const TYPICAL_SHARE = 0.4;
/** The characters whose candidates make each slot's panel and median (see the header). */
const REFERENCE: readonly CharacterId[] = ['kessa', 'orrin', 'nettle'];

/**
 * Display names for the bundled rivals: original names that fit the world of foundries, fens,
 * sluices and bell towers. Each at most 20 characters, plain text.
 */
const NAMES = [
  'Ada of the Sluice',
  'Bram Coalhand',
  'Cinder Wren',
  'Dace the Lockman',
  'Edda Brasswick',
  'Fenwick Hale',
  'Garran Moss',
  'Hollis Rook',
  'Ivo Tallow',
  'Juno Slagmere',
  'Kit Lanternjaw',
  'Lark Ironvale',
  'Mabry Fennel',
  'Nim of Ashgate',
  'Oriel Bellmont',
  'Pike Weirward',
  'Quill Ambergast',
  'Rhea Gallowmere',
  'Sable Tinmark',
  'Tamsin Reed',
  'Ulla Pewter',
  'Vesper Coil',
  'Wynn Saltmarsh',
  'Yarrow Flint',
  'Zell Kettleby',
  'Brannoch Vale',
  'Corra Ashby',
  'Dell Rivetsong',
  'Esk the Smelter',
  'Fainne Cloud',
  'Gilly Spurwick',
  'Hask Ironhallow',
  'Isla Crane',
  'Jory Pitch',
  'Kesh Marlowe',
  'Linnet Sootfall',
  'Merrin Thrall',
  'Noll Gantry',
  'Ottilie Brand',
  'Pell Wickery',
  'Roan Clinker',
  'Siv Harrowgate',
  'Teague Ashlar',
  'Una Coldforge',
  'Varro Quench',
  'Wilda Furnace',
];

interface Job {
  character: CharacterId;
  indices: number[];
}

function snapshotsOf(job: Job): RivalSnapshot[] {
  return job.indices.flatMap((i) => playBotRun(runSeed(GEN_SEED, i), job.character, 'sensible', defaultContent, {}).snapshots);
}

/** Whether a deck can play its own cards: enough of them, and none fizzling on every one of three passes. */
function playable(s: RivalSnapshot): boolean {
  if (s.deck.length < MIN_DECK) return false;
  const r = simulateBattle({ seed: 1, a: { deck: ['focus'], health: 9999, maxHealth: 9999 }, b: combatant(s, 9999, 9999) }, defaultContent);
  const plays = r.schedule.b.plays.filter((p) => p.pass <= 3);
  return s.deck.every((_, slot) => {
    const mine = plays.filter((p) => p.slot === slot);
    return mine.length === 0 || mine.some((p) => !p.fizzled);
  });
}

/** A scoring job: the candidates of one floor and row, and the panel that fights them. */
interface ScoreJob {
  cands: RivalSnapshot[];
  panel: RivalSnapshot[];
}

/** Each candidate's lethality (scripts/lib/lethality.ts): the average health it takes from the panel, as a rival at its floor's SCORE_HEALTH. */
function lethality(job: ScoreJob): number[] {
  return job.cands.map((c) => lethalityOf(c, job.panel));
}

/** Run jobs on worker threads (or here, with one thread), results in job order. */
async function parallel<J, R>(kind: 'runs' | 'score', jobs: J[], threads: number, here: (j: J) => R): Promise<R[]> {
  if (threads === 1 || jobs.length <= 1) return jobs.map(here);
  const per: number[][] = Array.from({ length: threads }, () => []);
  jobs.forEach((_, i) => per[i % threads]!.push(i));
  const parts = await Promise.all(
    per.map(
      (idx) =>
        new Promise<R[]>((resolve, reject) => {
          const worker = new Worker(new URL(import.meta.url), { workerData: { kind, jobs: idx.map((i) => jobs[i]!) }, execArgv: process.execArgv });
          worker.once('message', resolve);
          worker.once('error', reject);
        }),
    ),
  );
  const out: R[] = new Array(jobs.length);
  per.forEach((idx, t) => idx.forEach((i, k) => (out[i] = parts[t]![k]!)));
  return out;
}

/** How unlike two decks are: 1 minus the overlap of their card-id multisets (0 = same cards). */
function distance(a: RivalSnapshot, b: RivalSnapshot): number {
  const count = (s: RivalSnapshot) => {
    const m = new Map<string, number>();
    for (const e of s.deck) m.set(instanceCardId(e), (m.get(instanceCardId(e)) ?? 0) + 1);
    return m;
  };
  const x = count(a);
  const y = count(b);
  let both = 0;
  let either = 0;
  for (const k of new Set([...x.keys(), ...y.keys()])) {
    both += Math.min(x.get(k) ?? 0, y.get(k) ?? 0);
    either += Math.max(x.get(k) ?? 0, y.get(k) ?? 0);
  }
  const bonusDiff = rivalKey({ ...a, deck: [] }) === rivalKey({ ...b, deck: [] }) ? 0 : 0.05;
  return 1 - both / either + bonusDiff;
}

/** Up to n varied snapshots: the median-sized deck first, then each time the one least like those kept. */
function selectVaried(cands: RivalSnapshot[], n: number): RivalSnapshot[] {
  if (cands.length <= n) return [...cands];
  const bySize = [...cands].sort((a, b) => a.deck.length - b.deck.length);
  const chosen = [bySize[Math.floor(bySize.length / 2)]!];
  while (chosen.length < n) {
    let best: RivalSnapshot | null = null;
    let bestD = -1;
    for (const c of cands) {
      if (chosen.includes(c)) continue;
      const d = Math.min(...chosen.map((s) => distance(c, s)));
      if (d > bestD) {
        best = c;
        bestD = d;
      }
    }
    chosen.push(best!);
  }
  return chosen;
}

function format(pool: RivalSnapshot[]): string {
  const about =
    'The bundled rival pool (DESIGN.md 6.1), generated by `npm run rivals:generate` from seeded runs of the sensible bot ' +
    '(scripts/generate-rivals.ts). Each entry is one recorded deck: character, floor and row, the deck in play order, ' +
    'starting bonus, reload and display name. Do not edit by hand; regenerate instead.';
  const lines = pool.map((s) => `    ${JSON.stringify(s)}`);
  return `{\n  "about": ${JSON.stringify(about)},\n  "rivals": [\n${lines.join(',\n')}\n  ]\n}\n`;
}

async function main(): Promise<void> {
  const runs = Number(process.env.RUNS ?? 240);
  const threads = Math.max(1, Math.min(8, Number(process.env.THREADS ?? availableParallelism())));
  const jobs: Job[] = [];
  for (const character of CHARACTERS)
    for (let t = 0; t < threads; t++) {
      const indices = Array.from({ length: runs }, (_, i) => i).filter((i) => i % threads === t);
      if (indices.length) jobs.push({ character, indices });
    }
  const parts = await parallel('runs', jobs, threads, snapshotsOf);
  // A fixed order whatever the thread count: by character, floor, row, then the snapshot itself.
  const all = parts.flat();
  const seen = new Set<string>();
  const unique = all
    .map((s) => ({ s, key: rivalKey(s) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .filter(({ key }) => (seen.has(key) ? false : (seen.add(key), true)))
    .map(({ s }) => s);

  const rows = defaultContent.rules.run.rivals.rows;
  const floors = defaultContent.rules.run.floors;
  const playableOnes = unique.filter(playable);
  // Lethality of every playable candidate, slot by slot (floor and row).
  const slots: { floor: number; row: number }[] = [];
  for (let floor = 1; floor <= floors; floor++) for (let row = rows.from; row <= rows.to; row++) slots.push({ floor, row });
  const scoreJobs: ScoreJob[] = slots.map(({ floor, row }) => {
    const cands = playableOnes.filter((s) => s.floor === floor && s.row === row);
    // A fixed panel: the reference characters' candidates spread evenly over the (sorted) list, so each of them is in it.
    const ref = cands.filter((s) => REFERENCE.includes(s.characterId));
    const step = Math.max(1, ref.length / PANEL_SIZE);
    const panel = Array.from({ length: Math.min(PANEL_SIZE, ref.length) }, (_, i) => ref[Math.floor(i * step)]!);
    return { cands, panel };
  });
  const scores = await parallel('score', scoreJobs, threads, lethality);
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

  // Reference characters first (all slots), then each later character (all slots): see the header.
  const groups: CharacterId[][] = [[...REFERENCE], CHARACTERS.filter((c) => !REFERENCE.includes(c))];
  const picks = new Map<string, RivalSnapshot[]>();
  const lethal = new Map<RivalSnapshot, number>();
  const table: string[] = [];
  slots.forEach(({ floor, row }, si) => {
    const { cands } = scoreJobs[si]!;
    const score = scores[si]!;
    cands.forEach((c, i) => lethal.set(c, score[i]!));
    const mid = median(score.filter((_, i) => REFERENCE.includes(cands[i]!.characterId)));
    const cells: string[] = [];
    for (const c of CHARACTERS) {
      const mine = cands.filter((s) => s.characterId === c);
      // The character's candidates nearest the slot's median lethality (ties: the sorted order).
      const typical = [...mine]
        .sort((a, b) => Math.abs(lethal.get(a)! - mid) - Math.abs(lethal.get(b)! - mid))
        .slice(0, Math.max(PER_SLOT, Math.ceil(TYPICAL_SHARE * mine.length)));
      const picked = selectVaried(typical, PER_SLOT);
      picks.set(`${floor}|${row}|${c}`, picked);
      const all = median(mine.map((s) => lethal.get(s)!));
      cells.push(`${c} ${picked.length} of ${mine.length} (lethality ${all.toFixed(1)} -> ${(picked.reduce((t, s) => t + lethal.get(s)!, 0) / Math.max(1, picked.length)).toFixed(1)})`);
    }
    table.push(`  floor ${floor} row ${row} (median lethality ${mid.toFixed(1)}): ${cells.join(', ')}`);
  });
  const pool: RivalSnapshot[] = [];
  for (const group of groups) for (const { floor, row } of slots) for (const c of group) pool.push(...picks.get(`${floor}|${row}|${c}`)!);
  const names = shuffled(createRng(GEN_SEED, 1), NAMES);
  const named = pool.map((s, i) => ({ ...s, name: names[i % names.length]! }));
  const text = format(named);
  const check = validateRivalPool(JSON.parse(text));
  if (!check.ok) throw new Error(`generated pool is invalid:\n${check.errors.slice(0, 10).join('\n')}`);
  writeFileSync(OUT, text);
  console.log(
    `Wrote content/rivals.json: ${named.length} snapshots from ${runs * CHARACTERS.length} runs (${all.length} recorded, ${unique.length} distinct, ${playableOnes.length} playable).`,
  );
  console.log('Snapshots per floor, row and character: kept of the candidates (median lethality of the candidates -> mean of those kept; health taken from a player at 48):');
  for (const line of table) console.log(line);
  for (let floor = 1; floor <= floors; floor++) {
    console.log(`  floor ${floor}: ${CHARACTERS.map((c) => `${c} ${named.filter((s) => s.floor === floor && s.characterId === c).length}`).join(', ')}`);
  }
}

if (!isMainThread) {
  const w = workerData as { kind: 'runs'; jobs: Job[] } | { kind: 'score'; jobs: ScoreJob[] };
  parentPort!.postMessage(w.kind === 'runs' ? w.jobs.map(snapshotsOf) : w.jobs.map(lethality));
} else {
  await main();
}
