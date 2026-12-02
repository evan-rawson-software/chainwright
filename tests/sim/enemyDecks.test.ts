// Every enemy deck visibly executes its plan: nothing fizzles on the first pass, no card fizzles
// on every pass, and every Link, Opener and Closer card sits where its condition is met.
//
// forecastPass takes a deck only (no starting bonus), so the first-pass check runs without the
// bonus; a bonus only adds Block, Might, Thorns or energy, so a deck that passes without it passes
// with it too. The every-pass checks simulate the enemy, with its bonus, against an opponent that
// only plays Focus (it never attacks, poisons, drains or removes Block), for three passes.
import { describe, expect, it } from 'vitest';
import { defaultContent, forecastPass, getCard, simulateBattle } from '../../src/sim';

const POSITIONAL = new Set(['link', 'opener', 'closer']);
const PASSES = 3;

describe('enemy decks (content)', () => {
  for (const enemy of defaultContent.enemies) {
    describe(enemy.name, () => {
      it('first pass (forecastPass): no fizzles, and every Link, Opener and Closer triggers', () => {
        const f = forecastPass(enemy.deck);
        for (const c of f.cards) {
          expect(c.fizzles, `${c.cardId} in slot ${c.slot} fizzles`).toBe(false);
          const kind = getCard(c.cardId).conditional?.condition.kind;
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
        enemy.deck.forEach((cardId, slot) => {
          const mine = plays.filter((p) => p.slot === slot);
          expect(mine.every((p) => p.fizzled), `${cardId} in slot ${slot} fizzles every pass`).toBe(false);
          const kind = getCard(cardId).conditional?.condition.kind;
          if (kind && POSITIONAL.has(kind)) {
            for (const p of mine) expect(p.conditionMet, `${cardId} (${kind}) in slot ${slot}, pass ${p.pass}`).toBe(true);
          }
        });
      });
    });
  }
});
