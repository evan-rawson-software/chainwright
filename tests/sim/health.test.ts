// Stage 6 rules (DESIGN.md 3.3, 3.4, 2.5): the Bloodied condition and the "health you are missing"
// value. Bloodied is judged when the card starts, before any effect of that millisecond; missing
// health is read when the card's amounts are worked out, so it counts health the same card has just
// made you lose, but not damage landing in the same millisecond's damage step.
import { describe, expect, it } from 'vitest';
import { defaultContent, forecastPass, loadContent, simulateBattle, type CardDef, type Content } from '../../src/sim';
import { evs, fight, hitsOn, IDLE, plays } from './helpers';

/** The bundled content plus test-only cards. */
function withCards(...cards: CardDef[]): Content {
  return loadContent({ cards: [...defaultContent.cards, ...cards], characters: defaultContent.characters, enemies: defaultContent.enemies, rules: defaultContent.rules });
}
const up = (text: string): CardDef['upgrade'] => ({ text, durationMs: 500 });
/** Lose 10 health, then deal damage equal to the health you are missing. */
const BLEED: CardDef = {
  id: 'test-bleed', name: 'Test Bleed', owner: 'neutral', rarity: 'common', type: 'attack', cost: 0, durationMs: 1000,
  text: 'Lose 10 health. Deal damage equal to the health you are missing.',
  effect: [{ op: 'loseHealth', amount: 10 }, { op: 'damage', amount: { ref: 'missingHealth' } }],
  upgrade: up('Lose 10 health. Deal damage equal to the health you are missing.'),
};
/** Lose 10 health; Bloodied: gain 9 Block (judged before the loss). */
const GAMBLE: CardDef = {
  id: 'test-gamble', name: 'Test Gamble', owner: 'neutral', rarity: 'common', type: 'guard', cost: 0, durationMs: 1000,
  text: 'Lose 10 health. Bloodied: gain 9 Block.',
  effect: [{ op: 'loseHealth', amount: 10 }],
  conditional: { condition: { kind: 'bloodied' }, mode: 'also', effect: [{ op: 'block', amount: 9 }] },
  upgrade: up('Lose 10 health. Bloodied: gain 9 Block.'),
};
/** Gain Block equal to the health you are missing (a self-step read). */
const SCAB: CardDef = {
  id: 'test-scab', name: 'Test Scab', owner: 'neutral', rarity: 'common', type: 'guard', cost: 0, durationMs: 1000,
  text: 'Lose 3 health. Gain Block equal to the health you are missing.',
  effect: [{ op: 'loseHealth', amount: 3 }, { op: 'block', amount: { ref: 'missingHealth' } }],
  upgrade: up('Lose 3 health. Gain Block equal to the health you are missing.'),
};
const TEST = withCards(BLEED, GAMBLE, SCAB);
/** Hack's fixed part and step ("Deal N damage, plus 1 for each P health you are missing"). */
const HACK_ADD = ((defaultContent.cardById.get('hack')!.effect[0] as { amount: { add: number } }).amount).add;
const HACK_PER = ((defaultContent.cardById.get('hack')!.effect[0] as { amount: { div: number } }).amount).div;
/** Hack's damage with this much health missing. */
const hackFor = (missing: number) => HACK_ADD + Math.floor(missing / HACK_PER);
/** Cleave's damage, and its damage when Bloodied (tuning numbers, read from the content). */
const CLEAVE = (defaultContent.cardById.get('cleave')!.effect[0] as { amount: number }).amount;
const CLEAVE_BLOODIED = (defaultContent.cardById.get('cleave')!.conditional!.effect[0] as { amount: number }).amount;

