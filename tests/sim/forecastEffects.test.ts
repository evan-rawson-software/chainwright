// forecastPass reports, per card, what it resolved to on the first pass: each effect's kind and
// amount as the engine applied it, and for an amount that reads a value source, what the source
// read and what it contributed. Those amounts must be what simulateBattle produces for the same
// deck against a passive enemy.
import { describe, expect, it } from 'vitest';
import {
  createRng,
  defaultContent,
  forecastPass,
  nextInt,
  resolveCard,
  simulateBattle,
  type BattleEvent,
  type CombatantExtras,
  type DeckEntry,
  type ForecastEffect,
} from '../../src/sim';
import { IDLE } from './helpers';

const SELF_KIND: Record<string, string> = {
  block: 'gainBlock',
  energy: 'gainEnergy',
  might: 'gainMight',
  thorns: 'gainThorns',
  heal: 'heal',
  loseHealth: 'loseHealth',
  prime: 'primed',
};
const ENEMY_KIND: Record<string, string> = { poison: 'poisoned', drainEnergy: 'energyDrained', removeBlock: 'blockRemoved', damage: 'hit' };

/** The forecast's effects as [event kind, amount] pairs, one per hit. damageBonus is folded into hits. */
function forecastPairs(effects: readonly ForecastEffect[]): [string, number][] {
  const out: [string, number][] = [];
  for (const e of effects) {
    if (e.op === 'damageBonus') continue;
    if (e.op === 'damage') for (let i = 0; i < e.hits!; i++) out.push(['hit', e.amount]);
    else out.push([SELF_KIND[e.op] ?? ENEMY_KIND[e.op]!, e.op === 'prime' ? 0 : e.amount]);
  }
  return out;
}

/** What side a's card did at its start in a real fight, as [event kind, amount] pairs. */
function battlePairs(events: readonly BattleEvent[], t: number): [string, number][] {
  const out: [string, number][] = [];
  for (const e of events) {
    if (e.t !== t) continue;
    if (e.kind === 'primed' && e.side === 'a' && e.primed) out.push(['primed', 0]);
    else if (e.side === 'a' && Object.values(SELF_KIND).includes(e.kind) && 'amount' in e) out.push([e.kind, e.amount]);
    else if ('source' in e && e.source === 'a' && Object.values(ENEMY_KIND).includes(e.kind) && 'amount' in e) out.push([e.kind, e.amount]);
  }
  // Same resolution order as the forecast: self effects, enemy effects, then hits.
  return out;
}

function expectForecastMatchesBattle(deck: DeckEntry[], extras: CombatantExtras = {}): void {
  // Hurt but far from death, so heals are not capped and nothing dies in the first pass; the
  // forecast is given the same health, so missing health and Bloodied read the same.
  const f = forecastPass(deck, { ...extras, health: 5000, maxHealth: 9999 });
  const r = simulateBattle({
    seed: 1,
    a: { deck, health: 5000, maxHealth: 9999, ...extras },
    b: { deck: IDLE, health: 1_000_000, maxHealth: 1_000_000 },
  });
  const p1 = r.schedule.a.plays.filter((p) => p.pass === 1);
  expect(f.cards.length).toBe(p1.length);
  f.cards.forEach((c, i) => {
    const play = p1[i]!;
    expect(c.startMs).toBe(play.startMs);
    // Energy drained depends on the opponent's energy, which a forecast does not model (its idle
    // opponent only fills up, the battle's plays Focus): compare that the drain happened, not its size.
    const noDrainSize = (ps: [string, number][]) => ps.map(([k, n]): [string, number] => [k, k === 'energyDrained' ? 0 : n]);
    expect(noDrainSize(forecastPairs(c.effects)), `${c.cardId} in slot ${c.slot}`).toEqual(noDrainSize(battlePairs(r.events, play.startMs)));
    if (c.fizzles) expect(c.effects).toEqual([]);
    for (const e of c.effects) {
      if (!e.source) continue;
      // What the positional sources read, from the deck alone (an Echo counts from its own place).
      if (e.source.ref === 'cardsBefore') expect(e.source.read).toBe(c.slot);
      if (e.source.ref === 'reloads') expect(e.source.read).toBe(0);
      if (e.source.ref === 'nextCost') {
        const next = deck[c.slot + 1];
        const cost = next === undefined ? 0 : resolveCard(next).cost;
        expect(e.source.read).toBe(cost === 'all' ? 0 : cost);
      }
      expect(e.source.adds).toBeGreaterThanOrEqual(0);
    }
  });
}

