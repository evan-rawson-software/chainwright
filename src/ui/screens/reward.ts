// Reward after a win: take one of three cards (it goes at the end of the deck) or skip.

import { floorCount, getNode } from '../../run';
import type { App } from '../app';
import { fullCard } from '../cards';
import { cardView } from '../cardView';
import { h } from '../dom';
import { createPickGuard } from '../pickGuard';
import { runBar } from '../runBar';
import { deckSoFar } from './draft';

export function renderReward(root: HTMLElement, app: App): void {
  const run = app.run!;
  const content = app.content;
  root.classList.add('screen--reward');
  const reward = run.reward!;
  const node = getNode(run, reward.nodeId);
  const atBoss = node.type === 'boss';
  const floors = floorCount(content);
  const lastFloor = run.floor >= floors;
  // The offer appears where the after-fight button was: a double-click must not take a card.
  const guard = createPickGuard(() => performance.now());

  const done = (ok: boolean): void => {
    if (ok) app.go();
  };
  const take = (index: number): void => {
    if (!guard.ready()) return;
    done(app.act({ type: 'takeReward', index }));
  };
  const skip = (): void => {
    if (!guard.ready()) return;
    done(app.act({ type: 'skipReward' }));
  };

  const kind = atBoss ? 'The boss drops three rare cards.' : node.type === 'elite' ? 'Elites offer rarer cards.' : node.type === 'rival' ? "A Rival node gives an elite's reward, with rarer cards." : '';
  root.append(
    app.header(`Reward · ${floors > 1 ? `Floor ${run.floor}, ` : ''}${atBoss ? 'the boss' : `row ${node.row}`}`.replace('· the', '· The'), null, h('span', { class: 'muted small hint', text: 'Take one card, or skip.' })),
    app.tip('reward') ?? '',
    runBar(app),
    h(
      'p',
      { class: 'lede', attrs: { 'data-autofocus': '', tabindex: '-1' } },
      `${kind ? `${kind} ` : ''}The card you take goes at the end of your deck, at position ${run.deck.length + 1}. A longer deck takes longer to come back around to its best cards, so skipping can be the stronger choice.`,
    ),
    h(
      'div',
      { class: 'offers', attrs: { role: 'group', 'aria-label': 'Offered cards' } },
      ...reward.offer.map((id, index) => {
        const card = cardView(id, content);
        return fullCard(card, { action: { label: `Take ${card.name}`, onClick: () => take(index) } });
      }),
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
  guard.arm();
}
