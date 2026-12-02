// The words for what a card's amounts read (DESIGN.md 3.4): counts and the next card, never amounts.
import { describe, expect, it } from 'vitest';
import { getCard, resolveCard } from '../../src/sim';
import { cardsBeforeWords, nextCostWords, readRefsOfCard, readRefsOfOps, readWords, reloadsWords, thornsWords } from '../../src/ui/valueReads';

describe('valueReads', () => {
  it('finds the four value sources a card reads, in a fixed order, and ignores the others', () => {
    expect(readRefsOfCard(getCard('long-siege'))).toEqual(['reloads']);
    expect(readRefsOfCard(getCard('tempo-cut'))).toEqual(['cardsBefore']);
    expect(readRefsOfCard(getCard('coiled-stance'))).toEqual(['nextCost']);
    expect(readRefsOfCard(getCard('barbed-retort'))).toEqual(['thorns']);
    expect(readRefsOfCard(getCard('strike'))).toEqual([]);
    // Chain, Block, Poison and energy spent are not among them (the card text says those).
    expect(readRefsOfOps([{ op: 'damage', amount: { ref: 'block' } }, { op: 'block', amount: { ref: 'reloads', mul: 2 } }])).toEqual(['reloads']);
    // An upgraded card reads the same source with its own numbers.
    expect(readRefsOfCard(resolveCard({ cardId: 'hold-ground', upgraded: true }))).toEqual(['reloads']);
  });
  it('words each reading', () => {
    expect([reloadsWords(0), reloadsWords(1), reloadsWords(4)]).toEqual(['no Reloads yet', '1 Reload', '4 Reloads']);
    expect([cardsBeforeWords(0), cardsBeforeWords(1), cardsBeforeWords(7)]).toEqual(['no cards before it', '1 card before it', '7 cards before it']);
    expect(nextCostWords(['wind-up', 'avalanche'], 0)).toBe('next card costs 3');
    expect(nextCostWords(['wind-up', { cardId: 'battle-trance', upgraded: true }], 0)).toBe('next card costs 1');
    expect(nextCostWords(['wind-up', 'overload'], 0)).toBe('next card costs All (counts as 0)');
    expect(nextCostWords(['wind-up'], 0)).toBe('no next card (counts as 0)');
    expect([thornsWords(0), thornsWords(5)]).toEqual(['no Thorns', '5 Thorns']);
  });
  it('readWords follows the refs given, leaving out Thorns when they are not known', () => {
    const facts = { pass: 3, slot: 2, deck: ['jab', 'jab', 'tempo-cut', 'avalanche'], thorns: null };
    expect(readWords(['reloads', 'cardsBefore', 'nextCost', 'thorns'], facts)).toEqual(['2 Reloads', '2 cards before it', 'next card costs 3']);
    expect(readWords(['thorns'], { ...facts, thorns: 3 })).toEqual(['3 Thorns']);
    expect(readWords([], facts)).toEqual([]);
  });
});
