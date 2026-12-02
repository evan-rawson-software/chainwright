// Rest site: heal, or remove one card from the deck (never below one card).

import { canRemoveCard, currentNode, restHealAmount } from '../../run';
import { getCard } from '../../sim';
import type { App } from '../app';
import { cardLabel, costBadge } from '../cards';
import { confirmDialog } from '../confirm';
import { h } from '../dom';
import { formatSeconds, typeLabel } from '../format';
import { runBar } from '../runBar';
import { healthLine } from '../runView';

export function renderRest(root: HTMLElement, app: App): void {
  const run = app.run!;
  const content = app.content;
  root.classList.add('screen--rest');
  const node = currentNode(run)!;
  const heal = restHealAmount(run, content);
  const canRemove = canRemoveCard(run);
  let busy = false;

  const doHeal = (): void => {
    if (busy) return;
    if (app.act({ type: 'restHeal' })) app.go();
  };

  const list = h('ol', { class: 'removelist', attrs: { 'aria-label': 'Your deck: choose a card to remove' } });
  list.hidden = true;
  const removeToggle = h('button', {
    class: 'btn btn--big',
    text: 'Choose a card to remove',
    attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'removelist', disabled: !canRemove },
    on: {
      click: () => {
        list.hidden = !list.hidden;
        removeToggle.setAttribute('aria-expanded', String(!list.hidden));
        removeToggle.textContent = list.hidden ? 'Choose a card to remove' : 'Hide the deck';
        if (!list.hidden) list.querySelector<HTMLButtonElement>('button')?.focus();
      },
    },
  });
  list.id = 'removelist';

  const remove = async (slot: number): Promise<void> => {
    if (busy) return;
    const card = getCard(run.deck[slot]!, content);
    busy = true;
    const ok = await confirmDialog({
      title: `Remove ${card.name}?`,
      text: `${card.name} (position ${slot + 1}) leaves your deck for the rest of the run. Your deck goes from ${run.deck.length} cards to ${run.deck.length - 1}, and you do not heal.`,
      confirm: `Remove ${card.name}`,
      cancel: 'Keep it',
      danger: true,
    });
    busy = false;
    if (!ok) return;
    if (app.act({ type: 'restRemove', index: slot })) app.go();
  };

  list.append(
    ...run.deck.map((id, slot) => {
      const card = getCard(id, content);
      return h(
        'li',
        null,
        h(
          'button',
          {
            class: `removecard type-${card.type}`,
            attrs: { type: 'button', 'aria-label': `Remove position ${slot + 1}: ${cardLabel(card)}` },
            on: { click: () => void remove(slot) },
          },
          h('span', { class: 'removecard__pos', text: String(slot + 1) }),
          h(
            'span',
            { class: 'removecard__main' },
            h('span', { class: 'removecard__name', text: card.name }),
            h('span', { class: 'removecard__meta', text: `${typeLabel(card.type)} · ${formatSeconds(card.durationMs)}` }),
            h('span', { class: 'removecard__text', text: card.text }),
          ),
          costBadge(card.cost, 'md'),
        ),
      );
    }),
  );

  root.append(
    app.header(`Floor 1 · Rest site, row ${node.row}`),
    runBar(app),
    h(
      'p',
      { class: 'lede', attrs: { 'data-autofocus': '', tabindex: '-1' } },
      'A quiet place to stop. Choose one: rest to heal, or take a card out of your deck.',
    ),
    h(
      'div',
      { class: 'restchoices' },
      h(
        'section',
        { class: 'panel restchoice', attrs: { 'aria-labelledby': 'rest-heal' } },
        h('h2', { class: 'section-title', text: 'Rest', attrs: { id: 'rest-heal' } }),
        h(
          'p',
          { class: 'restchoice__big' },
          heal > 0 ? `Heal ${heal} health` : 'Nothing to heal',
        ),
        h(
          'p',
          { class: 'muted' },
          heal > 0
            ? `Health goes from ${healthLine(run.health, run.maxHealth)} to ${healthLine(run.health + heal, run.maxHealth)}.`
            : `You are at full health (${healthLine(run.health, run.maxHealth)}), so resting heals nothing.`,
        ),
        h('button', {
          class: 'btn btn--primary btn--big restchoice__go',
          text: heal > 0 ? `Rest and heal ${heal}` : 'Rest anyway',
          attrs: { type: 'button' },
          on: { click: doHeal },
        }),
      ),
      h(
        'section',
        { class: 'panel restchoice', attrs: { 'aria-labelledby': 'rest-remove' } },
        h('h2', { class: 'section-title', text: 'Remove a card', attrs: { id: 'rest-remove' } }),
        h('p', { class: 'restchoice__big' }, canRemove ? `${run.deck.length} cards now` : 'Only one card left'),
        h(
          'p',
          { class: 'muted' },
          canRemove
            ? 'A shorter deck comes back around to its best cards sooner. The card is gone for the rest of the run.'
            : 'Your deck has only one card, and a deck can never be empty, so you cannot remove one.',
        ),
        removeToggle,
        list,
      ),
    ),
  );
}
