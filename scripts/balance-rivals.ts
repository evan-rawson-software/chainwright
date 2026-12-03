// npx tsx scripts/balance-rivals.ts — what a Rival node costs against what an elite costs
// (DESIGN.md 6.1: "a Rival node costs about what an elite on its floor costs"), measured on the
// same players.
//
// 1. Plays seeded whole runs with the sensible bot (no rivals, so the players do not depend on the
//    rival tuning) and keeps every player who arrived at an elite or Rival node of rows 4 to 8: deck
//    in order, health, maximum health, starting bonus, reload, floor and row.
// 2. Fights each of those players against every elite of the floor, and against every bundled
//    snapshot recorded on the floor at the nearest row (as planRivals would choose), with the
//    rival's health from the rules table times a set of scales. Reports, per floor: win rate and
//    health lost in wins against elites and against rivals at each scale, by player character, by
//    rival character and by row; fight length (median, p10-p90); and the share of the opponent's deck
//    played (deck slots played at least once / deck size).
// 3. With VARIANTS=1, also simulates rule changes the design does not have yet (a lower stake for
//    rival fights, a reload handicap for the rival, a Block head start for the player), each at the
//    rival health that makes it cost about an elite, to show what fight length each would allow.
//
// Environment: RUNS (runs per character, default 150), SEED (first seed, default 1),
// SCALES (comma list of health scales, default "0.6,0.8,1,1.2,1.5,2"), VARIANTS (1 to add step 3),
// THREADS (worker threads, default: CPUs, max 8). Deterministic.

import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { defaultRivals, rivalHealthFor, type RivalSnapshot } from '../src/run';
import {
  defaultContent,
  enemyCombatant,
  simulateBattle,
  type BattleResult,
  type CharacterId,
  type Combatant,
  type CombatantExtras,
  type DeckEntry,
  type StartingBonus,
} from '../src/sim';
import { CHARACTERS, finalHealth, playBotRun, runSeed } from './lib/bots';

const content = defaultContent;
const rules = content.rules;

/** A player arriving at an elite or Rival node. */
interface Arrival {
  character: CharacterId;
  floor: number;
  row: number;
  deck: DeckEntry[];
  health: number;
  maxHealth: number;
  bonus: StartingBonus;
  reloadMs: number;
}

/** One simulated fight's outcome for the report. */
interface Outcome {
  won: boolean;
  lost: number;
  ms: number;
  share: number;
}

function extras(bonus: StartingBonus, reloadMs: number): CombatantExtras {
  const out: CombatantExtras = {};
  if (Object.values(bonus).some((v) => (v ?? 0) > 0)) out.bonus = { ...bonus };
  if (reloadMs !== rules.reloadMs) out.reloadMs = reloadMs;
  return out;
}

function playerOf(a: Arrival, health = a.health, maxHealth = a.maxHealth, more: StartingBonus = {}): Combatant {
  const b: StartingBonus = { ...a.bonus };
  for (const [k, v] of Object.entries(more) as [keyof StartingBonus, number][]) b[k] = (b[k] ?? 0) + v;
  return { deck: [...a.deck], health, maxHealth, ...extras(b, a.reloadMs) };
}

function rivalOf(s: RivalSnapshot, health: number, reloadExtraMs = 0): Combatant {
  return { deck: [...s.deck], health, maxHealth: health, ...extras(s.bonus, s.reloadMs + reloadExtraMs) };
}

function outcome(r: BattleResult, a: Arrival, deckSize: number, lostScale = 1, fightHealth = a.health): Outcome {
  const slots = new Set<number>();
  for (const e of r.events) if (e.kind === 'play' && e.side === 'b') slots.add(e.slot);
  const damage = fightHealth - Math.max(0, finalHealth(r).a);
  return { won: r.winner === 'a', lost: Math.ceil(damage * lostScale), ms: r.endMs, share: slots.size / deckSize };
}

