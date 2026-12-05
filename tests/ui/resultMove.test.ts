// A run's fight moves on by itself after a short beat, held while the player uses the screen, and
// only once (src/ui/resultMove.ts; DESIGN.md 8, Combat).
import { describe, expect, it } from 'vitest';
import {
  createResultMover,
  letGo,
  moveHeld,
  newResultMove,
  noPoint,
  openedByHand,
  pointAt,
  RESULT_BEAT_MS,
  restartBeat,
  tickResultMove,
  type MoveHolds,
  type Pick,
  type ResultMove,
} from '../../src/ui/resultMove';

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

  it('pausing, a card held open or focused from the keyboard, the screen set aside or the page hidden each hold it; the mouse over a card does not', () => {
    const a0: Pick = { side: 'a', slot: 0 };
    const none: MoveHolds = { paused: false, point: noPoint(), parked: false, hidden: false };
    expect(moveHeld(none)).toBe(false);
    expect(moveHeld({ ...none, paused: true })).toBe(true);
    expect(moveHeld({ ...none, parked: true })).toBe(true);
    expect(moveHeld({ ...none, hidden: true })).toBe(true);
    // The mouse over a card, or focus from a click, follows the card in the detail panel but does not hold.
    expect(moveHeld({ ...none, point: pointAt(noPoint(), a0, 'hover') })).toBe(false);
    expect(moveHeld({ ...none, point: pointAt(noPoint(), a0, 'focus') })).toBe(false);
    // Clicked or tapped (held open), or focused from the keyboard: held.
    expect(moveHeld({ ...none, point: pointAt(noPoint(), a0, 'pin') })).toBe(true);
    expect(moveHeld({ ...none, point: pointAt(noPoint(), a0, 'keyfocus') })).toBe(true);
  });

  it('a card held open is let go by a click on it, or Escape; keyboard focus lets go when focus leaves', () => {
    const a0: Pick = { side: 'a', slot: 0 };
    const b1: Pick = { side: 'b', slot: 1 };
    let p = pointAt(noPoint(), a0, 'pin');
    expect(p.pinned).toEqual(a0);
    expect(pointAt(p, b1, 'pin').pinned).toEqual(b1); // another card: it is held open instead
    expect(pointAt(p, { ...a0 }, 'pin').pinned).toBeNull(); // the same card again: let go
    expect(letGo(p).pinned).toBeNull();
    // Hover leaves the held card held.
    expect(pointAt(p, null, 'hover').pinned).toEqual(a0);
    p = pointAt(noPoint(), a0, 'keyfocus');
    expect(p).toMatchObject({ hover: a0, keyFocus: a0 });
    expect(pointAt(p, null, 'focus')).toMatchObject({ hover: null, keyFocus: null }); // blur
    expect(pointAt(p, null, 'hover').keyFocus).toEqual(a0); // the mouse leaving does not end keyboard focus
  });

  it('the mover: once only, by the beat, the button or Skip; nothing after the screen has gone', () => {
    const none: MoveHolds = { paused: false, point: noPoint(), parked: false, hidden: false };
    let moves = 0;
    const m = createResultMover(() => moves++);
    m.frame(false, none, 5000); // not played out yet
    expect(moves).toBe(0);
    for (let i = 0; i < 200; i++) m.frame(true, none, 16);
    expect(moves).toBe(1);
    // A beat already done does not move on again.
    for (let i = 0; i < 200; i++) m.frame(true, none, 16);
    expect(moves).toBe(1);

    // Skip or the button during the beat: once, and the beat does not follow it up.
    let n = 0;
    const b = createResultMover(() => n++);
    for (let i = 0; i < 30; i++) b.frame(true, none, 16);
    b.now();
    for (let i = 0; i < 200; i++) b.frame(true, none, 16);
    expect(n).toBe(1);

    // Disposed (the screen's cleanup, or the screen was left): nothing, whatever comes next.
    let d = 0;
    const c = createResultMover(() => d++);
    for (let i = 0; i < 30; i++) c.frame(true, none, 16);
    c.dispose();
    c.now();
    for (let i = 0; i < 200; i++) c.frame(true, none, 16);
    expect(d).toBe(0);
  });

  it('back from a hidden page, the beat starts afresh', () => {
    const none: MoveHolds = { paused: false, point: noPoint(), parked: false, hidden: false };
    let moves = 0;
    const m = createResultMover(() => moves++);
    for (let i = 0; i < 60; i++) m.frame(true, none, 16); // most of the beat
    m.frame(true, { ...none, hidden: true }, 16);
    m.restart();
    // The capped first frame back (100 ms) is nowhere near a whole beat.
    m.frame(true, none, 100);
    expect(moves).toBe(0);
    for (let i = 0; i < Math.ceil(RESULT_BEAT_MS / 16); i++) m.frame(true, none, 16);
    expect(moves).toBe(1);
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
