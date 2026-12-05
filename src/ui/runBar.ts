// The run's status bar (map, before a fight, reward, rest): character, health, gold, floor and row, the floor's Rival nodes, deck, fizzles,
// and the Open deck button. Rendering only; the words come from runView.

import { deckFizzles, playerExtras, REORDER_PHASES, rivalNodeCounts } from '../run';
import { getCharacter } from '../sim';
import type { App } from './app';
import { characterArt, resourceIcon } from './art';
import { h } from './dom';
import { deckLine, extrasSummary, fizzleFlag, healthLine, healthPercent, placeBar } from './runView';

export function runBar(app: App, opts: { openDeck?: boolean; health?: number } = {}): HTMLElement {
  const run = app.run!;
  const character = getCharacter(run.characterId, app.content);
  const health = opts.health ?? run.health;
  const fizzles = fizzleFlag(deckFizzles(run, app.content).length);
  const canOpen = (opts.openDeck ?? true) && REORDER_PHASES.includes(run.phase);
  const extras = extrasSummary(run, app.content);
  const place = placeBar(run, app.content);
  // How many Rival nodes this floor has (never which rival any holds).
  const rivalNodes = run.phase === 'draft' ? 0 : rivalNodeCounts(run).nodes;
  return h(
    'section',
    { class: 'panel runbar', attrs: { 'aria-label': 'Your run' } },
    h(
      'div',
      { class: 'runbar__who' },
      characterArt(character.id, 'runbar__portrait'),
      h('span', { class: 'runbar__name', text: character.name }),
      h('span', { class: 'runbar__title', text: character.title }),
    ),
    h(
      'div',
      { class: 'runbar__health' },
      h('span', { class: 'runbar__k' }, resourceIcon('health', 'runbar__icon'), 'Health'),
      h(
        'div',
        { class: 'hbar runbar__bar', attrs: { 'aria-hidden': 'true' } },
        h('div', { class: 'hbar__fill', style: { width: `${healthPercent(health, run.maxHealth)}%` }, attrs: { 'data-count-bar': 'health' } }),
      ),
      h('span', { class: 'runbar__num', text: healthLine(health, run.maxHealth), attrs: { 'data-count': 'health,' } }),
    ),
    h(
      'div',
      { class: 'runbar__row' },
      h('span', { class: 'runbar__k' }, resourceIcon('gold', 'runbar__icon'), 'Gold'),
      h('span', { class: 'runbar__num', text: String(run.gold), attrs: { 'data-count': 'gold' } }),
    ),
    h(
      'div',
      { class: 'runbar__row runbar__place' },
      h('span', { class: 'runbar__k', text: place.label }),
      h('span', { class: 'runbar__num', text: place.value }),
    ),
    rivalNodes > 0
      ? h(
          'div',
          { class: 'runbar__row runbar__rivals', attrs: { title: `${rivalNodes} Rival node${rivalNodes === 1 ? '' : 's'} on this floor` } },
          h('span', { class: 'runbar__k', text: 'Rival nodes' }),
          h('span', { class: 'runbar__num', text: String(rivalNodes) }),
          h('span', { class: 'visually-hidden', text: ' on this floor' }),
        )
      : null,
    extras.bonus || extras.reload
      ? h(
          'div',
          { class: 'runbar__extras' },
          extras.bonus
            ? h('span', { class: 'extra' }, h('span', { class: 'runbar__k', text: 'Every fight starts with ' }), h('strong', { text: extras.bonus }))
            : null,
          extras.reload ? h('span', { class: 'extra' }, h('span', { class: 'runbar__k', text: 'Reload ' }), h('strong', { text: extras.reload })) : null,
        )
      : null,
    h(
      'div',
      { class: 'runbar__deck' },
      fizzles ? h('span', { class: 'flag flag--bad', text: fizzles }) : null,
      h('span', { class: 'runbar__decktext', text: deckLine(run.deck, app.content, playerExtras(run, app.content)), attrs: { 'data-travel-target': '1' } }),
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
