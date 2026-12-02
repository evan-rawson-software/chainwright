// Shops (DESIGN.md 5.2): five cards with prices, card removal once per visit at a rising price.

import { defaultContent, resolveCard, type Content, type ResolvedCard } from '../sim';
import { RunError } from './errors';
import type { RunState } from './types';

/** What card removal costs now: rules.run.shop.removalPrice, plus removalPriceStep for each bought this run. */
export function removalPrice(state: RunState, content: Content = defaultContent): number {
  const s = content.rules.run.shop;
  return s.removalPrice + s.removalPriceStep * state.removalsBought;
}

export interface ShopItemView {
  index: number;
  cardId: string;
  card: ResolvedCard;
  price: number;
  bought: boolean;
  /** Whether buyCard would succeed now. */
  canBuy: boolean;
  /** Why not, in plain words (null when it can be bought). */
  reason: string | null;
}

export interface ShopView {
  nodeId: string;
  gold: number;
  items: ShopItemView[];
  removal: {
    price: number;
    /** Bought already on this visit. */
    bought: boolean;
    canBuy: boolean;
    reason: string | null;
  };
}

/** Everything the shop screen shows: stock, prices, gold, what is affordable and why not. null outside a shop. */
export function shopView(state: RunState, content: Content = defaultContent): ShopView | null {
  const shop = state.phase === 'shop' ? state.shop : null;
  if (!shop) return null;
  const items = shop.items.map((it, index) => {
    const reason = it.bought ? 'Already bought' : state.gold < it.price ? `Needs ${it.price} gold (you have ${state.gold})` : null;
    return { index, cardId: it.cardId, card: resolveCard(it.cardId, content), price: it.price, bought: it.bought, canBuy: reason === null, reason };
  });
  const price = removalPrice(state, content);
  const reason = shop.removalBought
    ? 'Already bought on this visit'
    : state.deck.length <= 1
      ? 'Your deck has only one card, and a deck can never be empty'
      : state.gold < price
        ? `Needs ${price} gold (you have ${state.gold})`
        : null;
  return { nodeId: shop.nodeId, gold: state.gold, items, removal: { price, bought: shop.removalBought, canBuy: reason === null, reason } };
}

function needShop(state: RunState, action: string): NonNullable<RunState['shop']> {
  if (state.phase !== 'shop' || !state.shop) throw new RunError(action, `only allowed in the "shop" phase (the run is in "${state.phase}")`);
  return state.shop;
}

/** buyCard: pay for a stocked card; it goes to the end of the deck. */
export function buyCard(state: RunState, index: unknown, content: Content): RunState {
  const shop = needShop(state, 'buyCard');
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= shop.items.length) {
    throw new RunError('buyCard', `index must be an integer in 0..${shop.items.length - 1}`);
  }
  const view = shopView(state, content)!.items[index]!;
  if (!view.canBuy) throw new RunError('buyCard', `cannot buy ${view.card.name} (${view.reason})`);
  const items = shop.items.map((it, i) => (i === index ? { ...it, bought: true } : it));
  return { ...state, gold: state.gold - view.price, deck: [...state.deck, view.cardId], shop: { ...shop, items } };
}

/** buyRemoval: pay to remove the card at a deck slot (once per visit; never the last card). */
export function buyRemoval(state: RunState, index: unknown, content: Content): RunState {
  const shop = needShop(state, 'buyRemoval');
  const removal = shopView(state, content)!.removal;
  if (!removal.canBuy) throw new RunError('buyRemoval', `card removal is not available (${removal.reason})`);
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= state.deck.length) {
    throw new RunError('buyRemoval', `index must be an integer in 0..${state.deck.length - 1}`);
  }
  return {
    ...state,
    gold: state.gold - removal.price,
    deck: state.deck.filter((_, i) => i !== index),
    removalsBought: state.removalsBought + 1,
    shop: { ...shop, removalBought: true },
  };
}

/** leaveShop: back to the map. */
export function leaveShop(state: RunState): RunState {
  needShop(state, 'leaveShop');
  return { ...state, shop: null, phase: 'map' };
}
