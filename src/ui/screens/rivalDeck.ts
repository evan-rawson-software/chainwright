// One recorded deck in a list (collected rivals, a run link's decks): name, character, floor and
// row, deck size, starting bonus and reload, and the deck in play order on request. Names are
// untrusted: text only. Controls carry data-focus keys so focus survives a re-render.

import type { App } from '../app';
import { cardView, nameWithMarks } from '../cardView';
import { rivalArt } from '../art';
import { h } from '../dom';
import type { CollectedEntry } from '../rivalView';
import { deckSoFar } from './draft';

export function rivalItem(app: App, e: CollectedEntry, id: string, opts: { showName?: boolean; actions?: HTMLElement[] } = {}): HTMLElement {
  const showName = opts.showName ?? true;
  const deckId = `${id}-deck`;
  const who = showName ? `${e.name}'s deck (${e.where})` : `the ${e.character.split(',')[0]} deck from ${e.where.toLowerCase()}`;
  const deckBox = h('div', { class: 'rival__deck', attrs: { id: deckId } });
  deckBox.hidden = true;
  const toggle = h('button', {
    class: 'btn btn--ghost',
    text: 'Show deck',
    attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': deckId, 'aria-label': `Show ${who}`, 'data-focus': `toggle:${e.key}` },
    on: {
      click: () => {
        const open = deckBox.hidden;
        if (open && deckBox.childElementCount === 0) {
          deckBox.append(
            deckSoFar(e.deck, app, [], showName ? `${e.name}'s deck, in play order` : `Deck from ${e.where.toLowerCase()}, in play order`),
            h('p', { class: 'muted small', text: e.deck.map((d) => nameWithMarks(cardView(d, app.content))).join(', ') }),
          );
        }
        deckBox.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        toggle.textContent = open ? 'Hide deck' : 'Show deck';
        toggle.setAttribute('aria-label', `${open ? 'Hide' : 'Show'} ${who}`);
      },
    },
  });
  const character = app.content.characters.find((c) => e.character.startsWith(`${c.name},`));
  return h(
    'li',
    { class: 'rival' },
    h(
      'div',
      { class: 'rival__head' },
      character ? rivalArt(character.id, 'rival__portrait') : null,
      h('span', { class: 'rival__tag', text: 'Rival', attrs: { 'aria-hidden': 'true' } }),
      showName ? h('bdi', { class: 'rival__name', text: e.name }) : h('span', { class: 'rival__name', text: e.where }),
      h('span', { class: 'rival__char', text: e.character }),
    ),
    h(
      'p',
      { class: 'rival__facts' },
      showName ? h('span', { text: e.where }) : null,
      h('span', { text: e.deckLine }),
      h('span', { text: e.extrasFull }),
    ),
    h('div', { class: 'rival__actions' }, toggle, ...(opts.actions ?? [])),
    deckBox,
  );
}
