// Card rendering shared by every screen: full cards, row tiles and the detail panel.

import type { CardDef, Cost } from '../sim';
import { h } from './dom';
import { cardMetaLine, formatCost, formatSeconds, rarityLabel, splitCardText, typeLabel } from './format';
import { tileDensity, type Density } from './layout';

export function costBadge(cost: Cost, size: 'sm' | 'md' | 'lg' = 'sm'): HTMLElement {
  return h('span', {
    class: `cost cost--${size}`,
    text: formatCost(cost),
    attrs: { 'aria-hidden': 'true' },
  });
}

/** The card's text as one paragraph per line (base, then conditional), keyword in bold. */
export function cardText(card: CardDef, cls = 'card-text'): HTMLElement[] {
  return splitCardText(card.text).map((parts) =>
    h('p', { class: cls }, ...parts.map((p) => (p.keyword ? h('strong', { text: p.text }) : p.text))),
  );
}

/** Accessible one-line description of a card. */
export function cardLabel(card: CardDef): string {
  const cost = card.cost === 'all' ? 'cost all energy' : `cost ${card.cost}`;
  return `${card.name}, ${typeLabel(card.type)}, ${cost}, ${formatSeconds(card.durationMs)}. ${card.text}`;
}

const MAX_BAR_MS = 3000;

/** A full-size card (draft offers, card pools). */
export function fullCard(
  card: CardDef,
  opts: { size?: 'large' | 'small'; action?: { label: string; onClick: () => void } } = {},
): HTMLElement {
  const size = opts.size ?? 'large';
  const pct = Math.min(100, (card.durationMs / MAX_BAR_MS) * 100);
  return h(
    'article',
    { class: `fcard fcard--${size} type-${card.type}`, attrs: { 'aria-label': `${card.name}, ${typeLabel(card.type)}` } },
    h(
      'div',
      { class: 'fcard__top' },
      h('span', { class: 'fcard__meta', text: `${typeLabel(card.type)} · ${rarityLabel(card.rarity)}` }),
      h('span', { class: 'visually-hidden', text: card.cost === 'all' ? 'Cost: all energy' : `Cost: ${card.cost} energy` }),
      costBadge(card.cost, size === 'large' ? 'lg' : 'md'),
    ),
    h(size === 'large' ? 'h2' : 'h3', { class: 'fcard__name', text: card.name }),
    h('div', { class: 'fcard__text' }, ...cardText(card)),
    h(
      'div',
      { class: 'fcard__dur' },
      h('div', { class: 'fcard__durrow' }, h('span', { text: 'Duration' }), h('strong', { text: formatSeconds(card.durationMs) })),
      h('div', { class: 'durbar', attrs: { 'aria-hidden': 'true' } }, h('div', { class: 'durbar__fill', style: { width: `${pct}%` } })),
    ),
    opts.action
      ? h('button', {
          class: 'btn btn--take',
          text: opts.action.label,
          attrs: { type: 'button' },
          on: { click: opts.action.onClick },
        })
      : null,
  );
}

export interface Tile {
  el: HTMLButtonElement;
  card: CardDef;
  density: Density;
  setWidth(left: number, width: number): void;
  /** Header label (type name, or e.g. "FIZZLED · NEEDED 3, HAD 2.5"). */
  setHeader(text: string): void;
  /** Small marker line under the name (e.g. "Link off"), or empty. */
  setMarker(text: string, tone?: 'off' | 'on' | ''): void;
  /** Footer flag on the right (e.g. "WILL FIZZLE"), or empty. */
  setFlag(text: string): void;
}

/**
 * A card tile in a deck row. Width follows duration; what is shown depends on the width (density).
 * Tall tiles (arrange screen) also show the card text when there is room.
 */
export function tile(card: CardDef, opts: { tall?: boolean; static?: boolean } = {}): Tile {
  const header = h('span', { class: 'tile__type', text: typeLabel(card.type) });
  const marker = h('span', { class: 'tile__marker' });
  const flag = h('span', { class: 'tile__flag' });
  const name = h('span', { class: 'tile__name', text: card.name });
  // A static tile (e.g. the draft's deck-so-far row) is not interactive: a plain element.
  const el = h(
    (opts.static ? 'div' : 'button') as 'button',
    {
      class: `tile type-${card.type}${opts.tall ? ' tile--tall' : ''}${opts.static ? ' tile--static' : ''}`,
      attrs: opts.static ? { role: 'listitem', 'aria-label': `${card.name}, ${typeLabel(card.type)}` } : { type: 'button' },
    },
    h('span', { class: 'tile__top' }, header, costBadge(card.cost, opts.tall ? 'md' : 'sm')),
    h(
      'span',
      { class: 'tile__body' },
      name,
      opts.tall ? h('span', { class: 'tile__text', text: card.text }) : null,
      marker,
    ),
    h('span', { class: 'tile__foot' }, h('span', { class: 'tile__dur', text: formatSeconds(card.durationMs) }), flag),
  );
  const t: Tile = {
    el,
    card,
    density: 'full',
    setWidth(left, width) {
      el.style.left = `${left}px`;
      el.style.width = `${width}px`;
      const d = tileDensity(width);
      if (d !== t.density || !el.classList.contains(`d-${d}`)) {
        el.classList.remove(`d-${t.density}`);
        el.classList.add(`d-${d}`);
        t.density = d;
      }
    },
    setHeader(text) {
      if (header.textContent !== text) header.textContent = text;
    },
    setMarker(text, tone = '') {
      if (marker.textContent !== text) marker.textContent = text;
      marker.dataset.tone = tone;
      marker.hidden = text === '';
    },
    setFlag(text) {
      if (flag.textContent !== text) flag.textContent = text;
      flag.hidden = text === '';
    },
  };
  t.setMarker('');
  t.setFlag('');
  return t;
}

/** The reload segment at the end of a row. */
export function reloadSegment(reloadMs: number, tall = false): HTMLElement {
  return h(
    'div',
    { class: `reload${tall ? ' reload--tall' : ''}`, attrs: { 'aria-label': `Reload, ${formatSeconds(reloadMs)}` } },
    h('span', { class: 'reload__name', text: 'Reload' }),
    h('span', { class: 'reload__note', text: `${formatSeconds(reloadMs)}, then back to the first card` }),
  );
}

/** Detail panel content for one card. */
export function cardDetail(card: CardDef, headingLevel: 'h2' | 'h3' = 'h3'): HTMLElement {
  return h(
    'div',
    { class: `detail type-${card.type}` },
    h(
      'div',
      { class: 'detail__head' },
      h(headingLevel, { class: 'detail__name', text: card.name }),
      h('span', { class: 'visually-hidden', text: card.cost === 'all' ? 'Cost: all energy' : `Cost: ${card.cost} energy` }),
      costBadge(card.cost, 'md'),
    ),
    h('div', { class: 'detail__meta', text: cardMetaLine(card) }),
    h('div', { class: 'detail__text' }, ...cardText(card)),
  );
}
