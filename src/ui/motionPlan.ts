// Motion outside the fight's effects layer (DESIGN.md 10.3): every duration, easing, stagger and
// keyframe in one table, by level (the Effects setting) and kind. Pure: no DOM, no clock. motion.ts
// plays what this module describes.
//
// The rules the table keeps:
// - Off: nothing moves (every timing is null).
// - Reduced: a short fade of opacity only, at once (no stagger, no delay), never longer than
//   REDUCED_MS; no counting, no travel.
// - Full: transform and opacity only, short (no single motion over FULL_MAX_MS, no sequence over
//   SEQUENCE_MAX_MS from its first start to its last end).
// - Motion never holds anything up: nothing in the game waits for it (motion.ts cuts it short on
//   any key or pointer press).

import type { FxMode } from './combatFx';

export type MotionLevel = FxMode;

/** What moves. */
export type MotionKind =
  /** A screen arriving: its content fades in (and slides up a little where it holds no controls). */
  | 'screen'
  /** An offered card dealt in, one after another. */
  | 'deal'
  /** A picked card's picture travelling to the deck row or the run bar. */
  | 'travel'
  /** A map path drawn, in path order. */
  | 'path'
  /** The map's other paths fading in. */
  | 'paths'
  /** The current map node marked. */
  | 'mark'
  /** The step to the chosen map node. */
  | 'step'
  /** A figure counting to its new value. */
  | 'count'
  /** An upgraded card turning from before to after. */
  | 'turn'
  /** A recap or summary line arriving in order. */
  | 'line';

export interface MotionTiming {
  /** ms */
  duration: number;
  /** ms before it starts */
  delay: number;
  easing: string;
}

/** The longest a reduced-motion fade lasts (ms). */
export const REDUCED_MS = 150;
/** The longest any one full motion lasts (ms). */
export const FULL_MAX_MS = 450;
/** The longest a whole sequence (a deal, a map's paths, a recap's lines) lasts, first start to last end (ms). */
export const SEQUENCE_MAX_MS = 700;
/** The step between items dealt or arriving in order (ms). */
export const STAGGER_MS = 60;

/** Decelerating: quick start, gentle landing. */
export const EASE_OUT = 'cubic-bezier(0.2, 0.7, 0.2, 1)';
/** Accelerate then settle (a card in flight). */
export const EASE_IN_OUT = 'cubic-bezier(0.45, 0, 0.2, 1)';

const FULL: Record<MotionKind, { duration: number; stagger: number; easing: string }> = {
  screen: { duration: 200, stagger: 0, easing: EASE_OUT },
  deal: { duration: 240, stagger: STAGGER_MS, easing: EASE_OUT },
  travel: { duration: 380, stagger: 0, easing: EASE_IN_OUT },
  path: { duration: 160, stagger: 45, easing: 'linear' },
  paths: { duration: 260, stagger: 0, easing: EASE_OUT },
  mark: { duration: 420, stagger: 0, easing: EASE_OUT },
  step: { duration: 300, stagger: 0, easing: EASE_IN_OUT },
  count: { duration: 420, stagger: 0, easing: EASE_OUT },
  turn: { duration: 380, stagger: 0, easing: EASE_OUT },
  line: { duration: 220, stagger: STAGGER_MS, easing: EASE_OUT },
};
/** A turn starts after this pause, so the card is seen as it was before it turns (ms). */
export const TURN_DELAY_MS = 140;
/** The current node is marked once the path to it is drawn (ms). */
export const MARK_DELAY_MS = 120;

/** When (and how long) the motion `index` of a sequence of `kind` plays at `level`; null when nothing moves. */
export function timing(level: MotionLevel, kind: MotionKind, index = 0): MotionTiming | null {
  if (level === 'off') return null;
  if (level === 'reduced') {
    // Reduced: fades only. A figure shows its new value at once and a picked card does not travel;
    // the map's drawing and the step to a node are a fade too.
    if (kind === 'count' || kind === 'travel') return null;
    return { duration: REDUCED_MS, delay: 0, easing: 'linear' };
  }
  const k = FULL[kind];
  const step = k.stagger * Math.max(0, index);
  // A long sequence keeps to SEQUENCE_MAX_MS: later items start no later than the cap allows.
  const delay = Math.min(step, Math.max(0, SEQUENCE_MAX_MS - k.duration)) + (kind === 'turn' ? TURN_DELAY_MS : 0) + (kind === 'mark' ? MARK_DELAY_MS : 0);
  return { duration: k.duration, delay, easing: k.easing };
}

