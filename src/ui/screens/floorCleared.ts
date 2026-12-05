// Between floors (DESIGN.md 5.2, 8): the floor cleared, health restored (from what to what), the
// next floor's boss, what comes along, and a button to go on. The numbers come from the run
// (nextFloorInfo, the boss fight's record); runView words them.

import type { App } from '../app';
import { enemyArt, resourceIcon } from '../art';
import { h } from '../dom';
import { runBar } from '../runBar';
import { floorClearedView } from '../runView';
import { deckSoFar } from './draft';

export function renderFloorCleared(root: HTMLElement, app: App): void {
  const run = app.run!;
  const v = floorClearedView(run, app.content)!;
  root.classList.add('screen--floor');
  const stat = (k: string, val: string, icon = false, count = ''): HTMLElement[] => [
    h('dt', null, icon ? resourceIcon('health', 'dt__icon') : null, k),
    h('dd', { text: val, attrs: count ? { 'data-count': count } : {} }),
  ];
  const nextBoss = app.content.enemies.find((e) => e.kind === 'boss' && e.name === v.nextBoss);
  const go = (): void => {
    if (app.act({ type: 'nextFloor' })) app.go();
  };

  root.append(
    app.header(`Floor ${v.floor} of ${v.floors} cleared`),
    app.tip('floorCleared') ?? '',
    runBar(app, { openDeck: false }),
    h(
      'section',
      { class: 'panel result result--win floorclear' },
      h('p', { class: 'eyebrow', text: `Floor ${v.floor} of ${v.floors}` }),
      h('p', { class: 'result__verdict', text: 'Floor cleared', attrs: { 'data-autofocus': '', tabindex: '-1' } }),
      h('p', {
        class: 'result__line',
        text: `You beat ${v.boss}, the boss of floor ${v.floor}. Your health is restored to full before you climb on.`,
      }),
      h(
        'dl',
        { class: 'summary result__stats' },
        // The restored health counts up from what the boss fight left (motion.ts).
        ...stat('Health', v.healthText, true, v.healthBefore < v.health ? ',,health,' : 'health,'),
        ...stat(`Fights won on floor ${v.floor}`, String(v.fightsWon)),
      ),
      h(
        'div',
        { class: 'result__enemy floorclear__next' },
        h('h2', { class: 'eyebrow', text: `Next: floor ${v.nextFloor} of ${v.floors}${v.nextIsLast ? ', the last' : ''}` }),
        h(
          'p',
          { class: 'floorclear__boss' },
          nextBoss ? enemyArt(nextBoss.id, 'boss', 'floorclear__portrait') : null,
          h('span', { class: 'muted', text: v.nextIsLast ? 'The last boss: ' : 'Its boss: ' }),
          h('strong', { class: 'result__enemyname', text: v.nextBoss }),
        ),
        h('p', {
          class: 'muted small',
          text: `A new map with its own enemies. You start at its first row and choose your first stop.${v.nextIsLast ? ' Beat its boss to win the run.' : ''}`,
        }),
      ),
      h(
        'div',
        { class: 'result__enemy' },
        h('h2', { class: 'eyebrow', text: 'Coming with you' }),
        h('ul', { class: 'floorclear__carry' }, ...v.carries.map((c) => h('li', { text: c }))),
      ),
      h(
        'div',
        { class: 'result__enemy' },
        h('h2', { class: 'eyebrow', text: `Your deck, in play order · ${run.deck.length} card${run.deck.length === 1 ? '' : 's'}` }),
        deckSoFar(run.deck, app, [], 'Your deck, in play order'),
      ),
      h(
        'div',
        { class: 'result__actions' },
        h('button', { class: 'btn btn--primary btn--big', text: `Climb to floor ${v.nextFloor}`, attrs: { type: 'button' }, on: { click: go } }),
        h('button', { class: 'btn btn--big', text: 'Open deck', attrs: { type: 'button' }, on: { click: () => app.showDeck() } }),
      ),
    ),
  );
}
