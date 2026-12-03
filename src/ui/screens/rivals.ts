// Collected rivals (DESIGN.md 6.1): the decks added from run links in this browser, by floor and
// character, each with its name, character, floor and row, deck size, bonus and reload, a deck list
// on request, and ways to remove one or clear them all (each confirmed). Names are untrusted: text
// only. Another tab may change the list at any time: the screen then re-renders in place, an open
// confirmation stays while its rival is still there, and removal is always by rivalKey.

import { rivalKey } from '../../run';
import type { App } from '../app';
import { append, h } from '../dom';
import { dropsOf } from '../rivalStore';
import { collectedView, dropsWords, type CollectedEntry } from '../rivalView';
import { rivalItem } from './rivalDeck';

export function renderRivals(root: HTMLElement, app: App): void {
  root.classList.add('screen--rivals');
  const stored = app.rivals.load();
  const back = h('button', {
    class: 'btn',
    text: app.run ? 'Back to the title' : 'Back to character select',
    attrs: { type: 'button', 'data-focus': 'back' },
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

  const view = collectedView(stored.rivals, app.content, dropsOf(stored));
  /** The stored list now (another tab may have changed it since this screen was drawn). */
  const keysNow = (): Set<string> => {
    const now = app.rivals.load();
    return new Set(now.ok ? now.rivals.map(rivalKey) : []);
  };
  const written = (text: string, cleaned: Parameters<typeof dropsWords>[0]): string => {
    const old = dropsWords(cleaned, 'removed');
    return old ? `${text} ${old}` : text;
  };

  const removeOne = async (e: CollectedEntry): Promise<void> => {
    const ok = await app.confirm(
      {
        title: `Remove ${e.name}'s deck?`,
        text: `${e.name} (${e.character}, ${e.where.toLowerCase()}) will no longer be met in new runs. A run in progress keeps its rivals. Opening the same run link again would add it back.`,
        confirm: 'Remove',
        cancel: 'Keep it',
        danger: true,
      },
      () => keysNow().has(e.key),
    );
    if (!ok) {
      if (!keysNow().has(e.key)) app.notify(`${e.name}'s deck (${e.where.toLowerCase()}) was removed in another tab.`);
      return;
    }
    const r = app.rivals.remove(e.key);
    app.notify(r.ok ? written(r.value ? `Removed ${e.name}'s deck (${e.where.toLowerCase()}).` : 'That rival had already been removed.', r.cleaned) : r.error);
    app.showRivals();
  };

  const clearAll = async (): Promise<void> => {
    const ok = await app.confirm(
      {
        title: 'Remove all collected rivals?',
        text: "New runs will meet only the game's bundled rivals until you open more run links. A run in progress keeps its rivals. This cannot be undone.",
        confirm: 'Remove all',
        cancel: 'Keep them',
        danger: true,
      },
      () => keysNow().size > 0,
    );
    if (!ok) {
      if (keysNow().size === 0) app.notify('The collected rivals were removed in another tab.');
      return;
    }
    const r = app.rivals.clear();
    app.notify(r.ok ? 'All collected rivals were removed.' : r.error);
    app.showRivals();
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
            h('button', { class: 'btn btn--danger', text: 'Remove all', attrs: { type: 'button', 'data-focus': 'clear-all' }, on: { click: () => void clearAll() } }),
          )
        : null,
    ),
    view.count > 0
      ? h(
          'ol',
          { class: 'rivals__list', attrs: { 'aria-label': 'Collected rivals, newest first' } },
          ...view.entries.map((e, i) =>
            rivalItem(app, e, `rival-${i}`, {
              actions: [
                h('button', {
                  class: 'btn btn--ghost',
                  text: 'Remove',
                  attrs: { type: 'button', 'aria-label': `Remove ${e.name}'s deck (${e.where})`, 'data-focus': `remove:${e.key}` },
                  on: { click: () => void removeOne(e) },
                }),
              ],
            }),
          ),
        )
      : null,
  );
}
