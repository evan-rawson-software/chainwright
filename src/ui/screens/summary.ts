// Run summary: victory or defeat, how far the run got (floor and row), each floor of the climb, the
// fights won, what ended it, the final deck with its upgrades, the gold, the seed, and a new run.

import type { App } from '../app';
import { cardView, nameWithMarks } from '../cardView';
import { characterArt, resourceIcon } from '../art';
import { h } from '../dom';
import { motion } from '../motion';
import { seedHref } from '../seed';
import { runSummary, type FloorStat } from '../runView';
import { deckSoFar } from './draft';
import { fightRecap, tipWithRecap } from './fightRecap';
import { sharePanel } from './share';

function floorItem(f: FloorStat, endedHere: boolean): HTMLElement {
  const state = f.cleared ? 'Boss beaten' : endedHere ? 'The run ended here' : f.reached ? 'Reached' : 'Not reached';
  const cls = f.cleared ? 'is-cleared' : endedHere ? 'is-lost' : f.reached ? '' : 'is-unreached';
  return h(
    'li',
    { class: `journey__floor ${cls}` },
    h('span', { class: 'journey__state', text: `Floor ${f.floor} · ${state}` }),
    h('span', null, h('span', { class: 'muted', text: 'Boss: ' }), h('span', { class: 'journey__name', text: f.boss })),
    h('span', { class: 'muted small', text: f.reached ? `${f.fightsWon} of ${f.fightsFought} fight${f.fightsFought === 1 ? '' : 's'} won` : 'No fights' }),
  );
}

export function renderSummary(root: HTMLElement, app: App): () => void {
  const run = app.run!;
  const s = runSummary(run, app.content);
  root.classList.add('screen--summary');
  // A figure may count (data-count, motion.ts): a tally from zero, health from its last value.
  const stat = (k: string, v: string, icon?: 'health' | 'gold', count = ''): HTMLElement[] => [
    h('dt', null, icon ? resourceIcon(icon, 'dt__icon') : null, k),
    h('dd', { text: v, attrs: count ? { 'data-count': count } : {} }),
  ];
  const several = s.floors.length > 1;
  const line = s.victory
    ? several
      ? `${s.character} climbed all ${s.floors.length} floors and beat ${s.lastBoss}, the last boss. The run is won.`
      : `${s.character} beat the boss and cleared the floor.`
    : s.draw
      ? `${s.character}'s run ended in a draw with ${s.endedBy}, which counts as a loss.`
      : s.endedByRival
        ? `${s.character}'s run was ended by ${s.endedBy}, ${s.endedByRival}.`
        : `${s.character}'s run was ended by ${s.endedBy ?? 'an enemy'}.`;
  const share = sharePanel(app);
  // After a loss or a draw, the fight that ended the run (there is no after-fight screen).
  const recap = fightRecap(app);

  root.append(
    app.header('Run summary'),
    tipWithRecap(app, null, recap) ?? '',
    recap ?? '',
    h(
      'section',
      { class: `panel result result--${s.victory ? 'win' : 'loss'}` },
      h(
        'div',
        { class: 'result__head' },
        characterArt(run.characterId, 'result__portrait'),
        h(
          'div',
          { class: 'result__headtext' },
          several ? h('p', { class: 'eyebrow', text: s.victory ? `All ${s.floors.length} floors cleared` : `Fell on floor ${run.floor} of ${s.floors.length}` }) : null,
          h('p', { class: 'result__verdict', text: s.verdict, attrs: { 'data-autofocus': '', tabindex: '-1' } }),
          h('p', { class: 'result__line', text: line }),
        ),
      ),
      h(
        'dl',
        { class: 'summary result__stats' },
        ...stat('Reached', s.reached),
        ...stat('Fights won', `${s.fightsWon} of ${s.fightsFought}`, undefined, '0,'),
        ...(s.endedBy
          ? stat('Ended by', `${s.endedBy}${s.endedByRival ? `, ${s.endedByRival}` : ''}${s.endedAt ? ` (${s.endedAt})` : ''}`)
          : []),
        ...stat('Health at the end', s.health, 'health', 'health,'),
        ...stat('Gold', String(s.gold), 'gold', '0'),
        ...stat('Seed', String(s.seed)),
      ),
      several
        ? h(
            'div',
            { class: 'result__enemy' },
            h('h2', { class: 'eyebrow', text: 'The climb' }),
            h('ol', { class: 'journey', attrs: { 'aria-label': 'Each floor of the run' } }, ...s.floors.map((f) => floorItem(f, !s.victory && f.floor === run.floor))),
          )
        : null,
      h(
        'div',
        { class: 'result__enemy' },
        h('h2', { class: 'eyebrow', text: `Final deck · ${s.deckLine}` }),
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
        share.focus ? h('button', { class: 'btn btn--big', text: 'Share as rivals', attrs: { type: 'button' }, on: { click: () => share.focus?.() } }) : null,
      ),
    ),
    share.el,
  );
  // The summary's lines arrive in order: the verdict, each figure (a term with its value), each floor.
  const result = root.querySelector('.result')!;
  const order: Element[][] = [[result.querySelector('.result__head')!]];
  const dl = result.querySelector('.result__stats')!;
  for (const dt of dl.querySelectorAll('dt')) order.push([dt, dt.nextElementSibling!]);
  for (const li of result.querySelectorAll('.journey > li')) order.push([li]);
  order.forEach((els, i) => els.forEach((e) => motion.play(e, 'line', i)));
  return share.cleanup;
}
