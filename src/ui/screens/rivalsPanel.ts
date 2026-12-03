// The collected rivals in brief (title screen), and the button that opens them (character select).

import type { App } from '../app';
import { h } from '../dom';
import { dropsOf } from '../rivalStore';
import { collectedView } from '../rivalView';

/** The title's panel: how many rivals are collected, and a way to review them. */
export function rivalsPanel(app: App, cls: string): HTMLElement {
  const stored = app.rivals.load();
  const view = stored.ok ? collectedView(stored.rivals, app.content, dropsOf(stored)) : null;
  return h(
    'section',
    { class: cls, attrs: { 'aria-labelledby': 'title-rivals' } },
    h('h2', { class: 'eyebrow', text: 'Collected rivals', attrs: { id: 'title-rivals' } }),
    h('p', { class: 'title__rivalcount', text: view ? view.headline : 'Collected rivals cannot be read' }),
    h(
      'p',
      { class: 'muted small' },
      !view
        ? `${stored.ok ? '' : stored.error} New runs use the game's bundled rivals.`
        : view.count === 0
          ? "Open a run link another player shares to add their decks. Until then, Rival nodes use the game's bundled rivals."
          : `${view.floors.map((f) => f.line).join('. ')}. New runs meet them at Rival nodes on the same floor.`,
    ),
    view
      ? h('div', { class: 'title__actions' }, h('button', { class: 'btn', text: view.count ? 'Review collected rivals' : 'About collected rivals', attrs: { type: 'button' }, on: { click: () => app.showRivals() } }))
      : null,
  );
}

/** "Collected rivals (12)": opens the collected rivals screen. */
export function rivalsButton(app: App): HTMLElement {
  const stored = app.rivals.load();
  const n = stored.ok ? stored.rivals.length : 0;
  return h('button', {
    class: 'btn',
    text: stored.ok ? `Collected rivals (${n})` : 'Collected rivals',
    attrs: { type: 'button', 'aria-label': stored.ok ? `Collected rivals: ${n}` : 'Collected rivals' },
    on: { click: () => app.showRivals() },
  });
}