describe('Bloodied (DESIGN.md 3.3)', () => {
  it('holds at or below half the maximum health, judged exactly in integers', () => {
    const met = (health: number, max: number) => plays(fight(['cleave'], IDLE, { aHealth: health, aMax: max }), 'a')[0]!.conditionMet;
    expect(met(35, 70)).toBe(true);
    expect(met(36, 70)).toBe(false);
    expect(met(1, 70)).toBe(true);
    expect(met(70, 70)).toBe(false);
    // An odd maximum: half of 61 is 30.5, so 30 is Bloodied and 31 is not.
    expect(met(30, 61)).toBe(true);
    expect(met(31, 61)).toBe(false);
    // Cleave: its damage, or its Bloodied damage when Bloodied.
    expect(CLEAVE_BLOODIED).toBeGreaterThan(CLEAVE);
    expect(hitsOn(fight(['cleave'], IDLE, { aHealth: 35, aMax: 70 }), 'b')[0]).toBe(CLEAVE_BLOODIED);
    expect(hitsOn(fight(['cleave'], IDLE, { aHealth: 36, aMax: 70 }), 'b')[0]).toBe(CLEAVE);
  });

  it('is judged when the card starts: damage in the same millisecond does not count, health lost earlier does', () => {
    // At 0 both sides play: the enemy's Heavy Blow (14) lands in the same millisecond as Cleave, so
    // Cleave at 40/70 is not Bloodied though the player ends the millisecond at 26.
    const r = fight(['cleave', 'cleave'], ['heavy-blow', 'focus'], { aHealth: 40, aMax: 70 });
    const p = plays(r, 'a');
    expect(p[0]!.startMs).toBe(0);
    expect(p[0]!.conditionMet).toBe(false);
    expect(hitsOn(r, 'b', 0)).toEqual([CLEAVE]);
    // The second Cleave starts at 1.0s, after the hit: Bloodied now.
    expect(p[1]!.conditionMet).toBe(true);
    expect(hitsOn(r, 'b', 1000)).toEqual([CLEAVE_BLOODIED]);
  });

  it("is judged before the card's own health cost, but after a pulse at the same millisecond", () => {
    // Test Gamble at 40/70 loses 10 (to 30) but was not Bloodied when it started.
    const r = fight(['test-gamble', 'test-gamble'], IDLE, { aHealth: 40, aMax: 70, content: TEST });
    expect(plays(r, 'a').map((p) => p.conditionMet).slice(0, 2)).toEqual([false, true]);
    // A pulse resolves before the cards of its millisecond (2.5). The enemy's Envenom (2 Poison) at
    // 0; the player's Bloodletting takes 39 to 37. A Cleave starting at 0.9s sees 37 of 70; one
    // starting at 1.0s sees the Poison tick first (37 -> 35) and is Bloodied.
    const early = fight(['bloodletting', 'quick-step', 'cleave'], ['envenom', 'focus'], { aHealth: 39, aMax: 70 });
    expect(plays(early, 'a')[2]!.startMs).toBe(900);
    expect(plays(early, 'a')[2]!.conditionMet).toBe(false);
    const atPulse = simulateBattle({
      seed: 1,
      a: { deck: ['bloodletting', { cardId: 'quick-step', durationDeltaMs: 100 }, 'cleave'], health: 39, maxHealth: 70 },
      b: { deck: ['envenom', 'focus'], health: 60, maxHealth: 60 },
    });
    expect(plays(atPulse, 'a')[2]!.startMs).toBe(1000);
    expect(evs(atPulse, 'poisonTick', 'a', 1000)).toHaveLength(1);
    expect(plays(atPulse, 'a')[2]!.conditionMet).toBe(true);
  });
});

