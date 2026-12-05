// Shop (DESIGN.md 5.2, 8): the five cards with their prices, card removal and (Part B) a card
// upgrade with their prices, the player's gold, and a way to leave. Every price, availability and reason comes from shopView;
// nothing here is a rule. Buying re-renders in place (so the page does not jump), with the
// double-click guard re-armed each time.

import { currentNode, shopView, upgradeableSlots } from '../../run';
import type { App } from '../app';
import { cardView } from '../cardView';
import { fullCard } from '../cards';
import { deckPicker } from '../deckPicker';
import { resourceIcon } from '../art';
import { h } from '../dom';
import { motion } from '../motion';
import { createPickGuard } from '../pickGuard';
import { removalRows, upgradeRows } from '../pickerView';
import { runBar } from '../runBar';
import { removalStatus, serviceStatus, shopItemStatus, shopRulesLine, upgradeStatus } from '../shopView';

export function renderShop(root: HTMLElement, app: App): void {
  const content = app.content;
  root.classList.add('screen--shop');
  const guard = createPickGuard(() => performance.now());
  const live = h('p', { class: 'visually-hidden', attrs: { 'aria-live': 'polite' } });
  const body = h('div', { class: 'shop' });
  const barWrap = h('div');
  const open = { removal: false, upgrade: false };

  const leave = (): void => {
    if (app.act({ type: 'leaveShop' })) app.go();
  };

  /** After an action: stay here (re-render) while the run is still in this shop, else follow it. */
  const after = (ok: boolean, focus: string, said: string): void => {
    if (!ok) return;
    if (app.run?.phase !== 'shop') {
      app.go();
      return;
    }
    render();
    motion.settle(root, app.motionKey());
    live.textContent = said;
    const el = body.querySelector<HTMLElement>(focus);
    if (el) {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'nearest' });
    }
  };

  const buy = (index: number): void => {
    if (!guard.ready()) return;
    const v = shopView(app.run!, content)!;
    const it = v.items[index]!;
    motion.travel(body.querySelector<HTMLElement>(`[data-item="${index}"]`));
    const ok = app.act({ type: 'buyCard', index });
    after(ok, `[data-item="${index}"]`, `Bought ${it.card.name} for ${it.price} gold. It goes at the end of your deck. You have ${app.run?.gold ?? 0} gold.`);
  };

  const render = (): HTMLElement[] => {
    const run = app.run!;
    const v = shopView(run, content)!;
    barWrap.replaceChildren(runBar(app));

    const items = v.items.map((it) => {
      const s = shopItemStatus(it);
      const card = fullCard(cardView(it.cardId, content), {
        note: h(
          'div',
          { class: `price${it.canBuy ? '' : ' price--off'}` },
          h('span', { class: 'price__amt' }, resourceIcon('gold', 'price__icon'), h('strong', { text: String(it.price) }), ' gold'),
          s.tag ? h('span', { class: `tag tag--${s.tone}`, text: s.tag }) : null,
          s.reason ? h('span', { class: 'price__why', text: s.reason }) : null,
        ),
        action: {
          label: s.button,
          disabled: !it.canBuy,
          ariaLabel: it.canBuy ? `${s.button}: ${it.card.name}` : `${it.card.name}: ${s.reason ?? s.button}`,
          onClick: () => buy(it.index),
        },
      });
      card.classList.add('shopitem');
      card.classList.toggle('is-off', !it.canBuy);
      card.dataset.item = String(it.index);
      card.tabIndex = -1;
      return card;
    });

    const removalPicker = v.removal.canBuy
      ? deckPicker({
          app,
          rows: removalRows(run.deck, v.removal, content),
          label: 'Your deck: choose a card to remove',
          guard,
          emptyText: 'Choose the card to remove. You confirm before paying.',
          actionLabel: (r) => `Remove ${r.card.name} for ${v.removal.price} gold`,
          confirm: (r) => ({
            title: `Remove ${r.card.name}?`,
            text: `${r.card.name} (position ${r.slot + 1}) leaves your deck for the rest of the run. You pay ${v.removal.price} gold (you have ${v.gold}). Card removal can be bought once per visit.`,
            confirm: `Remove for ${v.removal.price} gold`,
            cancel: 'Keep it',
            danger: true,
          }),
          onPick: (r) => {
            open.removal = false;
            after(app.act({ type: 'buyRemoval', index: r.slot }), '#shop-removal', `Removed ${r.card.name} for ${v.removal.price} gold. You have ${app.run?.gold ?? 0} gold.`);
          },
        })
      : null;
    // The shared picker shows the chosen card before and after its upgrade.
    const upgradePicker = v.upgrade.canBuy
      ? deckPicker({
          app,
          rows: upgradeRows(run.deck, upgradeableSlots(run), content),
          label: 'Your deck: choose a card to upgrade',
          guard,
          emptyText: 'Choose a card to see it before and after the upgrade. You confirm before paying.',
          actionLabel: (r) => `Upgrade to ${r.after?.name ?? 'its upgrade'} for ${v.upgrade.price} gold`,
          confirm: (r) => ({
            title: `Upgrade ${r.card.name}?`,
            text: `${r.card.name} (position ${r.slot + 1}) becomes ${r.after?.name ?? 'its upgrade'} for the rest of the run, in the same place in your order. You pay ${v.upgrade.price} gold (you have ${v.gold}). One card upgrade can be bought per visit.`,
            confirm: `Upgrade for ${v.upgrade.price} gold`,
            cancel: 'Not now',
          }),
          onPick: (r) => {
            open.upgrade = false;
            after(
              app.act({ type: 'buyUpgrade', index: r.slot }),
              '#shop-upgrade',
              `Upgraded ${r.card.name} to ${r.after?.name ?? 'its upgrade'} for ${v.upgrade.price} gold. You have ${app.run?.gold ?? 0} gold.`,
            );
          },
        })
      : null;

    /** Card removal or a card upgrade: a heading, the price and status, and a toggle for the deck picker. */
    const service = (
      key: 'removal' | 'upgrade',
      title: string,
      blurb: string,
      openText: string,
      view: { price: number; bought: boolean; canBuy: boolean },
      status: ReturnType<typeof serviceStatus>,
      picker: HTMLElement | null,
    ): HTMLElement => {
      if (picker) picker.hidden = !open[key];
      const toggle = picker
        ? h('button', {
            class: 'btn btn--big',
            text: open[key] ? 'Hide the deck' : openText,
            attrs: { type: 'button', 'aria-expanded': String(open[key]) },
            on: {
              click: () => {
                open[key] = !open[key];
                picker.hidden = !open[key];
                toggle!.setAttribute('aria-expanded', String(open[key]));
                toggle!.textContent = open[key] ? 'Hide the deck' : openText;
                if (open[key]) picker.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
              },
            },
          })
        : null;
      return h(
        'section',
        { class: `panel shop__service shop__${key}`, attrs: { 'aria-labelledby': `shop-${key}-title`, id: `shop-${key}`, tabindex: '-1' } },
        h(
          'div',
          { class: 'shop__servicehead' },
          h(
            'div',
            null,
            h('h2', { class: 'section-title', attrs: { id: `shop-${key}-title` } }, title),
            h('p', { class: 'muted', text: blurb }),
          ),
          h(
            'div',
            { class: `price${view.canBuy ? '' : ' price--off'}` },
            // Once bought, the run's price may already be the next visit's: show only that it was bought.
            view.bought ? null : h('span', { class: 'price__amt' }, resourceIcon('gold', 'price__icon'), h('strong', { text: String(view.price) }), ' gold'),
            status.tag ? h('span', { class: `tag tag--${status.tone}`, text: status.tag }) : null,
          ),
        ),
        status.reason ? h('p', { class: 'price__why', text: status.reason }) : null,
        toggle,
        picker,
      );
    };

    body.replaceChildren(
      h(
        'section',
        { class: 'panel shop__intro', attrs: { 'aria-label': 'Your gold' } },
        h(
          'div',
          { class: 'goldbig' },
          h('span', { class: 'goldbig__k' }, resourceIcon('gold', 'goldbig__icon'), 'Your gold'),
          h('span', { class: 'goldbig__v', text: String(v.gold), attrs: { 'data-count': 'gold' } }),
        ),
        h(
          'p',
          { class: 'lede' },
          shopRulesLine(v),
        ),
      ),
      h(
        'section',
        { class: 'shop__stock', attrs: { 'aria-labelledby': 'shop-cards' } },
        h('h2', { class: 'eyebrow', text: 'Cards for sale', attrs: { id: 'shop-cards' } }),
        h('div', { class: 'shopgrid' }, ...items),
      ),
      service('removal', 'Card removal', 'Take one card out of your deck for good.', 'Choose a card to remove', v.removal, removalStatus(v.removal), removalPicker),
      service('upgrade', 'Card upgrade', 'Upgrade one card that is not yet upgraded. It keeps its place in your order.', 'Choose a card to upgrade', v.upgrade, upgradeStatus(v.upgrade), upgradePicker),
      h(
        'div',
        { class: 'shop__leave' },
        h('button', { class: 'btn btn--primary btn--big', text: 'Leave the shop', attrs: { type: 'button' }, on: { click: leave } }),
      ),
    );
    guard.arm();
    return items;
  };

  const run = app.run!;
  const node = currentNode(run)!;
  root.append(
    app.header(
      `Floor ${run.floor} · Shop, row ${node.row}`,
      null,
      h('button', { class: 'btn', text: 'Leave the shop', attrs: { type: 'button' }, on: { click: leave } }),
    ),
    app.tip('shop') ?? '',
    barWrap,
    h('p', { class: 'lede', attrs: { 'data-autofocus': '', tabindex: '-1' } }, 'A trader has set out a stall by the road.'),
    body,
    live,
  );
  // The stock is dealt in once, when the shop opens (not again after each purchase).
  motion.deal(render());
}
