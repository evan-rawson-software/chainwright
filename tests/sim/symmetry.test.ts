// DESIGN.md 2.5: "All events at one millisecond resolve together, with neither side having
// priority". Fighting (a, b) and (b, a) must give the same fight with the sides swapped, event for
// event. Within one millisecond the engine lists side a's events before side b's, so the check
// compares, per millisecond and per side, the events that changed that side, in order.
import { describe, expect, it } from 'vitest';
import {
  createRng,
  defaultContent,
  nextInt,
  simulateBattle,
  type BattleEvent,
  type BattleResult,
  type Combatant,
  type DeckEntry,
  type SideId,
  type StartingBonus,
} from '../../src/sim';
import { evs } from './helpers';

const other = (s: SideId): SideId => (s === 'a' ? 'b' : 'a');

/** The event as seen from the other seat: every side field swapped. */
function mirrored(e: BattleEvent): BattleEvent {
  const m = { ...e, side: other(e.side) } as BattleEvent & { source?: SideId };
  if ('source' in e) m.source = other((e as { source: SideId }).source);
  return m;
}

/** Events grouped by millisecond and by the side they changed, each group in resolution order. */
function bySideAndMs(events: readonly BattleEvent[]): Map<string, BattleEvent[]> {
  const out = new Map<string, BattleEvent[]>();
  for (const e of events) {
    const key = `${e.t}:${e.side}`;
    const list = out.get(key) ?? [];
    list.push(e);
    out.set(key, list);
  }
  return out;
}

const swapWinner = (w: BattleResult['winner']): BattleResult['winner'] => (w === 'draw' ? 'draw' : other(w));

function expectMirror(ab: BattleResult, ba: BattleResult): void {
  expect(ba.winner).toBe(swapWinner(ab.winner));
  expect(ba.endMs).toBe(ab.endMs);
  expect(ba.endReason).toBe(ab.endReason);
  expect(ba.initial).toEqual({ a: ab.initial.b, b: ab.initial.a });
  expect(ba.schedule).toEqual({ a: ab.schedule.b, b: ab.schedule.a });
  expect(ba.events.length).toBe(ab.events.length);
  expect(bySideAndMs(ba.events)).toEqual(bySideAndMs(ab.events.map(mirrored)));
}

const fightBoth = (x: Combatant, y: Combatant, seed = 1): [BattleResult, BattleResult] => [
  simulateBattle({ seed, a: x, b: y }),
  simulateBattle({ seed, a: y, b: x }),
];

describe('neither side has priority at one millisecond (2.5)', () => {
  it('Miasmic Veil against Shove at the same millisecond gives the same Poison from either seat', () => {
    const veil: Combatant = { deck: ['miasmic-veil'], health: 60, maxHealth: 60, bonus: { block: 12 } };
    const shove: Combatant = { deck: ['shove'], health: 60, maxHealth: 60 };
    const [ab, ba] = fightBoth(veil, shove);
    // Poison is computed from the Block after step 2.2 (12 + 8 = 20), before Shove removes any.
    expect(evs(ab, 'poisoned', 'b', 0)[0]!.amount).toBe(5);
    expect(evs(ba, 'poisoned', 'a', 0)[0]!.amount).toBe(5);
    expectMirror(ab, ba);
  });

  it('when both sides attack, each takes the hits on it before its own Thorns, from either seat', () => {
    const x: Combatant = { deck: ['strike'], health: 60, maxHealth: 60, bonus: { thorns: 3, block: 5 } };
    const y: Combatant = { deck: ['strike'], health: 60, maxHealth: 60, bonus: { thorns: 2, block: 4 } };
    const [ab, ba] = fightBoth(x, y);
    const first = ab.events.filter((e) => e.t === ab.schedule.a.plays[0]!.startMs && e.side === 'a');
    expect(first.map((e) => e.kind).filter((k) => k === 'hit' || k === 'thorns')).toEqual(['hit', 'thorns']);
    expectMirror(ab, ba);
  });

  it('random decks from all 108 cards, with upgrades, bonuses and equal reloads, mirror event for event', () => {
    const ids = defaultContent.cards.map((c) => c.id);
    expect(ids.length).toBe(108);
    const rng = createRng(20261203, 7);
    const deck = (): DeckEntry[] => {
      const n = 3 + nextInt(rng, 6);
      return Array.from({ length: n }, () => {
        const cardId = ids[nextInt(rng, ids.length)]!;
        return nextInt(rng, 3) === 0 ? { cardId, upgraded: true } : cardId;
      });
    };
    const bonus = (): StartingBonus => ({
      block: nextInt(rng, 3) === 0 ? nextInt(rng, 16) : 0,
      might: nextInt(rng, 4) === 0 ? nextInt(rng, 3) : 0,
      thorns: nextInt(rng, 3) === 0 ? nextInt(rng, 4) : 0,
      energy: nextInt(rng, 4) === 0 ? 1 : 0,
    });
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const reloadMs = [1000, 2000, 3000][nextInt(rng, 3)]!;
      const x: Combatant = { deck: deck(), health: 60, maxHealth: 60, bonus: bonus(), reloadMs };
      const y: Combatant = { deck: deck(), health: 60, maxHealth: 60, bonus: bonus(), reloadMs };
      const [ab, ba] = fightBoth(x, y, i);
      expectMirror(ab, ba);
      for (const e of ab.events) if ('cardId' in e) seen.add(e.cardId);
    }
    // The pairs exercise most of the pool.
    expect(seen.size).toBeGreaterThan(90);
  });
});
