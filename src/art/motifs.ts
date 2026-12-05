// Hand-drawn objects in a 48 x 48 box: blades, shields, flasks, flames, bolts, runes and the rest of
// the fantasy vocabulary (DESIGN.md 10.1). Each is a bold silhouette in `main`, with at most one
// detail in `alt` (a second tone or an accent). Cards, statuses, map nodes and enemies' held items
// are all drawn from these, placed and scaled with a transform.

import { circle, ellipse, g, line, path, rect } from './svg';

export interface Ink {
  /** The silhouette. */
  main: string;
  /** One detail (a jewel, a liquid, an inner flame, a boss); defaults to the background. */
  alt: string;
}

export type Motif = (c: Ink) => string;

export const MOTIFS = {
  sword: (c) =>
    path('M24 1L28.5 8V31H19.5V8Z', c.main) + rect(10, 30, 28, 5, c.main, { rx: 2.5 }) + rect(21.5, 35, 5, 8, c.main) + circle(24, 45, 3, c.alt),
  dagger: (c) => path('M24 8L29 15V30H19V15Z', c.main) + path('M13 30H35L33 35H15Z', c.main) + rect(21.5, 35, 5, 8, c.main, { rx: 1 }) + circle(24, 45, 3, c.alt),
  spear: (c) => rect(22, 16, 4, 32, c.main, { rx: 2 }) + path('M24 0L32 14L24 25L16 14Z', c.main) + rect(19, 25, 10, 4, c.alt, { rx: 2 }),
  hammer: (c) => rect(6, 6, 36, 15, c.main, { rx: 2 }) + rect(21.5, 21, 5, 27, c.main, { rx: 2 }) + rect(18, 10, 12, 7, c.alt, { rx: 1 }),
  axe: (c) => rect(21.5, 2, 5, 46, c.main, { rx: 2.5 }) + path('M26 7H30Q43 9 43 21Q42 31 30 34L28 27L26 25Z', c.main) + path('M22 10L15 9L16 17L22 18Z', c.main) + circle(24, 44, 2.5, c.alt),
  claws: (c) =>
    [0, 10, 20]
      .map((x) => g(`translate(${x - 8} 0)`, path('M8 44Q12 24 30 4Q19 24 13 46Z', c.main)))
      .join(''),
  heater: (c) => path('M24 2L44 8Q45 33 24 46Q3 33 4 8Z', c.main) + path('M24 9L36 13Q36 30 24 38Z', c.alt),
  round: (c) => circle(24, 24, 21, c.main) + circle(24, 24, 15, 'none', { stroke: c.alt, 'stroke-width': 2 }) + circle(24, 24, 6, c.alt),
  tower: (c) => path('M8 9Q24 0 40 9V35Q40 41 24 47Q8 41 8 35Z', c.main) + path('M12 17L24 25L36 17V23L24 31L12 23Z', c.alt),
  spiked: (c) =>
    path('M24 0L28 8H20ZM24 48L20 40H28ZM0 24L8 20V28ZM48 24L40 28V20ZM7 7L15 10L10 15ZM41 41L33 38L38 33ZM41 7L38 15L33 10ZM7 41L10 33L15 38Z', c.main) +
    circle(24, 24, 17, c.main) +
    circle(24, 24, 6, c.alt),
  cracked: (c) => path('M24 2L44 8Q45 33 24 46Q3 33 4 8Z', c.main) + line('M26 3L20 16L28 22L19 34L24 45', c.alt, 3),
  flask: (c) =>
    rect(19.5, 6, 9, 14, c.main) + rect(16, 3, 16, 5, c.main, { rx: 2 }) + circle(24, 32, 15, c.main) + path('M9.1 33A15 15 0 0 0 38.9 33Z', c.alt),
  drop: (c) => path('M24 2Q39 21 39 31A15 15 0 0 1 9 31Q9 21 24 2Z', c.main) + ellipse(18.5, 31, 3, 5, c.alt),
  flame: (c) =>
    path('M24 1Q37 14 34 27Q40 24 38 17Q47 30 41 40Q35 48 24 48Q12 48 7 39Q3 28 13 18Q13 26 18 28Q13 13 24 1Z', c.main) +
    path('M24 23Q32 32 30.5 38Q29 44 24 44Q18 44 17.5 38Q17 32 24 23Z', c.alt),
  bolt: (c) => path('M29 1L9 28H22L17 47L39 18H26Z', c.main),
  hollowBolt: (c) => path('M29 1L9 28H22L17 47L39 18H26Z', 'none', { stroke: c.main, 'stroke-width': 3.5, 'stroke-linejoin': 'round' }) + line('M8 42L40 8', c.alt, 3.5),
  rune: (c) => path('M24 1L43 24L24 47L5 24Z', c.main) + line('M24 12V36M24 20L31 14M24 28L17 22', c.alt, 3),
  chalice: (c) => path('M7 5H41Q41 27 24 29Q7 27 7 5Z', c.main) + rect(21.5, 28, 5, 12, c.main) + path('M11 47Q24 37 37 47Z', c.main) + path('M11 9H37Q35 16 24 17Q13 16 11 9Z', c.alt),
  thorns: (c) =>
    line('M5 44Q18 34 23 24Q29 12 44 5', c.main, 4.5) +
    path('M12 38L8 29L17 35ZM20 30L26 22L24 32ZM26 19L20 13L28 15ZM33 11L37 3L37 13ZM16 36L22 42L13 40Z', c.main),
  eye: (c) => path('M1 24Q24 3 47 24Q24 45 1 24Z', c.main) + circle(24, 24, 9, c.alt) + circle(24, 24, 3.5, c.main),
  target: (c) =>
    circle(24, 24, 19, 'none', { stroke: c.main, 'stroke-width': 4.5 }) + circle(24, 24, 9, 'none', { stroke: c.main, 'stroke-width': 4.5 }) + circle(24, 24, 3, c.alt),
  echo: (c) =>
    rect(6, 8, 22, 32, 'none', { rx: 3, stroke: c.main, 'stroke-width': 3, transform: 'rotate(-12 17 24)' }) +
    rect(20, 8, 22, 32, c.main, { rx: 3, transform: 'rotate(8 31 24)' }) +
    path('M27 18L36 24L27 30Z', c.alt, { transform: 'rotate(8 31 24)' }),
  smoke: (c) => circle(15, 30, 11, c.main) + circle(27, 21, 14, c.main) + circle(36, 31, 10, c.main) + rect(6, 30, 38, 11, c.main, { rx: 5.5 }) + circle(25, 22, 5, c.alt),
  heart: (c) => path('M24 45Q3 31 3 16Q3 4 14.5 4Q21 4 24 11Q27 4 33.5 4Q45 4 45 16Q45 31 24 45Z', c.main) + ellipse(14, 15, 3.5, 4.5, c.alt),
  coin: (c) => circle(24, 24, 21, c.main) + circle(24, 24, 14, 'none', { stroke: c.alt, 'stroke-width': 3 }) + path('M24 15L31 24L24 33L17 24Z', c.alt),
  link: (c) =>
    g(
      'rotate(-35 24 24)',
      rect(2, 16, 26, 16, 'none', { rx: 8, stroke: c.main, 'stroke-width': 5 }) + rect(20, 16, 26, 16, 'none', { rx: 8, stroke: c.main, 'stroke-width': 5 }),
    ),
  crossed: (c) => g('rotate(45 24 24)', MOTIFS_SWORD(c)) + g('rotate(-45 24 24)', MOTIFS_SWORD(c)),
  helm: (c) =>
    path('M10 44V24Q10 7 24 7Q38 7 38 24V44Z', c.main) +
    path('M11 20Q2 15 2 3Q8 12 15 13ZM37 20Q46 15 46 3Q40 12 33 13Z', c.main) +
    rect(14, 24, 20, 4, c.alt, { rx: 1 }) +
    rect(22.5, 28, 3, 10, c.alt),
  crown: (c) => path('M3 37L7 11L16 23L24 5L32 23L41 11L45 37Z', c.main) + rect(3, 38, 42, 7, c.main, { rx: 1.5 }) + circle(24, 31, 3.5, c.alt),
  campfire: (c) =>
    rect(6, 38, 36, 6, c.main, { rx: 3, transform: 'rotate(-14 24 41)' }) +
    rect(6, 38, 36, 6, c.main, { rx: 3, transform: 'rotate(14 24 41)' }) +
    path('M24 3Q35 15 33 25Q37 22 36 17Q42 28 36 35Q32 39 24 39Q15 39 12 34Q8 26 15 18Q16 25 19 26Q15 13 24 3Z', c.main) +
    path('M24 22Q30 29 29 33Q28 36 24 36Q20 36 19.5 33Q19 29 24 22Z', c.alt),
  scroll: (c) =>
    rect(11, 7, 26, 34, c.main) +
    rect(7, 3, 34, 8, c.main, { rx: 4 }) +
    rect(7, 37, 34, 8, c.main, { rx: 4 }) +
    line('M16 18H32M16 24H32M16 30H27', c.alt, 2.5),
  pouch: (c) => path('M15 10H33L29 17Q44 25 41 38Q38 46 24 46Q10 46 7 38Q4 25 19 17Z', c.main) + rect(16, 15, 16, 4, c.alt, { rx: 2 }) + circle(24, 33, 5, c.alt),
  banner: (c) => rect(9, 2, 4, 45, c.main, { rx: 2 }) + path('M13 5H42L34 15L42 25H13Z', c.main) + path('M18 10L23 15L18 20Z', c.alt),
  hook: (c) => line('M20 47V12Q20 3 29 3Q38 3 38 12Q38 19 31 19', c.main, 5) + path('M27 15L34 21L27 23Z', c.main),
  lantern: (c) =>
    line('M24 0V6', c.main, 2.5) + path('M12 15L24 6L36 15Z', c.main) + rect(13, 15, 22, 25, c.main, { rx: 3 }) + rect(17, 19, 14, 17, c.alt, { rx: 2 }) + rect(15, 40, 18, 4, c.main, { rx: 2 }),
  bell: (c) => path('M24 3Q37 3 37 19L39 33Q40 37 45 39H3Q8 37 9 33L11 19Q11 3 24 3Z', c.main) + circle(24, 43, 4, c.alt),
  censer: (c) =>
    line('M24 0V14', c.main, 2.5) + path('M15 14H33L30 20H18Z', c.main) + path('M10 21H38Q38 41 24 41Q10 41 10 21Z', c.main) + circle(24, 29, 4, c.alt) + rect(18, 41, 12, 4, c.main, { rx: 1 }),
  staffOrb: (c) => rect(22, 16, 4, 32, c.main, { rx: 2 }) + path('M14 14Q14 4 24 2Q18 8 18 14ZM34 14Q34 4 24 2Q30 8 30 14Z', c.main) + circle(24, 12, 7, c.alt),
  chain: (c) =>
    ellipse(24, 8, 7, 9, 'none', { stroke: c.main, 'stroke-width': 4 }) +
    rect(21.5, 14, 5, 18, c.main, { rx: 2.5 }) +
    ellipse(24, 38, 7, 9, 'none', { stroke: c.main, 'stroke-width': 4 }),
  moon: (c) => path('M30 4A20 20 0 1 0 44 34A16 16 0 1 1 30 4Z', c.main),
  star: (c) => path('M24 2L28 20L46 24L28 28L24 46L20 28L2 24L20 20Z', c.main),
} satisfies Record<string, Motif>;

function MOTIFS_SWORD(c: Ink): string {
  return path('M24 1L28.5 8V31H19.5V8Z', c.main) + rect(10, 30, 28, 5, c.main, { rx: 2.5 }) + rect(21.5, 35, 5, 8, c.main) + circle(24, 45, 3, c.main);
}

export type MotifName = keyof typeof MOTIFS;
export const MOTIF_NAMES = Object.keys(MOTIFS) as MotifName[];

/** A motif placed at (x, y) (its box's top-left), scaled and turned about its centre. */
export function motif(name: MotifName, c: Ink, x: number, y: number, size = 48, rot = 0): string {
  const s = size / 48;
  const t = `translate(${x} ${y})${s !== 1 ? ` scale(${Math.round(s * 1000) / 1000})` : ''}${rot ? ` rotate(${rot} 24 24)` : ''}`;
  return g(t, MOTIFS[name](c));
}
