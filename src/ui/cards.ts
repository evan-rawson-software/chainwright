// Card rendering shared by every screen: full cards, row tiles and the detail panel.

import type { CardDef, Cost } from '../sim';
import type { CardMarks, ShownCard } from './cardView';
import { cardArt, typeMark } from './art';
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

/** Accessible one-line description of a card (with its marks when it is an upgraded or changed instance). */
export function cardLabel(card: ShownCard): string {
  const cost = card.cost === 'all' ? 'cost all energy' : `cost ${card.cost}`;
  const marks = card.marks?.label ? ` ${card.marks.label}` : '';
  return `${card.name}, ${typeLabel(card.type)}, ${cost}, ${formatSeconds(card.durationMs)}. ${card.text}${marks}`;
}

/**
 * The marks of an upgraded or duration-changed card: a "+ Upgraded" pill and a "−0.3s" pill. Each
 * carries its meaning in words (and a distinct outline), never in colour alone. Empty for a plain card.
 * `compact` drops the word "Upgraded" (a bare "+") for tiles.
 */
export function cardMarks(marks: CardMarks | undefined, opts: { compact?: boolean } = {}): HTMLElement[] {
  if (!marks) return [];
  const out: HTMLElement[] = [];
  if (marks.upgraded) {
    out.push(
      h(
        'span',
        { class: 'mark mark--up', attrs: { title: 'Upgraded' } },
        h('span', { class: 'mark__glyph', text: '+', attrs: { 'aria-hidden': 'true' } }),
        opts.compact ? h('span', { class: 'visually-hidden', text: 'Upgraded' }) : h('span', { text: 'Upgraded' }),
      ),
    );
  }
  if (marks.durationText) {
    out.push(
      h(
        'span',
        { class: 'mark mark--dur', attrs: { title: `Duration changed: ${marks.durationWords}` } },
        h('span', { class: 'visually-hidden', text: 'Duration changed by ' }),
        marks.durationText,
      ),
    );
  }
  return out;
}

const markClasses = (card: ShownCard): string =>
  `${card.marks?.upgraded ? ' is-upgraded' : ''}${card.marks?.durationText ? ' is-retimed' : ''}`;

const MAX_BAR_MS = 3000;

/** A full-size card (draft offers, card pools). */
export interface CardAction {
  label: string;
  onClick: () => void;
  /** Shown but not usable (the reason goes in `note`). */
  disabled?: boolean;
  /** Accessible name when it should say more than the label. */
  ariaLabel?: string;
}

/** A full-size card (draft offers, rewards, the shop, previews, card pools). */
export function fullCard(
  card: ShownCard,
  opts: {
    size?: 'large' | 'small';
    action?: CardAction;
    /** A line above the action (e.g. a price), or a reason the action is unavailable. */
    note?: Node | string | null;
    headingLevel?: 'h2' | 'h3' | 'h4';
  } = {},
): HTMLElement {
  const size = opts.size ?? 'large';
  const pct = Math.min(100, (card.durationMs / MAX_BAR_MS) * 100);
  const marks = cardMarks(card.marks);
  const a = opts.action;
  return h(
    'article',
    {
      class: `fcard fcard--${size} type-${card.type}${markClasses(card)}`,
      attrs: { 'aria-label': `${card.name}, ${typeLabel(card.type)}${card.marks?.label ? `. ${card.marks.label}` : ''}` },
    },
    cardArt({ ...card, upgraded: !!card.marks?.upgraded }, 'fcard__art'),
    h(
      'div',
      { class: 'fcard__top' },
      h('span', { class: 'fcard__meta', text: `${typeLabel(card.type)} · ${rarityLabel(card.rarity)}` }),
      h('span', { class: 'visually-hidden', text: card.cost === 'all' ? 'Cost: all energy' : `Cost: ${card.cost} energy` }),
      costBadge(card.cost, size === 'large' ? 'lg' : 'md'),
    ),
    h(opts.headingLevel ?? (size === 'large' ? 'h2' : 'h3'), { class: 'fcard__name', text: card.name }),
    marks.length ? h('div', { class: 'marks' }, ...marks) : null,
    h('div', { class: 'fcard__text' }, ...cardText(card)),
    h(
      'div',
      { class: 'fcard__dur' },
      h(
        'div',
        { class: 'fcard__durrow' },
        h('span', { text: 'Duration' }),
        h(
          'strong',
          null,
          formatSeconds(card.durationMs),
          card.marks?.durationWords ? h('span', { class: 'fcard__durnote', text: ` (${card.marks.durationWords})` }) : null,
        ),
      ),
      h('div', { class: 'durbar', attrs: { 'aria-hidden': 'true' } }, h('div', { class: 'durbar__fill', style: { width: `${pct}%` } })),
    ),
    opts.note ? h('div', { class: 'fcard__note' }, opts.note) : null,
    a
      ? h('button', {
          class: 'btn btn--take',
          text: a.label,
          attrs: { type: 'button', disabled: !!a.disabled, 'aria-label': a.ariaLabel },
          on: { click: a.onClick },
        })
      : null,
  );
}

