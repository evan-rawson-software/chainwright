// After a fight: the outcome, health before and after, the enemy and its plan, then on to the
// reward (after a win) or the run summary (after a loss or a draw).

import { battleOf, fightOpponent, type RivalView } from '../../run';
import { cardView, nameWithMarks } from '../cardView';
import type { App } from '../app';
import { h } from '../dom';
import { formatClock } from '../format';
import { rivalFightView } from '../rivalView';
import { bonusWords, eliteStoodInForRival, fightOutcome, healthLine, shownFight } from '../runView';
import { deckSoFar } from './draft';

export function renderAfterFight(root: HTMLElement, app: App): void {
  const run = app.run!;
  const content = app.content;
  root.classList.add('screen--result');
  const record = shownFight(run);
  if (!record) {
    // Nothing to show (e.g. the run moved on): go to wherever the run is.
    queueMicrotask(() => app.go());
    return;
  }
  // A scripted enemy or a rival (DESIGN.md 6.1: once fought, a rival's name, character and deck are shown).
  const enemy = fightOpponent(record, content);
  const battleBonus = battleOf(record, content).input.b.bonus;
  const o = fightOutcome(record, run.map.rows, content);
  const stat = (k: string, v: string): HTMLElement[] => [h('dt', { text: k }), h('dd', { text: v })];
  const next =
    run.phase === 'reward'
      ? h('button', {
          class: 'btn btn--primary btn--big',
          text: record.nodeType === 'boss' ? "Claim the boss's reward" : 'Choose a reward',
          attrs: { type: 'button' },
          on: { click: () => app.go() },
        })
      : h('button', {
          class: 'btn btn--primary btn--big',
          text: run.phase === 'over' ? 'See the run summary' : run.phase === 'event' ? 'Back to the event' : 'Continue',
          attrs: { type: 'button' },
          on: { click: () => app.go() },
        });

  root.append(
    app.header(`After the fight · ${o.where}`),
    app.tip('afterFight') ?? '',
    h(
      'section',
      { class: `panel result result--${o.won ? 'win' : 'loss'}` },
      h('p', { class: 'result__verdict', text: o.verdict, attrs: { 'data-autofocus': '', tabindex: '-1' } }),
      h('p', { class: 'result__line', text: `${o.line} The fight lasted ${formatClock(record.endMs)}.` }),
      h(
        'dl',
        { class: 'summary result__stats' },
        ...stat('Health before', healthLine(o.healthBefore, o.maxHealth)),
        ...stat('Health after', healthLine(o.healthAfter, o.maxHealth)),
        ...stat('Health lost', String(o.lost)),
        ...(o.won ? stat('Gold earned', o.gold > 0 ? `${o.gold} (you have ${run.gold})` : 'None from this fight') : []),
      ),
      o.eventName && o.won && run.phase !== 'over'
        ? h('p', { class: 'muted', text: `This fight was part of ${o.eventName}. ${run.phase === 'reward' ? 'After the reward, the event goes on.' : 'The event goes on.'}` })
        : null,
      enemy.rival
        ? rivalSection(app, enemy.rival)
        : h(
            'div',
            { class: 'result__enemy' },
            h('h2', { class: 'eyebrow', text: 'Your opponent' }),
            h('p', { class: 'result__enemyname', text: enemy.name }),
            h('p', { text: enemy.plan }),
            eliteStoodInForRival(run, record)
              ? h('p', { class: 'muted', text: "This was a Rival node, but no other player's deck was available for it, so an elite stood in." })
              : null,
            bonusWords(battleBonus)
              ? h('p', { class: 'muted small', text: `It started the fight with ${bonusWords(battleBonus)}.` })
              : null,
            h('p', { class: 'muted small', text: `Their deck: ${o.enemyDeck.join(', ')}.` }),
          ),
      h(
        'div',
        { class: 'result__actions' },
        next,
        h('button', { class: 'btn btn--big', text: 'Watch the fight again', attrs: { type: 'button' }, on: { click: () => app.watchAgain() } }),
      ),
    ),
  );
}

/** Who the rival was (DESIGN.md 6.1): name, character, where the deck was recorded, where it came from, and the deck. */
function rivalSection(app: App, rival: RivalView): HTMLElement {
  const v = rivalFightView(rival, app.content);
  return h(
    'div',
    { class: 'result__enemy result__rival' },
    h('h2', { class: 'eyebrow', text: 'Your opponent: a rival' }),
    h('p', { class: 'result__enemyname' }, h('bdi', { text: v.name })),
    h('p', { class: 'result__rivalchar', text: `Playing ${v.character}` }),
    h('p', { text: `${v.recorded} ${v.source}` }),
    v.extras ? h('p', { class: 'muted small', text: `${v.extras}.` }) : null,
    h('h3', { class: 'eyebrow', text: `Their deck, in play order · ${v.deckLine}` }),
    deckSoFar(rival.deck, app, [], `${v.name}'s deck, in play order`),
    h('p', { class: 'muted small', text: rival.deck.map((e) => nameWithMarks(cardView(e, app.content))).join(', ') }),
  );
}
