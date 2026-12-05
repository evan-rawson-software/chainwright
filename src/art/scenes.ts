// Backdrops (DESIGN.md 10.1): one quiet scene per floor behind the map, and the title's scene. Low
// silhouettes in tones just above the panel colour, so text over them keeps its contrast.

import { BASE, mix } from './palette';
import { circle, ellipse, g, gid, line, path, radial, rect } from './svg';

export const FLOOR_W = 800;
export const FLOOR_H = 240;

const far = mix(BASE.ink2, BASE.slate4, 10);
const near = mix(BASE.ink2, BASE.slate4, 17);
const glow = mix(BASE.ink2, BASE.parchment, 9);

// Each floor is drawn low across a wide box: shapes stand on the bottom edge and leave the sky clear.
const FLOORS: Record<number, () => string> = {
  // The foundry and the mire: chimneys and smoke on the left, a drowned tree among reeds on the right.
  1: () =>
    circle(600, 70, 18, glow) +
    path('M0 196Q120 176 240 186Q400 202 520 184Q660 166 800 186V240H0Z', far) +
    circle(118, 104, 7, far) +
    circle(129, 93, 9, far) +
    circle(144, 85, 7, far) +
    path('M20 240V190L48 178V140H62V178L76 172V118H90V172L118 184V240Z', near) +
    line('M700 240V196Q696 182 682 176M700 200Q708 186 724 182M700 216Q690 208 678 208', near, 4) +
    line('M736 240V214M744 240V208M752 240V218M660 240V218M652 240V212', near, 2.5) +
    path('M0 226Q200 214 400 222Q600 230 800 218V240H0Z', near),
  // The weirs: a water wheel on the left, an aqueduct of arches on the right.
  2: () =>
    circle(200, 60, 14, glow) +
    path('M0 192Q160 174 320 186Q520 202 640 182Q720 170 800 178V240H0Z', far) +
    g(
      'translate(392 80)',
      path(
        'M176 160V98H400V160H386V128Q386 114 372 114Q358 114 358 128V160H338V128Q338 114 324 114Q310 114 310 128V160H290V128Q290 114 276 114Q262 114 262 128V160H242V128Q242 114 228 114Q214 114 214 128V160Z',
        near,
      ),
    ) +
    circle(96, 200, 28, 'none', { stroke: near, 'stroke-width': 6 }) +
    line('M96 172V228M68 200H124M76 180L116 220M116 180L76 220', near, 3) +
    circle(96, 200, 6, near) +
    line('M0 234H220M30 238H180', near, 2),
  // The spires: needles on the left, a bell tower on the right, under a few stars.
  3: () =>
    circle(120, 40, 1.8, glow) +
    circle(260, 26, 1.4, glow) +
    circle(430, 52, 1.8, glow) +
    circle(700, 34, 1.4, glow) +
    circle(560, 70, 12, glow) +
    path('M0 200Q180 184 360 194Q560 206 800 188V240H0Z', far) +
    g('translate(10 80)', path('M30 160V96L42 46L54 96V160ZM62 160V110L70 74L78 110V160Z', near)) +
    g('translate(390 80)', path('M300 160V70L320 40L340 70V160ZM344 160V104L354 80L364 104V160Z', near) + path('M312 96Q320 84 328 96V110H312Z', far)) +
    path('M0 228Q240 218 440 226Q640 234 800 224V240H0Z', near),
};

export function floorBody(floor: number): string {
  return (FLOORS[floor] ?? FLOORS[((floor - 1) % 3) + 1]!)();
}

export const TITLE_W = 480;
export const TITLE_H = 200;

/** Points along a quadratic curve (plain arithmetic, no trigonometry). */
function along(p0: [number, number], p1: [number, number], p2: [number, number], n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const c = t * t;
    out.push([a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]]);
  }
  return out;
}

/** The title's scene: a tower on a hill, a great chain hung from it across the sky, a moon. */
export function titleBody(): { defs: string; body: string } {
  const w = gid('t', 'title');
  const chainTone = mix(BASE.ink, BASE.parchment, 34);
  // Each link turned along the curve with a rotation matrix built from the tangent (no trigonometry).
  const pts = along([-14, 66], [190, 172], [350, 60], 22);
  const links = pts
    .slice(1)
    .map(([x, y], i) => {
      const [px, py] = pts[i]!;
      const dx = x - px;
      const dy = y - py;
      const len = Math.sqrt(dx * dx + dy * dy);
      const u = Math.round((dx / len) * 1000) / 1000;
      const v = Math.round((dy / len) * 1000) / 1000;
      const m = `matrix(${u} ${v} ${-v} ${u} ${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10})`;
      return i % 2 === 0
        ? ellipse(0, 0, 9, 5.5, 'none', { stroke: chainTone, 'stroke-width': 3.2, transform: m })
        : rect(-9, -1.6, 18, 3.2, chainTone, { rx: 1.6, transform: m });
    })
    .join('');
  return {
    defs: radial(w, mix(BASE.ink, BASE.parchment, 10), BASE.ink, 0.72, 0.25, 0.8),
    body:
      rect(0, 0, TITLE_W, TITLE_H, `url(#${w})`) +
      circle(410, 46, 22, mix(BASE.ink, BASE.parchment, 22)) +
      path('M0 150L60 112L110 136L180 96L250 140L300 118L360 150L420 120L480 140V200H0Z', mix(BASE.ink, BASE.slate4, 14)) +
      path('M0 176Q120 150 240 162Q330 170 480 150V200H0Z', mix(BASE.ink, BASE.slate4, 22)) +
      g(
        undefined,
        path('M336 166V64L344 50V36L352 18L360 36V50L368 64V166Z', mix(BASE.ink, BASE.slate4, 30)) +
          rect(349, 70, 6, 12, mix(BASE.ink, BASE.parchment, 50), { rx: 3 }),
      ) +
      links +
      path('M0 188Q140 172 280 182Q380 190 480 176V200H0Z', mix(BASE.ink, BASE.slate4, 30)),
  };
}
