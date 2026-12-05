// Card illustration bands (DESIGN.md 10.1): one object in the card type's colour, chosen from what
// the card does (poison gives a flask or a drop, Block a shield, Might a flame, energy a bolt...),
// with the owner's accent as the second note (a jewel or liquid in the object, a mark for the card's
// condition, the horizon line). The card's id moves and turns the object and picks a quiet scene
// behind it, so cards of the same kind still differ. Nothing is looked up per card: a new card gets
// a sensible picture from its data.

import type { CardType, Condition, Op, Owner, ValueRef } from '../sim/types';
import { motif, type MotifName } from './motifs';
import { BASE, CHARACTER, mix, NEUTRAL, TYPE } from './palette';
import { ellipse, g, gid, line, path, picker, radial, rect } from './svg';

/** What a card band is drawn from: the card's own data (a CardDef or a resolved card fits). */
export interface CardArtInput {
  id: string;
  type: CardType;
  owner: Owner;
  cost: number | 'all';
  effect: readonly Op[];
  conditional?: { condition: Condition; effect: readonly Op[] };
  upgraded?: boolean;
}

export const BAND_W = 240;
export const BAND_H = 64;

const refsOf = (ops: readonly Op[]): Set<ValueRef> => {
  const out = new Set<ValueRef>();
  for (const o of ops) {
    const a = 'amount' in o ? o.amount : null;
    if (a && typeof a === 'object') out.add(a.ref);
  }
  return out;
};

/** The main object for a card, from its type and effects. */
export function cardMotif(card: CardArtInput): MotifName {
  const all = [...card.effect, ...(card.conditional?.effect ?? [])];
  const ops = new Set(all.map((o) => o.op));
  const base = new Set(card.effect.map((o) => o.op));
  const refs = refsOf(all);
  const p = picker(`card:${card.id}`);
  const hits = Math.max(0, ...all.map((o) => (o.op === 'damage' ? (o.hits ?? 1) : 0)));
  switch (card.type) {
    case 'attack':
      if (ops.has('poison')) return 'dagger';
      if (refs.has('block')) return 'round';
      if (refs.has('thorns')) return 'thorns';
      if (refs.has('enemyPoison')) return 'drop';
      if (refs.has('energySpent') || ops.has('drainEnergy') || ops.has('energy')) return 'bolt';
      if (refs.has('missingHealth') || ops.has('loseHealth') || ops.has('heal')) return 'axe';
      if (hits >= 3) return 'claws';
      if (card.cost === 'all' || card.cost >= 2) return p.pick(['hammer', 'axe'] as const);
      return p.pick(['sword', 'dagger', 'spear'] as const);
    case 'guard':
      if (ops.has('thorns') || refs.has('thorns')) return 'spiked';
      if (ops.has('poison')) return 'smoke';
      if (refs.has('missingHealth') || ops.has('loseHealth')) return 'cracked';
      if (refs.has('energySpent') || ops.has('energy') || ops.has('drainEnergy')) return 'tower';
      return p.pick(['heater', 'round', 'tower'] as const);
    case 'skill':
      if (ops.has('repeatPrevious')) return 'echo';
      if (base.has('poison') || refs.has('enemyPoison')) return 'flask';
      if (base.has('might')) return 'flame';
      if (base.has('drainEnergy')) return 'hollowBolt';
      if (base.has('energy')) return 'bolt';
      if (base.has('heal')) return 'chalice';
      if (base.has('thorns')) return 'thorns';
      if (base.has('prime') || base.has('damageBonus')) return 'eye';
      if (base.has('removeBlock')) return 'cracked';
      if (base.has('block')) return 'heater';
      if (base.has('loseHealth')) return 'drop';
      if (ops.has('might')) return 'flame';
      if (ops.has('energy')) return 'bolt';
      return 'rune';
  }
}

