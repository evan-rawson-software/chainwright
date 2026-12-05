// Enemy portraits (DESIGN.md 10.1): a figure put together from hand-drawn parts (a body, a head,
// something held, a sigil behind), chosen from the enemy's id. Words in the id pick the parts that
// fit ("witch" wears a hood, "bell" carries a bell, "golem" has a block head); the rest comes from a
// hash of the id, so every enemy has a fixed figure and a new enemy gets one for free. The frame
// tells normal, elite and boss apart; a rival is their character's emblem in a rival frame.

import type { CharacterId } from '../sim/types';
import { characterEmblem } from './characters';
import { MOTIFS, type MotifName } from './motifs';
import { BASE, CHARACTER, ENEMY_ACCENTS, mix, NODE, RIVAL } from './palette';
import { circle, ellipse, g, gid, line, path, picker, radial, rect } from './svg';

export type Tier = 'normal' | 'elite' | 'boss';

type Material = 'cloth' | 'iron' | 'bone';
const TONE: Record<Material, { main: string; dark: string }> = {
  cloth: { main: '#4a4f5c', dark: '#2a2e37' },
  iron: { main: '#6b7280', dark: '#3a3f4a' },
  bone: { main: '#bdb398', dark: '#7d7564' },
};

interface Parts {
  body: BodyName;
  head: HeadName;
  item: ItemName | null;
  sigil: SigilName;
  accent: string;
  material: Material;
  /** The held item's side: 1 right, -1 left. */
  side: 1 | -1;
}

// ----- bodies: shoulders filling the bottom of the frame --------------------------------------
const BODIES = {
  robe: (t: { main: string; dark: string }) => path('M50 58Q27 59 19 76L13 100H87L81 76Q73 59 50 58Z', t.main) + path('M42 60L50 78L58 60Z', t.dark),
  plate: (t: { main: string; dark: string }) =>
    path('M50 60Q36 60 29 65Q13 64 10 79V100H90V79Q87 64 71 65Q64 60 50 60Z', t.main) + rect(40, 60, 20, 8, t.dark, { rx: 2 }) + circle(25, 75, 4, t.dark) + circle(75, 75, 4, t.dark),
  hunch: (t: { main: string; dark: string }) => path('M50 52Q23 52 13 72Q7 85 7 100H93Q93 85 87 72Q77 52 50 52Z', t.main) + path('M30 70Q50 80 70 70', 'none', { stroke: t.dark, 'stroke-width': 3 }),
  lean: (t: { main: string; dark: string }) => path('M50 61Q37 61 31 70L24 100H76L69 70Q63 61 50 61Z', t.main) + rect(47, 64, 6, 36, t.dark),
} as const;
type BodyName = keyof typeof BODIES;

