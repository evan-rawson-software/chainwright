// Event (placeholder screen for Stage 3, DESIGN.md 8 "Event"): the scene, each choice with what it
// does (unavailable ones with the reason), the event's card choices and offers, its fight, and the
// outcome before returning to the map. Everything shown comes from currentEvent,
// pendingCardChoice and pendingCardOffer; nothing here is a rule.

import { currentEvent, currentNode, describeFilter, pendingCardChoice, pendingCardOffer } from '../../run';
import { getEnemy, resolveCard, type Content } from '../../sim';
import type { EventLogEntry } from '../../run';
import type { App } from '../app';
import { fullCard } from '../cards';
import { h } from '../dom';
import { runBar } from '../runBar';

const OP_WORD = {
  removeCard: 'remove',
  upgradeCard: 'upgrade',
  duplicateCard: 'copy',
  transformCard: 'trade away',
  changeDuration: 'change',
} as const;

/** One line about what the event did (placeholder wording). */
function logLine(l: EventLogEntry, content: Content): string {
  const name = (e: Parameters<typeof resolveCard>[0]) => resolveCard(e, content).name;
  switch (l.kind) {
    case 'health':
      return l.amount >= 0 ? `Healed ${l.amount}.` : `Lost ${-l.amount} health.`;
    case 'maxHealth':
      return `Maximum health ${l.amount >= 0 ? '+' : ''}${l.amount}.`;
    case 'gold':
      return l.amount >= 0 ? `Gained ${l.amount} gold.` : `Paid ${-l.amount} gold.`;
    case 'cardAdded':
      return `${name(l.entry)} added to your deck.`;
    case 'cardRemoved':
      return `${name(l.entry)} removed from your deck.`;
    case 'cardUpgraded':
      return `${name(l.before)} upgraded to ${name(l.after)}.`;
    case 'cardDuplicated':
      return `${name(l.entry)} copied.`;
    case 'cardTransformed':
      return `${name(l.before)} became ${name(l.after)}.`;
    case 'durationChanged':
      return `${name(l.before)} now takes ${resolveCard(l.after, content).durationMs / 1000}s.`;
    case 'startingBonus':
      return `For the rest of the run you start every fight with ${Object.entries(l.bonus).map(([k, v]) => `${v} ${k}`).join(', ')}.`;
    case 'reload':
      return `Your reload now takes ${l.after / 1000}s.`;
    case 'chance':
      return '';
    case 'fight':
      return `${l.won ? 'You beat' : 'You lost to'} ${getEnemy(l.enemyId, content).name}.`;
  }
}

export function renderEvent(root: HTMLElement, app: App): void {
  const run = app.run!;
  const content = app.content;
  const v = currentEvent(run, content)!;
  const node = currentNode(run)!;
  root.classList.add('screen--event');
  const act = (ok: boolean): void => {
    if (ok) app.go();
  };
  const body: (HTMLElement | null)[] = [];

  if (v.chosen === null) {
    body.push(
      h(
        'ol',
        { class: 'removelist', attrs: { 'aria-label': 'Choices' } },
        ...v.choices.map((c) =>
          h(
            'li',
            null,
            h(
              'button',
              {
                class: 'removecard',
                attrs: { type: 'button', disabled: !c.available },
                on: { click: () => act(app.act({ type: 'chooseEventOption', index: c.index })) },
              },
              h(
                'span',
                { class: 'removecard__main' },
                h('span', { class: 'removecard__name', text: c.label }),
                h('span', { class: 'removecard__text', text: c.summary }),
                c.available ? null : h('span', { class: 'removecard__meta', text: `Unavailable: ${c.reason}` }),
              ),
            ),
          ),
        ),
      ),
    );
  } else {
    body.push(...v.outcomes.map((t) => h('p', { class: 'lede', text: t })));
    const choice = pendingCardChoice(run, content);
    const offer = pendingCardOffer(run);
    if (choice) {
      const what = choice.filter ? ` (${describeFilter(choice.filter)})` : '';
      body.push(
        h('h2', { class: 'section-title', text: `Choose a card to ${OP_WORD[choice.op]}${what}` }),
        h(
          'ol',
          { class: 'removelist' },
          ...choice.previews.map((p) =>
            h(
              'li',
              null,
              h('button', {
                class: `removecard type-${p.before.type}`,
                text: p.after ? `${p.before.name} (position ${p.slot + 1}) → ${p.after.name}: ${p.after.text}` : `${p.before.name} (position ${p.slot + 1})`,
                attrs: { type: 'button' },
                on: { click: () => act(app.act({ type: 'pickEventCard', index: p.slot })) },
              }),
            ),
          ),
        ),
      );
    } else if (offer) {
      body.push(
        h('h2', { class: 'section-title', text: offer.remaining > 1 ? `Take a card (${offer.remaining} picks left)` : 'Take a card' }),
        h(
          'div',
          { class: 'offers' },
          ...offer.offer.map((id, index) => {
            const card = resolveCard(id, content);
            return fullCard(card, { action: { label: `Take ${card.name}`, onClick: () => act(app.act({ type: 'takeEventCard', index })) } });
          }),
        ),
      );
    } else if (v.step?.kind === 'fight') {
      body.push(
        h('button', { class: 'btn btn--fight btn--big', text: 'Start the fight', attrs: { type: 'button' }, on: { click: () => act(app.act({ type: 'startFight' })) } }),
        h('button', { class: 'btn btn--big', text: 'Open deck', attrs: { type: 'button' }, on: { click: () => app.showDeck() } }),
      );
    } else if (v.done) {
      body.push(...v.log.map((l) => h('p', { class: 'muted', text: logLine(l, content) })));
      body.push(h('button', { class: 'btn btn--primary btn--big', text: 'Back to the map', attrs: { type: 'button' }, on: { click: () => act(app.act({ type: 'leaveEvent' })) } }));
    }
  }

  root.append(
    app.header(`Floor ${run.floor} · ${v.event.name}, row ${node.row}`),
    runBar(app),
    h('p', { class: 'lede', text: v.event.text, attrs: { 'data-autofocus': '', tabindex: '-1' } }),
    h('section', { class: 'panel' }, ...body),
  );
}
