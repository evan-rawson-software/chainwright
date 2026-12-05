// Backdrops (DESIGN.md 10.1): one quiet scene per floor behind the map, and the title's scene. Low
// silhouettes in tones just above the panel colour, so text over them keeps its contrast.

import { BASE, mix } from './palette';
import { circle, ellipse, g, gid, line, path, radial, rect } from './svg';

export const FLOOR_W = 400;
export const FLOOR_H = 160;

const far = mix(BASE.ink2, BASE.slate4, 10);
const near = mix(BASE.ink2, BASE.slate4, 17);
const glow = mix(BASE.ink2, BASE.parchment, 9);

const FLOORS: Record<number, () => string> = {
  // The foundry and the mire: chimneys and smoke, a drowned tree among reeds.
  1: () =>
    circle(318, 40, 15, glow) +
    path('M0 124Q60 104 120 114Q200 128 260 110Q330 94 400 112V160H0Z', far) +
    circle(73, 30, 7, far) +
    circle(84, 19, 9, far) +
    circle(99, 11, 7, far) +
    path('M8 160V106L36 94V58H50V94L64 88V38H78V88L106 100V160Z', near) +
    line('M336 160V108Q332 92 318 86M336 112Q344 96 360 92M336 128Q326 120 314 120', near, 4) +
    line('M372 160V134M380 160V128M388 160V138M300 160V138M292 160V132', near, 2.5) +
    path('M0 152Q100 140 200 148Q300 156 400 142V160H0Z', near),
  // The weirs: an aqueduct of arches and a water wheel.
  2: () =>
    circle(96, 36, 13, glow) +
    path('M0 118Q80 100 160 112Q260 128 320 108Q360 96 400 104V160H0Z', far) +
    path(
      'M176 160V98H400V160H386V128Q386 114 372 114Q358 114 358 128V160H338V128Q338 114 324 114Q310 114 310 128V160H290V128Q290 114 276 114Q262 114 262 128V160H242V128Q242 114 228 114Q214 114 214 128V160Z',
      near,
    ) +
    circle(70, 116, 28, 'none', { stroke: near, 'stroke-width': 6 }) +
    line('M70 88V144M42 116H98M50 96L90 136M90 96L50 136', near, 3) +
    circle(70, 116, 6, near) +
    line('M0 152H140M20 157H110M150 156H200', near, 2),
  // The spires: a bell tower and cathedral needles under stars.
  3: () =>
    circle(60, 22, 1.8, glow) +
    circle(132, 14, 1.4, glow) +
    circle(214, 30, 1.8, glow) +
    circle(352, 18, 1.4, glow) +
    circle(286, 40, 12, glow) +
    path('M0 126Q90 110 180 120Q280 132 400 114V160H0Z', far) +
    path('M30 160V96L42 46L54 96V160ZM62 160V110L70 74L78 110V160Z', near) +
    path('M300 160V70L320 40L340 70V160ZM344 160V104L354 80L364 104V160Z', near) +
    path('M312 96Q320 84 328 96V110H312Z', far) +
    path('M0 150Q120 140 220 148Q320 156 400 146V160H0Z', near),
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
  const pts = along([-14, 66], [190, 172], [350, 60], 26);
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
