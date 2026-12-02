// Pure: the rows of a "choose a card from your deck" list (rest-site upgrade, shop removal, an
// event's card choice). Which cards can be picked, and every before/after card, come from the run
// module (upgradeableSlots / upgradePreview, shopView, pendingCardChoice); this only lays them out
// and words them.

import { describeFilter, upgradePreview, type CardChoiceView, type CardOp, type ShopView } from '../run';
import { isUpgraded, type Content, type DeckEntry, type ResolvedCard } from '../sim';
import { cardView, durationDeltaWords, type CardView } from './cardView';
import { formatSeconds } from './format';

export interface PickRow {
  slot: number;
  card: CardView;
  /** Whether this card can be picked now. */
  eligible: boolean;
  /** Why not (null when eligible). */
  reason: string | null;
  /** The card after the change (an upgrade or a duration change), or null. */
  after: CardView | null;
}

/** A resolved card from the run module as a CardView (its marks measured the same way). */
const asView = (c: ResolvedCard, content: Content): CardView => cardView(c.entry, content);

/** Rest site: every card, the upgradeable ones with their upgraded version. */
export function upgradeRows(deck: readonly DeckEntry[], upgradeable: readonly number[], content: Content): PickRow[] {
  return deck.map((entry, slot) => {
    const card = cardView(entry, content);
    if (!upgradeable.includes(slot)) return { slot, card, eligible: false, reason: 'Already upgraded', after: null };
    return { slot, card, eligible: true, reason: null, after: asView(upgradePreview(entry, content).after, content) };
  });
}

/** Shop: every card can be removed when removal can be bought; otherwise none (with the shop's reason). */
export function removalRows(deck: readonly DeckEntry[], removal: ShopView['removal'], content: Content): PickRow[] {
  return deck.map((entry, slot) => ({
    slot,
    card: cardView(entry, content),
    eligible: removal.canBuy,
    reason: removal.canBuy ? null : removal.reason,
    after: null,
  }));
}

/**
 * An event's card choice: every card in the deck, the eligible ones (pendingCardChoice) with the
 * card after the change when there is one; `chosen` are slots this effect already took.
 */
export function eventPickRows(
  deck: readonly DeckEntry[],
  choice: CardChoiceView,
  chosen: readonly number[],
  content: Content,
): PickRow[] {
  const previews = new Map(choice.previews.map((p) => [p.slot, p]));
  return deck.map((entry, slot) => {
    const card = cardView(entry, content);
    const p = previews.get(slot);
    if (p) return { slot, card, eligible: true, reason: null, after: p.after ? asView(p.after, content) : null };
    return { slot, card, eligible: false, reason: ineligibleReason(choice, entry, slot, deck.length, chosen), after: null };
  });
}

function ineligibleReason(choice: CardChoiceView, entry: DeckEntry, slot: number, deckSize: number, chosen: readonly number[]): string {
  if (chosen.includes(slot)) return 'Already chosen';
  if (choice.op === 'removeCard' && deckSize <= 1) return 'Your deck can never be empty';
  if (choice.op === 'upgradeCard' && isUpgraded(entry)) return 'Already upgraded';
  if (choice.filter) return `Only ${describeFilter(choice.filter)} can be chosen`;
  return 'Cannot be chosen here';
}

export interface PickWords {
  /** The heading: "Choose a card to upgrade". */
  title: string;
  /** One sentence on what happens to the chosen card. */
  hint: string;
  /** The action button for a chosen card. */
  action: (card: CardView, after: CardView | null) => string;
  /** Whether the pick asks for a confirmation first (it loses a card). */
  confirms: boolean;
}

/** The words for an event's card op (the change in ms for a duration change). */
export function pickWords(op: CardOp, amountMs: number | null): PickWords {
  switch (op) {
    case 'removeCard':
      return {
        title: 'Choose a card to remove',
        hint: 'The card leaves your deck for the rest of the run.',
        action: (c) => `Remove ${c.name}`,
        confirms: true,
      };
    case 'upgradeCard':
      return {
        title: 'Choose a card to upgrade',
        hint: 'The card keeps its place in your order and is upgraded for the rest of the run.',
        action: (_c, a) => `Upgrade to ${a?.name ?? 'its upgrade'}`,
        confirms: false,
      };
    case 'duplicateCard':
      return {
        title: 'Choose a card to copy',
        hint: 'The copy, with any upgrade or duration change, goes right after the card.',
        action: (c) => `Copy ${c.name}`,
        confirms: false,
      };
    case 'transformCard':
      return {
        title: 'Choose a card to transform',
        hint: 'The card is replaced, in the same place, by a random different card. Any upgrade or duration change is lost.',
        action: (c) => `Transform ${c.name}`,
        confirms: true,
      };
    case 'changeDuration': {
      const words = durationDeltaWords(amountMs ?? 0) || 'changed';
      return {
        title: `Choose a card to make ${words}`,
        hint: `For the rest of the run the card plays ${words}, and its width in your deck row follows its new duration.`,
        action: (c, a) => (a ? `Make ${c.name} ${formatSeconds(a.durationMs)}` : `Change ${c.name}`),
        confirms: false,
      };
    }
  }
}
