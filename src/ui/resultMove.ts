// A run's fight moves on by itself (DESIGN.md 8, Combat): once the fight has finished playing, a
// short beat of real time, then wherever the run goes next (the reward, the event, the run summary,
// each opening with the fight's recap). The move waits while the player is using the screen
// (paused, a card held open in the detail panel, the screen set aside behind How to play), and
// starts its beat afresh once nothing holds it. It happens once only. Pure, so the rules can be
// tested without a page; the combat screen feeds it one frame at a time.

/** The beat between the fight's end and moving on: real time, the same at 1× and 2×. */
export const RESULT_BEAT_MS = 1200;

/** What can hold the move back. */
export interface MoveHolds {
  /** The player paused playback. */
  paused: boolean;
  /** A card is held open in the detail panel (clicked, tapped, or focused from the keyboard). */
  pinned: boolean;
  /** The screen is set aside behind a learning screen. */
  parked: boolean;
}

export const moveHeld = (h: MoveHolds): boolean => h.paused || h.pinned || h.parked;

export interface ResultMove {
  /** Real time waited since the beat (last) started. */
  waitedMs: number;
  /** The fight has moved on (by the beat, the button or Skip): never again. */
  done: boolean;
}

export const newResultMove = (): ResultMove => ({ waitedMs: 0, done: false });

/**
 * One frame of `dtMs` real time. `over`: the fight has finished playing (its last effects too).
 * Returns the next state and whether to move on now. A hold resets the beat, so it starts
 * afresh once nothing holds it.
 */
export function tickResultMove(s: ResultMove, over: boolean, held: boolean, dtMs: number, beatMs = RESULT_BEAT_MS): { state: ResultMove; open: boolean } {
  if (s.done || !over) return { state: s, open: false };
  if (held) return { state: s.waitedMs === 0 ? s : { ...s, waitedMs: 0 }, open: false };
  const waitedMs = s.waitedMs + Math.max(0, dtMs);
  if (waitedMs >= beatMs) return { state: { waitedMs, done: true }, open: true };
  return { state: { ...s, waitedMs }, open: false };
}

/** The beat starts again from nothing (the screen came back from being set aside). */
export const restartBeat = (s: ResultMove): ResultMove => (s.done || s.waitedMs === 0 ? s : { ...s, waitedMs: 0 });

/**
 * The player moved on by hand (the button, or Skip): the beat will not move on again. (The button
 * itself stays a way on: moving on leaves the screen, so it cannot be pressed twice.)
 */
export const openedByHand = (s: ResultMove): ResultMove => (s.done ? s : { ...s, done: true });
