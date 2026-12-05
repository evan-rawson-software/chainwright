// DESIGN.md section 5: the draft, and the seeded generator.
import { describe, expect, it } from 'vitest';
import {
  createRng,
  defaultContent,
  draftOffers,
  generateOffer,
  getCard,
  nextInt,
  nextU32,
  pickEnemy,
  pickWeighted,
  shuffled,
  type CharacterId,
} from '../../src/sim';

describe('seeded generator', () => {
  it('produces a pinned sequence (reference values for other implementations)', () => {
    const rng = createRng(1);
    const seq = [nextU32(rng), nextU32(rng), nextU32(rng), nextU32(rng)];
    expect(seq).toMatchInlineSnapshot(`
      [
        2845460134,
        91287130,
        2523371278,
        2786282863,
      ]
    `);
    expect(createRng(1, 1)).not.toEqual(createRng(1, 0));
  });

  it('is deterministic and its state is plain data', () => {
    const a = createRng(123);
    const b = { ...a };
    expect([nextU32(a), nextU32(a)]).toEqual([nextU32(b), nextU32(b)]);
  });

  it('nextInt stays in range and is roughly uniform', () => {
    const rng = createRng(7);
    const counts = [0, 0, 0, 0, 0];
    for (let i = 0; i < 50_000; i++) counts[nextInt(rng, 5)]!++;
    for (const c of counts) expect(c).toBeGreaterThan(9_500), expect(c).toBeLessThan(10_500);
  });

  it('pickWeighted follows integer weights; shuffled keeps every element', () => {
    const rng = createRng(9);
    let hits = 0;
    for (let i = 0; i < 20_000; i++) if (pickWeighted(rng, [1, 3]) === 1) hits++;
    expect(hits / 20_000).toBeCloseTo(0.75, 1);
    const s = shuffled(rng, [1, 2, 3, 4, 5, 6]);
    expect([...s].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('draft offers', () => {
  const chars: CharacterId[] = ['kessa', 'orrin', 'nettle', 'vex', 'brakka', 'odalys'];

  it('six offers of three distinct cards from the character and neutral pools', () => {
    for (const ch of chars) {
      for (let seed = 0; seed < 200; seed++) {
        const offers = draftOffers(seed, ch);
        expect(offers).toHaveLength(6);
        for (const offer of offers) {
          expect(offer).toHaveLength(3);
          expect(new Set(offer).size).toBe(3);
          for (const id of offer) expect([ch, 'neutral']).toContain(getCard(id).owner);
        }
      }
    }
  });

  it('is deterministic from the seed, and different seeds differ', () => {
    expect(draftOffers(42, 'kessa')).toEqual(draftOffers(42, 'kessa'));
    expect(draftOffers(42, 'kessa')).not.toEqual(draftOffers(43, 'kessa'));
  });

  it('roughly 60/40 character/neutral and 60/30/10 common/uncommon/rare', () => {
    for (const ch of chars) {
      const rng = createRng(2024);
      let total = 0;
      let character = 0;
      const rarity = { common: 0, uncommon: 0, rare: 0 };
      for (let i = 0; i < 6000; i++) {
        for (const id of generateOffer(rng, ch)) {
          const c = getCard(id);
          total++;
          if (c.owner === ch) character++;
          rarity[c.rarity]++;
        }
      }
      // Re-rolling duplicates within an offer skews these slightly toward the larger buckets.
      expect(character / total, ch).toBeGreaterThan(0.55);
      expect(character / total).toBeLessThan(0.63);
      expect(rarity.common / total).toBeGreaterThan(0.56);
      expect(rarity.common / total).toBeLessThan(0.64);
      expect(rarity.uncommon / total).toBeGreaterThan(0.27);
      expect(rarity.uncommon / total).toBeLessThan(0.33);
      expect(rarity.rare / total).toBeGreaterThan(0.08);
      expect(rarity.rare / total).toBeLessThan(0.12);
    }
  });

  it('every card of the pool eventually appears', () => {
    for (const ch of chars) {
      const seen = new Set<string>();
      for (let seed = 0; seed < 300; seed++) for (const o of draftOffers(seed, ch)) o.forEach((id) => seen.add(id));
      expect(seen.size, ch).toBe(60); // the character's 24 cards and the 36 neutral cards
    }
  });

  it('respects a custom number of picks', () => {
    expect(draftOffers(5, 'kessa', 1)).toEqual(draftOffers(5, 'kessa').slice(0, 1));
  });
});

describe('pickEnemy', () => {
  it('is deterministic and reaches every normal enemy, never an elite or boss', () => {
    expect(pickEnemy(77)).toBe(pickEnemy(77));
    const seen = new Set<string>();
    for (let s = 0; s < 400; s++) seen.add(pickEnemy(s).id);
    expect([...seen].sort()).toEqual(defaultContent.enemies.filter((e) => e.kind === 'normal').map((e) => e.id).sort());
  });
});