/** The keyframes for `kind` at `level` (full: transform and opacity; reduced: opacity only). */
export function keyframes(level: MotionLevel, kind: MotionKind, opts: { dx?: number; dy?: number; scale?: number } = {}): Keyframe[] {
  if (level === 'off') return [];
  if (level === 'reduced') return [{ opacity: 0 }, { opacity: 1 }];
  switch (kind) {
    case 'screen':
      return [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }];
    case 'deal':
      return [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }];
    case 'travel': {
      const { dx = 0, dy = 0, scale = 1 } = opts;
      return [
        { opacity: 0.95, transform: 'translate(0px, 0px) scale(1)' },
        { opacity: 0.9, transform: `translate(${round(dx * 0.6)}px, ${round(dy * 0.6 - 24)}px) scale(${round((1 + scale) / 2)})`, offset: 0.6 },
        { opacity: 0, transform: `translate(${round(dx)}px, ${round(dy)}px) scale(${round(scale)})` },
      ];
    }
    case 'path':
      return [{ transform: 'scale(0)' }, { transform: 'scale(1)' }];
    case 'paths':
      return [{ opacity: 0 }, { opacity: 1 }];
    case 'mark':
      return [{ transform: 'scale(1)' }, { transform: 'scale(1.16)', offset: 0.4 }, { transform: 'scale(1)' }];
    case 'step': {
      const { dx = 0, dy = 0 } = opts;
      return [
        { opacity: 0, transform: `translate(${round(dx)}px, ${round(dy)}px) scale(0.6)` },
        { opacity: 1, transform: `translate(${round(dx * 0.4)}px, ${round(dy * 0.4)}px) scale(1)`, offset: 0.4 },
        { opacity: 0, transform: 'translate(0px, 0px) scale(1.5)' },
      ];
    }
    case 'count':
      return [];
    case 'turn':
      return [
        { opacity: 0.2, transform: 'perspective(600px) rotateY(-90deg)' },
        { opacity: 1, transform: 'perspective(600px) rotateY(0deg)' },
      ];
    case 'line':
      return [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }];
  }
}

/** The whole of a sequence of `count` items (ms, first start to last end); 0 when nothing moves. */
export function sequenceMs(level: MotionLevel, kind: MotionKind, count: number): number {
  let end = 0;
  for (let i = 0; i < count; i++) {
    const t = timing(level, kind, i);
    if (t) end = Math.max(end, t.delay + t.duration);
  }
  return end;
}

const round = (x: number): number => Math.round(x * 100) / 100;

// ----- counting figures --------------------------------------------------------------------------

/** A text split around its whole numbers: "24 / 60" → parts ["", " / ", ""], nums [24, 60]. */
export interface Figures {
  parts: string[];
  nums: number[];
}

export function parseFigures(text: string): Figures {
  const parts: string[] = [];
  const nums: number[] = [];
  let last = 0;
  for (const m of text.matchAll(/\d+/g)) {
    parts.push(text.slice(last, m.index));
    nums.push(Number(m[0]));
    last = m.index! + m[0].length;
  }
  parts.push(text.slice(last));
  return { parts, nums };
}

/** The text with these numbers in place of the originals. */
export function figureText(f: Figures, nums: readonly number[]): string {
  let s = f.parts[0] ?? '';
  for (let i = 0; i < f.nums.length; i++) s += String(nums[i] ?? f.nums[i]) + (f.parts[i + 1] ?? '');
  return s;
}

/** Ease-out (cubic) on 0..1. */
export function easeOut(p: number): number {
  const q = Math.min(1, Math.max(0, p));
  return 1 - (1 - q) ** 3;
}

/** The numbers part-way (`p` in 0..1, eased) from `from` to `to`: whole numbers, exactly `to` at the end. */
export function countAt(from: readonly number[], to: readonly number[], p: number): number[] {
  if (p >= 1) return [...to];
  const k = easeOut(p);
  return to.map((t, i) => Math.round((from[i] ?? t) + (t - (from[i] ?? t)) * k));
}

/**
 * Where each number of a figure counts from. `keys` (one per number, from the element's
 * data-count): '0' counts up from zero, '' leaves the number still, any other key counts from the
 * value last shown under that key (or stays still when none was shown yet).
 */
export function countFrom(keys: readonly string[], to: readonly number[], memory: ReadonlyMap<string, number>): number[] {
  return to.map((t, i) => {
    const k = keys[i] ?? '';
    if (k === '0') return 0;
    if (k === '') return t;
    return memory.get(k) ?? t;
  });
}
