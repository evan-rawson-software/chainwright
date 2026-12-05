// Pictures on the screens (DESIGN.md 10.1). Every picture comes from the art registry (src/art) as
// markup; this parses each one once, keeps it, and hands out copies. A picture is decoration: it sits
// in an element hidden from screen readers, and never stands in for words.

import { picture, type CardArtInput, type ResourceId, type StatusId, type Tier } from '../art';
import type { NodeType } from '../run';
import type { CardType, CharacterId } from '../sim';

const parsed = new Map<string, SVGSVGElement>();
let copies = 0;

function parse(markup: string): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = markup;
  return t.content.firstElementChild as SVGSVGElement;
}

/** A copy of a picture, parsed once per key. Gradient ids are made unique per copy, so a copy inside
 * a hidden part of the page never takes another copy's gradient with it. */
function copy(key: string, make: () => string): SVGSVGElement {
  let svg = parsed.get(key);
  if (!svg) {
    svg = parse(make());
    svg.setAttribute('focusable', 'false');
    parsed.set(key, svg);
  }
  const out = svg.cloneNode(true) as SVGSVGElement;
  const withId = out.querySelectorAll('[id]');
  if (withId.length) {
    const n = ++copies;
    for (const el of withId) {
      const id = el.id;
      const ref = `url(#${id})`;
      el.id = `${id}-${n}`;
      for (const user of out.querySelectorAll(`[fill="${ref}"]`)) user.setAttribute('fill', `url(#${id}-${n})`);
    }
  }
  return out;
}

/** A picture in a span hidden from screen readers: `art art--{kind}` plus `cls`. */
function holder(kind: string, key: string, make: () => string, cls = ''): HTMLElement {
  const span = document.createElement('span');
  span.className = `art art--${kind}${cls ? ` ${cls}` : ''}`;
  span.setAttribute('aria-hidden', 'true');
  span.appendChild(copy(key, make));
  return span;
}

export const characterArt = (id: CharacterId, cls = ''): HTMLElement => holder('portrait', `character:${id}`, () => picture('character', id), cls);
export const rivalArt = (id: CharacterId, cls = ''): HTMLElement => holder('portrait', `rival:${id}`, () => picture('rival', id), cls);
export const enemyArt = (id: string, tier: Tier, cls = ''): HTMLElement => holder('portrait', `enemy:${id}:${tier}`, () => picture('enemy', id, { tier }), cls);

/** A card's illustration band. `card` is the card as shown (an upgraded card has its own band). */
export function cardArt(card: Omit<CardArtInput, 'upgraded'> & { upgraded?: boolean }, cls = ''): HTMLElement {
  const up = !!card.upgraded;
  return holder('band', `card:${card.id}:${up}`, () =>
    picture('card', card.id, { type: card.type, owner: card.owner, cost: card.cost, effect: card.effect, conditional: card.conditional, upgraded: up }), cls);
}

export const typeMark = (type: CardType, cls = ''): HTMLElement => holder('mark', `type:${type}`, () => picture('typeMark', type), cls);
export const nodeIcon = (type: NodeType, cls = ''): HTMLElement => holder('icon', `node:${type}`, () => picture('node', type), cls);
export const statusIcon = (id: StatusId, cls = ''): HTMLElement => holder('icon', `status:${id}`, () => picture('status', id), cls);
export const resourceIcon = (id: ResourceId, cls = ''): HTMLElement => holder('icon', `resource:${id}`, () => picture('resource', id), cls);
export const floorArt = (floor: number, cls = ''): HTMLElement => holder('backdrop', `floor:${floor}`, () => picture('floor', String(floor)), cls);
export const titleArt = (cls = ''): HTMLElement => holder('backdrop', 'title', () => picture('title', 'backdrop'), cls);

/** The status a status name stands for, when it has an icon ("Might 2" -> might). */
export function statusIdOf(name: string): StatusId | null {
  const k = name.trim().toLowerCase();
  return (['block', 'poison', 'might', 'thorns', 'primed', 'chain'] as const).find((s) => k.startsWith(s)) ?? null;
}

/** The portrait of whoever was fought: an enemy in its tier's frame, or a rival's character in the rival frame. */
export function opponentArt(o: { enemy: { id: string; kind: Tier } | null; rival: { characterId: CharacterId } | null }, cls = ''): HTMLElement | null {
  if (o.rival) return rivalArt(o.rival.characterId, cls);
  if (o.enemy) return enemyArt(o.enemy.id, o.enemy.kind, cls);
  return null;
}