/** The bundled snapshots a Rival node on this floor and row would draw from (nearest row). */
function snapshotsFor(floor: number, row: number): RivalSnapshot[] {
  const here = defaultRivals.filter((s) => s.floor === floor);
  if (here.length === 0) return [];
  const best = Math.min(...here.map((s) => Math.abs(s.row - row)));
  return here.filter((s) => Math.abs(s.row - row) === best);
}

// ---------------------------------------------------------------------------
// Variants (step 3): how a rival fight is set up and scored
// ---------------------------------------------------------------------------

interface Variant {
  name: string;
  /** Rival health for an arrival, given the scale being tried. */
  fight: (a: Arrival, s: RivalSnapshot, scale: number) => Outcome;
}

const SEED = 1;
const base = (a: Arrival, scale: number) => Math.max(1, Math.round(rivalHealthFor(a.floor, a.row, content) * scale));

const VARIANTS: Variant[] = [
  {
    name: 'current rule (health from the table)',
    fight: (a, s, k) => outcome(simulateBattle({ seed: SEED, a: playerOf(a), b: rivalOf(s, base(a, k)) }, content), a, s.deck.length),
  },
  ...[0.5, 0.35].map((stake) => ({
    name: `stake ${stake}: the player fights at health / ${stake} and loses ${stake} of the damage`,
    fight: (a: Arrival, s: RivalSnapshot, k: number) => {
      const h = Math.floor(a.health / stake);
      return outcome(simulateBattle({ seed: SEED, a: playerOf(a, h, Math.floor(a.maxHealth / stake)), b: rivalOf(s, base(a, k)) }, content), a, s.deck.length, stake, h);
    },
  })),
  ...[1000, 2000].map((ms) => ({
    name: `rival reload +${ms}ms`,
    fight: (a: Arrival, s: RivalSnapshot, k: number) =>
      outcome(simulateBattle({ seed: SEED, a: playerOf(a), b: rivalOf(s, base(a, k), ms) }, content), a, s.deck.length),
  })),
  ...[10, 20].map((block) => ({
    name: `player starts rival fights with ${block} Block`,
    fight: (a: Arrival, s: RivalSnapshot, k: number) =>
      outcome(simulateBattle({ seed: SEED, a: playerOf(a, a.health, a.maxHealth, { block }), b: rivalOf(s, base(a, k)) }, content), a, s.deck.length),
  })),
];

// ---------------------------------------------------------------------------
// Work (runs in workers)
// ---------------------------------------------------------------------------

interface Job {
  kind: 'runs' | 'fights';
  character?: CharacterId;
  indices?: number[];
  firstSeed?: number;
  arrivals?: Arrival[];
  scales?: number[];
  variants?: boolean;
  fit?: boolean;
}

interface Measured {
  a: Arrival;
  elite: Outcome[];
  /** rival[scaleIndex] = outcomes against each snapshot, with the snapshot's character. */
  rival: { char: CharacterId; o: Outcome }[][];
  /** variant[variantIndex][scaleIndex] = outcomes. */
  variant: Outcome[][][];
  /** fit[healthIndex] = outcomes against each snapshot at FIT_HEALTH[healthIndex] (FIT=1). */
  fit: Outcome[][];
}

const VARIANT_SCALES = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6];
/** Rival health values tried by FIT=1. */
const FIT_HEALTH = [...Array.from({ length: 38 }, (_, i) => 3 + i), ...Array.from({ length: 20 }, (_, i) => 42 + 2 * i)];