describe('health you are missing (DESIGN.md 3.4)', () => {
  it('reads maximum minus health, never below 0, in steps', () => {
    // Hack: HACK_ADD damage, plus 1 for each HACK_PER health missing.
    expect(HACK_PER).toBeGreaterThan(1);
    const hack = (health: number, max: number) => hitsOn(fight(['hack'], IDLE, { aHealth: health, aMax: max }), 'b')[0];
    expect(hack(70, 70)).toBe(HACK_ADD);
    expect(hack(70 - (HACK_PER - 1), 70)).toBe(HACK_ADD);
    expect(hack(70 - HACK_PER, 70)).toBe(HACK_ADD + 1);
    expect(hack(21, 70)).toBe(hackFor(49));
    // Last Stand: its fixed Block plus half the health missing (21, rounded down to 10).
    const lsAdd = ((defaultContent.cardById.get('last-stand')!.effect[0] as { amount: { add?: number } }).amount).add ?? 0;
    const ls = fight(['last-stand'], IDLE, { aHealth: 49, aMax: 70 });
    expect(evs(ls, 'gainBlock', 'a')[0]!.amount).toBe(lsAdd + 10);
  });

  it('counts health the same card has just made you lose (damage and self effects alike)', () => {
    // Test Bleed at 70/70: lose 10, then deal 10.
    const r = fight(['test-bleed'], IDLE, { aHealth: 70, aMax: 70, content: TEST });
    expect(hitsOn(r, 'b', 0)).toEqual([10]);
    // Test Scab at 60/70: lose 3, then Block equal to 13 missing.
    const s = fight(['test-scab'], IDLE, { aHealth: 60, aMax: 70, content: TEST });
    expect(evs(s, 'gainBlock', 'a', 0)[0]!.amount).toBe(13);
  });

  it('does not count the enemy damage landing in the same millisecond, and an Echo reads it afresh', () => {
    // At 0 the enemy's Strike (6) and the player's Hack (at 60/70: 10 missing) land together; Hack
    // read 10 missing. The Echo at 0.8s reads 16 missing.
    const r = fight(['hack', 'echo'], ['strike', 'focus', 'focus'], { aHealth: 60, aMax: 70 });
    expect(hitsOn(r, 'b', 0)).toEqual([hackFor(10)]);
    expect(hitsOn(r, 'a', 0)).toEqual([6]);
    expect(hitsOn(r, 'b', 800)).toEqual([hackFor(16)]);
    expect(plays(r, 'a')[1]!.echo?.cardId).toBe('hack');
  });

  it('a card that kills its own player by a health cost ends the fight like any death (DESIGN.md 2.7)', () => {
    // Bloodletting at 2 health: 0 left at the end of the millisecond, defeated.
    const r = fight(['bloodletting', 'strike'], IDLE, { aHealth: 2, aMax: 70 });
    expect(r.winner).toBe('b');
    expect(r.endMs).toBe(0);
    expect(evs(r, 'defeated', 'a')).toHaveLength(1);
    // Berserk at 3 health against an enemy at 10: both fall at 0; the player has more health left
    // (-1 against 10 - 18 = -8), so the player wins.
    const both = fight(['berserk'], ['focus'], { aHealth: 3, aMax: 70, bHealth: 10, bMax: 10 });
    expect(both.winner).toBe('a');
    expect(evs(both, 'defeated')).toHaveLength(2);
  });

  it('both sides can use them in the same millisecond, each reading its own health', () => {
    const r = simulateBattle({
      seed: 1,
      a: { deck: ['hack', 'cleave'], health: 50, maxHealth: 70 },
      b: { deck: ['hack', 'cleave'], health: 30, maxHealth: 70 },
    });
    // Hack: a misses 20, b misses 40; neither counts the other's hit.
    expect(hitsOn(r, 'b', 0)).toEqual([hackFor(20)]);
    expect(hitsOn(r, 'a', 0)).toEqual([hackFor(40)]);
    // At 0.8s: a is at 50 less b's Hack, above half (not Bloodied); b at 30 less a's Hack (Bloodied).
    expect(50 - hackFor(40)).toBeGreaterThan(35);
    expect(plays(r, 'a')[1]!.conditionMet).toBe(false);
    expect(plays(r, 'b')[1]!.conditionMet).toBe(true);
  });
});

describe('Primed from an Attack waits for the next Attack (Pincer, DESIGN.md 2.6)', () => {
  it('Pincer as a Closer does not double itself; the next pass opens Primed', () => {
    const r = fight(['strike', 'pincer'], IDLE);
    // Strike 6, Pincer 6 (not doubled), then after the reload Strike doubled to 12.
    expect(hitsOn(r, 'b').slice(0, 3)).toEqual([6, 6, 12]);
    // A Primed Pincer doubles and, as a Closer, Primes again for the next Attack.
    const p = fight(['prime', 'pincer'], IDLE);
    expect(hitsOn(p, 'b').slice(0, 2)).toEqual([12, 12]);
    // Its events say so: the old Primed is used up, then a fresh one is set, both as Pincer's own.
    const pin = plays(p, 'a')[1]!;
    const primed = evs(p, 'primed', 'a').filter((e) => e.t === pin.startMs);
    expect(primed.map((e) => [e.primed, e.cardId])).toEqual([[false, 'pincer'], [true, 'pincer']]);
  });
});

