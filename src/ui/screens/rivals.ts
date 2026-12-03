// Collected rivals (DESIGN.md 6.1): the decks added from run links in this browser, by floor and
// character, each with its name, character, floor and row and deck size, a deck list on request,
// and ways to remove one or clear them all (each confirmed). Names are untrusted: text only.

import type { App } from '../app';
import { cardView, nameWithMarks } from '../cardView';
import { append, h } from '../dom';
import { collectedView, type CollectedEntry } from '../rivalView';
import { deckSoFar } from './draft';

export function renderRivals(root: HTMLElement, app: App): void {
  root.classList.add('screen--rivals');
  const stored = app.rivals.load();
  const back = h('button', {
    class: 'btn',
    text: app.run ? 'Back to the title' : 'Back to character select',
    attrs: { type: 'button' },
    on: { click: () => app.showTitle() },
  });

  if (!stored.ok) {
    root.append(
      app.header('Collected rivals', null, back),
      h(
        'section',
        { class: 'panel rivals' },
        h('h2', { class: 'section-title', text: 'Collected rivals', attrs: { 'data-autofocus': '', tabindex: '-1' } }),
        h('p', { class: 'warnline', text: `${stored.error} New runs use the game's bundled rivals only.` }),
      ),
    );
    return;
  }

  const view = collectedView(stored.rivals, app.content, stored.dropped, stored.unreadable);

  const removeOne = async (e: CollectedEntry): Promise<void> => {
    const ok = await app.confirm({
      title: `Remove ${e.name}'s deck?`,
      text: `${e.name} (${e.character}, ${e.where.toLowerCase()}) will no longer be met in new runs. A run in progress keeps its rivals. Opening the same run link again would add it back.`,
      confirm: 'Remove',
      cancel: 'Keep it',
      danger: true,
    });
    if (!ok) return;
    const r = app.rivals.remove(e.key);
    app.notify(r.ok ? (r.value ? `Removed ${e.name}'s deck (${e.where.toLowerCase()}).` : 'That rival had already been removed.') : r.error);
    app.showRivals();
  };

  const clearAll = async (): Promise<void> => {
    const ok = await app.confirm({
      title: `Remove all ${view.count} collected rivals?`,
      text: "New runs will meet only the game's bundled rivals until you open more run links. A run in progress keeps its rivals. This cannot be undone.",
      confirm: 'Remove all',
      cancel: 'Keep them',
      danger: true,
    });
    if (!ok) return;
    const r = app.rivals.clear();
    app.notify(r.ok ? 'All collected rivals were removed.' : r.error);
    app.showRivals();
  };

  const entryItem = (e: CollectedEntry, i: number): HTMLElement => {
    const deckId = `rival-deck-${i}`;
    const deckBox = h('div', { class: 'rival__deck', attrs: { id: deckId } });
    deckBox.hidden = true;
    const toggle = h('button', {
      class: 'btn btn--ghost',
      text: 'Show deck',
      attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': deckId, 'aria-label': `Show ${e.name}'s deck (${e.where})` },
      on: {
        click: () => {
          const open = deckBox.hidden;
          if (open && deckBox.childElementCount === 0) {
            deckBox.append(
              deckSoFar(e.deck, app, [], `${e.name}'s deck, in play order`),
              h('p', { class: 'muted small', text: e.deck.map((d) => nameWithMarks(cardView(d, app.content))).join(', ') }),
            );
          }
          deckBox.hidden = !open;
          toggle.setAttribute('aria-expanded', String(open));
          toggle.textContent = open ? 'Hide deck' : 'Show deck';
          toggle.setAttribute('aria-label', `${open ? 'Hide' : 'Show'} ${e.name}'s deck (${e.where})`);
        },
      },
    });
    return h(
      'li',
      { class: 'rival' },
      h(
        'div',
        { class: 'rival__head' },
        h('span', { class: 'rival__tag', text: 'Rival', attrs: { 'aria-hidden': 'true' } }),
        h('bdi', { class: 'rival__name', text: e.name }),
        h('span', { class: 'rival__char', text: e.character }),
      ),
      h(
        'p',
        { class: 'rival__facts' },
        h('span', { text: e.where }),
        h('span', { text: e.deckLine }),
        e.extras ? h('span', { text: e.extras }) : null,
      ),
      h(
        'div',
        { class: 'rival__actions' },
        toggle,
        h('button', {
          class: 'btn btn--ghost',
          text: 'Remove',
          attrs: { type: 'button', 'aria-label': `Remove ${e.name}'s deck (${e.where})` },
          on: { click: () => void removeOne(e) },
        }),
      ),
      deckBox,
    );
  };

  append(
    root,
    app.header('Collected rivals', null, back),
    h(
      'section',
      { class: 'panel rivals', attrs: { 'aria-labelledby': 'rivals-title' } },
      h('h2', { class: 'section-title', text: view.headline, attrs: { id: 'rivals-title', 'data-autofocus': '', tabindex: '-1' } }),
      h(
        'p',
        { class: 'muted' },
        view.count === 0
          ? "When another player shares a run link with you, open it to add their decks here. Until then, Rival nodes use the game's bundled rivals."
          : "Decks added from run links in this browser. At a Rival node, a new run uses a collected deck from that floor before the game's bundled ones, and never the same deck twice. A run in progress keeps the rivals it started with.",
      ),
      view.ignored ? h('p', { class: 'warnline', text: view.ignored }) : null,
      view.floors.length
        ? h('ul', { class: 'runlink__floors', attrs: { 'aria-label': 'Collected decks by floor' } }, ...view.floors.map((f) => h('li', { text: f.line })))
        : null,
      view.count > 0
        ? h(
            'div',
            { class: 'rivals__actions' },
            h('button', { class: 'btn btn--danger', text: 'Remove all', attrs: { type: 'button' }, on: { click: () => void clearAll() } }),
          )
        : null,
    ),
    view.count > 0
      ? h('ol', { class: 'rivals__list', attrs: { 'aria-label': 'Collected rivals, newest first' } }, ...view.entries.map(entryItem))
      : null,
  );
}
