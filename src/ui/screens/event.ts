// Event (DESIGN.md 5.2, 8): the scene and each choice with what it does (unavailable ones with the
// reason); after choosing, the outcome and a running log, and each step in place: a card from the
// deck (with a before/after preview, and a confirmation for a removal or a transform), one of
// several offered cards, or the event's fight (which goes through the normal combat screen and comes
// back here, or to the reward first, opening with the fight's recap). Then back to the map.
// Everything shown comes from eventView, which reads currentEvent, pendingCardChoice and
// pendingCardOffer; nothing here is a rule.

import { currentNode, deckFizzles } from '../../run';
import type { App } from '../app';
import { fullCard } from '../cards';
import { deckPicker } from '../deckPicker';
import { h } from '../dom';
import { eventScreen, type EventScreen, type EventStage } from '../eventView';
import { motion } from '../motion';
import { createPickGuard, type PickGuard } from '../pickGuard';
import { runBar } from '../runBar';
import { fizzleFlag } from '../runView';
import { deckSoFar } from './draft';
import { fightRecap, tipWithRecap } from './fightRecap';

export function renderEvent(root: HTMLElement, app: App): void {
  const content = app.content;
  root.classList.add('screen--event');
  const guard = createPickGuard(() => performance.now());
  const live = h('p', { class: 'visually-hidden', attrs: { 'aria-live': 'polite' } });
  const barWrap = h('div');
  const body = h('div', { class: 'event' });

  /** Send an action; stay on this screen (re-rendered) while the run is still in this event. */
  const act = (action: Parameters<App['act']>[0], said = ''): void => {
    if (!guard.ready()) return;
    if (!app.act(action)) return;
    // The event has gone on from its fight: the recap is about what came before.
    recap?.remove();
    if (app.run?.phase !== 'event') {
      app.go();
      return;
    }
    render(true);
    motion.settle(root, app.motionKey());
    if (said) live.textContent = said;
  };

  const render = (moveFocus: boolean): void => {
    const run = app.run!;
    const m = eventScreen(run, content)!;
    barWrap.replaceChildren(runBar(app));
    body.replaceChildren(
      h(
        'section',
        { class: 'panel event__scene', attrs: { 'aria-labelledby': 'event-name' } },
        h('p', { class: 'eyebrow', text: 'Event' }),
        h('h2', { class: 'event__name', text: m.name, attrs: { id: 'event-name', tabindex: '-1', 'data-autofocus': '' } }),
        h('p', { class: 'event__text', text: m.text }),
        m.chosen ? happened(m) : null,
      ),
      stagePanel(m.stage, guard),
    );
    guard.arm();
    if (moveFocus) {
      // Done: start at the outcome (the button follows it); otherwise at the new step's heading.
      const target =
        (m.stage.kind === 'done' ? body.querySelector<HTMLElement>('.event__after') : body.querySelector<HTMLElement>('[data-step-focus]')) ??
        body.querySelector<HTMLElement>('#event-name');
      if (target) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'nearest' });
      }
    }
  };

  /** The choice made, its outcome text and what happened so far. */
  const happened = (m: EventScreen): HTMLElement =>
    h(
      'div',
      { class: 'event__after', attrs: { tabindex: '-1' } },
      h('p', { class: 'event__chose' }, h('span', { class: 'muted', text: 'You chose: ' }), h('strong', { text: m.choiceLabel ?? '' })),
      ...m.outcomes.map((t) => h('p', { class: 'event__outcome', text: t })),
      m.log.length
        ? h(
            'div',
            { class: 'event__log' },
            h('h3', { class: 'eyebrow', text: 'What happened' }),
            h('ul', { class: 'eventlog' }, ...m.log.map((l) => h('li', { text: l }))),
          )
        : null,
    );

  /** Offered cards, dealt in as they appear. */
  const dealt = (els: HTMLElement[]): HTMLElement[] => {
    motion.deal(els);
    return els;
  };

  const stagePanel = (stage: EventStage, g: PickGuard): HTMLElement => {
    const run = app.run!;
    switch (stage.kind) {
      case 'choose':
        return h(
          'section',
          { class: 'event__choices', attrs: { 'aria-labelledby': 'event-choose' } },
          h('h2', { class: 'eyebrow', text: 'What do you do?', attrs: { id: 'event-choose' } }),
          h(
            'ul',
            { class: 'choices' },
            ...stage.choices.map((c) =>
              h(
                'li',
                null,
                h(
                  'button',
                  {
                    class: `choice${c.available ? '' : ' is-unavailable'}`,
                    attrs: { type: 'button', disabled: !c.available },
                    on: { click: () => act({ type: 'chooseEventOption', index: c.index }, `You chose: ${c.label}.`) },
                  },
                  h('span', { class: 'choice__label', text: c.label }),
                  h('span', { class: 'choice__summary', text: c.summary }),
                  c.available ? null : h('span', { class: 'choice__why' }, h('strong', { text: 'Unavailable: ' }), c.reason ?? ''),
                ),
              ),
            ),
          ),
        );

      case 'pickCard': {
        const w = stage.words;
        return h(
          'section',
          { class: 'panel event__step', attrs: { 'aria-labelledby': 'event-step' } },
          h(
            'h2',
            { class: 'section-title', attrs: { id: 'event-step', tabindex: '-1', 'data-step-focus': '' } },
            stage.remaining > 1 ? `${w.title} (${stage.remaining} to choose)` : w.title,
          ),
          h('p', { class: 'muted', text: [w.hint, stage.filterText].filter(Boolean).join(' ') }),
          deckPicker({
            app,
            rows: stage.rows,
            label: `Your deck: ${w.title.toLowerCase()}`,
            guard: g,
            emptyText: w.confirms ? 'Choose a card from your deck. You confirm before it happens.' : 'Choose a card from your deck to see it before and after.',
            actionLabel: (r) => w.action(r.card, r.after),
            confirm: w.confirms
              ? (r) => ({
                  title: `${w.action(r.card, r.after)}?`,
                  text: `${r.card.name} (position ${r.slot + 1}): ${w.hint}`,
                  confirm: w.action(r.card, r.after),
                  cancel: 'Choose again',
                  danger: true,
                })
              : undefined,
            onPick: (r) => act({ type: 'pickEventCard', index: r.slot }, `${w.action(r.card, r.after)}: done.`),
          }),
        );
      }

      case 'takeCard':
        return h(
          'section',
          { class: 'event__step', attrs: { 'aria-labelledby': 'event-step' } },
          h(
            'h2',
            { class: 'section-title', attrs: { id: 'event-step', tabindex: '-1', 'data-step-focus': '' } },
            stage.remaining > 1 ? `Take a card (${stage.remaining} picks left)` : 'Take a card',
          ),
          h('p', { class: 'muted', text: `The card you take goes at the end of your deck, at position ${run.deck.length + 1}.` }),
          h(
            'div',
            { class: 'offers', attrs: { role: 'group', 'aria-label': 'Offered cards' } },
            ...dealt(
              stage.offer.map((card, index) => {
                const el: HTMLElement = fullCard(card, {
                  action: {
                    label: `Take ${card.name}`,
                    onClick: () => {
                      if (guard.ready()) motion.travel(el);
                      act({ type: 'takeEventCard', index }, `Took ${card.name}.`);
                    },
                  },
                });
                return el;
              }),
            ),
          ),
        );

      case 'fight': {
        const fizzles = deckFizzles(run, content);
        const flag = fizzleFlag(fizzles.length);
        return h(
          'section',
          { class: 'panel encounter event__step', attrs: { 'aria-labelledby': 'event-step' } },
          h('h2', { class: 'section-title', text: stage.title, attrs: { id: 'event-step', tabindex: '-1', 'data-step-focus': '' } }),
          h('p', { class: 'encounter__lead', text: stage.text }),
          flag ? h('p', { class: 'warnline', text: `${flag} on the first pass. Open the deck to see why.` }) : null,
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
              text: 'Start the fight',
              attrs: { type: 'button' },
              on: { click: () => act({ type: 'startFight' }) },
            }),
          ),
        );
      }

      case 'done':
        return h(
          'section',
          { class: 'event__step event__done' },
          h('button', {
            class: 'btn btn--primary btn--big',
            text: 'Back to the map',
            attrs: { type: 'button' },
            on: { click: () => act({ type: 'leaveEvent' }) },
          }),
        );
    }
  };

  const run = app.run!;
  const node = currentNode(run)!;
  // Back from the event's fight (one that gave no reward): its recap.
  const recap = fightRecap(app);
  root.append(app.header(`Floor ${run.floor} · Event, row ${node.row}`), tipWithRecap(app, 'event', recap) ?? '', recap ?? '', barWrap, body, live);
  render(false);
}