export interface Tile {
  el: HTMLButtonElement;
  card: ShownCard;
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
export function tile(card: ShownCard, opts: { tall?: boolean; static?: boolean } = {}): Tile {
  const header = h('span', { class: 'tile__type', text: typeLabel(card.type) });
  const upMark = card.marks?.upgraded ? h('span', { class: 'tile__up', text: '+', attrs: { 'aria-hidden': 'true', title: 'Upgraded' } }) : null;
  const durMark = card.marks?.durationText
    ? h('span', { class: 'tile__retime', text: card.marks.durationText, attrs: { 'aria-hidden': 'true', title: `Duration changed: ${card.marks.durationWords}` } })
    : null;
  const marksLabel = card.marks?.label ? `. ${card.marks.label}` : '';
  const marker = h('span', { class: 'tile__marker' });
  const flag = h('span', { class: 'tile__flag' });
  const name = h('span', { class: 'tile__name', text: card.name });
  // A static tile (e.g. the draft's deck-so-far row) is not interactive: a plain element.
  const el = h(
    (opts.static ? 'div' : 'button') as 'button',
    {
      class: `tile type-${card.type}${opts.tall ? ' tile--tall' : ''}${opts.static ? ' tile--static' : ''}${markClasses(card)}`,
      attrs: opts.static ? { role: 'listitem', 'aria-label': `${card.name}, ${typeLabel(card.type)}${marksLabel}` } : { type: 'button' },
    },
    h('span', { class: 'tile__top' }, typeMark(card.type, 'tile__mark'), header, upMark, costBadge(card.cost, opts.tall ? 'md' : 'sm')),
    h(
      'span',
      { class: 'tile__body' },
      name,
      opts.tall ? h('span', { class: 'tile__text', text: card.text }) : null,
      marker,
    ),
    h('span', { class: 'tile__foot' }, h('span', { class: 'tile__dur' }, formatSeconds(card.durationMs), durMark), flag),
  );
  const t: Tile = {
    el,
    card,
    density: 'full',
    setWidth(left, width) {
      el.style.left = `${left}px`;
      el.style.width = `${width}px`;
      el.classList.toggle('is-roomy', width >= 124);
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
export function cardDetail(card: ShownCard, headingLevel: 'h2' | 'h3' = 'h3'): HTMLElement {
  const marks = cardMarks(card.marks);
  return h(
    'div',
    { class: `detail type-${card.type}${markClasses(card)}` },
    cardArt({ ...card, upgraded: !!card.marks?.upgraded }, 'detail__art'),
    h(
      'div',
      { class: 'detail__head' },
      h(headingLevel, { class: 'detail__name', text: card.name }),
      h('span', { class: 'visually-hidden', text: card.cost === 'all' ? 'Cost: all energy' : `Cost: ${card.cost} energy` }),
      costBadge(card.cost, 'md'),
    ),
    h('div', { class: 'detail__meta', text: cardMetaLine(card) }),
    marks.length ? h('div', { class: 'marks' }, ...marks) : null,
    h('div', { class: 'detail__text' }, ...cardText(card)),
  );
}