describe('missing health stays within 0..maximum (DESIGN.md 3.4)', () => {
  it('reads the whole maximum, no more, once health is below 0', () => {
    // Nothing dies in a forecast: two Berserks take a player at 1 of 70 to -7, and Hack then reads
    // 70 missing, not 77; the arrange screen says plainly the player would be defeated first.
    const f = forecastPass(['berserk', 'berserk', 'hack'], { health: 1, maxHealth: 70 });
    const lose = (defaultContent.cardById.get('berserk')!.effect[0] as { op: 'loseHealth'; amount: number }).amount;
    expect(1 - 2 * lose).toBeLessThan(0);
    expect(f.cards.map((c) => c.healthBefore)).toEqual([1, 1 - lose, 1 - 2 * lose]);
    expect(f.cards[2]!.effects[0]!.source).toEqual({ ref: 'missingHealth', read: 70, adds: Math.floor(70 / HACK_PER) });
    // In a fight the same deck is cut short by the defeat: the missing health read never exceeds the maximum.
    const r = simulateBattle({ seed: 1, a: { deck: ['test-bleed', 'test-bleed'], health: 15, maxHealth: 20 }, b: { deck: ['guard'], health: 500, maxHealth: 500 } }, TEST);
    expect(r.winner).toBe('b');
    expect(hitsOn(r, 'b')).toEqual([15, 20]);
  });

  it('without the player’s health, the forecast gives no health before a card', () => {
    expect(forecastPass(['berserk', 'hack']).cards.every((c) => c.healthBefore === undefined)).toBe(true);
  });
});

describe('forecastPass reads the health it is given', () => {
  it('without health, a player at full health: nothing missing, not Bloodied', () => {
    const f = forecastPass(['hack', 'cleave']);
    expect(f.cards[0]!.effects).toEqual([{ op: 'damage', amount: HACK_ADD, hits: 1, source: { ref: 'missingHealth', read: 0, adds: 0 } }]);
    expect(f.cards[1]!.conditionMet).toBe(false);
  });

  it('with the player’s health now: Bloodied and missing health read what a fight would', () => {
    const f = forecastPass(['hack', 'cleave', 'bloodletting', 'hack'], { health: 31, maxHealth: 70 });
    expect(f.cards[0]!.effects[0]).toEqual({ op: 'damage', amount: hackFor(39), hits: 1, source: { ref: 'missingHealth', read: 39, adds: hackFor(39) - HACK_ADD } });
    expect(f.cards[1]!.conditionMet).toBe(true);
    // Bloodletting's 2 health is counted by the Hack after it.
    expect(f.cards[3]!.effects[0]!.source).toEqual({ ref: 'missingHealth', read: 41, adds: hackFor(41) - HACK_ADD });
  });

  it('a heal shows its full amount at full health, and a player who would die still sees every card', () => {
    const f = forecastPass(['lick-wounds', 'berserk', 'berserk', 'hack'], { health: 5, maxHealth: 70 });
    expect(f.cards).toHaveLength(4);
    // Lick Wounds' Bloodied heal, shown whole although the player is near death.
    const heal = defaultContent.cardById.get('lick-wounds')!.conditional!.effect[0] as { op: 'heal'; amount: number };
    expect(f.cards[0]!.effects).toEqual([{ op: 'heal', amount: heal.amount, source: null }]);
    // Two Berserks' losses take the player below 0 (no one dies in a forecast): Hack reads all of it.
    const lose = (defaultContent.cardById.get('berserk')!.effect[0] as { op: 'loseHealth'; amount: number }).amount;
    const read = 70 - (5 + heal.amount - 2 * lose);
    const per = ((defaultContent.cardById.get('hack')!.effect[0] as { amount: { div: number } }).amount).div;
    expect(f.cards[3]!.effects[0]!.source).toEqual({ ref: 'missingHealth', read, adds: Math.floor(read / per) });
    expect(forecastPass(['second-wind'], { health: 60, maxHealth: 60 }).cards[0]!.effects).toEqual([{ op: 'heal', amount: 4, source: null }]);
  });

  it('refuses health without a maximum, or outside 1..maximum', () => {
    expect(() => forecastPass(['hack'], { health: 30 })).toThrow(/go together/);
    expect(() => forecastPass(['hack'], { health: 0, maxHealth: 70 })).toThrow(/extras.health/);
    expect(() => forecastPass(['hack'], { health: 71, maxHealth: 70 })).toThrow(/extras.health/);
  });
});
