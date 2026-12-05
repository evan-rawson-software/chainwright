// The small SVG vocabulary every picture is built from (DESIGN.md 10.1, 10.4). Pure: strings in,
// strings out. Only basic shapes, path, g, transforms, flat fills, strokes and one simple gradient
// per picture are ever written, so the pictures can be saved as .svg files and imported elsewhere.
// Numbers are rounded to one decimal and no trigonometry is used, so the same id gives the same
// markup on every machine.

/** An attribute value; undefined leaves the attribute out. */
type AttrValue = string | number | undefined;

/** A number as markup: at most one decimal, no "-0". */
export function num(v: number): string {
  const r = Math.round(v * 10) / 10;
  return String(r === 0 ? 0 : r);
}

function attrs(a: Record<string, AttrValue>): string {
  let out = '';
  for (const [k, v] of Object.entries(a)) {
    if (v === undefined) continue;
    out += ` ${k}="${typeof v === 'number' ? num(v) : v}"`;
  }
  return out;
}

/** One element; children are already markup. */
export function el(name: string, a: Record<string, AttrValue>, children = ''): string {
  return children ? `<${name}${attrs(a)}>${children}</${name}>` : `<${name}${attrs(a)}/>`;
}

export const path = (d: string, fill: string, extra: Record<string, AttrValue> = {}): string => el('path', { d, fill, ...extra });
export const circle = (cx: number, cy: number, r: number, fill: string, extra: Record<string, AttrValue> = {}): string =>
  el('circle', { cx, cy, r, fill, ...extra });
export const ellipse = (cx: number, cy: number, rx: number, ry: number, fill: string, extra: Record<string, AttrValue> = {}): string =>
  el('ellipse', { cx, cy, rx, ry, fill, ...extra });
export const rect = (x: number, y: number, w: number, h: number, fill: string, extra: Record<string, AttrValue> = {}): string =>
  el('rect', { x, y, width: w, height: h, fill, ...extra });
/** A stroked path with round ends and no fill. */
export const line = (d: string, stroke: string, width: number, extra: Record<string, AttrValue> = {}): string =>
  el('path', { d, fill: 'none', stroke, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...extra });
export const g = (transform: string | undefined, children: string, extra: Record<string, AttrValue> = {}): string =>
  el('g', { transform, ...extra }, children);

/** translate / scale / rotate as a transform string. */
export function place(x: number, y: number, s = 1, rot = 0): string {
  let t = `translate(${num(x)} ${num(y)})`;
  if (rot) t += ` rotate(${num(rot)})`;
  if (s !== 1) t += ` scale(${num(s)})`;
  return t;
}

/** A complete picture. `size` sets width and height (default: the view box). */
export function svg(w: number, h: number, body: string, defs = '', size?: { w: number; h: number }): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${num(size?.w ?? w)}" height="${num(size?.h ?? h)}">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`;
}

/** A radial gradient from `inner` to `outer` (the one soft backdrop wash a picture may have). */
export function radial(id: string, inner: string, outer: string, cx = 0.5, cy = 0.45, r = 0.6): string {
  return el(
    'radialGradient',
    { id, cx, cy, r },
    el('stop', { offset: 0, 'stop-color': inner }) + el('stop', { offset: 1, 'stop-color': outer }),
  );
}

/** A vertical linear gradient from `top` to `bottom`. */
export function vertical(id: string, top: string, bottom: string): string {
  return el('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 }, el('stop', { offset: 0, 'stop-color': top }) + el('stop', { offset: 1, 'stop-color': bottom }));
}

// ---------------------------------------------------------------------------------------------
// Determinism helpers: a hash of the id and a small generator seeded from it.
// ---------------------------------------------------------------------------------------------

/** FNV-1a over the string's UTF-16 code units, as an unsigned 32-bit integer. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A deterministic picker seeded from a string (mulberry32). */
export function picker(seed: string): { int(n: number): number; pick<T>(list: readonly T[]): T } {
  let a = hash(seed);
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  return {
    int: (n) => next() % n,
    pick: (list) => list[next() % list.length]!,
  };
}

/** A short id for gradient references, unique per picture. */
export const gid = (kind: string, id: string, extra = ''): string => `cw${kind}${hash(`${kind}:${id}:${extra}`).toString(36)}`;
