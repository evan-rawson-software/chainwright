// The six character portraits (DESIGN.md 4, 10.1): one hand-composed emblem each, a bold
// silhouette in bone with the character's accent, on the shared dark medallion. Each has its own
// outline so they tell apart at 32 px: Kessa's rapier through a ring, Orrin's thorned shield,
// Nettle's flask and leaf, Vex's storm staff, Brakka's bloodied axe, Odalys's swallowtail banner.

import type { CharacterId } from '../sim/types';
import { BASE, CHARACTER, mix } from './palette';
import { circle, ellipse, g, gid, line, path, radial, rect } from './svg';

const B = BASE.bone;

const EMBLEMS: Record<CharacterId, (a: string) => string> = {
  // The Duelist: a rapier through a ring (the Link), pommel in her accent.
  kessa: (a) =>
    circle(50, 47, 23, 'none', { stroke: a, 'stroke-width': 5.5 }) +
    g(
      'rotate(32 50 50)',
      path('M50 6L54 16V64H46V16Z', B) +
        rect(34, 63, 32, 5.5, B, { rx: 2.75 }) +
        line('M37 67Q37 82 50 84', B, 3.5) +
        rect(47, 68, 6, 14, BASE.parchment2, { rx: 2 }) +
        circle(50, 87, 5, a),
    ),
  // The Warden: a heater shield with thorns at its shoulders, a chevron in his accent.
  orrin: (a) =>
    path('M21 28L8 26L21 36ZM22 46L9 49L24 54ZM28 63L17 71L32 69ZM79 28L92 26L79 36ZM78 46L91 49L76 54ZM72 63L83 71L68 69Z', B) +
    path('M50 11L80 21Q81 63 50 89Q19 63 20 21Z', B) +
    path('M22 40L50 54L78 40V50L50 64L22 50Z', a) +
    path('M30 62L50 72L70 62Q64 72 50 80Q36 72 30 62Z', a),
  // The Apothecary: a round flask of venom with a nettle leaf at its neck.
  nettle: (a) =>
    rect(43, 22, 14, 22, B) +
    rect(39, 17, 22, 7, B, { rx: 3 }) +
    circle(50, 62, 24, B) +
    path('M26.2 64A24 24 0 0 0 73.8 64Z', a) +
    circle(42, 72, 3.5, mix(a, BASE.ink, 45)) +
    circle(56, 76, 2.5, mix(a, BASE.ink, 45)) +
    path('M57 24Q70 6 86 10Q78 28 58 28Z', a) +
    line('M60 26Q70 18 80 13', mix(a, BASE.ink, 45), 2),
  // The Conduit: a staff holding a charged orb, a forked bolt beside it.
  vex: (a) =>
    rect(46.5, 34, 7, 56, B, { rx: 3.5 }) +
    path('M33 32Q31 14 50 9Q39 19 40 32ZM67 32Q69 14 50 9Q61 19 60 32Z', B) +
    circle(50, 27, 11, a) +
    path('M50 20L52.5 25L57 27L52.5 29L50 34L47.5 29L43 27L47.5 25Z', B) +
    path('M80 40L68 60H76L70 80L88 54H79L85 40Z', a) +
    path('M24 46L16 58H22L18 70L30 54H24L28 46Z', a),
  // The Reaver: a double-bitted axe with a drop of blood.
  brakka: (a) =>
    g(
      'rotate(-18 50 50)',
      rect(46.5, 10, 7, 82, BASE.parchment2, { rx: 3.5 }) +
        path('M46 18Q22 12 14 34Q22 58 46 52Z', B) +
        path('M54 18Q78 12 86 34Q78 58 54 52Z', B) +
        rect(44, 50, 12, 6, a, { rx: 2 }) +
        circle(50, 12, 4.5, B),
    ) + path('M76 62Q83 72 83 77A7 7 0 0 1 69 77Q69 72 76 62Z', a),
  // The Tactician: a swallowtail banner with a chevron, on a pole.
  odalys: (a) =>
    rect(26, 10, 6, 82, B, { rx: 3 }) +
    circle(29, 10, 5.5, B) +
    rect(22, 18, 54, 5, B, { rx: 2.5 }) +
    path('M32 23H74V72L53 60L32 72Z', a) +
    path('M40 34L53 43L66 34V42L53 51L40 42Z', B),
};

/** The medallion every portrait sits on: a dark tile with a wash of the accent. */
export function medallion(id: string, accent: string): { defs: string; body: string } {
  const w = gid('m', id);
  return {
    defs: radial(w, mix(accent, BASE.ink, 72), BASE.ink, 0.5, 0.42, 0.62),
    body: rect(0, 0, 100, 100, `url(#${w})`, { rx: 16 }) + ellipse(50, 92, 30, 4, mix(accent, BASE.ink, 85)),
  };
}

/** A character's emblem alone (no tile), in a 100 x 100 box. */
export function characterEmblem(id: CharacterId): string {
  return EMBLEMS[id](CHARACTER[id]);
}

export function characterBody(id: CharacterId): { defs: string; body: string } {
  const m = medallion(`c-${id}`, CHARACTER[id]);
  return { defs: m.defs, body: m.body + characterEmblem(id) };
}

export const CHARACTER_IDS = Object.keys(EMBLEMS) as CharacterId[];
