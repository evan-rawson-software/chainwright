// Rest site: heal, or upgrade one card that is not yet upgraded (showing the card before and after).

import { currentNode, restHealAmount, upgradePreview, upgradeableSlots } from '../../run';
import type { App } from '../app';
import { cardLabel, costBadge } from '../cards';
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
  const slots = upgradeableSlots(run);
  const canUpgrade = slots.length > 0;
  let busy = false;

  const doHeal = (): void => {
    if (busy) return;
    if (app.act({ type: 'restHeal' })) app.go();
  };

  const list = h('ol', { class: 'removelist', attrs: { 'aria-label': 'Your deck: choose a card to upgrade' } });
  list.hidden = true;
  const upgradeToggle = h('button', {
    class: 'btn btn--big',
    text: 'Choose a card to upgrade',
    attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'upgradelist', disabled: !canUpgrade },
    on: {
      click: () => {
        list.hidden = !list.hidden;
        upgradeToggle.setAttribute('aria-expanded', String(!list.hidden));
        upgradeToggle.textContent = list.hidden ? 'Choose a card to upgrade' : 'Hide the deck';
        if (!list.hidden) list.querySelector<HTMLButtonElement>('button')?.focus();
      },
    },
  });
  list.id = 'upgradelist';

  const upgrade = async (slot: number): Promise<void> => {
    if (busy) return;
    const { before, after } = upgradePreview(run.deck[slot]!, content);
    busy = true;
    const ok = await app.confirm({
      title: `Upgrade ${before.name}?`,
      text: `${before.name} (position ${slot + 1}) becomes ${after.name} for the rest of the run: ${after.text} You do not heal.`,
      confirm: `Upgrade to ${after.name}`,
      cancel: 'Not now',
    });
    busy = false;
    if (!ok) return;
    if (app.act({ type: 'restUpgrade', index: slot })) app.go();
  };

  list.append(
    ...slots.map((slot) => {
      const { before, after } = upgradePreview(run.deck[slot]!, content);
      return h(
        'li',
        null,
        h(
          'button',
          {
            class: `removecard type-${after.type}`,
            attrs: { type: 'button', 'aria-label': `Upgrade position ${slot + 1}: ${cardLabel(before)}, to ${cardLabel(after)}` },
            on: { click: () => void upgrade(slot) },
          },
          h('span', { class: 'removecard__pos', text: String(slot + 1) }),
          h(
            'span',
            { class: 'removecard__main' },
            h('span', { class: 'removecard__name', text: `${before.name} → ${after.name}` }),
            h('span', { class: 'removecard__meta', text: `${typeLabel(after.type)} · ${formatSeconds(before.durationMs)} → ${formatSeconds(after.durationMs)}` }),
            h('span', { class: 'removecard__text', text: `Now: ${before.text}` }),
            h('span', { class: 'removecard__text', text: `Upgraded: ${after.text}` }),
          ),
          costBadge(after.cost, 'md'),
        ),
      );
    }),
  );

  root.append(
    app.header(`Floor ${run.floor} · Rest site, row ${node.row}`),
    runBar(app),
    h(
      'p',
      { class: 'lede', attrs: { 'data-autofocus': '', tabindex: '-1' } },
      'A quiet place to stop. Choose one: rest to heal, or upgrade a card.',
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
        { class: 'panel restchoice', attrs: { 'aria-labelledby': 'rest-upgrade' } },
        h('h2', { class: 'section-title', text: 'Upgrade a card', attrs: { id: 'rest-upgrade' } }),
        h('p', { class: 'restchoice__big' }, canUpgrade ? `${slots.length} card${slots.length === 1 ? '' : 's'} can be upgraded` : 'Nothing to upgrade'),
        h(
          'p',
          { class: 'muted' },
          canUpgrade
            ? 'An upgraded card keeps its place in your order and is better for the rest of the run. A card can be upgraded once.'
            : 'Every card in your deck is already upgraded.',
        ),
        upgradeToggle,
        list,
      ),
    ),
  );
}
