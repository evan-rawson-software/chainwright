// Whole-run difficulty guard on the real content: the sensible bot of scripts/lib/bots.ts plays a
// fixed set of seeded three-floor runs (with shops, events and upgrades). The Stage 3 Part B
// targets (DESIGN.md 5.2) are a whole-run win about 15% of the time, floor 2 reached about 60% and
// floor 3 about 35%. The bands here are deliberately wide, for 30 runs: they catch the run becoming
// unwinnable or trivial, a floor that nobody clears or everybody clears, normal fights turning
// deadly, and fights hitting the safety stop, not small tuning changes.
// Run `npm run balance:run` for the full report.
import { describe, expect, it } from 'vitest';
import { defaultContent } from '../../src/sim';
import { CHARACTERS, playBotRun, runSeed, type RunSummary } from '../../scripts/lib/bots';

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
});
