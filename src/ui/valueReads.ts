// Pure: the words for what a card's amounts read when it plays (DESIGN.md 3.4: "for each Reload",
// "for each card before this one", "the next card's cost", "your Thorns", "the health you are
// missing"). The readings are facts of the fight (the pass, the deck position, the next card, the
// Thorns and health the simulation recorded); nothing here computes an amount, which the
// simulation's events already carry.

import { resolveCard, type CardDef, type Content, type DeckEntry, type Op, type ValueRef } from '../sim';

/** The value sources that depend on the deck or the fight rather than the card alone. */
export const READ_REFS: readonly ValueRef[] = ['reloads', 'cardsBefore', 'nextCost', 'thorns', 'missingHealth'];

/** Which of the value sources these ops read, in READ_REFS order. */
export function readRefsOfOps(ops: readonly Op[]): ValueRef[] {
  const found = new Set<ValueRef>();
  for (const op of ops) {
    const amount = 'amount' in op ? op.amount : undefined;
    if (amount !== undefined && typeof amount !== 'number') found.add(amount.ref);
  }
  return READ_REFS.filter((r) => found.has(r));
}

/** Which of the value sources a card can read (its effect and its conditional line). */
export function readRefsOfCard(card: CardDef): ValueRef[] {
  return readRefsOfOps([...card.effect, ...(card.conditional?.effect ?? [])]);
}

export interface ReadFacts {
  /** 1-based pass: the deck has reloaded pass - 1 times. */
  pass: number;
  /** The position of the card being played (an Echo's own position). */
  slot: number;
  /** The deck it was played from (the next card is deck[slot + 1]). */
  deck: readonly DeckEntry[];
  /** The player's Thorns as the card resolved (null when not known). */
  thorns: number | null;
  /** The health the player was missing as the card's amounts were worked out (null when not known). */
  missingHealth?: number | null;
  content?: Content;
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "2 Reloads", "no Reloads yet". */
export function reloadsWords(reloads: number): string {
  return reloads <= 0 ? 'no Reloads yet' : count(reloads, 'Reload', 'Reloads');
}

/** "3 cards before it", "no cards before it". */
export function cardsBeforeWords(n: number): string {
  return n <= 0 ? 'no cards before it' : `${count(n, 'card', 'cards')} before it`;
}

/** "next card costs 2", "next card costs All (counts as 0)", "no next card (counts as 0)". */
export function nextCostWords(deck: readonly DeckEntry[], slot: number, content?: Content): string {
  const next = deck[slot + 1];
  if (next === undefined) return 'no next card (counts as 0)';
  const cost = resolveCard(next, content).cost;
  return cost === 'all' ? 'next card costs All (counts as 0)' : `next card costs ${cost}`;
}

/** "4 Thorns", "no Thorns". */
export function thornsWords(thorns: number): string {
  return thorns <= 0 ? 'no Thorns' : `${thorns} Thorns`;
}

/** "12 health missing", "no health missing". */
export function missingHealthWords(missing: number): string {
  return missing <= 0 ? 'no health missing' : `${missing} health missing`;
}

/** What each read value source was, in words, in the order of `refs`. */
export function readWords(refs: readonly ValueRef[], facts: ReadFacts): string[] {
  const out: string[] = [];
  for (const ref of refs) {
    switch (ref) {
      case 'reloads':
        out.push(reloadsWords(facts.pass - 1));
        break;
      case 'cardsBefore':
        out.push(cardsBeforeWords(facts.slot));
        break;
      case 'nextCost':
        out.push(nextCostWords(facts.deck, facts.slot, facts.content));
        break;
      case 'thorns':
        if (facts.thorns !== null) out.push(thornsWords(facts.thorns));
        break;
      case 'missingHealth':
        if (facts.missingHealth !== undefined && facts.missingHealth !== null) out.push(missingHealthWords(facts.missingHealth));
        break;
      default:
        break;
    }
  }
  return out;
}
