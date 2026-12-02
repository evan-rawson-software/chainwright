// Pure: the words on the shop's price tags and buttons. Prices, availability and reasons come from
// the run module's shopView; this only chooses how to say them.

import type { ShopItemView, ShopView } from '../run';

export type TagTone = 'done' | 'off';

export interface ItemStatus {
  /** The buy button's text ("Buy for 70 gold", "Bought", "Not enough gold"). */
  button: string;
  /** A short tag beside the price ("Bought", "Too dear"), or null when it can be bought. */
  tag: string | null;
  tone: TagTone;
  /** The run's reason when it cannot be bought now (never for a bought card: the tag says it). */
  reason: string | null;
}

/** A card for sale. */
export function shopItemStatus(it: Pick<ShopItemView, 'price' | 'bought' | 'canBuy' | 'reason'>): ItemStatus {
  if (it.bought) return { button: 'Bought', tag: 'Bought', tone: 'done', reason: null };
  if (!it.canBuy) return { button: 'Not enough gold', tag: 'Unavailable', tone: 'off', reason: it.reason };
  return { button: `Buy for ${it.price} gold`, tag: null, tone: 'off', reason: null };
}

/** A once-per-visit service: card removal or a card upgrade. */
export function serviceStatus(r: Pick<ShopView['removal'], 'bought' | 'canBuy' | 'reason'>): Omit<ItemStatus, 'button'> {
  if (r.bought) return { tag: 'Bought this visit', tone: 'done', reason: r.reason };
  if (!r.canBuy) return { tag: 'Unavailable', tone: 'off', reason: r.reason };
  return { tag: null, tone: 'off', reason: null };
}

/** Card removal. */
export const removalStatus = (r: ShopView['removal']): Omit<ItemStatus, 'button'> => serviceStatus(r);

/** A card upgrade (Part B). */
export const upgradeStatus = (u: ShopView['upgrade']): Omit<ItemStatus, 'button'> => serviceStatus(u);

/** The shop's line under the gold: what can be bought, and how often. */
export function shopRulesLine(v: Pick<ShopView, 'upgrade'>): string {
  return (
    'Each card can be bought once, and a bought card goes at the end of your deck. Card removal can be bought once per visit, ' +
    `and its price rises each time you buy it. One card upgrade can be bought per visit, for ${v.upgrade.price} gold.`
  );
}
