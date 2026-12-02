// Shop (placeholder screen for Stage 3, DESIGN.md 8 "Shop"): the five cards with prices, card
// removal with its price, the player's gold, and a way to leave. Everything shown comes from
// shopView; nothing here is a rule.

import { currentNode, shopView } from '../../run';
import { resolveCard } from '../../sim';
import type { App } from '../app';
import { fullCard } from '../cards';
import { h } from '../dom';
import { runBar } from '../runBar';

export function renderShop(root: HTMLElement, app: App): void {
  const run = app.run!;
  const content = app.content;
  const v = shopView(run, content)!;
  const node = currentNode(run)!;
  root.classList.add('screen--shop');
  const act = (ok: boolean): void => {
    if (ok) app.go();
  };

  root.append(
    app.header(`Floor ${run.floor} · Shop, row ${node.row}`),
    runBar(app),
    h(
      'p',
      { class: 'lede', attrs: { 'data-autofocus': '', tabindex: '-1' } },
      `You have ${v.gold} gold. A bought card goes at the end of your deck. Each card can be bought once.`,
    ),
    h(
      'div',
      { class: 'offers', attrs: { role: 'group', 'aria-label': 'Cards for sale' } },
      ...v.items.map((it) => {
        const label = it.bought ? 'Bought' : `Buy for ${it.price} gold`;
        const el = fullCard(it.card, it.canBuy ? { action: { label, onClick: () => act(app.act({ type: 'buyCard', index: it.index })) } } : {});
        if (!it.canBuy) el.append(h('p', { class: 'muted small', text: `${label}: ${it.reason}` }));
        return el;
      }),
    ),
    h(
      'section',
      { class: 'panel' },
      h('h2', { class: 'section-title', text: `Card removal: ${v.removal.price} gold` }),
      v.removal.canBuy
        ? h(
            'ol',
            { class: 'removelist', attrs: { 'aria-label': 'Choose a card to remove' } },
            ...run.deck.map((entry, slot) => {
              const card = resolveCard(entry, content);
              return h(
                'li',
                null,
                h('button', {
                  class: `removecard type-${card.type}`,
                  text: `Remove ${card.name} (position ${slot + 1})`,
                  attrs: { type: 'button' },
                  on: { click: () => act(app.act({ type: 'buyRemoval', index: slot })) },
                }),
              );
            }),
          )
        : h('p', { class: 'muted', text: v.removal.reason ?? '' }),
    ),
    h('button', { class: 'btn btn--primary btn--big', text: 'Leave the shop', attrs: { type: 'button' }, on: { click: () => act(app.act({ type: 'leaveShop' })) } }),
  );
}
