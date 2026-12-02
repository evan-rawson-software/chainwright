// The run's status bar (map, before a fight, reward, rest): character, health, row, deck, fizzles,
// and the Open deck button. Rendering only; the words come from runView.

import { currentRow, firstPassFizzles, REORDER_PHASES } from '../run';
import { getCharacter } from '../sim';
import type { App } from './app';
import { h } from './dom';
import { deckLine, fizzleFlag, healthLine, healthPercent, rowLabel } from './runView';

export function runBar(app: App, opts: { openDeck?: boolean; health?: number } = {}): HTMLElement {
  const run = app.run!;
  const character = getCharacter(run.characterId, app.content);
  const health = opts.health ?? run.health;
  const fizzles = fizzleFlag(firstPassFizzles(run.deck, app.content).length);
  const canOpen = (opts.openDeck ?? true) && REORDER_PHASES.includes(run.phase);
  return h(
    'section',
    { class: 'panel runbar', attrs: { 'aria-label': 'Your run' } },
    h(
      'div',
      { class: 'runbar__who' },
      h('span', { class: 'runbar__name', text: character.name }),
      h('span', { class: 'runbar__title', text: character.title }),
    ),
    h(
      'div',
      { class: 'runbar__health' },
      h('span', { class: 'runbar__k', text: 'Health' }),
      h(
        'div',
        { class: 'hbar runbar__bar', attrs: { 'aria-hidden': 'true' } },
        h('div', { class: 'hbar__fill', style: { width: `${healthPercent(health, run.maxHealth)}%` } }),
      ),
      h('span', { class: 'runbar__num', text: healthLine(health, run.maxHealth) }),
    ),
    h(
      'div',
      { class: 'runbar__row' },
      h('span', { class: 'runbar__k', text: 'Row' }),
      h('span', { class: 'runbar__num', text: rowLabel(currentRow(run), run.map.rows).replace(/^Row /, '') }),
    ),
    h(
      'div',
      { class: 'runbar__deck' },
      fizzles ? h('span', { class: 'flag flag--bad', text: fizzles }) : null,
      h('span', { class: 'runbar__decktext', text: deckLine(run.deck, app.content) }),
      canOpen
        ? h('button', {
            class: 'btn btn--outline',
            text: 'Open deck',
            attrs: { type: 'button' },
            on: { click: () => app.showDeck() },
          })
        : null,
    ),
  );
}
