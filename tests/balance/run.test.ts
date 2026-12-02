// Whole-run difficulty guard on the real content: the sensible bot of scripts/lib/bots.ts plays a
// fixed set of seeded runs (with shops, events and upgrades). The bands are deliberately wide (the
// Stage 3 Part A target is about 60% of runs cleared, DESIGN.md 5.2; 35-85% here, for 30 runs); they
// catch the floor becoming unwinnable or trivial again, not small tuning changes.
// Run `npm run balance:run` for the full report.
import { describe, expect, it } from 'vitest';
import { CHARACTERS, playBotRun, runSeed, type RunSummary } from '../../scripts/lib/bots';

const RUNS_PER_CHARACTER = 10;

describe('whole-run difficulty (sensible bot, real content)', () => {
  const runs: RunSummary[] = CHARACTERS.flatMap((c) =>
    Array.from({ length: RUNS_PER_CHARACTER }, (_, i) => playBotRun(runSeed(1, i), c, 'sensible')),
  );

  it('clears the floor about 60% of the time (a wide band around it for 30 runs)', () => {
    const cleared = runs.filter((r) => r.victory).length / runs.length;
    expect(cleared).toBeGreaterThanOrEqual(0.35);
    expect(cleared).toBeLessThanOrEqual(0.85);
  });

  it('the boss is the biggest single cause of death', () => {
    const deaths = runs.filter((r) => !r.victory);
    const atBoss = deaths.filter((r) => r.fights[r.fights.length - 1]!.nodeType === 'boss').length;
    expect(atBoss).toBeGreaterThanOrEqual(deaths.length / 2);
  });

  it('nearly always wins normal fights, and runs do not die early', () => {
    const normal = runs.flatMap((r) => r.fights).filter((f) => f.nodeType === 'combat');
    expect(normal.filter((f) => f.won).length / normal.length).toBeGreaterThanOrEqual(0.85);
    const earlyDeaths = runs.filter((r) => !r.victory && r.fights[r.fights.length - 1]!.row <= 3).length;
    expect(earlyDeaths / runs.length).toBeLessThanOrEqual(0.15);
  });

  it('every character reaches the boss in some runs', () => {
    for (const c of CHARACTERS) {
      expect(runs.some((r) => r.character === c && r.fights.some((f) => f.nodeType === 'boss')), c).toBe(true);
    }
  });
});
