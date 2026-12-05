// Before a fight: the last chance to look at or reorder the deck. The enemy stays unknown until the
// fight starts; starting it fixes the result (startFight simulates and records the battle).

import { NODE_TYPE_INFO, bossOf, currentNode, deckFizzles, floorCount } from '../../run';
import { cardView, nameWithMarks } from '../cardView';
import type { App } from '../app';
import { nodeIcon } from '../art';
import { h } from '../dom';
import { nodeTypeName } from '../mapLayout';
import { runBar } from '../runBar';
import { fizzleFlag } from '../runView';
import { deckSoFar } from './draft';

export function renderEncounter(root: HTMLElement, app: App): void {
  const run = app.run!;
  root.classList.add('screen--encounter');
  const node = currentNode(run)!;
  const isBoss = node.type === 'boss';
  const boss = bossOf(run, app.content);
  const floors = floorCount(app.content);
  const lastFloor = run.floor >= floors;
  const heading = isBoss
    ? `${floors > 1 && lastFloor ? 'The last boss' : 'The boss'}: ${boss.name}`
    : `${node.type === 'elite' ? 'Elite fight' : node.type === 'rival' ? 'Rival fight' : 'Fight'}, row ${node.row} of ${run.map.rows}`;
  const lead = isBoss
    ? `${boss.name} waits at the top of ${floors > 1 ? (lastFloor ? 'the last floor' : `floor ${run.floor} of ${floors}`) : 'the floor'}. ${
        lastFloor ? 'Beat it to win the run.' : `Beat it to clear the floor and climb to floor ${run.floor + 1}, with your health restored to full.`
      }`
    : node.type === 'elite'
      ? 'A tougher enemy waits here, and it may start with a bonus. You find out who when the fight starts.'
      : node.type === 'rival'
        ? NODE_TYPE_INFO.rival.description
        : 'An enemy waits here. You find out who when the fight starts.';
  const fizzles = deckFizzles(run, app.content);
  const flag = fizzleFlag(fizzles.length);

  const start = (): void => {
    if (app.act({ type: 'startFight' })) app.go();
  };

  root.append(
    app.header(`${floors > 1 ? `Floor ${run.floor} of ${floors} · ` : ''}${nodeTypeName(node.type).replace(/^./, (c) => c.toUpperCase())}`),
    app.tip('encounter') ?? '',
    runBar(app, { openDeck: false }),
    h(
      'section',
      { class: 'panel encounter' },
      node.type === 'rival' ? h('p', { class: 'rivaltag', text: 'Rival node' }) : null,
      h('div', { class: 'encounter__head' }, nodeIcon(node.type, 'encounter__icon'), h('h2', { class: 'section-title', text: heading, attrs: { 'data-autofocus': '', tabindex: '-1' } })),
      h('p', { class: 'encounter__lead', text: lead }),
      h(
        'p',
        { class: 'muted' },
        'Your deck fights in the order it is in now. Once the fight starts, the order is locked in and the result is fixed.',
      ),
      flag
        ? h(
            'p',
            { class: 'warnline' },
            `${flag} on the first pass: `,
            fizzles.map((slot) => `${nameWithMarks(cardView(run.deck[slot]!, app.content))} (position ${slot + 1})`).join(', '),
            '. Open the deck to see why.',
          )
        : null,
      h(
        'div',
        { class: 'encounter__deck' },
        h('h3', { class: 'eyebrow', text: 'Your deck, in play order' }),
        deckSoFar(run.deck, app, [], 'Your deck, in play order', fizzles),
      ),
      h(
        'div',
        { class: 'encounter__actions' },
        h('button', { class: 'btn btn--big', text: 'Open deck', attrs: { type: 'button' }, on: { click: () => app.showDeck() } }),
        h('button', {
          class: 'btn btn--fight btn--big',
          text: isBoss ? 'Fight the boss' : 'Start the fight',
          attrs: { type: 'button' },
          on: { click: start },
        }),
      ),
    ),
  );
}
