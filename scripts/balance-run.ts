// npm run balance:run — play many seeded whole runs (DESIGN.md 5.1, 5.2: three floors) per
// character with bot players through the real run module, and report win rates, how far runs get,
// where they die, per-enemy cost by floor, fight length by floor, decks, gold, shops, events and
// per-card pick rates against progress. Used to tune enemies, cards, events and the economy against
// the difficulty targets.
//
// Bots (see scripts/lib/bots.ts for the full policies):
//   sensible  picks and orders cards by practice fights; values shops, rest sites (heal or
//             upgrade) and event choices in one health-equivalent currency; elites only when
//             healthy; plans its route with projected gold.
//   naive     first offered card, deck in pick order, random path, always heals, never shops,
//             first available event choice.
//   ordered   (diagnostic, only with BOTS=...) the naive bot with its deck ordered by forecastPass.
//
// Environment: RUNS (runs per character per bot, default 400), SEED (first seed, default 1),
// BOTS (comma list, default "sensible,naive"), CHARS (comma list of characters, default all), THREADS (worker threads, default: CPUs, max 8),
// CARDS (set to 0 to leave out the per-card tables), DUMP (a file to write every fight to, as
// JSON, for offline enemy tuning), RIVALS (default "bundled": runs get the bundled rival pool;
// "none": no rivals, so every Rival node fights an elite), RULES (a JSON object deep-merged into
// content/rules.json for this report only, e.g. RULES='{"run":{"rivals":{"minPerFloor":0},
// "nodeWeights":{"rival":0}}}', to measure a rules change before making it), HURT_PRACTICE (which
// automated player: 0 = plain, all = careful, unset = the frozen mode the bundled rivals and pinned
// tests use; see PRACTICE_MODE in bots.ts).
// Deterministic: the same RUNS and SEED give the same report on any machine and thread count.

import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import cardsJson from '../content/cards.json';
import charactersJson from '../content/characters.json';
import enemiesJson from '../content/enemies.json';
import rulesJson from '../content/rules.json';
import { defaultContent as bundledContent, getCard, loadContent, type CharacterId, type Content } from '../src/sim';
import { defaultEvents, defaultRivals, type RivalPools } from '../src/run';
import { ALL_BOTS, BOTS, PRACTICE_MODE, CHARACTERS as ALL_CHARACTERS, cardIdOf, playBotRun, runSeed, type BotName, type FightSummary, type RunSummary } from './lib/bots';

/** The characters to play (CHARS: a comma list, default all six). */
const CHARACTERS: CharacterId[] = process.env.CHARS ? (process.env.CHARS.split(',').map((c) => c.trim()) as CharacterId[]) : ALL_CHARACTERS;
for (const c of CHARACTERS) if (!ALL_CHARACTERS.includes(c)) throw new Error(`unknown character "${c}" (known: ${ALL_CHARACTERS.join(', ')})`);

/** A plain-object deep merge (arrays and scalars in `over` replace those in `base`). */
function deepMerge(base: unknown, over: unknown): unknown {
  if (typeof base !== 'object' || base === null || Array.isArray(base) || typeof over !== 'object' || over === null || Array.isArray(over)) return over;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over)) out[k] = k in out ? deepMerge(out[k], v) : v;
  return out;
}

/** The content the runs use: the bundled content, with RULES merged into its rules when set. */
const defaultContent: Content = process.env.RULES
  ? loadContent({ cards: cardsJson, characters: charactersJson, enemies: enemiesJson, rules: deepMerge(rulesJson, JSON.parse(process.env.RULES)) } as Parameters<typeof loadContent>[0])
  : bundledContent;

/** The rivals each run is given (RIVALS: "bundled", the default, or "none"). */
function rivalPools(): RivalPools {
  const v = process.env.RIVALS ?? 'bundled';
  if (v === 'none') return {};
  if (v === 'bundled') return { bundled: defaultRivals };
  throw new Error(`RIVALS must be "bundled" or "none" (got "${v}")`);
}

interface Job {
  bot: BotName;
  character: CharacterId;
  indices: number[];
  firstSeed: number;
}

