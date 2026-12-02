// Between floors (DESIGN.md 5.2, 8): the floor cleared, health restored, the next floor's boss, and
// a button to go on. The numbers come from the run (nextFloorInfo, which also names the boss).

import { fightsWon, floorCount, nextFloorInfo } from '../../run';
import type { App } from '../app';
import { h } from '../dom';
import { runBar } from '../runBar';
import { healthLine } from '../runView';
import { deckSoFar } from './draft';

export function renderFloorCleared(root: HTMLElement, app: App): void {
  const run = app.run!;
  const next = nextFloorInfo(run, app.content)!;
  const floors = floorCount(app.content);
  root.classList.add('screen--floor');
  const stat = (k: string, v: string): HTMLElement[] => [h('dt', { text: k }), h('dd', { text: v })];
  const go = (): void => {
    if (app.act({ type: 'nextFloor' })) app.go();
  };

  root.append(
    app.header(`Floor ${run.floor} of ${floors} cleared`),
    runBar(app),
    h(
      'section',
      { class: 'panel result result--win floorclear' },
      h('p', { class: 'eyebrow', text: `Floor ${run.floor} of ${floors}` }),
      h('p', { class: 'result__verdict', text: 'Floor cleared', attrs: { 'data-autofocus': '', tabindex: '-1' } }),
      h(
        'p',
        { class: 'result__line', text: `You beat the boss of floor ${run.floor}. Your health is restored to full before you climb on.` },
      ),
      h(
        'dl',
        { class: 'summary result__stats' },
        ...stat('Health', `${healthLine(run.health, run.maxHealth)} (restored)`),
        ...stat('Gold', String(run.gold)),
        ...stat('Fights won so far', String(fightsWon(run))),
      ),
      h(
        'div',
        { class: 'result__enemy' },
        h('h2', { class: 'eyebrow', text: `Next: floor ${next.floor} of ${floors}` }),
        h('p', { class: 'floorclear__boss' }, h('span', { class: 'muted', text: 'Its boss: ' }), h('strong', { class: 'result__enemyname', text: next.boss.name })),
        h('p', { class: 'muted small', text: 'A new map, with new enemies. Your deck, gold and bonuses come with you.' }),
      ),
      h(
        'div',
        { class: 'result__enemy' },
        h('h2', { class: 'eyebrow', text: `Your deck · ${run.deck.length} card${run.deck.length === 1 ? '' : 's'}` }),
        deckSoFar(run.deck, app, [], 'Your deck'),
      ),
      h(
        'div',
        { class: 'result__actions' },
        h('button', { class: 'btn btn--primary btn--big', text: `Go to floor ${next.floor}`, attrs: { type: 'button' }, on: { click: go } }),
        h('button', { class: 'btn btn--big', text: 'Open deck', attrs: { type: 'button' }, on: { click: () => app.showDeck() } }),
      ),
    ),
  );
}
