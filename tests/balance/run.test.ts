// Whole-run difficulty guard on the real content: the sensible bot of scripts/lib/bots.ts plays a
// fixed set of seeded three-floor runs (with shops, events and upgrades). The Stage 3 Part B
// targets (DESIGN.md 5.2) are a whole-run win about 15% of the time, floor 2 reached about 60% and
// floor 3 about 35%. The bands here are deliberately wide, for 30 runs: they catch the run becoming
// unwinnable or trivial, a floor that nobody clears or everybody clears, normal fights turning
// deadly, and fights hitting the safety stop, not small tuning changes.
// Rival nodes (DESIGN.md 6.1) cost about what an elite on their floor costs: every player of these
// runs who arrived at an elite or Rival node fights the floor's elites and the bundled snapshots a
// Rival node there would draw from, and the two costs must stay in a band of each other.
// Run `npm run balance:run` for the full report, `npx tsx scripts/balance-rivals.ts` for rivals.
import { describe, expect, it } from 'vitest';
import { defaultRivals, rivalHealthFor } from '../../src/run';
import { defaultContent, enemyCombatant, simulateBattle, type Combatant, type StartingBonus } from '../../src/sim';
import { CHARACTERS, finalHealth, playBotRun, runSeed, type FightSummary, type RunSummary } from '../../scripts/lib/bots';

const RUNS_PER_CHARACTER = 10;

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

