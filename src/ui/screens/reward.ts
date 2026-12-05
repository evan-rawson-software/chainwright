// Reward after a win: take one of three cards (it goes at the end of the deck) or skip. It opens
// with the recap of the fight it rewards (fightRecap.ts): there is no after-fight screen.

import { floorCount, getNode } from '../../run';
import type { App } from '../app';
import { fullCard } from '../cards';
import { cardView } from '../cardView';
import { h } from '../dom';
import { motion } from '../motion';
import { createPickGuard } from '../pickGuard';
import { runBar } from '../runBar';
import { deckSoFar } from './draft';
import { fightRecap, tipWithRecap } from './fightRecap';

export function renderReward(root: HTMLElement, app: App): void {
  const run = app.run!;
  const content = app.content;
  root.classList.add('screen--reward');
  const reward = run.reward!;
  const node = getNode(run, reward.nodeId);
  const atBoss = node.type === 'boss';
  const floors = floorCount(content);
  const lastFloor = run.floor >= floors;
  // The offer appears straight after the fight (where a click meant for the fight screen's button
  // may land): a double-click must not take a card.
  const guard = createPickGuard(() => performance.now());

  const done = (ok: boolean): void => {
    if (ok) app.go();
  };
  const take = (index: number): void => {
    if (!guard.ready()) return;
    motion.travel(offers[index] ?? null);
    done(app.act({ type: 'takeReward', index }));
  };
  const skip = (): void => {
    if (!guard.ready()) return;
    done(app.act({ type: 'skipReward' }));
  };

  const offers = reward.offer.map((id, index) => {
    const card = cardView(id, content);
    return fullCard(card, { action: { label: `Take ${card.name}`, onClick: () => take(index) } });
  });
  const recap = fightRecap(app);
  const kind = atBoss ? 'The boss drops three rare cards.' : node.type === 'elite' ? 'Elites offer rarer cards.' : node.type === 'rival' ? "A Rival node gives an elite's reward, with rarer cards." : '';
  root.append(
    app.header(`Reward · ${floors > 1 ? `Floor ${run.floor}, ` : ''}${atBoss ? 'the boss' : `row ${node.row}`}`.replace('· the', '· The'), null, h('span', { class: 'muted small hint', text: 'Take one card, or skip.' })),
    tipWithRecap(app, 'reward', recap) ?? '',
    recap ?? '',
    runBar(app),
    h(
      'p',
      { class: 'lede', attrs: { 'data-autofocus': '', tabindex: '-1' } },
      `${kind ? `${kind} ` : ''}The card you take goes at the end of your deck, at position ${run.deck.length + 1}. A longer deck takes longer to come back around to its best cards, so skipping can be the stronger choice.`,
    ),
    h(
      'div',
      { class: 'offers', attrs: { role: 'group', 'aria-label': 'Offered cards' } },
      ...offers,
    ),
    h(
      'div',
      { class: 'reward__skip' },
      h('button', {
        class: 'btn btn--big',
        // Only the last floor's boss ends the run; an earlier boss leads to the next floor.
        text: atBoss ? (lastFloor ? 'Skip the card and finish the run' : `Skip the card and go on to floor ${run.floor + 1}`) : 'Skip this reward',
        attrs: { type: 'button' },
        on: { click: skip },
      }),
    ),
    h(
      'section',
      { class: 'panel decksofar', attrs: { 'aria-label': 'Your deck' } },
      h('div', { class: 'panel__head' }, h('h2', { class: 'eyebrow', text: 'Your deck' }), h('span', { class: 'muted small', text: 'A new card goes in the dashed slot' })),
      deckSoFar(run.deck, app, ['New card'], 'Your deck'),
    ),
  );
  motion.deal(offers);
  guard.arm();
}
