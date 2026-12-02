// npm run balance:run — play many seeded whole runs (DESIGN.md 5.1, 5.2) per character with bot
// players through the real run module, and report clear rates, where runs die, per-enemy cost, fight
// length, shops, events and per-card pick/presence against clear rate. Used to tune enemies against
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
// BOTS (comma list, default "sensible,naive"), THREADS (worker threads, default: CPUs, max 8).
// Deterministic: the same RUNS and SEED give the same report on any machine and thread count.

import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { defaultContent, getCard, type CharacterId } from '../src/sim';
import { defaultEvents } from '../src/run';
import { ALL_BOTS, BOTS, CHARACTERS, cardIdOf, playBotRun, runSeed, type BotName, type RunSummary } from './lib/bots';

interface Job {
  bot: BotName;
  character: CharacterId;
  indices: number[];
  firstSeed: number;
}

if (!isMainThread) {
  const jobs = workerData as Job[];
  const out: RunSummary[] = [];
  for (const j of jobs) for (const i of j.indices) out.push(playBotRun(runSeed(j.firstSeed, i), j.character, j.bot));
  parentPort!.postMessage(out);
} else {
  await main();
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
    results = perWorker[0]!.flatMap((j) => j.indices.map((i) => playBotRun(runSeed(firstSeed, i), j.character, j.bot)));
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

  const secs = ((performance.now() - started) / 1000).toFixed(1);
  console.log(`Chainwright whole-run balance: ${runs} runs per character per bot, seeds from ${firstSeed} (${results.length} runs, ${threads} threads, ${secs}s)`);
  console.log('Targets (DESIGN.md 5.2 Part A, sensible bot, one floor): clear ~60%, characters within ~8 points; a normal fight');
  console.log('costs 6-10 health and is nearly always won, an elite 12-18; of runs reaching the boss ~60-75% win; fights ~8-30s,');
  console.log('no safety stops. (Part B, three floors: win ~15%, reach floor 2 ~60% and floor 3 ~35%.)\n');
  for (const bot of bots) report(bot, results.filter((r) => r.bot === bot));
  if (bots.length > 1) {
    console.log('Summary');
    for (const bot of bots) {
      const rs = results.filter((r) => r.bot === bot);
      const cells = CHARACTERS.map((c) => `${c} ${pct(rs.filter((r) => r.character === c && r.victory).length, rs.filter((r) => r.character === c).length)}`);
      console.log(`  ${bot.padEnd(9)} clear ${pct(rs.filter((r) => r.victory).length, rs.length).padStart(6)}   (${cells.join(', ')})`);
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
function L(s: string | number, n: number): string {
  return String(s).padEnd(n);
}
function R(s: string | number, n: number): string {
  return String(s).padStart(n);
}

function report(bot: BotName, rs: RunSummary[]): void {
  const rules = defaultContent.rules;
  const rows = rules.run.rows;
  console.log(`=== ${bot} bot (${rs.length} runs) ===`);

  // Clear rate per character.
  console.log('\nClear rate');
  for (const c of CHARACTERS) {
    const mine = rs.filter((r) => r.character === c);
    const won = mine.filter((r) => r.victory).length;
    const reachedBoss = mine.filter((r) => r.fights.some((f) => f.nodeType === 'boss')).length;
    const avgWins = avg(mine.map((r) => r.fights.filter((f) => f.won).length));
    const floors = rules.run.floors > 1
      ? '   reached floor ' + Array.from({ length: rules.run.floors - 1 }, (_, i) => `${i + 2}: ${pct(mine.filter((r) => r.floor >= i + 2).length, mine.length)}`).join(', ')
      : '';
    console.log(`  ${L(c, 8)} ${R(pct(won, mine.length), 6)}   reached boss ${R(pct(reachedBoss, mine.length), 6)}   fights won per run ${avgWins}${floors}`);
  }
  const allWon = rs.filter((r) => r.victory).length;
  const clearRates = CHARACTERS.map((c) => {
    const m = rs.filter((r) => r.character === c);
    return m.length ? (100 * m.filter((r) => r.victory).length) / m.length : 0;
  });
  console.log(`  ${L('overall', 8)} ${R(pct(allWon, rs.length), 6)}   spread between characters ${(Math.max(...clearRates) - Math.min(...clearRates)).toFixed(1)} points`);

  // Deaths by row and node type.
  const deaths = rs.filter((r) => !r.victory).map((r) => r.fights[r.fights.length - 1]!);
  console.log(`\nDeaths by row (${deaths.length} deaths; % of all runs)`);
  const byRow: string[] = [];
  for (let floor = 1; floor <= rules.run.floors; floor++) {
    for (let row = 1; row <= rows + 1; row++) {
      const here = deaths.filter((f) => f.row === row && f.floor === floor);
      if (here.length === 0) continue;
      const kinds = (['combat', 'elite', 'boss'] as const)
        .flatMap((k) => [
          [k, here.filter((f) => f.nodeType === k && f.eventId === null).length] as const,
          [`event ${k}`, here.filter((f) => f.nodeType === k && f.eventId !== null).length] as const,
        ])
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${k} ${n}`)
        .join(', ');
      const where = (rules.run.floors > 1 ? `f${floor} ` : '') + (row === rows + 1 ? 'boss' : `row ${row}`);
      byRow.push(`  ${L(where, 10)} ${R(pct(here.length, rs.length), 6)}  (${kinds})`);
    }
  }
  console.log(byRow.join('\n'));

  // Per enemy, with the win rate and health lost in wins per character.
  console.log("\nEnemies (the bot's fights against each; per character: win rate / health lost in wins)");
  console.log(
    `  ${L('enemy', 22)}${L('kind', 8)}${R('hp', 4)}${R('fights', 8)}${R('bot wins', 10)}${R('arrive hp', 11)}${R('hp lost (wins)', 16)}${R('length', 8)}${R('overtime', 10)}${R('deaths', 8)}   ` +
      CHARACTERS.map((c) => L(c, 14)).join(''),
  );
  const tagged = rs.flatMap((r) => r.fights.map((f) => ({ ...f, character: r.character })));
  const fights = tagged;
  const line = (label: string, kind: string, hp: string, fs: typeof tagged): string => {
    const wins = fs.filter((f) => f.won);
    const perChar = CHARACTERS.map((c) => {
      const mine = fs.filter((f) => f.character === c);
      const w = mine.filter((f) => f.won);
      return L(mine.length ? `${pct(w.length, mine.length)} / ${avg(w.map((f) => f.healthBefore - f.healthAfter))}` : '-', 14);
    }).join('');
    return (
      `  ${L(label, 22)}${L(kind, 8)}${R(hp, 4)}${R(fs.length, 8)}${R(pct(wins.length, fs.length), 10)}${R(avg(fs.map((f) => f.healthBefore)), 11)}` +
      `${R(avg(wins.map((f) => f.healthBefore - f.healthAfter)), 16)}${R(avg(fs.map((f) => f.endMs / 1000)) + 's', 8)}` +
      `${R(pct(fs.filter((f) => f.endMs >= rules.overtimeStartMs).length, fs.length), 10)}${R(fs.length - wins.length, 8)}   ${perChar}`
    );
  };
  for (const e of defaultContent.enemies) console.log(line(e.name, e.tier ?? e.kind, String(e.health), tagged.filter((f) => f.enemyId === e.id)));
  for (const k of ['combat', 'elite', 'boss'] as const) console.log(line(`all ${k}`, '', '', tagged.filter((f) => f.nodeType === k)));
  const reached = rs.filter((r) => r.fights.some((f) => f.nodeType === 'boss'));
  console.log(`  Boss: won in ${pct(reached.filter((r) => r.victory).length, reached.length)} of the ${reached.length} runs that reached it.`);

  // Fight length.
  const lens = fights.map((f) => f.endMs / 1000).sort((x, y) => x - y);
  const q = (p: number) => (lens.length ? lens[Math.min(lens.length - 1, Math.floor(p * lens.length))]!.toFixed(1) : '-');
  console.log(
    `\nFight length: average ${avg(lens)}s, median ${q(0.5)}s, 10th-90th percentile ${q(0.1)}-${q(0.9)}s; ` +
      `reached Overtime ${pct(fights.filter((f) => f.endMs >= rules.overtimeStartMs).length, fights.length)}; ` +
      `safety stop ${fights.filter((f) => f.endMs >= rules.safetyStopMs).length} of ${fights.length}`,
  );
  const sum = (f: (r: RunSummary) => number) => rs.reduce((t, r) => t + f(r), 0);
  const per = (f: (r: RunSummary) => number) => (sum(f) / Math.max(1, rs.length)).toFixed(2);
  const rests = rs.reduce((s, r) => ({ healed: s.healed + r.rests.healed, upgraded: s.upgraded + r.rests.upgraded }), { healed: 0, upgraded: 0 });
  console.log(
    `Rest sites: ${rests.healed + rests.upgraded} visits: healed ${pct(rests.healed, rests.healed + rests.upgraded)}, upgraded a card ${pct(rests.upgraded, rests.healed + rests.upgraded)}. ` +
      `Upgraded cards in the final deck: ${per((r) => r.upgradedAtEnd)} per run. Final deck size: average ${avg(rs.map((r) => r.finalDeck.length))}.`,
  );
  const bought = rs.flatMap((r) => r.shops.bought);
  const byRarity = (['common', 'uncommon', 'rare'] as const).map((k) => `${k} ${bought.filter((id) => getCard(id).rarity === k).length}`).join(', ');
  console.log(
    `Shops: ${sum((r) => r.shops.visits)} visits (${per((r) => r.shops.visits)} per run); ${bought.length} cards bought (${byRarity}), ` +
      `${sum((r) => r.shops.removals)} removals, ${sum((r) => r.shops.upgrades)} upgrades; gold spent per run ${avg(rs.map((r) => r.shops.spent))}.`,
  );
  console.log(
    `Gold: unspent when the run reached the boss or died ${avg(rs.map((r) => r.goldUnspent))} (below 40 in ${pct(rs.filter((r) => r.goldUnspent < 40).length, rs.length)} of runs); ` +
      `at the end, a won boss's 80 included, ${avg(rs.map((r) => r.gold))}.`,
  );
  console.log(
    `Card rewards after fights: ${sum((r) => r.rewards.offered)} offered, ${pct(sum((r) => r.rewards.skipped), sum((r) => r.rewards.offered))} skipped.`,
  );
  const shopped = rs.filter((r) => r.shops.visits > 0);
  console.log(
    `  Runs that visited a shop: ${pct(shopped.length, rs.length)}, unspent gold ${avg(shopped.map((r) => r.goldUnspent))}; ` +
      `runs that did not: unspent ${avg(rs.filter((r) => r.shops.visits === 0).map((r) => r.goldUnspent))}.`,
  );
  const bonusRuns = (k: 'block' | 'might' | 'thorns' | 'energy') => rs.filter((r) => (r.bonus[k] ?? 0) > 0).length;
  console.log(
    `Permanent effects at the end: energy ${pct(bonusRuns('energy'), rs.length)} of runs, Might ${pct(bonusRuns('might'), rs.length)}, ` +
      `Thorns ${pct(bonusRuns('thorns'), rs.length)}, Block ${pct(bonusRuns('block'), rs.length)}, shorter reload ${pct(rs.filter((r) => r.reloadMs < rules.reloadMs).length, rs.length)}.`,
  );
  const evFights = tagged.filter((f) => f.eventId !== null);
  console.log(`Event fights: ${evFights.length}, won ${pct(evFights.filter((f) => f.won).length, evFights.length)}.`);

  // Events: how often each was seen and which choice was taken.
  console.log('\nEvents (times seen; share of each choice taken, in order)');
  const evIds = [...new Set(rs.flatMap((r) => r.events.map((e) => e.id)))].sort();
  for (const id of evIds) {
    const all = rs.flatMap((r) => r.events.filter((e) => e.id === id));
    const n = Math.max(...all.map((e) => e.choice)) + 1;
    const shares = Array.from({ length: n }, (_, i) => pct(all.filter((e) => e.choice === i).length, all.length)).join(' / ');
    const ev = defaultEvents.find((e) => e.id === id);
    const labels = ev ? ev.choices.map((c, i) => `${c.label} ${pct(all.filter((e) => e.choice === i).length, all.length)}`).join(' / ') : shares;
    console.log(`  ${L(id, 26)}${R(all.length, 6)}   ${labels}`);
  }

  // Cards: pick rate when offered, and clear rate of runs whose final deck holds the card.
  console.log('\nCards (pick = taken when offered, in the opening draft, rewards, shops and events; clear = clear rate of runs ending with the card in the deck)');
  for (const c of CHARACTERS) {
    const mine = rs.filter((r) => r.character === c);
    const base = mine.filter((r) => r.victory).length / Math.max(1, mine.length);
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
      const clear = holders.length ? holders.filter((r) => r.victory).length / holders.length : NaN;
      return { id, offered, taken, laterOffered, laterTaken, holders: holders.length, clear, delta: clear - base };
    });
    const shown = rowsOut.sort((x, y) => (y.holders ? y.delta : -1) - (x.holders ? x.delta : -1));
    const enough = (x: (typeof rowsOut)[number]) => x.holders >= Math.max(10, mine.length * 0.04);
    console.log(`  ${c} (base clear ${(100 * base).toFixed(1)}%): card, rarity, pick rate (all offers / after the opening draft), runs holding it, their clear rate`);
    const line = (x: (typeof rowsOut)[number]) =>
      `    ${L(x.id, 16)}${L(getCard(x.id).rarity, 10)}${R(pct(x.taken, x.offered), 7)}${R(pct(x.laterTaken, x.laterOffered), 7)}${R(x.holders, 6)}${R(pct(Math.round(x.clear * x.holders), x.holders), 8)}${R(((x.delta >= 0 ? '+' : '') + (100 * x.delta).toFixed(1)), 7)}`;
    // All of the character's own cards, then the neutral cards that stand out most either way.
    const own = shown.filter((x) => getCard(x.id).owner === c);
    const neutral = shown.filter((x) => getCard(x.id).owner === 'neutral' && enough(x));
    console.log(`    own cards`);
    own.forEach((x) => console.log(line(x)));
    console.log(`    neutral cards (top and bottom 4)`);
    const top = neutral.slice(0, 4);
    const bottom = neutral.slice(-4).filter((x) => !top.includes(x));
    top.forEach((x) => console.log(line(x)));
    if (bottom.length) console.log('    ...');
    bottom.forEach((x) => console.log(line(x)));
  }
  console.log('');
}
