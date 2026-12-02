import {
  defaultContent,
  simulateBattle,
  type BattleEvent,
  type BattleEventKind,
  type BattleResult,
  type Content,
  type SideId,
} from '../../src/sim';

export interface Opts {
  aHealth?: number;
  bHealth?: number;
  aMax?: number;
  bMax?: number;
  seed?: number;
  content?: Content;
}

/** Fight two hand-built decks. Default health 60/60. */
export function fight(a: string[], b: string[], o: Opts = {}): BattleResult {
  const aHealth = o.aHealth ?? 60;
  const bHealth = o.bHealth ?? 60;
  return simulateBattle(
    {
      seed: o.seed ?? 1,
      a: { deck: a, health: aHealth, maxHealth: o.aMax ?? Math.max(60, aHealth) },
      b: { deck: b, health: bHealth, maxHealth: o.bMax ?? Math.max(60, bHealth) },
    },
    o.content ?? defaultContent,
  );
}

/** Events of a kind, optionally for one side and/or one millisecond. */
export function evs<K extends BattleEventKind>(
  r: BattleResult,
  kind: K,
  side?: SideId,
  t?: number,
): Extract<BattleEvent, { kind: K }>[] {
  return r.events.filter(
    (e): e is Extract<BattleEvent, { kind: K }> =>
      e.kind === kind && (side === undefined || e.side === side) && (t === undefined || e.t === t),
  );
}

/** A side's snapshot after the last event at or before t. */
export function after(r: BattleResult, side: SideId, t: number) {
  let s = r.initial[side];
  for (const e of r.events) {
    if (e.t > t) break;
    if (e.side === side) s = e.after;
  }
  return s;
}

/** Hits landing on `target` (i.e. dealt by the other side). */
export function hitsOn(r: BattleResult, target: SideId, t?: number): number[] {
  return evs(r, 'hit', target, t).map((h) => h.amount);
}

/** Plays of a side. */
export const plays = (r: BattleResult, side: SideId) => r.schedule[side].plays;

/** A deck that does nothing harmful: gain 1 energy every 1s. */
export const IDLE = ['focus'];