describe('whole-run difficulty (sensible bot, real content, three floors)', () => {
  const runs: RunSummary[] = CHARACTERS.flatMap((c) =>
    Array.from({ length: RUNS_PER_CHARACTER }, (_, i) => playBotRun(runSeed(1, i), c, 'sensible')),
  );
  const share = (f: (r: RunSummary) => boolean) => runs.filter(f).length / runs.length;
  const fights = runs.flatMap((r) => r.fights);

  it('plays three floors', () => {
    expect(defaultContent.rules.run.floors).toBe(3);
    expect(Math.max(...runs.map((r) => r.floor))).toBe(3);
  });

  it('is winnable but not trivial (target ~15% of whole runs won)', () => {
    const won = share((r) => r.victory);
    expect(won).toBeGreaterThan(0);
    expect(won).toBeLessThanOrEqual(0.4);
  });

  it('floor 1 is cleared often but not always (target ~60%), and some runs reach floor 3 (target ~35%)', () => {
    const f2 = share((r) => r.floor >= 2);
    expect(f2).toBeGreaterThanOrEqual(0.35);
    expect(f2).toBeLessThanOrEqual(0.9);
    const f3 = share((r) => r.floor >= 3);
    expect(f3).toBeGreaterThanOrEqual(0.1);
    expect(f3).toBeLessThanOrEqual(0.7);
  });

  it('on every floor normal fights are nearly always won, and the first boss is the biggest single cause of death', () => {
    for (let f = 1; f <= 3; f++) {
      const normal = fights.filter((x) => x.floor === f && x.nodeType === 'combat');
      expect(normal.length, `floor ${f}`).toBeGreaterThan(0);
      expect(normal.filter((x) => x.won).length / normal.length, `floor ${f}`).toBeGreaterThanOrEqual(0.85);
    }
    const f1Deaths = runs.filter((r) => !r.victory && r.floor === 1).map((r) => r.fights[r.fights.length - 1]!);
    expect(f1Deaths.filter((x) => x.nodeType === 'boss').length).toBeGreaterThanOrEqual(f1Deaths.length / 2);
  });

  it('no fight reaches the safety stop, and fights lengthen from floor 1 to the later floors', () => {
    expect(fights.filter((x) => x.endMs >= defaultContent.rules.safetyStopMs)).toEqual([]);
    const len = (f: number) => median(fights.filter((x) => x.floor === f).map((x) => x.endMs));
    expect(len(2)).toBeGreaterThan(len(1));
    expect(len(3)).toBeGreaterThan(len(1));
  });

  it('every character clears floor 1 in some runs', () => {
    for (const c of CHARACTERS) expect(runs.some((r) => r.character === c && r.floor >= 2), c).toBe(true);
  });

  it('Vex, Brakka and Odalys sit inside the band the first three characters span (DESIGN.md 4.9; wide, for 10 runs each)', () => {
    // The tuned figures (npm run balance:run, 2,000 runs each) are in DESIGN.md 4.9's target: win,
    // reach floor 2 and reach floor 3 within the first three characters' range widened by 3 points.
    // Ten seeded runs cannot show that; this catches one of them drifting far from the others.
    const of = (c: string) => runs.filter((r) => r.character === c);
    const rate = (c: string, f: (r: RunSummary) => boolean) => of(c).filter(f).length / of(c).length;
    const old = ['kessa', 'orrin', 'nettle'];
    for (const c of ['vex', 'brakka', 'odalys']) {
      expect(of(c)).toHaveLength(RUNS_PER_CHARACTER);
      for (const [what, f] of [
        ['reach floor 2', (r: RunSummary) => r.floor >= 2],
        ['reach floor 3', (r: RunSummary) => r.floor >= 3],
        ['win', (r: RunSummary) => r.victory],
      ] as const) {
        const span = old.map((o) => rate(o, f));
        expect(rate(c, f), `${c}: ${what}`).toBeGreaterThanOrEqual(Math.min(...span) - 0.3);
        expect(rate(c, f), `${c}: ${what}`).toBeLessThanOrEqual(Math.max(...span) + 0.3);
      }
    }
  });

  it('a Rival node costs about what an elite on its floor costs (same players, floors 1 and 2)', () => {
    const extras = (bonus: StartingBonus, reloadMs: number) => ({
      ...(Object.values(bonus).some((v) => (v ?? 0) > 0) ? { bonus: { ...bonus } } : {}),
      ...(reloadMs !== defaultContent.rules.reloadMs ? { reloadMs } : {}),
    });
    const arrivals = fights.filter((f) => f.eventId === null && (f.nodeType === 'elite' || f.nodeType === 'rival') && f.floor <= 2);
    expect(arrivals.length).toBeGreaterThanOrEqual(20);
    const elite: { won: boolean; lost: number }[] = [];
    const rival: { won: boolean; lost: number }[] = [];
    const fight = (f: FightSummary, b: Combatant) => {
      const r = simulateBattle({ seed: 1, a: { deck: f.deck, health: f.healthBefore, maxHealth: f.maxHealth, ...extras(f.bonus, f.reloadMs) }, b });
      return { won: r.winner === 'a', lost: f.healthBefore - Math.max(0, finalHealth(r).a) };
    };
    for (const f of arrivals) {
      for (const e of defaultContent.enemies.filter((x) => x.kind === 'elite' && (x.floor ?? 1) === f.floor)) elite.push(fight(f, enemyCombatant(e)));
      const here = defaultRivals.filter((x) => x.floor === f.floor);
      const near = Math.min(...here.map((x) => Math.abs(x.row - f.row)));
      const health = rivalHealthFor(f.floor, f.row);
      for (const x of here.filter((y) => Math.abs(y.row - f.row) === near)) {
        rival.push(fight(f, { deck: x.deck, health, maxHealth: health, ...extras(x.bonus, x.reloadMs) }));
      }
    }
    const cost = (os: { won: boolean; lost: number }[]) => {
      const w = os.filter((o) => o.won);
      return { win: (100 * w.length) / os.length, lost: w.reduce((t, o) => t + o.lost, 0) / Math.max(1, w.length) };
    };
    const e = cost(elite);
    const r = cost(rival);
    expect(Math.abs(r.win - e.win), `win rate: rival ${r.win.toFixed(1)}%, elite ${e.win.toFixed(1)}%`).toBeLessThanOrEqual(8);
    expect(Math.abs(r.lost - e.lost), `health lost in wins: rival ${r.lost.toFixed(1)}, elite ${e.lost.toFixed(1)}`).toBeLessThanOrEqual(8);
  });
});