async function main(): Promise<void> {
  const runs = Number(process.env.RUNS ?? 400);
  const firstSeed = Number(process.env.SEED ?? 1);
  const bots = (process.env.BOTS ?? BOTS.join(',')).split(',').map((b) => b.trim()) as BotName[];
  for (const b of bots) if (!ALL_BOTS.includes(b)) throw new Error(`unknown bot "${b}" (known: ${ALL_BOTS.join(', ')})`);
  const threads = Math.max(1, Math.min(8, Number(process.env.THREADS ?? availableParallelism())));

  const started = performance.now();
  // Spread runs over workers round-robin; the sensible bot is far slower than the naive one.
  const perWorker: Job[][] = Array.from({ length: threads }, () => []);
  let w = 0;
  for (const bot of bots) {
    for (const character of CHARACTERS) {
      const buckets: number[][] = Array.from({ length: threads }, () => []);
      for (let i = 0; i < runs; i++) buckets[(w + i) % threads]!.push(i);
      w += runs;
      buckets.forEach((indices, t) => indices.length && perWorker[t]!.push({ bot, character, indices, firstSeed }));
    }
  }
  let results: RunSummary[];
  if (threads === 1) {
    results = perWorker[0]!.flatMap((j) => j.indices.map((i) => playBotRun(runSeed(firstSeed, i), j.character, j.bot, defaultContent, rivalPools())));
  } else {
    const parts = await Promise.all(
      perWorker.map(
        (jobs) =>
          new Promise<RunSummary[]>((resolve, reject) => {
            const worker = new Worker(new URL(import.meta.url), { workerData: jobs, execArgv: process.execArgv });
            worker.once('message', resolve);
            worker.once('error', reject);
          }),
      ),
    );
    results = parts.flat();
  }
  // The same order whatever the thread count: by bot, character, then seed.
  results.sort(
    (x, y) =>
      bots.indexOf(x.bot) - bots.indexOf(y.bot) || CHARACTERS.indexOf(x.character) - CHARACTERS.indexOf(y.character) || x.seed - y.seed,
  );
  if (process.env.DUMP) {
    const fights = results.flatMap((r) => r.fights.map((f) => ({ bot: r.bot, character: r.character, seed: r.seed, ...f })));
    writeFileSync(process.env.DUMP, JSON.stringify(fights));
  }

  const secs = ((performance.now() - started) / 1000).toFixed(1);
  const floors = defaultContent.rules.run.floors;
  console.log(
    `Chainwright whole-run balance: ${runs} runs per character per bot, seeds from ${firstSeed} (${results.length} runs, ${floors} floors, ${threads} threads, ${secs}s); rivals: ${process.env.RIVALS ?? 'bundled'}`,
  );
  if (process.env.RULES) console.log(`Rules changed for this report: ${process.env.RULES}`);
  console.log(
    {
      plain: 'Player: plain (HURT_PRACTICE=0): every deck practised at full health only.',
      careful: 'Player: careful (HURT_PRACTICE=all): every deck also practised at half health.',
      frozen: 'Player: frozen mode (HURT_PRACTICE unset): plain, except careful for a character whose own cards read health (Brakka). Not a yardstick; see bots.ts.',
    }[PRACTICE_MODE],
  );
  console.log('Targets (DESIGN.md 5.2 Part B, sensible bot): win the whole run ~15% (12-18%), reach floor 2 ~60% and floor 3 ~35%;');
  console.log('whole-run win rates within ~5 points of each other, floor-1 clear rates within ~8; on every floor a normal fight is');
  console.log('nearly always won at a modest cost, an elite costs noticeably more, and the boss is the largest single cause of death;');
  console.log('no safety stops; fights lengthen floor by floor.\n');
  for (const bot of bots) report(bot, results.filter((r) => r.bot === bot));
  if (bots.length > 1) {
    console.log('Summary');
    for (const bot of bots) {
      const rs = results.filter((r) => r.bot === bot);
      const cells = CHARACTERS.map((c) => {
        const m = rs.filter((r) => r.character === c);
        return `${c} ${pct(m.filter((r) => r.victory).length, m.length)}`;
      });
      const reach = Array.from({ length: floors - 1 }, (_, i) => `floor ${i + 2} ${pct(rs.filter((r) => r.floor >= i + 2).length, rs.length)}`);
      console.log(`  ${bot.padEnd(9)} win ${pct(rs.filter((r) => r.victory).length, rs.length).padStart(6)}   (${cells.join(', ')}); reached ${reach.join(', ')}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

function pct(n: number, d: number): string {
  return d === 0 ? '-' : `${((100 * n) / d).toFixed(1)}%`;
}
function avg(xs: number[]): string {
  return xs.length === 0 ? '-' : (xs.reduce((s, x) => s + x, 0) / xs.length).toFixed(1);
}
function quantile(xs: number[], p: number): string {
  if (xs.length === 0) return '-';
  const s = [...xs].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!.toFixed(1);
}
function L(s: string | number, n: number): string {
  return String(s).padEnd(n);
}
function R(s: string | number, n: number): string {
  return String(s).padStart(n);
}

type Tagged = FightSummary & { character: CharacterId };
const KINDS = ['combat', 'elite', 'rival', 'boss'] as const;
const kindLabel = { combat: 'normal', elite: 'elite', rival: 'rival', boss: 'boss' } as const;

/** Floors cleared by a run (3 for a win). */
const progress = (r: RunSummary): number => r.floors.filter((f) => f.cleared).length;

function report(bot: BotName, rs: RunSummary[]): void {
  const rules = defaultContent.rules;
  const floors = rules.run.floors;
  const floorList = Array.from({ length: floors }, (_, i) => i + 1);
  console.log(`=== ${bot} bot (${rs.length} runs) ===`);

  // How far runs get, per character.
  console.log('\nHow far runs get (share of runs; "clear f1" = reached floor 2; "f2 | reached" = cleared floor 2 of runs that reached it)');
  const reachCols = floorList.slice(1).map((f) => `reach f${f}`);
  console.log(
    `  ${L('', 9)}${R('win', 7)}${reachCols.map((c) => R(c, 10)).join('')}${R('final boss', 12)}` +
      floorList.map((f) => R(`f${f} | reached`, 15)).join('') +
      `${R('fights won', 12)}`,
  );
  const winRates: number[] = [];
  const f1Rates: number[] = [];
  const row = (label: string, mine: RunSummary[]): void => {
    const won = mine.filter((r) => r.victory).length;
    const finalBoss = mine.filter((r) => r.floors[floors - 1]?.reachedBoss).length;
    const perFloor = floorList.map((f) => {
      const reached = mine.filter((r) => r.floor >= f).length;
      const cleared = mine.filter((r) => r.floors[f - 1]?.cleared).length;
      return R(pct(cleared, reached), 15);
    });
    console.log(
      `  ${L(label, 9)}${R(pct(won, mine.length), 7)}${floorList.slice(1).map((f) => R(pct(mine.filter((r) => r.floor >= f).length, mine.length), 10)).join('')}` +
        `${R(pct(finalBoss, mine.length), 12)}${perFloor.join('')}${R(avg(mine.map((r) => r.fights.filter((f) => f.won).length)), 12)}`,
    );
  };
  for (const c of CHARACTERS) {
    const mine = rs.filter((r) => r.character === c);
    row(c, mine);
    winRates.push(mine.length ? (100 * mine.filter((r) => r.victory).length) / mine.length : 0);
    f1Rates.push(mine.length ? (100 * mine.filter((r) => r.floor >= 2 || r.victory).length) / mine.length : 0);
  }
  row('overall', rs);
  const spread = (xs: number[]) => (Math.max(...xs) - Math.min(...xs)).toFixed(1);
  console.log(`  Spread between characters: whole-run win ${spread(winRates)} points, floor-1 clear ${spread(f1Rates)} points.`);

  // Deaths by floor and node type.
  const deathOf = (r: RunSummary): FightSummary | null => (r.victory ? null : r.fights[r.fights.length - 1]!);
  const deaths = rs.map(deathOf).filter((f): f is FightSummary => f !== null);
  console.log(`\nDeaths by floor and node type (${deaths.length} deaths; % of all runs; event fights counted separately)`);
  console.log(`  ${L('', 8)}${R('normal', 9)}${R('elite', 9)}${R('rival', 9)}${R('boss', 9)}${R('event', 9)}${R('total', 9)}   largest single cause`);
  for (const f of floorList) {
    const here = deaths.filter((d) => d.floor === f);
    const n = (k: (typeof KINDS)[number]) => here.filter((d) => d.nodeType === k && d.eventId === null).length;
    const ev = here.filter((d) => d.eventId !== null).length;
    const byEnemy = new Map<string, number>();
    for (const d of here) byEnemy.set(d.enemyId, (byEnemy.get(d.enemyId) ?? 0) + 1);
    const top = [...byEnemy.entries()].sort((a, b) => b[1] - a[1])[0];
    const kindTop = [...KINDS.map((k) => [kindLabel[k], n(k)] as const), ['event', ev] as const].sort((a, b) => b[1] - a[1])[0]!;
    console.log(
      `  ${L(`floor ${f}`, 8)}${R(pct(n('combat'), rs.length), 9)}${R(pct(n('elite'), rs.length), 9)}${R(pct(n('rival'), rs.length), 9)}${R(pct(n('boss'), rs.length), 9)}${R(pct(ev, rs.length), 9)}${R(pct(here.length, rs.length), 9)}` +
        `   ${kindTop[0]} (${kindTop[1]}); enemy ${top ? `${defaultContent.enemyById.get(top[0])?.name ?? top[0]} (${top[1]})` : '-'}`,
    );
  }
  const deathRows = deaths.map((d) => `f${d.floor} ${d.row > rules.run.rows ? 'boss' : `r${d.row}`}`);
  const rowCounts = new Map<string, number>();
  for (const k of deathRows) rowCounts.set(k, (rowCounts.get(k) ?? 0) + 1);
  console.log(`  By row: ${[...rowCounts.entries()].sort().map(([k, n]) => `${k} ${n}`).join(', ')}`);

  // Fights by floor and kind.
  const tagged: Tagged[] = rs.flatMap((r) => r.fights.map((f) => ({ ...f, character: r.character })));
  console.log('\nFights by floor and kind (event fights included; hp lost is in wins)');
  console.log(
    `  ${L('', 16)}${R('fights', 8)}${R('won', 8)}${R('arrive hp', 11)}${R('hp lost', 9)}${R('median', 8)}${R('p10-p90', 12)}${R('overtime', 10)}${R('safety', 8)}   ` +
      CHARACTERS.map((c) => L(`${c} won / lost`, 20)).join(''),
  );
  const fightLine = (label: string, fs: Tagged[]): string => {
    const wins = fs.filter((f) => f.won);
    const lens = fs.map((f) => f.endMs / 1000);
    const perChar = CHARACTERS.map((c) => {
      const mine = fs.filter((f) => f.character === c);
      const w = mine.filter((f) => f.won);
      return L(mine.length ? `${pct(w.length, mine.length)} / ${avg(w.map((f) => f.healthBefore - f.healthAfter))}` : '-', 20);
    }).join('');
    return (
      `  ${L(label, 16)}${R(fs.length, 8)}${R(pct(wins.length, fs.length), 8)}${R(avg(fs.map((f) => f.healthBefore)), 11)}` +
      `${R(avg(wins.map((f) => f.healthBefore - f.healthAfter)), 9)}${R(quantile(lens, 0.5) + 's', 8)}${R(`${quantile(lens, 0.1)}-${quantile(lens, 0.9)}s`, 12)}` +
      `${R(pct(fs.filter((f) => f.endMs >= rules.overtimeStartMs).length, fs.length), 10)}${R(fs.filter((f) => f.endMs >= rules.safetyStopMs).length, 8)}   ${perChar}`
    );
  };
  for (const f of floorList) {
    const here = tagged.filter((x) => x.floor === f);
    for (const k of KINDS) console.log(fightLine(`f${f} ${kindLabel[k]}`, here.filter((x) => x.nodeType === k)));
    console.log(fightLine(`f${f} all`, here));
  }
  console.log(fightLine('all fights', tagged));

  // Per enemy, by floor.
  console.log("\nEnemies by floor (the bot's fights against each; per character: win rate / health lost in wins)");
  console.log(
    `  ${L('enemy', 22)}${L('kind', 8)}${R('hp', 5)}${R('fights', 8)}${R('bot wins', 10)}${R('arrive hp', 11)}${R('hp lost', 9)}${R('length', 8)}${R('overtime', 10)}${R('deaths', 8)}   ` +
      CHARACTERS.map((c) => L(c, 14)).join(''),
  );
  const enemyLine = (label: string, kind: string, hp: string, fs: Tagged[]): string => {
    const wins = fs.filter((f) => f.won);
    const perChar = CHARACTERS.map((c) => {
      const mine = fs.filter((f) => f.character === c);
      const w = mine.filter((f) => f.won);
      return L(mine.length ? `${pct(w.length, mine.length)} / ${avg(w.map((f) => f.healthBefore - f.healthAfter))}` : '-', 14);
    }).join('');
    return (
      `  ${L(label, 22)}${L(kind, 8)}${R(hp, 5)}${R(fs.length, 8)}${R(pct(wins.length, fs.length), 10)}${R(avg(fs.map((f) => f.healthBefore)), 11)}` +
      `${R(avg(wins.map((f) => f.healthBefore - f.healthAfter)), 9)}${R(avg(fs.map((f) => f.endMs / 1000)) + 's', 8)}` +
      `${R(pct(fs.filter((f) => f.endMs >= rules.overtimeStartMs).length, fs.length), 10)}${R(fs.length - wins.length, 8)}   ${perChar}`
    );
  };
  for (const f of floorList) {
    console.log(`  floor ${f}`);
    for (const e of defaultContent.enemies.filter((x) => (x.floor ?? 1) === f)) {
      console.log(enemyLine(e.name, e.tier ?? e.kind, String(e.health), tagged.filter((x) => x.enemyId === e.id)));
    }
  }
  console.log('  Bosses: won by the share of runs that reached them');
  for (const f of floorList) {
    const cells = defaultContent.enemies
      .filter((e) => (e.floor ?? 1) === f && e.kind === 'boss')
      .map((e) => {
        const fs = tagged.filter((x) => x.enemyId === e.id && x.nodeType === 'boss');
        return `${e.name} ${pct(fs.filter((x) => x.won).length, fs.length)} of ${fs.length}`;
      });
    const all = tagged.filter((x) => x.floor === f && x.nodeType === 'boss');
    console.log(`    floor ${f}: ${cells.join('; ')} (all: ${pct(all.filter((x) => x.won).length, all.length)})`);
  }
  // Rival nodes (DESIGN.md 6.1: a Rival node should cost about what an elite on its floor costs).
  console.log('\nRival nodes against elite nodes (fight nodes only, not event fights): fights, bot win rate / health lost in wins;');
  console.log("fight length median (p10-p90); share of the opponent's deck played (slots played / deck size, median and p10-p90)");
  const cell = (fs: Tagged[]) =>
    `${R(fs.length, 5)} ${R(pct(fs.filter((x) => x.won).length, fs.length), 6)} / ${L(avg(fs.filter((x) => x.won).map((x) => x.healthBefore - x.healthAfter)), 5)}`;
  const lenCell = (fs: Tagged[]) => {
    const ls = fs.map((x) => x.endMs / 1000);
    return `${R(quantile(ls, 0.5), 5)}s (${quantile(ls, 0.1)}-${quantile(ls, 0.9)})`;
  };
  const shareCell = (fs: Tagged[]) => {
    const sh = fs.map((x) => (x.oppDeckSize ? (100 * x.oppSlotsPlayed) / x.oppDeckSize : 0));
    return `${R(quantile(sh, 0.5), 5)}% (${quantile(sh, 0.1)}-${quantile(sh, 0.9)})`;
  };
  const rivalRows = Array.from({ length: rules.run.rivals.rows.to - rules.run.rivals.rows.from + 1 }, (_, i) => rules.run.rivals.rows.from + i);
  for (const f of floorList) {
    const riv = tagged.filter((x) => x.floor === f && x.nodeType === 'rival');
    const eli = tagged.filter((x) => x.floor === f && x.nodeType === 'elite' && x.eventId === null);
    console.log(`  floor ${f}  rival ${cell(riv)}  length ${lenCell(riv)}  deck played ${shareCell(riv)}`);
    console.log(`           elite ${cell(eli)}  length ${lenCell(eli)}  deck played ${shareCell(eli)}`);
    console.log(`    rival, by player:       ${CHARACTERS.map((c) => `${c} ${cell(riv.filter((x) => x.character === c))}`).join(';  ')}`);
    console.log(`    elite, by player:       ${CHARACTERS.map((c) => `${c} ${cell(eli.filter((x) => x.character === c))}`).join(';  ')}`);
    console.log(`    rival, by rival's char: ${CHARACTERS.map((c) => `${c} ${cell(riv.filter((x) => x.rival?.characterId === c))}`).join(';  ')}`);
    console.log(`    rival, by row:          ${rivalRows.map((row) => `r${row} ${cell(riv.filter((x) => x.row === row)).trim()}`).join(';  ')}`);
  }

  // Routes: which node types the runs entered, against what the maps offered.
  console.log('\nRoutes by floor (runs that reached the floor): nodes entered per floor by type (in brackets: on the map)');
  const types = ['combat', 'elite', 'rival', 'event', 'shop', 'rest'] as const;
  console.log(`  ${L('', 8)}${types.map((t) => R(t, 16)).join('')}`);
  for (const f of floorList) {
    const fl = rs.map((r) => r.floors[f - 1]).filter((x): x is NonNullable<typeof x> => x !== undefined);
    const cells = types.map((t) => R(`${avg(fl.map((x) => x.path.filter((p) => p === t).length))} (${avg(fl.map((x) => x.mapCounts[t] ?? 0))})`, 16));
    console.log(`  ${L(`floor ${f}`, 8)}${cells.join('')}`);
  }

  // Decks, rest sites, gold and shops by floor.
  console.log('\nBy floor (runs that reached the floor; deck and gold when the floor ended: at its boss, or at death)');
  console.log(
    `  ${L('', 8)}${R('runs', 6)}${R('deck', 7)}${R('upgr.', 7)}${R('rest heal/upg', 15)}${R('gold start', 12)}${R('gold end', 10)}${R('shops', 7)}${R('spent', 8)}${R('cards', 7)}${R('removals', 10)}${R('upgrades', 10)}`,
  );
  for (const f of floorList) {
    const fl = rs.map((r) => r.floors[f - 1]).filter((x): x is NonNullable<typeof x> => x !== undefined);
    const sum = (k: (x: (typeof fl)[number]) => number) => fl.reduce((t, x) => t + k(x), 0);
    const per = (k: (x: (typeof fl)[number]) => number) => (sum(k) / Math.max(1, fl.length)).toFixed(2);
    console.log(
      `  ${L(`floor ${f}`, 8)}${R(fl.length, 6)}${R(avg(fl.map((x) => x.deckSize)), 7)}${R(avg(fl.map((x) => x.upgraded)), 7)}` +
        `${R(`${per((x) => x.rests.healed)} / ${per((x) => x.rests.upgraded)}`, 15)}${R(avg(fl.map((x) => x.goldStart)), 12)}${R(avg(fl.map((x) => x.goldEnd)), 10)}` +
        `${R(per((x) => x.shopVisits), 7)}${R(avg(fl.map((x) => x.spent)), 8)}${R(per((x) => x.cardsBought), 7)}${R(per((x) => x.removals), 10)}${R(per((x) => x.upgrades), 10)}`,
    );
  }
  const bought = rs.flatMap((r) => r.shops.bought);
  const byRarity = (['common', 'uncommon', 'rare'] as const).map((k) => `${k} ${bought.filter((id) => getCard(id).rarity === k).length}`).join(', ');
  const sumAll = (f: (r: RunSummary) => number) => rs.reduce((t, r) => t + f(r), 0);
  console.log(
    `  Whole run: ${sumAll((r) => r.shops.visits)} shop visits; ${bought.length} cards bought (${byRarity}), ${sumAll((r) => r.shops.removals)} removals, ` +
      `${sumAll((r) => r.shops.upgrades)} upgrades; gold spent per run ${avg(rs.map((r) => r.shops.spent))}; gold at the end ${avg(rs.map((r) => r.gold))}.`,
  );
  console.log(
    `  Final deck: ${avg(rs.map((r) => r.finalDeck.length))} cards, ${avg(rs.map((r) => r.upgradedAtEnd))} upgraded. ` +
      `Card rewards: ${sumAll((r) => r.rewards.offered)} offered, ${pct(sumAll((r) => r.rewards.skipped), sumAll((r) => r.rewards.offered))} skipped.`,
  );
  const bonusRuns = (k: 'block' | 'might' | 'thorns' | 'energy') => rs.filter((r) => (r.bonus[k] ?? 0) > 0).length;
  console.log(
    `  Permanent effects at the end: energy ${pct(bonusRuns('energy'), rs.length)} of runs, Might ${pct(bonusRuns('might'), rs.length)}, ` +
      `Thorns ${pct(bonusRuns('thorns'), rs.length)}, Block ${pct(bonusRuns('block'), rs.length)}, shorter reload ${pct(rs.filter((r) => r.reloadMs < rules.reloadMs).length, rs.length)}.`,
  );
  const evFights = tagged.filter((f) => f.eventId !== null);
  console.log(`  Event fights: ${evFights.length}, won ${pct(evFights.filter((f) => f.won).length, evFights.length)}.`);

  // Events: how often each choice was taken when it was available.
  console.log('\nEvents (times seen; for each choice, the share taken of the times it was available, and how often it was available)');
  const evIds = [...new Set(rs.flatMap((r) => r.events.map((e) => e.id)))].sort();
  for (const id of evIds) {
    const all = rs.flatMap((r) => r.events.filter((e) => e.id === id));
    const ev = defaultEvents.find((e) => e.id === id);
    const n = ev ? ev.choices.length : Math.max(...all.map((e) => e.choice)) + 1;
    const cells = Array.from({ length: n }, (_, i) => {
      const avail = all.filter((e) => e.available.includes(i));
      const label = ev ? ev.choices[i]!.label : `choice ${i + 1}`;
      return `${label} ${pct(avail.filter((e) => e.choice === i).length, avail.length)} (of ${avail.length})`;
    });
    console.log(`  ${L(id, 26)}${R(all.length, 6)}   ${cells.join(' / ')}`);
  }

  if (process.env.CARDS === '0') {
    console.log('');
    return;
  }
  // Cards: pick rate when offered, and floors cleared by runs whose final deck holds the card.
  console.log('\nCards (pick = taken when offered, in the opening draft, rewards, shops and events; progress = average floors cleared by runs ending with the card)');
  for (const c of CHARACTERS) {
    const mine = rs.filter((r) => r.character === c);
    const base = mine.reduce((t, r) => t + progress(r), 0) / Math.max(1, mine.length);
    const ids = new Set<string>();
    for (const r of mine) for (const p of r.picks) for (const id of p.offer) ids.add(id);
    const rowsOut = [...ids].map((id) => {
      let offered = 0;
      let taken = 0;
      let laterOffered = 0;
      let laterTaken = 0;
      const opening = defaultContent.rules.draft.openingPicks;
      for (const r of mine)
        r.picks.forEach((p, i) => {
          if (p.offer.includes(id)) offered++;
          if (p.taken === id) taken++;
          if (i >= opening && p.offer.includes(id)) laterOffered++;
          if (i >= opening && p.taken === id) laterTaken++;
        });
      const holders = mine.filter((r) => r.finalDeck.some((e) => cardIdOf(e) === id));
      const prog = holders.length ? holders.reduce((t, r) => t + progress(r), 0) / holders.length : NaN;
      return { id, offered, taken, laterOffered, laterTaken, holders: holders.length, prog, delta: prog - base };
    });
    const shown = rowsOut.sort((x, y) => (y.holders ? y.delta : -9) - (x.holders ? x.delta : -9));
    const enough = (x: (typeof rowsOut)[number]) => x.holders >= Math.max(10, mine.length * 0.04);
    console.log(`  ${c} (base progress ${base.toFixed(2)} floors): card, rarity, pick rate (all offers / after the opening draft), runs holding it, their progress, difference`);
    const line = (x: (typeof rowsOut)[number]) =>
      `    ${L(x.id, 16)}${L(getCard(x.id).rarity, 10)}${R(pct(x.taken, x.offered), 7)}${R(pct(x.laterTaken, x.laterOffered), 7)}${R(x.holders, 6)}${R(x.holders ? x.prog.toFixed(2) : '-', 7)}${R((x.delta >= 0 ? '+' : '') + x.delta.toFixed(2), 7)}`;
    const own = shown.filter((x) => getCard(x.id).owner === c);
    const neutral = shown.filter((x) => getCard(x.id).owner === 'neutral' && enough(x));
    console.log('    own cards');
    own.forEach((x) => console.log(line(x)));
    console.log('    neutral cards (top and bottom 5)');
    const top = neutral.slice(0, 5);
    const bottom = neutral.slice(-5).filter((x) => !top.includes(x));
    top.forEach((x) => console.log(line(x)));
    if (bottom.length) console.log('    ...');
    bottom.forEach((x) => console.log(line(x)));
  }
  console.log('');
}

// Entry point (last, so that every module-level constant above is initialised first).
if (!isMainThread) {
  const jobs = workerData as Job[];
  const out: RunSummary[] = [];
  for (const j of jobs) for (const i of j.indices) out.push(playBotRun(runSeed(j.firstSeed, i), j.character, j.bot, defaultContent, rivalPools()));
  parentPort!.postMessage(out);
} else {
  await main();
}
