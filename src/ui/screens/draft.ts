// Opening draft: six picks, each one card of three, with the deck so far.

import { draftOffers, getCard, getCharacter } from '../../sim';
import type { App } from '../app';
import { fullCard, tile } from '../cards';
import { h } from '../dom';
import { formatSeconds } from '../format';
import { createPickGuard } from '../pickGuard';

/** Deck-so-far tiles: 100px per second, as in the mockup, never narrower than this. */
const DRAFT_PX_PER_MS = 0.1;
const MIN_TILE_PX = 44;

export function renderDraft(root: HTMLElement, app: App): void {
  const run = app.run!;
  root.classList.add('screen--draft');
  const offers = draftOffers(run.seed, run.characterId);
  const total = offers.length;
  const picks: string[] = [];
  // A new offer renders where the last one was: ignore picks briefly so a double-click takes one card.
  const guard = createPickGuard(() => performance.now());

  const count = h('div', { class: 'pickcount', attrs: { 'aria-hidden': 'true' } });
  const live = h('p', { class: 'visually-hidden', attrs: { 'aria-live': 'polite' } });
  const offerWrap = h('div', { class: 'offers', attrs: { role: 'group', 'aria-label': 'Offered cards' } });
  const deckRow = h('div', { class: 'draftdeck', attrs: { role: 'list', 'aria-label': 'Your deck so far' } });
  const deckInfo = h('span', { class: 'muted small' });

  root.append(
    app.header(`Opening draft · ${getCharacter(run.characterId).name}`, count, h('span', { class: 'muted small hint', text: 'Take one card. The other two are gone.' })),
    offerWrap,
    h(
      'section',
      { class: 'panel decksofar', attrs: { 'aria-label': 'Your deck so far' } },
      h('div', { class: 'panel__head' }, h('h2', { class: 'eyebrow', text: 'Your deck so far' }), deckInfo),
      deckRow,
    ),
    live,
  );

  const render = (): void => {
    const n = picks.length;
    count.textContent = `Pick ${n + 1} of ${total}`;
    const offer = offers[n]!;
    offerWrap.replaceChildren(
      ...offer.map((id) => {
        const card = getCard(id);
        return fullCard(card, { action: { label: `Take ${card.name}`, onClick: () => take(id) } });
      }),
    );
    const durMs = picks.reduce((s, id) => s + getCard(id).durationMs, 0);
    deckInfo.textContent = n === 0 ? 'No cards yet' : `${n} card${n === 1 ? '' : 's'} · ${formatSeconds(durMs)} per pass before the reload`;
    deckRow.replaceChildren(
      ...picks.map((id) => {
        const t = tile(getCard(id), { static: true });
        const w = Math.max(MIN_TILE_PX, Math.round(getCard(id).durationMs * DRAFT_PX_PER_MS));
        t.setWidth(0, w);
        t.el.style.left = '';
        return t.el;
      }),
      ...offers.slice(n).map((_, i) =>
        h('div', { class: `slot${i === 0 ? ' slot--next' : ''}`, text: `Pick ${n + i + 1}`, attrs: { 'aria-hidden': 'true' } }),
      ),
    );
  };

  const take = (id: string): void => {
    if (!guard.ready()) return;
    picks.push(id);
    if (picks.length >= total) {
      run.deck = picks.slice();
      app.showArrange();
      return;
    }
    render();
    guard.arm();
    live.textContent = `Took ${getCard(id).name}. Pick ${picks.length + 1} of ${total}.`;
    offerWrap.querySelector<HTMLButtonElement>('button')?.focus();
  };

  render();
  guard.arm();
  live.textContent = `Pick 1 of ${total}.`;
}
