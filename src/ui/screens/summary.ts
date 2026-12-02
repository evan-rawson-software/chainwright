// Run summary: victory or defeat, how far the run got, the fights won, what ended it, the final
// deck, the seed, and a new run.

import type { App } from '../app';
import { cardView, nameWithMarks } from '../cardView';
import { h } from '../dom';
import { seedHref } from '../seed';
import { runSummary } from '../runView';
import { deckSoFar } from './draft';

export function renderSummary(root: HTMLElement, app: App): void {
  const run = app.run!;
  const s = runSummary(run, app.content);
  root.classList.add('screen--summary');
  const stat = (k: string, v: string): HTMLElement[] => [h('dt', { text: k }), h('dd', { text: v })];
  const line = s.victory
    ? s.floor
      ? `${s.character} beat the last boss and cleared every floor.`
      : `${s.character} beat the boss and cleared the floor.`
    : s.draw
      ? `${s.character}'s run ended in a draw with ${s.endedBy}, which counts as a loss.`
      : `${s.character}'s run was ended by ${s.endedBy ?? 'an enemy'}.`;

  root.append(
    app.header('Run summary'),
    h(
      'section',
      { class: `panel result result--${s.victory ? 'win' : 'loss'}` },
      h('p', { class: 'result__verdict', text: s.verdict, attrs: { 'data-autofocus': '', tabindex: '-1' } }),
      h('p', { class: 'result__line', text: line }),
      h(
        'dl',
        { class: 'summary result__stats' },
        ...stat('Reached', s.reached),
        ...stat('Fights won', `${s.fightsWon} of ${s.fightsFought}`),
        ...(s.endedBy ? stat('Ended by', s.endedBy) : []),
        ...(s.floor ? stat('Floor', s.floor) : []),
        ...stat('Health at the end', s.health),
        ...stat('Gold', String(s.gold)),
        ...stat('Seed', String(s.seed)),
      ),
      h(
        'div',
        { class: 'result__enemy' },
        h('h2', { class: 'eyebrow', text: `Final deck · ${s.deck.length} card${s.deck.length === 1 ? '' : 's'}` }),
        deckSoFar(s.deck, app, [], 'Final deck'),
        h('p', { class: 'muted small', text: s.deck.map((e) => nameWithMarks(cardView(e, app.content))).join(', ') }),
      ),
      h(
        'div',
        { class: 'result__actions' },
        h('button', {
          class: 'btn btn--primary btn--big',
          text: 'New run',
          attrs: { type: 'button' },
          on: { click: () => app.showSelect() },
        }),
        h('a', { class: 'btn btn--big btn--link', text: 'Play this seed again', attrs: { href: seedHref(s.seed) } }),
      ),
    ),
  );
}
