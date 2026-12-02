// DESIGN.md 2.9 (starting bonuses) and 2.3 (cost "all" with a stated limit).
import { describe, expect, it } from 'vitest';
import {
  defaultContent,
  enemyCombatant,
  getCard,
  getEnemy,
  loadContent,
  simulateBattle,
  stateAt,
  type BattleInput,
  type StartingBonus,
} from '../../src/sim';
import { after, evs, fight, hitsOn, IDLE, plays } from './helpers';

const battle = (a: string[], b: string[], aBonus?: StartingBonus, bBonus?: StartingBonus, content = defaultContent) => {
  const input: BattleInput = {
    seed: 1,
    a: { deck: a, health: 60, maxHealth: 60, ...(aBonus ? { bonus: aBonus } : {}) },
    b: { deck: b, health: 60, maxHealth: 60, ...(bBonus ? { bonus: bBonus } : {}) },
  };
  return simulateBattle(input, content);
};

describe('2.9 starting bonuses', () => {
  it('absent or empty means none: the result is identical to a fight without bonuses', () => {
    const plain = fight(['strike', 'guard'], ['jab']);
    const empty = battle(['strike', 'guard'], ['jab'], {}, undefined);
    expect(empty.events).toEqual(plain.events);
    expect(empty.initial).toEqual(plain.initial);
    expect(empty.winner).toBe(plain.winner);
    expect(plain.input.a).not.toHaveProperty('bonus');
  });

  it('Block, Might, Thorns and energy are in the initial snapshot and in stateAt at time 0', () => {
    const r = battle(IDLE, IDLE, undefined, { block: 10, might: 3, thorns: 2, energy: 4 });
    const start = defaultContent.rules.startingEnergy;
    expect(r.initial.b).toMatchObject({ block: 10, might: 3, thorns: 2, energy: start + 4000 });
    expect(r.initial.a).toMatchObject({ block: 0, might: 0, thorns: 0, energy: start });
    const v = stateAt(r, 0);
    expect(v.b).toMatchObject({ block: 10, might: 3, thorns: 2 });
    // At t=0 b plays Focus (cost 0, +1 energy).
    expect(after(r, 'b', 0).energy).toBe(start + 5000);
    expect(r.input.b.bonus).toEqual({ block: 10, might: 3, thorns: 2, energy: 4 });
  });

  it('starting Block absorbs damage and decays at the pulse like any Block', () => {
    const r = battle(['strike'], IDLE, undefined, { block: 10 });
    expect(evs(r, 'hit', 'b', 0)[0]).toMatchObject({ amount: 6, blocked: 6, healthDamage: 0 });
    expect(after(r, 'b', 0).block).toBe(4);
    expect(evs(r, 'blockDecay', 'b', 1000)[0]!.amount).toBe(2);
  });

  it('starting Might adds to every hit and starting Thorns hurt the attacker', () => {
    const r = battle(['twin-strike'], ['strike'], { thorns: 2 }, { might: 3 });
    expect(hitsOn(r, 'a', 0)).toEqual([9]);
    // a hits twice into b's Thorns (none): no thorns; b hits a once into a's 2 Thorns.
    expect(evs(r, 'thorns', 'b', 0).map((e) => e.amount)).toEqual([2]);
  });

  it('starting energy lets an expensive first card be paid', () => {
    const plain = fight(['avalanche'], IDLE);
    expect(plays(plain, 'a')[0]!.fizzled).toBe(true);
    const r = battle(['avalanche'], IDLE, { energy: 1 });
    expect(plays(r, 'a')[0]!).toMatchObject({ fizzled: false, energyBefore: 3000, energySpent: 3000 });
  });

  it('bonuses are capped like any gain (2.8)', () => {
    const r = battle(IDLE, IDLE, { block: 50_000, energy: 50_000 });
    expect(r.initial.a.block).toBe(defaultContent.rules.statCap);
    expect(r.initial.a.energy).toBe(defaultContent.rules.statCap * 1000);
  });

  it('rejects malformed bonuses', () => {
    expect(() => battle(IDLE, IDLE, { block: -1 })).toThrow(/a.bonus.block/);
    expect(() => battle(IDLE, IDLE, { might: 1.5 })).toThrow(/a.bonus.might/);
    expect(() => battle(IDLE, IDLE, { shield: 1 } as StartingBonus)).toThrow(/unknown field "shield"/);
  });

  it('enemyCombatant carries an enemy’s bonus into the battle', () => {
    const matron = getEnemy('iron-matron');
    const c = enemyCombatant(matron);
    expect(c).toEqual({ deck: matron.deck, health: matron.health, maxHealth: matron.health, bonus: matron.bonus });
    const r = simulateBattle({ seed: 3, a: { deck: IDLE, health: 60, maxHealth: 60 }, b: c });
    expect(r.initial.b.block).toBe(matron.bonus!.block);
    expect(enemyCombatant(getEnemy('rust-warden'))).not.toHaveProperty('bonus');
  });
});

describe('2.3 cost "all" with a stated limit', () => {
  it('Overload says so and spends at most 6', () => {
    expect(getCard('overload')).toMatchObject({
      cost: 'all',
      spendLimit: 6,
      text: 'Spend all your energy, up to 6. Deal 4 damage for each energy spent.',
    });
    // 2 + 9 bonus = 11 energy at t=0: spends 6, keeps 5, deals 24.
    const r = battle(['overload'], IDLE, { energy: 9 });
    expect(plays(r, 'a')[0]).toMatchObject({ energyBefore: 11000, energySpent: 6000, fizzled: false });
    expect(hitsOn(r, 'b', 0)).toEqual([24]);
    expect(after(r, 'a', 0).energy).toBe(5000);
  });

  it('below the limit it still spends every whole point, keeping the fraction', () => {
    const r = fight(['quick-step', 'overload'], IDLE);
    expect(plays(r, 'a')[1]).toMatchObject({ energyBefore: 2300, energySpent: 2000 });
  });

  it('an Echo of a limited Overload repeats with the energy it actually spent', () => {
    const r = battle(['overload', 'echo'], IDLE, { energy: 10 });
    expect(hitsOn(r, 'b', 0)).toEqual([24]);
    expect(hitsOn(r, 'b', 1000)).toEqual([24]);
  });

  it('a card without a limit spends everything', () => {
    const unlimited = loadContent({
      cards: defaultContent.cards.map((c) => {
        if (c.id !== 'overload') return c;
        const { spendLimit: _drop, ...rest } = c;
        return rest;
      }),
      characters: defaultContent.characters,
      enemies: defaultContent.enemies,
      rules: defaultContent.rules,
    });
    const r = battle(['overload'], IDLE, { energy: 9 }, undefined, unlimited);
    expect(plays(r, 'a')[0]!.energySpent).toBe(11000);
    expect(hitsOn(r, 'b', 0)).toEqual([44]);
  });
});