// ----- heads: centred near (50, 40) -------------------------------------------------------------
type HeadFn = (t: { main: string; dark: string }, a: string) => string;
const eyes = (a: string, y = 46, dx = 5.5, r = 2.3): string => circle(50 - dx, y, r, a) + circle(50 + dx, y, r, a);
const HEADS = {
  hood: ((t, a) =>
    path('M50 16Q68 24 69 47Q69 59 62 63H38Q31 59 31 47Q32 24 50 16Z', t.main) +
    path('M50 33Q60 35 60 49Q58 58 50 58Q42 58 40 49Q40 35 50 33Z', BASE.ink) +
    eyes(a, 47, 4.5)) as HeadFn,
  helm: ((t, a) =>
    path('M35 60V30Q35 19 50 19Q65 19 65 30V60Z', t.main) + rect(38.5, 37, 23, 4, a, { rx: 1 }) + rect(48.5, 41, 3, 12, t.dark) + rect(48.5, 17, 3, 12, t.dark)) as HeadFn,
  horned: ((t, a) =>
    path('M36 31Q19 27 15 10Q25 22 38 24ZM64 31Q81 27 85 10Q75 22 62 24Z', TONE.bone.main) +
    path('M36 60V33Q36 21 50 21Q64 21 64 33V60Z', t.main) +
    path('M40 41L47 44L40 46ZM60 41L53 44L60 46Z', a)) as HeadFn,
  skull: ((_t, a) =>
    circle(50, 39, 16, TONE.bone.main) +
    rect(41, 47, 18, 12, TONE.bone.main, { rx: 3 }) +
    circle(43.5, 40, 4.5, BASE.ink) +
    circle(56.5, 40, 4.5, BASE.ink) +
    circle(43.5, 40, 1.6, a) +
    circle(56.5, 40, 1.6, a) +
    path('M50 45L52.5 50H47.5Z', BASE.ink) +
    line('M45 55V59M50 55V59M55 55V59', BASE.ink, 1.5)) as HeadFn,
  crowned: ((t, a) =>
    circle(50, 44, 14, t.main) +
    path('M41 44Q50 38 59 44Q57 54 50 56Q43 54 41 44Z', BASE.ink) +
    eyes(a, 46, 4.5, 2) +
    path('M35 33L35 17L42 25L50 12L58 25L65 17L65 33Z', BASE.parchment)) as HeadFn,
  beast: ((t, a) =>
    path('M50 62Q40 62 36 51L29 22L42 33Q50 29 58 33L71 22L64 51Q60 62 50 62Z', t.main) +
    path('M44 52Q50 58 56 52L54 61H46Z', t.dark) +
    path('M40 41L47 44L41 46ZM60 41L53 44L59 46Z', a)) as HeadFn,
  golem: ((t, a) => rect(35, 23, 30, 34, t.main, { rx: 3 }) + rect(35, 31, 30, 3, t.dark) + circle(50, 43, 5, a) + rect(42, 51, 16, 3, t.dark)) as HeadFn,
  mask: ((t, a) =>
    path('M50 17Q70 21 70 46Q70 62 50 64Q30 62 30 46Q30 21 50 17Z', t.dark) +
    ellipse(50, 43, 13, 17, TONE.bone.main) +
    path('M40 39L47 41L46 44L40 43ZM60 39L53 41L54 44L60 43Z', BASE.ink) +
    circle(50, 53, 1.8, a)) as HeadFn,
} as const;
type HeadName = keyof typeof HEADS;

// ----- held items: motifs, standing beside the figure ------------------------------------------
type ItemName = Extract<MotifName, 'sword' | 'spear' | 'staffOrb' | 'axe' | 'hook' | 'lantern' | 'bell' | 'censer' | 'flask' | 'hammer' | 'chain' | 'heater' | 'banner' | 'dagger'>;
const ITEMS: readonly ItemName[] = ['sword', 'spear', 'staffOrb', 'axe', 'hook', 'lantern', 'bell', 'censer', 'flask', 'hammer', 'chain', 'heater', 'banner', 'dagger'];
/** Long items stand tall; short ones are held lower. */
const TALL: ReadonlySet<ItemName> = new Set(['sword', 'spear', 'staffOrb', 'axe', 'hook', 'hammer', 'banner']);

// ----- sigils: one quiet shape behind the figure -----------------------------------------------
type SigilName = 'halo' | 'arch' | 'moon' | 'rays' | 'ring' | 'none';
const SIGILS: readonly SigilName[] = ['halo', 'arch', 'moon', 'rays', 'ring', 'none'];
function sigil(name: SigilName, a: string): string {
  const c = mix(a, BASE.ink, 84);
  switch (name) {
    case 'halo':
      return circle(50, 40, 27, c);
    case 'arch':
      return path('M24 100V38Q24 12 50 12Q76 12 76 38V100Z', c);
    case 'moon':
      return path('M70 8A22 22 0 1 0 90 38A17 17 0 1 1 70 8Z', c);
    case 'rays':
      return path('M50 40L42 4H58ZM50 40L6 30V44ZM50 40L94 30V44Z', c);
    case 'ring':
      return circle(50, 40, 26, 'none', { stroke: c, 'stroke-width': 5 });
    case 'none':
      return '';
  }
}

