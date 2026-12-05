// A run's fight moves on by itself (DESIGN.md 8, Combat): once the fight has finished playing, a
// short beat of real time, then wherever the run goes next (the reward, the event, the run summary,
// each opening with the fight's recap). The move waits while the player is using the screen
// (paused, a card held open in the detail panel or focused from the keyboard, the screen set aside
// behind How to play, the page hidden), and starts its beat afresh once nothing holds it. It
// happens once only. No page needed, so the rules can be tested: the combat screen feeds the mover
// one frame at a time and tells it what the player is doing.

import type { SideId } from '../sim';

/** The beat between the fight's end and moving on: real time, the same at 1× and 2×. */
export const RESULT_BEAT_MS = 1200;

/** A card on the combat screen: its row and place. */
export type Pick = { side: SideId; slot: number };

/**
 * How a card was pointed at: a mouse over it (`hover`), focus on it (from a click or tap; `keyfocus`
 * from the keyboard), or a click or tap that holds it open in the detail panel (`pin`).
 */
export type PointHow = 'hover' | 'focus' | 'keyfocus' | 'pin';

/** The cards the detail panel follows: under the mouse or focused, held open, and with keyboard focus. */
export interface PointState {
  hover: Pick | null;
  pinned: Pick | null;
  keyFocus: Pick | null;
}

export const noPoint = (): PointState => ({ hover: null, pinned: null, keyFocus: null });

const samePick = (x: Pick | null, y: Pick | null): boolean => !!x && !!y && x.side === y.side && x.slot === y.slot;

/**
 * Point at a card (or away from one: p null). A click or tap holds a card open, and on the card held
 * open lets it go; hover and focus follow the mouse and focus; focus from the keyboard is kept apart
 * (it holds the move, like a card held open; focus from a click or tap does not).
 */
export function pointAt(s: PointState, p: Pick | null, how: PointHow): PointState {
  if (how === 'pin') return { ...s, pinned: samePick(p, s.pinned) ? null : p };
  if (how === 'hover') return { ...s, hover: p };
  return { ...s, hover: p, keyFocus: how === 'keyfocus' ? p : null };
}

/** Escape: let go of the card held open. */
export const letGo = (s: PointState): PointState => (s.pinned ? { ...s, pinned: null } : s);

/** What the player is doing, as far as moving on is concerned. */
export interface MoveHolds {
  /** The player paused playback. */
  paused: boolean;
  /** The cards pointed at: one held open or focused from the keyboard holds the move; one under the mouse does not. */
  point: PointState;
  /** The screen is set aside behind a learning screen. */
  parked: boolean;
  /** The page is hidden (another tab, a minimised window). */
  hidden: boolean;
}

export const moveHeld = (h: MoveHolds): boolean => h.paused || h.point.pinned !== null || h.point.keyFocus !== null || h.parked || h.hidden;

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

/** The beat starts again from nothing (the screen came back from being set aside, or the page from being hidden). */
export const restartBeat = (s: ResultMove): ResultMove => (s.done || s.waitedMs === 0 ? s : { ...s, waitedMs: 0 });

/**
 * The player moved on by hand (the button, or Skip): the beat will not move on again. (The button
 * itself stays a way on: moving on leaves the screen, so it cannot be pressed twice.)
 */
export const openedByHand = (s: ResultMove): ResultMove => (s.done ? s : { ...s, done: true });

export interface ResultMover {
  /** One frame: moves on (onMove) once the beat has passed with nothing holding it. */
  frame(over: boolean, holds: MoveHolds, dtMs: number): void;
  /** The button or Skip: move on now (onMove), unless the screen has gone. */
  now(): void;
  /** The beat starts afresh (back from being set aside or hidden). */
  restart(): void;
  /** The screen has gone (its cleanup): nothing moves on any more. */
  dispose(): void;
  readonly state: ResultMove;
}

/** The combat screen's move on: the beat, the button and Skip, all through one guarded onMove. */
export function createResultMover(onMove: () => void, beatMs = RESULT_BEAT_MS): ResultMover {
  let s = newResultMove();
  let disposed = false;
  return {
    frame(over, holds, dtMs) {
      if (disposed) return;
      const r = tickResultMove(s, over, moveHeld(holds), dtMs, beatMs);
      s = r.state;
      if (r.open) onMove();
    },
    now() {
      if (disposed) return;
      s = openedByHand(s);
      onMove();
    },
    restart() {
      s = restartBeat(s);
    },
    dispose() {
      disposed = true;
    },
    get state() {
      return s;
    },
  };
}
