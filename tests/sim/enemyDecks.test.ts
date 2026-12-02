// Every enemy deck visibly executes its plan: nothing fizzles on the first pass, no card fizzles
// on every pass, and every Link, Opener and Closer card sits where its condition is met.
//
// forecastPass takes a deck only (no starting bonus), so the first-pass check runs without the
// bonus; a bonus only adds Block, Might, Thorns or energy, so a deck that passes without it passes
// with it too. The every-pass checks simulate the enemy, with its bonus, against an opponent that
// only plays Focus (it never attacks, poisons, drains or removes Block), for three passes.
import { describe, expect, it } from 'vitest';
import {
  defaultContent,
  enemyCombatant,
  forecastPass,
  instanceKey,
  loadContent,
  resolveCard,
  simulateBattle,
  type EnemyDef,
} from '../../src/sim';
import { hitsOn } from './helpers';

const POSITIONAL = new Set(['link', 'opener', 'closer']);
const PASSES = 3;

describe('enemy decks (content)', () => {
  for (const enemy of defaultContent.enemies) {
    describe(enemy.name, () => {
      it('first pass (forecastPass): no fizzles, and every Link, Opener and Closer triggers', () => {
        const f = forecastPass(enemy.deck);
        for (const c of f.cards) {
          expect(c.fizzles, `${c.cardId} in slot ${c.slot} fizzles`).toBe(false);
          const kind = resolveCard(enemy.deck[c.slot]!).conditional?.condition.kind;
          if (kind && POSITIONAL.has(kind)) expect(c.conditionMet, `${c.cardId} (${kind}) in slot ${c.slot}`).toBe(true);
        }
      });

      it(`with its starting bonus, over ${PASSES} passes: Link, Opener and Closer always trigger, and no card fizzles every pass`, () => {
        const r = simulateBattle({
          seed: 1,
          a: { deck: ['focus'], health: 9999, maxHealth: 9999 },
          b: { deck: enemy.deck, health: 9999, maxHealth: 9999, ...(enemy.bonus ? { bonus: enemy.bonus } : {}) },
        });
        const plays = r.schedule.b.plays.filter((p) => p.pass <= PASSES);
        expect(Math.max(...plays.map((p) => p.pass))).toBe(PASSES);
        enemy.deck.forEach((entry, slot) => {
          const cardId = instanceKey(entry);
          const mine = plays.filter((p) => p.slot === slot);
          expect(mine.every((p) => p.fizzled), `${cardId} in slot ${slot} fizzles every pass`).toBe(false);
          const kind = resolveCard(entry).conditional?.condition.kind;
          if (kind && POSITIONAL.has(kind)) {
            for (const p of mine) expect(p.conditionMet, `${cardId} (${kind}) in slot ${slot}, pass ${p.pass}`).toBe(true);
          }
        });
      });
    });
  }
});

// DESIGN.md 5.1: from Part B an enemy's deck may contain upgraded cards (card instances).
describe('enemy decks with card instances', () => {
  const raw = () => JSON.parse(JSON.stringify({ ...defaultContent, cardById: undefined, characterById: undefined, enemyById: undefined }));
  const withDeck = (deck: unknown): EnemyDef => {
    const r = raw();
    r.enemies[0].deck = deck;
    return loadContent(r).enemies[0]!;
  };

  it('content accepts plain ids and instances side by side', () => {
    const e = withDeck(['jab', { cardId: 'strike', upgraded: true }, { cardId: 'guard' }]);
    expect(e.deck).toEqual(['jab', { cardId: 'strike', upgraded: true }, { cardId: 'guard' }]);
  });

  it('content rejects a malformed instance', () => {
    expect(() => withDeck([{ cardId: 'nope', upgraded: true }])).toThrow(/unknown card id "nope"/);
    expect(() => withDeck([{ upgraded: true }])).toThrow(/cardId: required/);
    expect(() => withDeck([{ cardId: 'jab', upgraded: 'yes' }])).toThrow(/upgraded: must be true or false/);
    expect(() => withDeck([{ cardId: 'jab', durationDeltaMs: 50 }])).toThrow(/durationDeltaMs/);
    expect(() => withDeck([{ cardId: 'jab', shiny: true }])).toThrow(/shiny/);
    expect(() => withDeck([7])).toThrow(/expected a card id/);
  });

  it('enemyCombatant copies instances, and the fight plays the upgraded card', () => {
    const e = withDeck([{ cardId: 'strike', upgraded: true }]);
    const b = enemyCombatant(e);
    expect(b.deck).toEqual([{ cardId: 'strike', upgraded: true }]);
    expect(b.deck[0]).not.toBe(e.deck[0]);
    const r = simulateBattle({ seed: 1, a: { deck: ['focus'], health: 99, maxHealth: 99 }, b });
    expect(hitsOn(r, 'a', 0)).toEqual([8]); // Strike+ deals 8
    expect(r.schedule.b.plays[0]!.instance).toEqual({ cardId: 'strike', upgraded: true });
  });
});