describe('forecastPass: what each card resolved to', () => {
  it('Cumulative Dose with one card before it: the source reads 1 and adds 0 Poison', () => {
    const f = forecastPass(['jab', 'cumulative-dose', 'jab', 'jab', 'cumulative-dose']);
    expect(f.cards[1]!.effects).toEqual([{ op: 'poison', amount: 1, source: { ref: 'cardsBefore', read: 1, adds: 0 } }]);
    expect(f.cards[4]!.effects).toEqual([{ op: 'poison', amount: 3, source: { ref: 'cardsBefore', read: 4, adds: 2 } }]);
    // Upgraded: 2 plus 1 for each 2 cards before.
    const up = forecastPass(['jab', 'jab', { cardId: 'cumulative-dose', upgraded: true }]);
    expect(up.cards[2]!.effects).toEqual([{ op: 'poison', amount: 3, source: { ref: 'cardsBefore', read: 2, adds: 1 } }]);
  });

  it('reports damage per hit with Might and Primed, energy in units, and constant amounts with no source', () => {
    const f = forecastPass(['prime', 'tempo-cut', 'wind-up', 'avalanche', 'jab'], { bonus: { might: 2, energy: 3 } });
    // Tempo Cut at slot 1: 3 + 1 = 4, plus 2 Might = 6, doubled by Primed = 12.
    expect(f.cards[0]!.effects).toEqual([{ op: 'prime', amount: 0, source: null }]);
    expect(f.cards[1]!.effects).toEqual([{ op: 'damage', amount: 12, hits: 1, source: { ref: 'cardsBefore', read: 1, adds: 1 } }]);
    expect(f.cards[2]!.effects).toEqual([{ op: 'energy', amount: 3000, source: { ref: 'nextCost', read: 3, adds: 3000 } }]);
  });

  it('an Echo reports what it repeated, reading its own place; a fizzle reports nothing', () => {
    const f = forecastPass(['jab', 'tempo-cut', 'echo']);
    expect(f.cards[2]!.effects).toEqual([{ op: 'damage', amount: 5, hits: 1, source: { ref: 'cardsBefore', read: 2, adds: 2 } }]);
    const g = forecastPass(['quick-jab', 'parry', 'riposte', 'overload', 'echo']);
    expect(g.cards[3]!.fizzles).toBe(true);
    expect(g.cards[3]!.effects).toEqual([]);
    expect(g.cards[4]!.effects).toEqual([]);
  });

  it('a duration change moves the card but not what it resolves to', () => {
    const a = forecastPass(['jab', 'rear-guard']);
    const b = forecastPass(['jab', { cardId: 'rear-guard', durationDeltaMs: -300 }]);
    expect(b.cards[1]!.effects).toEqual(a.cards[1]!.effects);
    expect(a.cards[1]!.effects).toEqual([{ op: 'block', amount: 4, source: { ref: 'cardsBefore', read: 1, adds: 1 } }]);
  });

  it('matches simulateBattle against a passive enemy, for fixed decks', () => {
    expectForecastMatchesBattle(['jab', 'cumulative-dose', 'miasmic-veil', 'shove', 'bulwark', 'spined-bulwark', 'barbed-retort']);
    expectForecastMatchesBattle(['field-dressing', 'bloodroot-tonic', 'battle-trance', 'briar-crown', 'briarwall', 'long-game', 'echo']);
    expectForecastMatchesBattle(['quick-jab', 'flourish', 'prime', 'crescendo', 'echo', 'overload', 'shield-bash'], { bonus: { energy: 4, block: 5, might: 1 } });
    expectForecastMatchesBattle(
      [{ cardId: 'coiled-stance', upgraded: true }, { cardId: 'avalanche', upgraded: true }, { cardId: 'tincture', durationDeltaMs: -200 }, 'set-feet', 'wind-up', 'echo'],
      { bonus: { thorns: 2 }, reloadMs: 2000 },
    );
  });

  it('matches simulateBattle against a passive enemy, for random decks from all 180 cards with upgrades, duration changes and bonuses', () => {
    const ids = defaultContent.cards.map((c) => c.id);
    const rng = createRng(4, 2);
    for (let i = 0; i < 300; i++) {
      const deck: DeckEntry[] = Array.from({ length: 2 + nextInt(rng, 8) }, () => {
        const cardId = ids[nextInt(rng, ids.length)]!;
        const roll = nextInt(rng, 4);
        return roll === 0 ? { cardId, upgraded: true } : roll === 1 ? { cardId, durationDeltaMs: -100 * (1 + nextInt(rng, 3)) } : cardId;
      });
      const extras: CombatantExtras = nextInt(rng, 2)
        ? { bonus: { energy: nextInt(rng, 4), block: nextInt(rng, 12), might: nextInt(rng, 3), thorns: nextInt(rng, 3) } }
        : {};
      expectForecastMatchesBattle(deck, extras);
    }
  });
});
