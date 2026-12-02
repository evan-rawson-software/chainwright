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

/** Card removal. */
export function removalStatus(r: ShopView['removal']): Omit<ItemStatus, 'button'> {
  if (r.bought) return { tag: 'Bought this visit', tone: 'done', reason: r.reason };
  if (!r.canBuy) return { tag: 'Unavailable', tone: 'off', reason: r.reason };
  return { tag: null, tone: 'off', reason: null };
}
