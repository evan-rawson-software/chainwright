// "Choose a card from your deck": the deck as a list (cards that cannot be picked are disabled,
// with the reason), and for the chosen card a preview (before and after for an upgrade or a
// duration change) with the action button. Used by the rest site, the shop's card removal and an
// event's card choice. Rendering only; the rows come from pickerView.

import type { App } from './app';
import type { ConfirmOptions } from './confirm';
import { cardLabel, cardMarks, costBadge, fullCard } from './cards';
import type { CardView } from './cardView';
import { h } from './dom';
import { motion } from './motion';
import { formatSeconds, typeLabel } from './format';
import type { PickGuard } from './pickGuard';
import type { PickRow } from './pickerView';

export interface DeckPickerOptions {
  app: App;
  rows: PickRow[];
  /** Accessible name of the list ("Your deck: choose a card to upgrade"). */
  label: string;
  /** The action button's text for the chosen row. */
  actionLabel: (row: PickRow) => string;
  /** A confirmation to ask first (through app.confirm), or null to act at once. */
  confirm?: (row: PickRow) => ConfirmOptions | null;
  /** Do it (send the action). Called at most once per click, after any confirmation. */
  onPick: (row: PickRow) => void;
  /** Ignore clicks briefly after the list appears (a double-click must not land on it). */
  guard?: PickGuard;
  /** Words above the preview when nothing is chosen yet. */
  emptyText?: string;
  /** Heading level for the preview heading (default h3). */
  headingLevel?: 'h2' | 'h3';
}

/** A compact row for a card in a list (position, name, marks, type and duration, text, cost). */
export function cardRow(card: CardView, slot: number, extra: Node | null = null): HTMLElement[] {
  return [
    h('span', { class: 'removecard__pos', text: String(slot + 1), attrs: { 'aria-hidden': 'true' } }),
    h(
      'span',
      { class: 'removecard__main' },
      h('span', { class: 'removecard__name' }, h('span', { text: card.name }), ...cardMarks(card.marks, { compact: false })),
      h('span', { class: 'removecard__meta', text: `${typeLabel(card.type)} · ${formatSeconds(card.durationMs)}` }),
      h('span', { class: 'removecard__text', text: card.text }),
      extra,
    ),
    costBadge(card.cost, 'md'),
  ];
}

export function deckPicker(opts: DeckPickerOptions): HTMLElement {
  const { app, rows } = opts;
  let chosen: number | null = null;
  let busy = false;
  const buttons = new Map<number, HTMLButtonElement>();
  const previewId = `pick-preview-${Math.floor(performance.now() * 1000)}`;
  const preview = h('div', { class: 'picker__preview', attrs: { id: previewId, 'aria-live': 'polite' } });

  const list = h(
    'ol',
    { class: 'removelist picker__list', attrs: { 'aria-label': opts.label } },
    ...rows.map((row) => {
      const b = h(
        'button',
        {
          class: `removecard type-${row.card.type}${row.eligible ? '' : ' is-unavailable'}`,
          attrs: {
            type: 'button',
            disabled: !row.eligible,
            'aria-pressed': row.eligible ? 'false' : null,
            'aria-controls': previewId,
            'aria-label': `Position ${row.slot + 1}: ${cardLabel(row.card)}${row.reason ? ` Unavailable: ${row.reason}.` : ''}`,
          },
          on: { click: () => choose(row.slot) },
        },
        ...cardRow(row.card, row.slot, row.reason ? h('span', { class: 'removecard__why', text: row.reason }) : null),
      );
      buttons.set(row.slot, b);
      return h('li', null, b);
    }),
  );

  // A long deck: Up and Down (Home and End) move between the cards that can be chosen.
  list.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const enabled = [...buttons.values()].filter((b) => !b.disabled);
    if (enabled.length === 0) return;
    const at = enabled.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? enabled.length - 1 : Math.max(0, Math.min(enabled.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
    enabled[to]!.focus();
  });

  const renderPreview = (): void => {
    const row = rows.find((r) => r.slot === chosen);
    if (!row) {
      preview.replaceChildren(h('p', { class: 'muted picker__empty', text: opts.emptyText ?? 'Choose a card from the list to see it here.' }));
      return;
    }
    const level = opts.headingLevel ?? 'h3';
    const action = h('button', {
      class: 'btn btn--primary btn--big picker__go',
      text: opts.actionLabel(row),
      attrs: { type: 'button' },
      on: { click: () => void go(row) },
    });
    const after = row.after ? fullCard(row.after, { size: 'small', headingLevel: 'h4' }) : null;
    const cards = after
      ? h(
          'div',
          { class: 'beforeafter' },
          h('div', { class: 'beforeafter__col' }, h('p', { class: 'eyebrow', text: 'Now' }), fullCard(row.card, { size: 'small', headingLevel: 'h4' })),
          h('div', { class: 'beforeafter__arrow', attrs: { 'aria-hidden': 'true' } }, '→'),
          h('div', { class: 'beforeafter__col' }, h('p', { class: 'eyebrow', text: 'After' }), after),
        )
      : h('div', { class: 'beforeafter beforeafter--one' }, fullCard(row.card, { size: 'small', headingLevel: 'h4' }));
    preview.replaceChildren(
      h(level, { class: 'picker__title', text: `Position ${row.slot + 1}: ${row.card.name}${row.after ? ` → ${row.after.name}` : ''}` }),
      cards,
      action,
    );
    // The card turns from how it is now to how it will be.
    if (after) motion.turn(after);
  };

  const choose = (slot: number): void => {
    if (opts.guard && !opts.guard.ready()) return;
    chosen = slot;
    for (const [s, b] of buttons) if (!b.disabled) b.setAttribute('aria-pressed', String(s === slot));
    renderPreview();
    const go = preview.querySelector<HTMLButtonElement>('.picker__go');
    if (go) {
      go.focus({ preventScroll: true });
      // Bring the preview into view on narrow screens, where it sits under the list.
      go.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
  };

  const go = async (row: PickRow): Promise<void> => {
    if (busy) return;
    if (opts.guard && !opts.guard.ready()) return;
    const ask = opts.confirm?.(row) ?? null;
    if (ask) {
      busy = true;
      const ok = await app.confirm(ask);
      busy = false;
      if (!ok) return;
    }
    busy = true;
    opts.onPick(row);
    busy = false;
  };

  renderPreview();
  return h('div', { class: 'picker' }, list, preview);
}
