// Before a fight: the last chance to look at or reorder the deck. The enemy stays unknown until the
// fight starts; starting it fixes the result (startFight simulates and records the battle).

import { bossOf, currentNode, deckFizzles, floorCount } from '../../run';
import { cardView, nameWithMarks } from '../cardView';
import type { App } from '../app';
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
  const heading = isBoss ? `The boss: ${boss.name}` : `${node.type === 'elite' ? 'Elite fight' : 'Fight'}, row ${node.row}`;
  const lead = isBoss
    ? `${boss.name} waits at the top of the floor. ${run.floor < floorCount(app.content) ? `Beat it to clear floor ${run.floor}.` : 'Beat it to win the run.'}`
    : node.type === 'elite'
      ? 'A tougher enemy waits here, and it may start with a bonus. You find out who when the fight starts.'
      : 'An enemy waits here. You find out who when the fight starts.';
  const fizzles = deckFizzles(run, app.content);
  const flag = fizzleFlag(fizzles.length);

  const start = (): void => {
    if (app.act({ type: 'startFight' })) app.go();
  };

  root.append(
    app.header(`Floor ${run.floor} · ${nodeTypeName(node.type).replace(/^./, (c) => c.toUpperCase())}`),
    runBar(app, { openDeck: false }),
    h(
      'section',
      { class: 'panel encounter' },
      h('h2', { class: 'section-title', text: heading, attrs: { 'data-autofocus': '', tabindex: '-1' } }),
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
