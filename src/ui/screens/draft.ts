// Opening draft: pick one card of three for each of the run's opening offers, with the deck so far.

import { currentDraftOffer } from '../../run';
import { getCharacter, type DeckEntry } from '../../sim';
import type { App } from '../app';
import { fullCard, tile } from '../cards';
import { cardView } from '../cardView';
import { h } from '../dom';
import { formatSeconds, typeLabel } from '../format';
import { motion } from '../motion';
import { createPickGuard } from '../pickGuard';

/** Deck-so-far tiles: 100px per second, as in the mockup, never narrower than this. */
const DRAFT_PX_PER_MS = 0.1;
const MIN_TILE_PX = 44;

/**
 * A row of static deck tiles (width follows duration), then optional placeholder slots. Slots in
 * `fizzleSlots` are marked as fizzling on the first pass.
 */
export function deckSoFar(
  cards: readonly DeckEntry[],
  app: App,
  slots: string[] = [],
  label = 'Your deck so far',
  fizzleSlots: readonly number[] = [],
): HTMLElement {
  return h(
    'div',
    { class: 'draftdeck', attrs: { role: 'list', 'aria-label': label } },
    ...cards.map((entry, slot) => {
      const card = cardView(entry, app.content);
      const t = tile(card, { static: true });
      const w = Math.max(MIN_TILE_PX, Math.round(card.durationMs * DRAFT_PX_PER_MS));
      t.setWidth(0, w);
      t.el.style.left = '';
      if (fizzleSlots.includes(slot)) {
        t.el.classList.add('is-fizzle');
        t.setFlag(w >= 92 ? 'FIZZLES' : '');
        t.el.setAttribute('aria-label', `${card.name}, ${typeLabel(card.type)}, will fizzle on the first pass${card.marks.label ? `. ${card.marks.label}` : ''}`);
      }
      return t.el;
    }),
    ...slots.map((text, i) => h('div', { class: `slot${i === 0 ? ' slot--next' : ''}`, text, attrs: { 'aria-hidden': 'true' } })),
  );
}

export function renderDraft(root: HTMLElement, app: App): void {
  root.classList.add('screen--draft');
  const content = app.content;
  const total = app.run!.draftOffers.length;
  // A new offer renders where the last one was: ignore picks briefly so a double-click takes one card.
  const guard = createPickGuard(() => performance.now());

  const count = h('div', { class: 'pickcount', attrs: { 'aria-hidden': 'true' } });
  const live = h('p', { class: 'visually-hidden', attrs: { 'aria-live': 'polite' } });
  const offerWrap = h('div', { class: 'offers', attrs: { role: 'group', 'aria-label': 'Offered cards' } });
  const deckWrap = h('div');
  const deckInfo = h('span', { class: 'muted small' });

  root.append(
    app.header(
      `Opening draft · ${getCharacter(app.run!.characterId, content).name}`,
      count,
      h('span', { class: 'muted small hint', text: 'Take one card. The other two are gone.' }),
    ),
    app.tip('draft') ?? '',
    offerWrap,
    h(
      'section',
      { class: 'panel decksofar', attrs: { 'aria-label': 'Your deck so far' } },
      h('div', { class: 'panel__head' }, h('h2', { class: 'eyebrow', text: 'Your deck so far' }), deckInfo),
      deckWrap,
    ),
    live,
  );

  const render = (): void => {
    const run = app.run!;
    const offer = currentDraftOffer(run)!;
    const n = run.deck.length;
    count.textContent = `Pick ${n + 1} of ${total}`;
    const cards = offer.map((id, index) => {
      const card = cardView(id, content);
      return fullCard(card, { action: { label: `Take ${card.name}`, onClick: () => take(index) } });
    });
    offerWrap.replaceChildren(...cards);
    motion.deal(cards);
    const durMs = run.deck.reduce((s, id) => s + cardView(id, content).durationMs, 0);
    deckInfo.textContent = n === 0 ? 'No cards yet' : `${n} card${n === 1 ? '' : 's'} · ${formatSeconds(durMs)} per pass before the reload`;
    deckWrap.replaceChildren(
      deckSoFar(
        run.deck,
        app,
        Array.from({ length: total - n }, (_, i) => `Pick ${n + i + 1}`),
      ),
    );
    // A card just taken flies to its tile, the newest in the row.
    const tiles = deckWrap.querySelectorAll<HTMLElement>('.tile');
    if (tiles.length) tiles[tiles.length - 1]!.dataset.travelTarget = '2';
  };

  const take = (index: number): void => {
    if (!guard.ready()) return;
    const id = currentDraftOffer(app.run!)![index]!;
    motion.travel(offerWrap.children[index] as HTMLElement | undefined ?? null);
    if (!app.act({ type: 'draftPick', index })) return;
    if (app.run!.phase !== 'draft') {
      app.go();
      return;
    }
    render();
    motion.settle(root, app.motionKey());
    guard.arm();
    live.textContent = `Took ${cardView(id, content).name}. Pick ${app.run!.deck.length + 1} of ${total}.`;
    offerWrap.querySelector<HTMLButtonElement>('button')?.focus();
  };

  render();
  guard.arm();
  live.textContent = `Pick ${app.run!.deck.length + 1} of ${total}.`;
}
