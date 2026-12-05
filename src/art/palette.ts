// The game's palette (DESIGN.md 10.1): a muted dark base (ink, slate, parchment, bone) with the
// card-type and character accents as the only strong colours. Pictures use these as literal values;
// style.css mirrors the same values as CSS custom properties.

import type { CardType, CharacterId } from '../sim/types';

export const BASE = {
  /** The page. */
  ink: '#101217',
  /** Panels. */
  ink2: '#171a21',
  /** Raised panels, figure shadows. */
  slate: '#21252e',
  /** Lines, distant shapes. */
  slate2: '#2d323d',
  /** Mid shapes. */
  slate3: '#3f4552',
  /** Light shapes on dark (iron, cloth highlights). */
  slate4: '#5c6370',
  /** Warm muted light (old paper, gold leaf in shadow). */
  parchment: '#cbbf9f',
  /** Dimmer parchment. */
  parchment2: '#8f8673',
  /** The lightest tone: blades, bone, text. */
  bone: '#ece6d8',
} as const;

/** Card types keep their meaning (DESIGN.md 8): Attack orange, Guard blue, Skill green. */
export const TYPE: Record<CardType, { accent: string; light: string; deep: string }> = {
  attack: { accent: '#e98a4c', light: '#f3b07e', deep: '#2b2019' },
  guard: { accent: '#6a9cf0', light: '#a3c2f7', deep: '#19212f' },
  skill: { accent: '#5ccaa8', light: '#97e0c8', deep: '#16261f' },
};

/** One accent per character: their portrait and their cards' owner mark. */
export const CHARACTER: Record<CharacterId, string> = {
  kessa: '#4fc6e0',
  orrin: '#d6a84e',
  nettle: '#a6cf45',
  vex: '#9b84f5',
  brakka: '#d84a3e',
  odalys: '#e0709f',
};

/** The neutral pool's owner note. */
export const NEUTRAL = BASE.parchment;

/** Resource and status colours (the same as the screens' words for them). */
export const STAT = {
  health: '#e0524c',
  energy: '#f2c94c',
  gold: '#e2b24a',
  block: '#8fb5f5',
  poison: '#b59cff',
  might: '#ff8a4c',
  thorns: '#a6dc6a',
  primed: '#f0d58a',
  chain: '#f2c25a',
} as const;

/** Map node colours (as the map has always used them). */
export const NODE = {
  combat: '#a9b0bd',
  elite: '#ef9a4e',
  rival: '#ef7ac0',
  rest: '#5ccaa8',
  event: '#a98bff',
  shop: '#e8c65a',
  boss: '#f0666a',
} as const;

/** Muted accents enemies draw their eyes, sigils and trim from. */
export const ENEMY_ACCENTS = ['#e0823d', '#a6cf45', '#7fb2e5', '#5ccaa8', '#d8574a', '#e2b24a', '#b48cf0'] as const;

/** The rival frame's colour (the same pink as Rival nodes). */
export const RIVAL = NODE.rival;

const hex = (c: string): [number, number, number] => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
const two = (v: number): string => v.toString(16).padStart(2, '0');

/** `a` mixed toward `b` by pct percent (integers only, so the result is exact). */
export function mix(a: string, b: string, pct: number): string {
  const x = hex(a);
  const y = hex(b);
  return `#${[0, 1, 2].map((i) => two(Math.round((x[i]! * (100 - pct) + y[i]! * pct) / 100))).join('')}`;
}