// Words in an id that narrow a part to a few that fit (first match wins); the id's hash picks among
// them, so enemies with the same word still differ.
const HEAD_WORDS: [RegExp, HeadName[]][] = [
  [/golem|engine/, ['golem']],
  [/ossuary|bone|skull|herald/, ['skull']],
  [/queen|magistrate|matron/, ['crowned']],
  [/brute|thornback|reaver|tyrant/, ['horned', 'beast']],
  [/mother/, ['beast', 'crowned']],
  [/witch|hag|apothecary|alchemist|abbess|cantor|chorister|penitent|acolyte|censer/, ['hood', 'mask', 'skull']],
  [/warden|sentinel|sentry|knight|lancer|bellwright/, ['helm', 'horned', 'mask']],
  [/duelist|fencer|dancer|cutpurse/, ['mask', 'hood']],
  [/hauler|keeper|reeve|ringer/, ['beast', 'golem', 'horned']],
];
const ITEM_WORDS: [RegExp, ItemName[]][] = [
  [/bell/, ['bell']],
  [/lantern/, ['lantern']],
  [/censer/, ['censer']],
  [/hook|gaff/, ['hook']],
  [/lancer|sentry|warden/, ['spear', 'banner', 'heater', 'hammer']],
  [/witch|hag|abbess|chorister|magistrate|herald/, ['staffOrb', 'banner', 'lantern']],
  [/apothecary|alchemist|plague|silt/, ['flask', 'censer']],
  [/golem|tyrant|foundry|engine/, ['hammer', 'chain']],
  [/chain|lock/, ['chain', 'hook', 'hammer']],
  [/fencer|duelist|dancer|knight/, ['sword', 'dagger', 'spear']],
  [/cutpurse|sluice/, ['dagger', 'hook']],
  [/reaver|brute|reeve/, ['axe', 'hammer']],
  [/sentinel|matron/, ['heater', 'spear']],
  [/cantor|acolyte|penitent/, ['censer', 'lantern', 'bell']],
];
const BODY_FOR: Partial<Record<HeadName, BodyName[]>> = {
  hood: ['robe', 'lean'],
  helm: ['plate', 'lean'],
  horned: ['hunch', 'plate'],
  skull: ['robe', 'plate'],
  crowned: ['robe', 'plate'],
  beast: ['hunch'],
  golem: ['plate', 'hunch'],
  mask: ['lean', 'robe'],
};
const MATERIAL_FOR: Record<BodyName, Material> = { robe: 'cloth', plate: 'iron', hunch: 'cloth', lean: 'cloth' };

/** The parts an enemy id is drawn from (exported for the collision count in tests). */
export function enemyParts(id: string, tier: Tier): Parts {
  const p = picker(`enemy:${id}`);
  const words = id.toLowerCase();
  let head = p.pick(HEAD_WORDS.find(([re]) => re.test(words))?.[1] ?? (Object.keys(HEADS) as HeadName[]));
  // A boss never hides behind a plain mask or hood: it wears a crown.
  if (tier === 'boss' && (head === 'mask' || head === 'hood')) head = 'crowned';
  const body = p.pick(BODY_FOR[head] ?? (Object.keys(BODIES) as BodyName[]));
  const itemWords = ITEM_WORDS.find(([re]) => re.test(words))?.[1];
  const item = itemWords ? p.pick(itemWords) : p.int(5) === 0 ? null : p.pick(ITEMS);
  const sig = tier === 'boss' ? p.pick(['halo', 'rays', 'arch'] as const) : p.pick(SIGILS);
  const accent = p.pick(ENEMY_ACCENTS);
  const side = p.int(2) === 0 ? 1 : -1;
  return { body, head, item, sigil: sig, accent, material: head === 'golem' ? 'iron' : MATERIAL_FOR[body], side };
}

function figure(parts: Parts): string {
  const t = TONE[parts.material];
  const headTone = parts.head === 'helm' || parts.head === 'horned' || parts.head === 'golem' ? TONE.iron : t;
  let item = '';
  if (parts.item) {
    const tall = TALL.has(parts.item);
    const x = tall ? (parts.side === 1 ? 60 : -3) : parts.side === 1 ? 67 : -1;
    const y = tall ? 28 : 58;
    const s = tall ? 0.9 : 0.7;
    item = g(`translate(${x} ${y}) scale(${s})`, MOTIFS[parts.item]({ main: BASE.parchment, alt: parts.accent }));
  }
  return BODIES[parts.body](t) + HEADS[parts.head](headTone, parts.accent) + item;
}

