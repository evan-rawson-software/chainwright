// The fight recap (DESIGN.md 8, "After a fight"): there is no screen between a run's fight and
// what follows it, so the screen the game lands on (the reward, the event, the run summary) opens
// with this: one row with the outcome, then the length, health lost and health now, gold earned
// and a button to watch the fight again; under it, the opponent's details folded away (for a rival,
// DESIGN.md 6.1: name, character and deck, named in the fold's summary line, which also says when
// the fight was part of an event). Two rows on a wide screen, so the screen's own content (the
// reward's cards) stays in view.

import { battleOf, fightOpponent, type FightRecord, type RivalView } from '../../run';
import type { TipId } from '../../tutorial';
import { cardView, nameWithMarks } from '../cardView';
import type { App } from '../app';
import { opponentArt, rivalArt } from '../art';
import { h } from '../dom';
import { motion } from '../motion';
import { rivalFightView } from '../rivalView';
import { bonusWords, eliteStoodInForRival, fightOutcome, healthLine, recapFight } from '../runView';
import { deckSoFar } from './draft';

/**
 * The recap of the fight this screen follows (recapFight), or null when there is none. When the
 * screen was reached straight from the fight (app.arrivedFromFight), its outcome line is where focus
 * starts, so the outcome is read first and the screen's own content follows.
 */
export function fightRecap(app: App): HTMLElement | null {
  const run = app.run;
  if (!run) return null;
  const record = recapFight(run);
  if (!record) return null;
  const content = app.content;
  const o = fightOutcome(record, run.map.rows, content);
  // Each figure counts: a tally from zero, health from what it was before the fight (motion.ts).
  const figure = (k: string, v: string, count = ''): HTMLElement =>
    h('div', { class: 'recap__fig' }, h('dt', { text: k }), h('dd', { text: v, attrs: count ? { 'data-count': count } : {} }));
  const focus = app.arrivedFromFight;
  const el = h(
    'section',
    { class: `panel recap recap--${o.won ? 'win' : 'loss'}`, attrs: { 'aria-label': 'The fight' } },
    h(
      'div',
      { class: 'recap__head' },
      h(
        'p',
        // On a wide screen the line never wraps: a long name is cut short on screen (a screen reader
        // still reads it in full), and the opponent is named in full in the summary line below. No
        // title: on the focused line it would be read a second time, as its description.
        { class: 'recap__line', attrs: { tabindex: '-1', ...(focus ? { 'data-autofocus': '' } : {}) } },
        h('span', { class: 'recap__verdict', text: o.verdict }),
        ' ',
        h('span', { class: 'recap__text', text: o.recap }),
      ),
      h(
        'dl',
        { class: 'recap__figs' },
        figure('Length', o.length),
        figure('Health lost', String(o.lost), '0'),
        figure('Health now', healthLine(o.healthAfter, o.maxHealth), 'health,'),
        o.won ? figure('Gold earned', o.gold > 0 ? `${o.gold} (you have ${run.gold})` : 'None from this fight', o.gold > 0 ? '0,gold' : '') : null,
      ),
      h('button', { class: 'btn btn--small recap__watch', text: 'Watch the fight again', attrs: { type: 'button' }, on: { click: () => app.watchAgain() } }),
    ),
    opponentDetails(
      app,
      record,
      o.where,
      o.eventName && o.won && run.phase !== 'over'
        ? ` · Part of ${o.eventName}: ${run.phase === 'reward' ? 'after the reward, the event goes on' : 'the event goes on'}.`
        : '',
    ),
  );
  // The lines arrive in order: the outcome, each figure, the replay button, the opponent.
  const head = el.querySelector('.recap__head')!;
  motion.lines([head.querySelector('.recap__line')!, ...head.querySelectorAll('.recap__fig'), ...head.querySelectorAll('.recap__watch'), ...el.querySelectorAll(':scope > details')]);
  return el;
}

/**
 * The tip a screen with a recap shows: its own, or else (its own seen or off) the after-fight tip, so
 * a new player never gets two at once. Ask only once per render (a tip asked for is recorded as shown).
 */
export function tipWithRecap(app: App, own: TipId | null, recap: HTMLElement | null): HTMLElement | null {
  const tip = own ? app.tip(own) : null;
  return tip ?? (recap ? app.tip('afterFight') : null);
}

/** The opponent, folded away until asked for; `eventNote` ends the summary line. */
function opponentDetails(app: App, record: FightRecord, where: string, eventNote: string): HTMLElement {
  const whereLine = h('p', { class: 'muted small', text: `Where: ${where}.` });
  const content = app.content;
  const enemy = fightOpponent(record, content);
  if (enemy.rival) {
    const v = rivalFightView(enemy.rival, content);
    return h(
      'details',
      { class: 'recap__opponent result__rival' },
      h('summary', null, 'Your opponent: ', h('bdi', { text: v.name }), `, a rival playing ${v.character} — see their deck${eventNote}`),
      rivalBody(app, enemy.rival, whereLine),
    );
  }
  const run = app.run!;
  const bonus = bonusWords(battleOf(record, content).input.b.bonus);
  const o = fightOutcome(record, run.map.rows, content);
  return h(
    'details',
    { class: 'recap__opponent' },
    h('summary', null, `Your opponent: ${enemy.name} — their plan and deck${eventNote}`),
    h(
      'div',
      { class: 'recap__body' },
      h('div', { class: 'recap__who' }, opponentArt(enemy, 'recap__portrait'), h('div', null, whereLine, h('p', { text: enemy.plan }))),
      eliteStoodInForRival(run, record)
        ? h('p', { class: 'muted', text: "This was a Rival node, but no other player's deck was available for it, so an elite stood in." })
        : null,
      bonus ? h('p', { class: 'muted small', text: `It started the fight with ${bonus}.` }) : null,
      h('p', { class: 'muted small', text: `Their deck: ${o.enemyDeck.join(', ')}.` }),
    ),
  );
}

/** Who the rival was (DESIGN.md 6.1): name, character, where the deck was recorded, where it came from, and the deck. */
function rivalBody(app: App, rival: RivalView, whereLine: HTMLElement): HTMLElement {
  const v = rivalFightView(rival, app.content);
  return h(
    'div',
    { class: 'recap__body' },
    h(
      'div',
      { class: 'recap__who' },
      rivalArt(rival.characterId, 'recap__portrait'),
      h('div', null, whereLine, h('p', { class: 'result__enemyname' }, h('bdi', { text: v.name })), h('p', { class: 'result__rivalchar', text: `Playing ${v.character}` })),
    ),
    h('p', { text: `${v.recorded} ${v.source}` }),
    v.extras ? h('p', { class: 'muted small', text: `${v.extras}.` }) : null,
    h('h3', { class: 'eyebrow', text: `Their deck, in play order · ${v.deckLine}` }),
    deckSoFar(rival.deck, app, [], `${v.name}'s deck, in play order`),
    h('p', { class: 'muted small', text: rival.deck.map((e) => nameWithMarks(cardView(e, app.content))).join(', ') }),
  );
}
