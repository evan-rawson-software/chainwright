// Shop (DESIGN.md 5.2, 8): the five cards with their prices, card removal with its price, the
// player's gold, and a way to leave. Every price, availability and reason comes from shopView;
// nothing here is a rule. Buying re-renders in place (so the page does not jump), with the
// double-click guard re-armed each time.

import { currentNode, shopView } from '../../run';
import type { App } from '../app';
import { cardView } from '../cardView';
import { fullCard } from '../cards';
import { deckPicker } from '../deckPicker';
import { h } from '../dom';
import { createPickGuard } from '../pickGuard';
import { removalRows } from '../pickerView';
import { runBar } from '../runBar';
import { removalStatus, shopItemStatus } from '../shopView';

export function renderShop(root: HTMLElement, app: App): void {
  const content = app.content;
  root.classList.add('screen--shop');
  const guard = createPickGuard(() => performance.now());
  const live = h('p', { class: 'visually-hidden', attrs: { 'aria-live': 'polite' } });
  const body = h('div', { class: 'shop' });
  const barWrap = h('div');
  let removalOpen = false;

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
    const ok = app.act({ type: 'buyCard', index });
    after(ok, `[data-item="${index}"]`, `Bought ${it.card.name} for ${it.price} gold. It goes at the end of your deck. You have ${app.run?.gold ?? 0} gold.`);
  };

  const render = (): void => {
    const run = app.run!;
    const v = shopView(run, content)!;
    const removal = removalStatus(v.removal);
    barWrap.replaceChildren(runBar(app));

    const items = v.items.map((it) => {
      const s = shopItemStatus(it);
      const card = fullCard(cardView(it.cardId, content), {
        note: h(
          'div',
          { class: `price${it.canBuy ? '' : ' price--off'}` },
          h('span', { class: 'price__amt' }, h('strong', { text: String(it.price) }), ' gold'),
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

    const picker = v.removal.canBuy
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
            removalOpen = false;
            after(app.act({ type: 'buyRemoval', index: r.slot }), '#shop-removal', `Removed ${r.card.name} for ${v.removal.price} gold. You have ${app.run?.gold ?? 0} gold.`);
          },
        })
      : null;
    if (picker) picker.hidden = !removalOpen;
    const toggle = v.removal.canBuy
      ? h('button', {
          class: 'btn btn--big',
          text: removalOpen ? 'Hide the deck' : 'Choose a card to remove',
          attrs: { type: 'button', 'aria-expanded': String(removalOpen) },
          on: {
            click: () => {
              removalOpen = !removalOpen;
              picker!.hidden = !removalOpen;
              toggle!.setAttribute('aria-expanded', String(removalOpen));
              toggle!.textContent = removalOpen ? 'Hide the deck' : 'Choose a card to remove';
              if (removalOpen) picker!.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
            },
          },
        })
      : null;

    body.replaceChildren(
      h(
        'section',
        { class: 'panel shop__intro', attrs: { 'aria-label': 'Your gold' } },
        h(
          'div',
          { class: 'goldbig' },
          h('span', { class: 'goldbig__k', text: 'Your gold' }),
          h('span', { class: 'goldbig__v', text: String(v.gold) }),
        ),
        h(
          'p',
          { class: 'lede' },
          'Each card can be bought once, and a bought card goes at the end of your deck. Card removal can be bought once per visit, and its price rises each time you buy it.',
        ),
      ),
      h(
        'section',
        { class: 'shop__stock', attrs: { 'aria-labelledby': 'shop-cards' } },
        h('h2', { class: 'eyebrow', text: 'Cards for sale', attrs: { id: 'shop-cards' } }),
        h('div', { class: 'shopgrid' }, ...items),
      ),
      h(
        'section',
        { class: 'panel shop__removal', attrs: { 'aria-labelledby': 'shop-removal-title', id: 'shop-removal', tabindex: '-1' } },
        h(
          'div',
          { class: 'shop__removalhead' },
          h(
            'div',
            null,
            h('h2', { class: 'section-title', attrs: { id: 'shop-removal-title' } }, 'Card removal'),
            h('p', { class: 'muted', text: 'Take one card out of your deck for good.' }),
          ),
          h(
            'div',
            { class: `price${v.removal.canBuy ? '' : ' price--off'}` },
            // Once bought, the run's price is already the next visit's: show only that it was bought.
            v.removal.bought ? null : h('span', { class: 'price__amt' }, h('strong', { text: String(v.removal.price) }), ' gold'),
            removal.tag ? h('span', { class: `tag tag--${removal.tone}`, text: removal.tag }) : null,
          ),
        ),
        removal.reason ? h('p', { class: 'price__why', text: removal.reason }) : null,
        toggle,
        picker,
      ),
      h(
        'div',
        { class: 'shop__leave' },
        h('button', { class: 'btn btn--primary btn--big', text: 'Leave the shop', attrs: { type: 'button' }, on: { click: leave } }),
      ),
    );
    guard.arm();
  };

  const run = app.run!;
  const node = currentNode(run)!;
  root.append(
    app.header(
      `Floor ${run.floor} · Shop, row ${node.row}`,
      null,
      h('button', { class: 'btn', text: 'Leave the shop', attrs: { type: 'button' }, on: { click: leave } }),
    ),
    barWrap,
    h('p', { class: 'lede', attrs: { 'data-autofocus': '', tabindex: '-1' } }, 'A trader has set out a stall by the road.'),
    body,
    live,
  );
  render();
}