function doJob(job: Job): Arrival[] | Measured[] {
  if (job.kind === 'runs') {
    const out: Arrival[] = [];
    for (const i of job.indices!) {
      const r = playBotRun(runSeed(job.firstSeed!, i), job.character!, 'sensible', content, {});
      for (const f of r.fights) {
        if (f.eventId !== null || (f.nodeType !== 'elite' && f.nodeType !== 'rival')) continue;
        out.push({ character: r.character, floor: f.floor, row: f.row, deck: f.deck, health: f.healthBefore, maxHealth: f.maxHealth, bonus: f.bonus, reloadMs: f.reloadMs });
      }
    }
    return out;
  }
  return job.arrivals!.map((a) => {
    const elites = content.enemies.filter((e) => e.kind === 'elite' && (e.floor ?? 1) === a.floor);
    const elite = elites.map((e) => outcome(simulateBattle({ seed: SEED, a: playerOf(a), b: enemyCombatant(e) }, content), a, e.deck.length));
    const snaps = snapshotsFor(a.floor, a.row);
    const rival = job.scales!.map((k) =>
      snaps.map((s) => ({ char: s.characterId, o: outcome(simulateBattle({ seed: SEED, a: playerOf(a), b: rivalOf(s, base(a, k)) }, content), a, s.deck.length) })),
    );
    const variant = job.variants ? VARIANTS.map((v) => VARIANT_SCALES.map((k) => snaps.map((s) => v.fight(a, s, k)))) : [];
    const fit = job.fit
      ? FIT_HEALTH.map((h) => snaps.map((s) => outcome(simulateBattle({ seed: SEED, a: playerOf(a), b: rivalOf(s, h) }, content), a, s.deck.length)))
      : [];
    return { a, elite, rival, variant, fit };
  });
}

async function parallel<T>(jobs: Job[], threads: number): Promise<T[]> {
  if (threads === 1) return jobs.flatMap((j) => doJob(j) as T[]);
  const per: number[][] = Array.from({ length: threads }, () => []);
  jobs.forEach((_, i) => per[i % threads]!.push(i));
  const parts = await Promise.all(
    per.map(
      (idx) =>
        new Promise<T[][]>((resolve, reject) => {
          const w = new Worker(new URL(import.meta.url), { workerData: idx.map((i) => jobs[i]!), execArgv: process.execArgv });
          w.once('message', resolve);
          w.once('error', reject);
        }),
    ),
  );
  // Put the results back in job order, whatever the thread count.
  const out: T[][] = jobs.map(() => []);
  per.forEach((idx, t) => idx.forEach((i, k) => (out[i] = parts[t]![k]!)));
  return out.flat();
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const pct = (n: number, d: number) => (d === 0 ? '   -  ' : `${((100 * n) / d).toFixed(1)}%`.padStart(6));
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);
const q = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
};
function cost(os: Outcome[]): string {
  const w = os.filter((o) => o.won);
  return `${pct(w.length, os.length)} / ${mean(w.map((o) => o.lost)).toFixed(1).padStart(4)}`;
}
function shape(os: Outcome[]): string {
  const ls = os.map((o) => o.ms / 1000);
  const sh = os.map((o) => o.share * 100);
  return `length ${q(ls, 0.5).toFixed(1).padStart(4)}s (${q(ls, 0.1).toFixed(1)}-${q(ls, 0.9).toFixed(1)}), deck played ${q(sh, 0.5).toFixed(0).padStart(3)}% (${q(sh, 0.1).toFixed(0)}-${q(sh, 0.9).toFixed(0)})`;
}

/** Win rate (points) and health lost in wins of a set of outcomes. */
function stats(os: Outcome[]): { win: number; lost: number } {
  const w = os.filter((o) => o.won);
  return { win: os.length ? (100 * w.length) / os.length : NaN, lost: w.length ? mean(w.map((o) => o.lost)) : NaN };
}
/** How far a rival's cost is from an elite's: win-rate points and health lost in wins, equally weighted. */
function distance(x: { win: number; lost: number }, target: { win: number; lost: number }): number {
  return Math.hypot(x.win - target.win, (Number.isNaN(x.lost) ? 99 : x.lost) - target.lost);
}

