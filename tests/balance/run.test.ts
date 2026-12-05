// Whole-run difficulty guard on the real content: the sensible bot of scripts/lib/bots.ts plays a
// fixed set of seeded three-floor runs (with shops, events and upgrades). The Stage 3 Part B
// targets (DESIGN.md 5.2) are a whole-run win about 15% of the time, floor 2 reached about 60% and
// floor 3 about 35%. The bands here are deliberately wide, for ten runs per character: they catch the run becoming
// unwinnable or trivial, a floor that nobody clears or everybody clears, normal fights turning
// deadly, and fights hitting the safety stop, not small tuning changes.
// Rival nodes (DESIGN.md 6.1) cost about what an elite on their floor costs: every player of these
// runs who arrived at an elite or Rival node fights the floor's elites and the bundled snapshots a
// Rival node there would draw from, and the two costs must stay in a band of each other.
// Run `npm run balance:run` for the full report, `npx tsx scripts/balance-rivals.ts` for rivals.
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultRivals, rivalHealthFor } from '../../src/run';
import { defaultContent, enemyCombatant, simulateBattle, type Combatant, type StartingBonus } from '../../src/sim';
import { CHARACTERS, finalHealth, playBotRun, runSeed, type FightSummary, type RunSummary } from '../../scripts/lib/bots';

const RUNS_PER_CHARACTER = 10;

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

describe('whole-run difficulty (sensible bot, real content, three floors)', () => {
  let runs: RunSummary[] = [];
  let fights: FightSummary[] = [];
  // Sixty whole runs: about ten seconds here, so allow for a machine several times slower.
  beforeAll(() => {
    runs = CHARACTERS.flatMap((c) => Array.from({ length: RUNS_PER_CHARACTER }, (_, i) => playBotRun(runSeed(1, i), c, 'sensible')));
    fights = runs.flatMap((r) => r.fights);
  }, 120_000);
  const share = (f: (r: RunSummary) => boolean) => runs.filter(f).length / runs.length;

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

  it('the seeded runs end where the tuned content left them (DESIGN.md 4.9, pinned)', () => {
    // Ten runs per character cannot show a character inside DESIGN.md 4.9's bands: a rate from ten
    // runs is uncertain by about 15 points either way, wider than the bands themselves. The bands are
    // checked by `npm run balance:run` with the plain and the careful player (HURT_PRACTICE=0 and
    // HURT_PRACTICE=all; DESIGN.md 4.10). These runs use the frozen default mode (bots.ts). What ten
    // seeded runs can do is notice that something moved: each character's runs are pinned, one
    // letter a run (W: won; otherwise the floor it ended on). Any change to the cards, enemies,
    // rules, bot or draft that changes how these runs end fails here; then re-run balance:run,
    // check the bands, and update the pins.
    const pinned: Record<string, string> = {
      kessa: '12W13W1211',
      orrin: '1W22221W21',
      nettle: '1211123312',
      vex: '1WW3331111',
      brakka: '2W322W2W23',
      odalys: '132W3W1W11',
    };
    const ends = (c: string) => runs.filter((r) => r.character === c).map((r) => (r.victory ? 'W' : String(r.floor))).join('');
    expect(Object.fromEntries(CHARACTERS.map((c) => [c, ends(c)]))).toEqual(pinned);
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
