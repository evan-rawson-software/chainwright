// A run's fight moves on by itself after a short beat, held while the player uses the screen, and
// only once (src/ui/resultMove.ts; DESIGN.md 8, Combat).
import { describe, expect, it } from 'vitest';
import { moveHeld, newResultMove, openedByHand, RESULT_BEAT_MS, restartBeat, tickResultMove, type ResultMove } from '../../src/ui/resultMove';

/** Run frames of `dt` ms with the given inputs; how many times the result opened, and the state. */
function run(s: ResultMove, frames: number, dt: number, over: boolean, held: boolean): { state: ResultMove; opens: number } {
  let opens = 0;
  for (let i = 0; i < frames; i++) {
    const r = tickResultMove(s, over, held, dt);
    s = r.state;
    if (r.open) opens++;
  }
  return { state: s, opens };
}

describe("a run's fight moving on by itself", () => {
  it('waits a beat of about a second, in real time, then moves on once', () => {
    expect(RESULT_BEAT_MS).toBeGreaterThanOrEqual(800);
    expect(RESULT_BEAT_MS).toBeLessThanOrEqual(2000);
    const before = run(newResultMove(), Math.floor(RESULT_BEAT_MS / 16) - 1, 16, true, false);
    expect(before.opens).toBe(0);
    const after = run(before.state, 10, 16, true, false);
    expect(after.opens).toBe(1);
    expect(after.state.done).toBe(true);
    // Never again, however long the screen stays.
    expect(run(after.state, 500, 16, true, false).opens).toBe(0);
  });

  it('does not start before the fight has played out', () => {
    const r = run(newResultMove(), 1000, 16, false, false);
    expect(r.opens).toBe(0);
    expect(r.state.waitedMs).toBe(0);
  });

  it('is held while anything holds it, and the beat starts afresh once nothing does', () => {
    let s = run(newResultMove(), 50, 16, true, false).state; // most of the beat
    expect(s.waitedMs).toBeGreaterThan(0);
    const held = run(s, 1000, 16, true, true);
    expect(held.opens).toBe(0);
    expect(held.state.waitedMs).toBe(0);
    s = held.state;
    // A whole new beat, not what was left of the old one.
    expect(run(s, Math.floor(RESULT_BEAT_MS / 16) - 1, 16, true, false).opens).toBe(0);
    expect(run(s, Math.ceil(RESULT_BEAT_MS / 16), 16, true, false).opens).toBe(1);
  });

  it('pausing, a card held open, or the screen set aside each hold it; pointing alone does not', () => {
    const none = { paused: false, pinned: false, parked: false };
    expect(moveHeld(none)).toBe(false);
    expect(moveHeld({ ...none, paused: true })).toBe(true);
    expect(moveHeld({ ...none, pinned: true })).toBe(true);
    expect(moveHeld({ ...none, parked: true })).toBe(true);
  });

  it('starts the beat afresh on return from being set aside', () => {
    const s = run(newResultMove(), 60, 16, true, false).state;
    expect(restartBeat(s).waitedMs).toBe(0);
    expect(run(restartBeat(s), Math.floor(RESULT_BEAT_MS / 16) - 1, 16, true, false).opens).toBe(0);
  });

  it('opened by hand (the button or Skip), the beat never opens it again', () => {
    const s = openedByHand(run(newResultMove(), 30, 16, true, false).state);
    expect(s.done).toBe(true);
    expect(run(s, 1000, 16, true, false).opens).toBe(0);
    expect(openedByHand(s)).toBe(s);
  });

  it('a long frame or a negative one does not misbehave', () => {
    expect(tickResultMove(newResultMove(), true, false, RESULT_BEAT_MS * 10).open).toBe(true);
    expect(tickResultMove(newResultMove(), true, false, -5000).state.waitedMs).toBe(0);
  });
});