/** A small mark for the card's condition, in the owner's accent (or none). */
export function conditionMark(c: Condition | undefined): MotifName | null {
  if (!c) return null;
  switch (c.kind) {
    case 'link':
      return 'link';
    case 'opener':
      return 'star';
    case 'closer':
      return 'moon';
    case 'bloodied':
    case 'enemyPoisoned':
      return 'drop';
    case 'hasBlock':
      return 'heater';
    case 'energyAtLeast':
      return 'bolt';
  }
}

const WEAPONS: ReadonlySet<MotifName> = new Set(['sword', 'dagger', 'spear']);
const HEAVY: ReadonlySet<MotifName> = new Set(['hammer', 'axe']);

/** A quiet scene behind the object, in tones just above the background. */
function scene(kind: number, tone: string, tone2: string): string {
  switch (kind) {
    case 0: // hills
      return path('M0 52Q30 38 60 46Q100 56 140 42Q170 32 200 44V64H0Z', tone) + path('M0 58Q50 50 100 56Q150 62 200 54V64H0Z', tone2);
    case 1: // peaks
      return path('M0 64L28 36L44 48L74 22L104 52L126 38L160 60L184 40L200 50V64Z', tone);
    case 2: // towers
      return path('M18 64V30L24 22L30 30V64ZM160 64V36H166V30H174V36H180V64ZM150 64V44H158V64Z', tone) + path('M0 60H200V64H0Z', tone2);
    case 3: // a low moon
      return path('M170 6A14 14 0 1 0 184 26A11 11 0 1 1 170 6Z', tone) + path('M0 58Q100 48 200 58V64H0Z', tone2);
    default: // rays from below
      return path('M100 70L60 0H74ZM100 70L126 0H140ZM100 70L10 10V24ZM100 70L190 10V24Z', tone);
  }
}

export function cardBand(card: CardArtInput): { defs: string; body: string; w: number; h: number } {
  const t = TYPE[card.type];
  const owner = card.owner === 'neutral' ? NEUTRAL : CHARACTER[card.owner];
  const p = picker(`band:${card.id}`);
  const name = cardMotif(card);
  const size = 40;
  const x = 100 + p.int(5) * 5 - 10;
  const y = 10;
  const rot = WEAPONS.has(name) ? p.pick([-35, 35, 45, -45]) : HEAVY.has(name) ? p.pick([-20, 20, 25]) : name === 'claws' ? 0 : p.pick([0, -8, 8]);
  const w = gid('b', card.id, card.type);
  const bg = mix(t.accent, BASE.ink, 82);
  const tone = mix(t.accent, BASE.ink, 88);
  const tone2 = mix(t.accent, BASE.ink, 91);
  const cx = x + size / 2;
  const mark = conditionMark(card.conditional?.condition);
  return {
    w: BAND_W,
    h: BAND_H,
    defs: radial(w, bg, BASE.ink, Math.round((cx / BAND_W) * 100) / 100, 0.55, 0.75),
    body:
      rect(0, 0, BAND_W, BAND_H, `url(#${w})`) +
      g('scale(1.2 1)', scene(p.int(5), tone, tone2)) +
      line('M28 56.5H212', mix(owner, BASE.ink, 35), 1.5) +
      ellipse(cx, 56.5, 20, 2.5, mix(t.accent, BASE.ink, 70)) +
      motif(name, { main: t.accent, alt: owner }, x, y, size, rot) +
      (mark ? motif(mark, { main: owner, alt: bg }, cx + 28, 12, 15) : '') +
      (card.upgraded ? motif('star', { main: BASE.parchment, alt: bg }, cx - 42, 13, 13) : ''),
  };
}

/** The small type mark for thin deck-row tiles: a blade, a shield or a rune in the type's colour. */
export function typeMarkBody(type: CardType): string {
  const t = TYPE[type];
  const name: MotifName = type === 'attack' ? 'sword' : type === 'guard' ? 'heater' : 'rune';
  return motif(name, { main: t.accent, alt: t.deep }, 0, 0, 48, type === 'attack' ? 45 : 0);
}