async function main(): Promise<void> {
  const runs = Number(process.env.RUNS ?? 150);
  const firstSeed = Number(process.env.SEED ?? 1);
  const scales = (process.env.SCALES ?? '0.6,0.8,1,1.2,1.5,2').split(',').map(Number);
  const variants = process.env.VARIANTS === '1';
  const fit = process.env.FIT === '1';
  const threads = Math.max(1, Math.min(8, Number(process.env.THREADS ?? availableParallelism())));
  const started = performance.now();

  // Step 1: the players (one job per character and thread, so results come back in a fixed order).
  const runJobs: Job[] = [];
  for (const character of CHARACTERS)
    for (let t = 0; t < threads; t++) {
      const indices = Array.from({ length: runs }, (_, i) => i).filter((i) => i % threads === t);
      if (indices.length) runJobs.push({ kind: 'runs', character, indices, firstSeed });
    }
  const arrivals = await parallel<Arrival>(runJobs, threads);

  // Step 2 (and 3): the fights.
  const chunk = Math.ceil(arrivals.length / (threads * 4));
  const fightJobs: Job[] = [];
  for (let i = 0; i < arrivals.length; i += chunk) fightJobs.push({ kind: 'fights', arrivals: arrivals.slice(i, i + chunk), scales, variants, fit });
  const measured = await parallel<Measured>(fightJobs, threads);

  console.log(
    `Rival cost against elite cost: ${runs} sensible runs per character (no rivals), seeds from ${firstSeed}; ${arrivals.length} players arriving at elite or Rival nodes; ${((performance.now() - started) / 1000).toFixed(1)}s`,
  );
  console.log('Each player fights every elite of the floor, and every bundled snapshot of the floor at the nearest row. Cells: win rate / health lost in wins.');
  console.log(`Rival health table (scale 1): ${JSON.stringify(rules.run.rivals.health)}\n`);
  for (let f = 1; f <= rules.run.floors; f++) {
    const here = measured.filter((m) => m.a.floor === f);
    if (!here.length) continue;
    console.log(`floor ${f}: ${here.length} players (arrival health ${mean(here.map((m) => m.a.health)).toFixed(1)})`);
    const elite = here.flatMap((m) => m.elite);
    console.log(`  elite        ${cost(elite)}   ${shape(elite)}   by player: ${CHARACTERS.map((c) => `${c} ${cost(here.filter((m) => m.a.character === c).flatMap((m) => m.elite))}`).join('; ')}`);
    scales.forEach((k, ki) => {
      const all = here.flatMap((m) => m.rival[ki]!.map((x) => x.o));
      const byPlayer = CHARACTERS.map((c) => `${c} ${cost(here.filter((m) => m.a.character === c).flatMap((m) => m.rival[ki]!.map((x) => x.o)))}`).join('; ');
      const byRival = CHARACTERS.map((c) => `${c} ${cost(here.flatMap((m) => m.rival[ki]!.filter((x) => x.char === c).map((x) => x.o)))}`).join('; ');
      console.log(`  rival x${String(k).padEnd(4)} ${cost(all)}   ${shape(all)}   by player: ${byPlayer}   by rival: ${byRival}`);
    });
    // By row: elite against rival at scale 1 (or the scale nearest 1).
    const k1 = scales.reduce((bi, k, i) => (Math.abs(k - 1) < Math.abs(scales[bi]! - 1) ? i : bi), 0);
    const rowsLine: string[] = [];
    for (let row = rules.run.rivals.rows.from; row <= rules.run.rivals.rows.to; row++) {
      const hr = here.filter((m) => m.a.row === row);
      rowsLine.push(`r${row} (${hr.length}, ${rivalHealthFor(f, row, content)} hp) elite ${cost(hr.flatMap((m) => m.elite))} rival ${cost(hr.flatMap((m) => m.rival[k1]!.map((x) => x.o)))}`);
    }
    console.log(`  by row (rival x${scales[k1]}): ${rowsLine.join(';  ')}`);
    const target = stats(elite);
    if (variants) {
      console.log(`  rule variants (all players against the floor's snapshots; rival health = the table times x${VARIANT_SCALES[0]} .. x${VARIANT_SCALES[VARIANT_SCALES.length - 1]}).`);
      console.log('  Each line: the scale whose cost is nearest the elite\'s (win rate / health lost in wins), with its length and deck played; then the whole grid.');
      VARIANTS.forEach((v, vi) => {
        const per = VARIANT_SCALES.map((k, ki) => ({ k, os: here.flatMap((m) => m.variant[vi]![ki]!) }));
        const best = per.reduce((b, x) => (distance(stats(x.os), target) < distance(stats(b.os), target) ? x : b));
        console.log(`    ${v.name}: best x${best.k}: ${cost(best.os)}, ${shape(best.os)}`);
        const cells = per.map(({ k, os }) => `x${k} ${cost(os)} ${q(os.map((o) => o.ms / 1000), 0.5).toFixed(1)}s ${(q(os.map((o) => o.share), 0.5) * 100).toFixed(0)}%`);
        console.log(`      ${cells.join(' | ')}`);
      });
    }
    if (fit) {
      // Per row: the health whose cost is nearest the floor's elite cost (players arriving at that row).
      const rowsFit: { row: number; n: number; h: number }[] = [];
      const parts: string[] = [];
      for (let row = rules.run.rivals.rows.from; row <= rules.run.rivals.rows.to; row++) {
        const hr = here.filter((m) => m.a.row === row);
        if (!hr.length) continue;
        let bi = 0;
        FIT_HEALTH.forEach((_, i) => {
          if (distance(stats(hr.flatMap((m) => m.fit[i]!)), target) < distance(stats(hr.flatMap((m) => m.fit[bi]!)), target)) bi = i;
        });
        rowsFit.push({ row, n: hr.length * hr[0]!.fit[0]!.length, h: FIT_HEALTH[bi]! });
        parts.push(`r${row} ${FIT_HEALTH[bi]} hp (${cost(hr.flatMap((m) => m.fit[bi]!)).trim()})`);
      }
      // A straight line through the per-row values, weighted by the fights behind each.
      const W = rowsFit.reduce((t, x) => t + x.n, 0);
      const mr = rowsFit.reduce((t, x) => t + x.n * x.row, 0) / W;
      const mh = rowsFit.reduce((t, x) => t + x.n * x.h, 0) / W;
      const sxx = rowsFit.reduce((t, x) => t + x.n * (x.row - mr) ** 2, 0);
      const slope = sxx > 0 ? rowsFit.reduce((t, x) => t + x.n * (x.row - mr) * (x.h - mh), 0) / sxx : 0;
      const line = Array.from({ length: rules.run.rivals.rows.to - rules.run.rivals.rows.from + 1 }, (_, i) =>
        Math.max(FIT_HEALTH[0]!, Math.round(mh + slope * (rules.run.rivals.rows.from + i - mr))),
      );
      // The cost of the fitted line (each player against its row's health; nearest tried value).
      const nearest = (h: number) => FIT_HEALTH.reduce((bi, x, i) => (Math.abs(x - h) < Math.abs(FIT_HEALTH[bi]! - h) ? i : bi), 0);
      const fitted = here.flatMap((m) => m.fit[nearest(line[m.a.row - rules.run.rivals.rows.from]!)]!);
      console.log(`  fit (elite cost ${cost(elite).trim()}): per row ${parts.join(';  ')}`);
      console.log(`  fitted line ${JSON.stringify(line)}: rival ${cost(fitted).trim()}, ${shape(fitted)}`);
      const byPlayer = CHARACTERS.map((c) => `${c} ${cost(here.filter((m) => m.a.character === c).flatMap((m) => m.fit[nearest(line[m.a.row - rules.run.rivals.rows.from]!)]!))}`);
      console.log(`    by player: ${byPlayer.join('; ')}`);
      // Sensitivity: the whole floor at the fitted line plus or minus a few health.
      const sens = [-6, -3, 3, 6].map((d) => {
        const os = here.flatMap((m) => m.fit[nearest(line[m.a.row - rules.run.rivals.rows.from]! + d)]!);
        return `${d > 0 ? '+' : ''}${d} hp ${cost(os).trim()} ${q(os.map((o) => o.ms / 1000), 0.5).toFixed(1)}s`;
      });
      console.log(`    sensitivity: ${sens.join(';  ')}`);
    }
    console.log('');
  }
}

if (!isMainThread) {
  parentPort!.postMessage((workerData as Job[]).map((j) => doJob(j)));
} else {
  await main();
}