// ----- frames ----------------------------------------------------------------------------------
function frame(tier: Tier, id: string, accent: string, inner: string): { defs: string; body: string } {
  const w = gid('e', id, tier);
  if (tier === 'normal') {
    return {
      defs: radial(w, mix(accent, BASE.ink, 84), BASE.ink, 0.5, 0.4, 0.65),
      body: rect(0, 0, 100, 100, `url(#${w})`, { rx: 6 }) + inner + rect(1.5, 1.5, 97, 97, 'none', { rx: 5, stroke: BASE.slate3, 'stroke-width': 3 }),
    };
  }
  if (tier === 'elite') {
    const e = NODE.elite;
    return {
      defs: radial(w, mix(e, BASE.ink, 80), BASE.ink, 0.5, 0.4, 0.65),
      body:
        rect(0, 0, 100, 100, `url(#${w})`, { rx: 6 }) +
        inner +
        rect(1.5, 1.5, 97, 97, 'none', { rx: 5, stroke: mix(e, BASE.ink, 50), 'stroke-width': 3 }) +
        rect(7, 7, 86, 86, 'none', { rx: 2, stroke: mix(e, BASE.ink, 55), 'stroke-width': 1.5 }) +
        path('M0 0H12L0 12ZM100 0H88L100 12ZM0 100H12L0 88ZM100 100H88L100 88Z', e),
    };
  }
  // Boss: a heavier frame crowned with spikes, on an ember wash.
  const b = NODE.boss;
  return {
    defs: radial(w, mix(b, BASE.ink, 70), BASE.ink, 0.5, 0.42, 0.7),
    body:
      rect(0, 0, 100, 100, BASE.ink, { rx: 4 }) +
      rect(0, 0, 100, 100, `url(#${w})`, { rx: 4 }) +
      inner +
      rect(2, 2, 96, 96, 'none', { rx: 3, stroke: mix(b, BASE.ink, 35), 'stroke-width': 4 }) +
      rect(8, 8, 84, 84, 'none', { rx: 1, stroke: mix(b, BASE.ink, 55), 'stroke-width': 1.5 }) +
      path('M32 0L37 9H27ZM50 0L56 12H44ZM68 0L73 9H63Z', b) +
      path('M0 0H18L0 18ZM100 0H82L100 18ZM0 100H18L0 82ZM100 100H82L100 82Z', b) +
      circle(50, 95.5, 3, BASE.parchment),
  };
}

export function enemyBody(id: string, tier: Tier): { defs: string; body: string } {
  const parts = enemyParts(id, tier);
  let inner = sigil(parts.sigil, parts.accent) + figure(parts);
  // A boss stands larger, crowding its frame.
  if (tier === 'boss') inner = g('translate(-5 -3) scale(1.1)', inner);
  return frame(tier, id, parts.accent, inner);
}

/** A rival: their character's emblem inside the rival frame (a pink double edge and a pennant notch). */
export function rivalBody(characterId: CharacterId): { defs: string; body: string } {
  const a = CHARACTER[characterId];
  const w = gid('r', characterId);
  return {
    defs: radial(w, mix(RIVAL, BASE.ink, 80), BASE.ink, 0.5, 0.45, 0.65),
    body:
      rect(0, 0, 100, 100, `url(#${w})`, { rx: 10 }) +
      ellipse(50, 92, 28, 3.5, mix(a, BASE.ink, 85)) +
      g('translate(11 13) scale(0.78)', characterEmblem(characterId)) +
      rect(1.5, 1.5, 97, 97, 'none', { rx: 9, stroke: BASE.parchment, 'stroke-width': 3 }) +
      rect(7.5, 7.5, 85, 85, 'none', { rx: 5, stroke: mix(BASE.parchment, BASE.ink, 55), 'stroke-width': 1.5 }) +
      path('M38 0H62V10L50 16L38 10Z', RIVAL),
  };
}
