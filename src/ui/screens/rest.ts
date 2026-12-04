// Rest site (DESIGN.md 5.2, 8): heal, or upgrade one card that is not yet upgraded, choosing it from
// the deck with the card shown before and after (upgradePreview, through pickerView). The heal
// amount and which cards can be upgraded come from the run module.

import { currentNode, restHealAmount, upgradeableSlots } from '../../run';
import type { App } from '../app';
import { deckPicker } from '../deckPicker';
import { h } from '../dom';
import { createPickGuard } from '../pickGuard';
import { upgradeRows } from '../pickerView';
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
  const guard = createPickGuard(() => performance.now());

  const doHeal = (): void => {
    if (app.act({ type: 'restHeal' })) app.go();
  };

  const picker = canUpgrade
    ? deckPicker({
        app,
        rows: upgradeRows(run.deck, slots, content),
        label: 'Your deck: choose a card to upgrade',
        guard,
        emptyText: 'Choose a card to see it before and after the upgrade.',
        actionLabel: (r) => `Upgrade to ${r.after?.name ?? 'its upgrade'}`,
        onPick: (r) => {
          if (app.act({ type: 'restUpgrade', index: r.slot })) app.go();
        },
      })
    : null;
  const panel = picker ? h('section', { class: 'panel rest__picker', attrs: { 'aria-label': 'Choose a card to upgrade' } }, picker) : null;
  if (panel) panel.hidden = true;
  const toggle = h('button', {
    class: 'btn btn--big',
    text: 'Choose a card to upgrade',
    attrs: { type: 'button', 'aria-expanded': 'false', disabled: !canUpgrade },
    on: {
      click: () => {
        if (!panel) return;
        panel.hidden = !panel.hidden;
        toggle.setAttribute('aria-expanded', String(!panel.hidden));
        toggle.textContent = panel.hidden ? 'Choose a card to upgrade' : 'Hide the deck';
        if (!panel.hidden) {
          guard.arm();
          panel.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
        }
      },
    },
  });

  root.append(
    app.header(`Floor ${run.floor} · Rest site, row ${node.row}`),
    app.tip('rest') ?? '',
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
        h('p', { class: 'restchoice__big' }, heal > 0 ? `Heal ${heal} health` : 'Nothing to heal'),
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
            ? 'An upgraded card keeps its place in your order and is better for the rest of the run. A card can be upgraded once. You do not heal.'
            : 'Every card in your deck is already upgraded.',
        ),
        toggle,
      ),
    ),
    panel ?? '',
  );
}
