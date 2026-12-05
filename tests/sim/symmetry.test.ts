// DESIGN.md 2.5: "All events at one millisecond resolve together, with neither side having
// priority". Fighting (a, b) and (b, a) must give the same fight with the sides swapped, event for
// event. Within each step of a millisecond side a's plays resolve before side b's, and each event
// is tagged with the side it changes, so swapping seats reorders events across sides (both attacking
// at t=0: play a, play b, hit b, hit a, thorns b, thorns a). The check therefore compares, per
// millisecond and per side, the events that changed that side, in order.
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

  it('random decks from all 180 cards, with upgrades, duration changes, bonuses and equal reloads, mirror event for event', () => {
    const ids = defaultContent.cards.map((c) => c.id);
    expect(ids.length).toBe(180);
    const rng = createRng(20261203, 7);
    const deck = (): DeckEntry[] => {
      const n = 3 + nextInt(rng, 6);
      return Array.from({ length: n }, () => {
        const cardId = ids[nextInt(rng, ids.length)]!;
        const roll = nextInt(rng, 4);
        if (roll === 0) return { cardId, upgraded: true };
        if (roll === 1) return { cardId, durationDeltaMs: 100 * (nextInt(rng, 7) - 3) };
        return cardId;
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
    expect(seen.size).toBeGreaterThan(150);
  });

  it('every card against every card at the same millisecond, base and upgraded, mirrors event for event', () => {
    // Random decks rarely line up two particular cards at one millisecond (Miasmic Veil against
    // Shove is one pair in 400 above), so pair every card instance with every other: single-card
    // decks start together at 0, with bonuses so Block, Thorns, Might and energy reads are not 0.
    // A 3-second fight is enough to cover the first plays and a pulse.
    const short = { ...defaultContent, rules: { ...defaultContent.rules, safetyStopMs: 3000 } };
    const instances: DeckEntry[] = defaultContent.cards.flatMap((c) => [c.id, { cardId: c.id, upgraded: true }]);
    const bonus: StartingBonus = { block: 12, might: 1, thorns: 2, energy: 3 };
    const key = (r: BattleResult, flip: boolean): string =>
      [...bySideAndMs(flip ? r.events.map(mirrored) : r.events)].map(([k, list]) => `${k}=${JSON.stringify(list)}`).sort().join('\n');
    let pairs = 0;
    for (let i = 0; i < instances.length; i++) {
      for (let j = i + 1; j < instances.length; j++) {
        // Every other pair is hurt to half health, so Bloodied holds and missing health reads 30.
        const health = (i + j) % 2 === 0 ? 60 : 30;
        const x: Combatant = { deck: [instances[i]!], health, maxHealth: 60, bonus };
        const y: Combatant = { deck: [instances[j]!], health, maxHealth: 60, bonus };
        const ab = simulateBattle({ seed: 1, a: x, b: y }, short);
        const ba = simulateBattle({ seed: 1, a: y, b: x }, short);
        // A cheap comparison first; the full one on a mismatch, for a readable diff.
        if (ba.winner !== swapWinner(ab.winner) || key(ba, false) !== key(ab, true)) expectMirror(ab, ba);
        pairs++;
      }
    }
    expect(pairs).toBe((360 * 359) / 2);
    // About 129,000 short fights: several seconds on a slow machine.
  }, 60_000);
});
