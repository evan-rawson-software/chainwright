// The combat screen's effects layer: draws the cues of combatFx.ts at the playback clock's time.
//
// Everything here is a function of the effects clock `ft` (fight ms; it runs on past the fight's
// end for the finale): a cue is live while start <= ft < start + dur and is drawn at its own
// progress. Pausing the clock freezes every effect where it is; 2× plays them twice as fast; Skip
// (or any jump) retires what is over and shows what is live at the new time. Nothing here reads
// or changes the fight's outcome.
//
// Drawing: projectiles, particles and numbers go on one fixed canvas over the viewport (redrawn
// only while something is live); tile pops, shakes and readout pops are Web Animations whose time
// is set from the clock each frame (composited transforms, opacity and filters); lasting states
// (the health trail, the chain on a row, the Primed charge, low health, Overtime) are a few class
// and style changes made only when they change. Layout is read once per frame, before any writes.

import type { BattleView, SideId, SideView } from '../sim';
import {
  LINK_LOCK,
  bannerText,
  chargedSlotAt,
  firstLiveIndex,
  healGlow,
  healthTrail,
  linkedSlotsAt,
  numberSize,
  type Cue,
  type CueKind,
  type FxMode,
  type FxPlan,
  type FxTone,
} from './combatFx';
import { h } from './dom';

export type ChipKind = 'might' | 'thorns' | 'poison' | 'primed' | 'chain';

export interface FxLaneAnchor {
  root: HTMLElement;
  scroller: HTMLElement;
  tiles: HTMLElement[];
  /** A tile's box in track pixels. */
  box(slot: number): { left: number; width: number };
  reloadBox(): { left: number; width: number };
  /** A layer inside the track (it scrolls with the tiles) for the chain drawn on the row. */
  linkLayer: HTMLElement;
}

export interface FxSideAnchor {
  lane: FxLaneAnchor;
  panel: HTMLElement;
  hbar: HTMLElement;
  /** The trailing "lost" segment and the heal glow, inside the health bar. */
  lost: HTMLElement;
  healEl: HTMLElement;
  block: HTMLElement;
  energy: HTMLElement;
  chips: Record<ChipKind, HTMLElement>;
  /** The side's portrait, if it has one: it reacts to a hit, Block and defeat (DESIGN.md 10.3). */
  portrait?: HTMLElement | null;
}

export interface FxStage {
  readonly mode: FxMode;
  readonly plan: FxPlan;
  /** Change the setting: replans and clears whatever is live. */
  setMode(mode: FxMode, plan: FxPlan): void;
  setPaused(paused: boolean): void;
  setSpeed(speed: number): void;
  /** The fight screen is set aside (app.ts parking): hide the layers this stage put on the page body. */
  setAway(away: boolean): void;
  /** Read layout. Call at the start of a frame, before any DOM writes. */
  measure(): void;
  /** Draw at effects time `ft`, with `v` = stateAt(min(ft, endMs)). */
  render(ft: number, v: BattleView, ended: boolean): void;
  destroy(): void;
}

const COLOR: Record<FxTone, string> = {
  attack: '#f2994a',
  guard: '#5b9bff',
  skill: '#6fdcc0',
  block: '#9cc0ff',
  health: '#e5484d',
  heal: '#6fdcc0',
  poison: '#b59cff',
  energy: '#ffd34d',
  might: '#ff7a45',
  thorns: '#a6dc6a',
  primed: '#ffd34d',
  chain: '#ffc94d',
  overtime: '#ff5a3c',
  neutral: '#c9cfdb',
};
/** Brighter cores for streaks. */
const CORE: Partial<Record<FxTone, string>> = { attack: '#ffe0c2', guard: '#dbe8ff', skill: '#d8fff3', poison: '#efe6ff', chain: '#fff4d0' };

/** At most this many cues are live at once; beyond it, small ones are skipped. */
const MAX_LIVE = 110;
const LOW_PRIORITY = new Set<CueKind>(['cost', 'blockDecay', 'fire', 'rowReset', 'energyGain']);
/** Kinds drawn only with a DOM animation (nothing on the canvas). */
const DOM_ONLY = new Set<CueKind>(['shake', 'banner', 'blockDecay']);

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const ZERO: Rect = { x: 0, y: 0, w: 0, h: 0 };

interface SideRects {
  panel: Rect;
  hbar: Rect;
  block: Rect;
  energy: Rect;
  chips: Record<ChipKind, Rect>;
  scroller: Rect;
  scrollLeft: number;
  tileTop: number;
  tileH: number;
}

interface Live {
  cue: Cue;
  anims: Animation[];
  /** Per-cue data fixed at activation (e.g. the links a broken chain had). */
  data?: number[];
}

/** Deterministic pseudo-random in [0, 1) from a cue's seed and a particle number. */
function rnd(seed: number, k: number): number {
  let x = (seed ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const easeOut = (x: number): number => 1 - (1 - x) * (1 - x) * (1 - x);
const easeIn = (x: number): number => x * x;
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
/** Alpha that fades in over the first `a` and out over the last `b` of a 0..1 life. */
const fade = (p: number, a = 0.08, b = 0.35): number => Math.min(clamp01(p / a), clamp01((1 - p) / b));

function rectOf(el: Element | null): Rect {
  if (!el) return ZERO;
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}
/**
 * An element's box ignoring its own transform (the pops this layer puts on readouts and chips), so
 * what is drawn at it does not wobble with them.
 */
function layoutRect(el: HTMLElement): Rect {
  const parent = el.offsetParent as HTMLElement | null;
  if (!parent) return rectOf(el);
  const r = parent.getBoundingClientRect();
  return { x: r.left + parent.clientLeft + el.offsetLeft, y: r.top + parent.clientTop + el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
}
const cx = (r: Rect): number => r.x + r.w / 2;
const cy = (r: Rect): number => r.y + r.h / 2;

/**
 * A rounded-rectangle path (CanvasRenderingContext2D.roundRect is missing in older browsers:
 * Safari before 16, Firefox before 112).
 */
export function roundRectPath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.arcTo(x + w, y, x + w, y + r, r);
  g.lineTo(x + w, y + h - r);
  g.arcTo(x + w, y + h, x + w - r, y + h, r);
  g.lineTo(x + r, y + h);
  g.arcTo(x, y + h, x, y + h - r, r);
  g.lineTo(x, y + r);
  g.arcTo(x, y, x + r, y, r);
  g.closePath();
}

export function createFxStage(opts: {
  root: HTMLElement;
  anchors: Record<SideId, FxSideAnchor>;
  plan: FxPlan;
  mode: FxMode;
  endMs: number;
}): FxStage {
  const { root, anchors, endMs } = opts;
  let plan = opts.plan;
  let mode = opts.mode;
  const canvas = h('canvas', { class: 'fx-canvas', attrs: { 'aria-hidden': 'true' } });
  canvas.hidden = true;
  const vignette = h('div', { class: 'fx-vignette', attrs: { 'aria-hidden': 'true' } }, h('div', { class: 'fx-vignette__pulse' }));
  const pulse = vignette.firstElementChild as HTMLElement;
  const bannerWord = h('div', { class: 'fx-banner__word' });
  const bannerSub = h('div', { class: 'fx-banner__sub' });
  const banner = h('div', { class: 'fx-banner', attrs: { 'aria-hidden': 'true' } }, bannerWord, bannerSub);
  banner.hidden = true;
  document.body.append(vignette, canvas, banner);
  // A browser may give no 2D context (or none at all): then only the DOM effects play.
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }

  let vw = 0;
  let vh = 0;
  let dpr = 1;
  const resize = (): void => {
    vw = document.documentElement.clientWidth;
    vh = window.innerHeight;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    canvas.style.width = `${vw}px`;
    canvas.style.height = `${vh}px`;
    drewLast = true;
    lastFont = ''; // resizing resets the context's state
  };
  let drewLast = false;
  let lastFont = '';
  window.addEventListener('resize', resize);
  resize();

  const rects: Record<SideId, SideRects> = { a: emptyRects(), b: emptyRects() };
  function emptyRects(): SideRects {
    return {
      panel: ZERO,
      hbar: ZERO,
      block: ZERO,
      energy: ZERO,
      chips: { might: ZERO, thorns: ZERO, poison: ZERO, primed: ZERO, chain: ZERO },
      scroller: ZERO,
      scrollLeft: 0,
      tileTop: 8,
      tileH: 76,
    };
  }

  const live = new Map<Cue, Live>();
  let cursor = 0;
  let lastFt = -Infinity;
  let lastEventCount = -1;
  const linkEls: Record<SideId, Map<number, HTMLElement>> = { a: new Map(), b: new Map() };
  const linkKey: Record<SideId, string> = { a: '', b: '' };
  const charged: Record<SideId, number | null> = { a: null, b: null };
  const latestLink: Record<SideId, number> = { a: -Infinity, b: -Infinity };
  const style: Record<string, string> = {};
  const setStyle = (el: HTMLElement, key: string, prop: string, value: string): void => {
    if (style[key] === value) return;
    style[key] = value;
    el.style.setProperty(prop, value);
  };
  const toggle = (el: Element, cls: string, on: boolean): void => {
    if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on);
  };

  root.dataset.fx = mode;
  vignette.dataset.fx = mode;

  // ----- geometry -----
  /** A tile's screen rect, clipped to its row's visible box (null when scrolled out of view). */
  const tileRect = (side: SideId, slot: number | null): Rect | null => {
    if (slot === null) return null;
    const r = rects[side];
    const b = anchors[side].lane.box(slot);
    let x = r.scroller.x + b.left - r.scrollLeft;
    let w = b.width;
    const right = Math.min(x + w, r.scroller.x + r.scroller.w);
    x = Math.max(x, r.scroller.x);
    w = right - x;
    if (w <= 0) return null;
    return { x, y: r.scroller.y + r.tileTop, w, h: r.tileH };
  };
  /** Where a tile sends things from: its edge facing the middle of the screen (or the row's edge when it is scrolled away). */
  const launchPoint = (side: SideId, slot: number | null): [number, number] => {
    const t = tileRect(side, slot);
    const r = rects[side];
    if (t) return [cx(t), side === 'a' ? t.y + 6 : t.y + t.h - 6];
    if (slot !== null) {
      const b = anchors[side].lane.box(slot);
      const x = r.scroller.x + b.left - r.scrollLeft < r.scroller.x ? r.scroller.x + 4 : r.scroller.x + r.scroller.w - 4;
      return [x, cy(r.scroller)];
    }
    return [cx(r.panel), cy(r.panel)];
  };
  /** Which way is the middle of the screen from a side's status panel (the enemy's is at the top). */
  const toMiddle = (side: SideId): number => (side === 'b' ? 1 : -1);
  /** Keep a number over its health bar, clear of the health readout beside it. */
  const onBar = (side: SideId, x: number, str: string, size: number): number => {
    const r = rects[side].hbar;
    const half = str.length * size * 0.32;
    return r.w > 2 * half ? Math.max(r.x + half, Math.min(r.x + r.w - half, x)) : x;
  };
  /** The end of a side's health fill (where damage lands). */
  const healthPoint = (side: SideId, v: SideView): [number, number] => {
    const r = rects[side].hbar;
    return [r.x + (r.w * Math.max(0, v.health)) / v.maxHealth, cy(r)];
  };
  const chipRect = (side: SideId, k: ChipKind): Rect => {
    const r = rects[side].chips[k];
    return r.w > 0 ? r : rects[side].energy;
  };
  const visible = (r: Rect): boolean => r.w > 0 && r.y + r.h > -40 && r.y < vh + 40;

  // ----- canvas primitives (only ever called with a context: render returns first without one) -----
  const g = ctx as CanvasRenderingContext2D;
  /** Text is set in one font at one size and scaled: changing the canvas font is costly, and this runs many times a frame. */
  const BASE_PX = 20;
  const setFont = (): void => {
    if (lastFont) return;
    lastFont = `800 ${BASE_PX}px 'Space Grotesk', Inter, system-ui, sans-serif`;
    g.font = lastFont;
  };
  /**
   * Outlined text centred at (x, y), `size` px high. Each string is drawn once into a small bitmap
   * (at a size that stays sharp up to the largest numbers) and stamped from there: shaping and
   * stroking text every frame is the costliest thing a canvas does.
   */
  const SPRITE_PX = 48;
  const sprites = new Map<string, { img: HTMLCanvasElement; w: number; h: number }>();
  function sprite(str: string, fill: string): { img: HTMLCanvasElement; w: number; h: number } | null {
    const key = `${fill}|${str}`;
    let sp = sprites.get(key);
    if (sp) return sp;
    if (sprites.size > 160) sprites.delete(sprites.keys().next().value!);
    const c = document.createElement('canvas');
    const x = c.getContext('2d');
    if (!x) return null;
    const font = `800 ${SPRITE_PX}px 'Space Grotesk', Inter, system-ui, sans-serif`;
    x.font = font;
    const pad = 10;
    const w = Math.ceil(x.measureText(str).width) + 2 * pad;
    const h = Math.ceil(SPRITE_PX * 1.3) + 2 * pad;
    c.width = w;
    c.height = h;
    x.font = font;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.lineJoin = 'round';
    x.lineWidth = 9;
    x.strokeStyle = 'rgba(10,12,18,0.92)';
    x.strokeText(str, w / 2, h / 2);
    x.fillStyle = fill;
    x.fillText(str, w / 2, h / 2);
    sp = { img: c, w, h };
    sprites.set(key, sp);
    return sp;
  }
  // A web font that arrives late: redraw the words in it.
  const fontsReady = (): void => sprites.clear();
  document.fonts?.addEventListener?.('loadingdone', fontsReady);
  function text(str: string, x: number, y: number, size: number, fill: string, alpha: number, scale = 1, _weight = 700): void {
    if (alpha <= 0.01) return;
    const sp = sprite(str, fill);
    if (!sp) return;
    const k = (scale * size) / SPRITE_PX;
    g.globalAlpha = Math.min(1, alpha);
    g.drawImage(sp.img, x - (sp.w * k) / 2, y - (sp.h * k) / 2, sp.w * k, sp.h * k);
  }
  function ring(x: number, y: number, r: number, color: string, alpha: number, width: number): void {
    if (alpha <= 0.01 || r <= 0) return;
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.stroke();
  }
  function dot(x: number, y: number, r: number, color: string, alpha: number): void {
    if (alpha <= 0.01 || r <= 0) return;
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  function line(x1: number, y1: number, x2: number, y2: number, color: string, alpha: number, width: number): void {
    if (alpha <= 0.01) return;
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
  }
  function roundRect(r: Rect, pad: number, radius: number, color: string, alpha: number, width: number, fill?: string): void {
    if (alpha <= 0.01) return;
    g.globalAlpha = alpha;
    g.beginPath();
    roundRectPath(g, r.x - pad, r.y - pad, r.w + 2 * pad, r.h + 2 * pad, radius + pad);
    if (fill) {
      g.fillStyle = fill;
      g.fill();
    }
    g.strokeStyle = color;
    g.lineWidth = width;
    g.stroke();
  }
  /** Sparks bursting from (x, y): n streaks travelling `dist` over life p. */
  function burst(c: Cue, x: number, y: number, p: number, n: number, dist: number, color: string, opts: { up?: number; spread?: number; base?: number; width?: number } = {}): void {
    const k = easeOut(p);
    const alpha = 1 - easeIn(p);
    const spread = opts.spread ?? Math.PI * 2;
    const base = opts.base ?? 0;
    for (let i = 0; i < n; i++) {
      const a = base + (rnd(c.seed, i) - 0.5) * spread;
      const d = dist * (0.45 + 0.55 * rnd(c.seed, i + 50)) * k;
      const px = x + Math.cos(a) * d;
      const py = y + Math.sin(a) * d + (opts.up ?? 0) * p * p;
      const len = 3 + 7 * (1 - p);
      line(px, py, px - Math.cos(a) * len, py - Math.sin(a) * len, color, alpha, opts.width ?? 2);
    }
  }
  /** A point on a quadratic curve from a to b bowed sideways by `bend`. */
  function curve(ax: number, ay: number, bx: number, by: number, bend: number, k: number): [number, number] {
    const mx = (ax + bx) / 2 + bend;
    const my = (ay + by) / 2;
    const u = 1 - k;
    return [u * u * ax + 2 * u * k * mx + k * k * bx, u * u * ay + 2 * u * k * my + k * k * by];
  }
  /** A streak along a curve: head at k, tail `len` behind, tapering. */
  function streak(ax: number, ay: number, bx: number, by: number, bend: number, k: number, len: number, color: string, core: string, width: number): void {
    const steps = 7;
    let [px, py] = curve(ax, ay, bx, by, bend, Math.max(0, k - len));
    for (let s = 1; s <= steps; s++) {
      const kk = Math.max(0, k - len + (len * s) / steps);
      const [nx, ny] = curve(ax, ay, bx, by, bend, kk);
      const f = s / steps;
      line(px, py, nx, ny, color, 0.25 + 0.6 * f, width * (0.3 + 1.4 * f));
      px = nx;
      py = ny;
    }
    const [hx, hy] = curve(ax, ay, bx, by, bend, k);
    dot(hx, hy, width * 1.4, core, 0.95);
  }
  function jagged(x1: number, y1: number, x2: number, y2: number, seed: number, amp: number, color: string, alpha: number, width: number, upto = 1): void {
    if (alpha <= 0.01) return;
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x1, y1);
    const n = 7;
    const nx = -(y2 - y1);
    const ny = x2 - x1;
    const nl = Math.hypot(nx, ny) || 1;
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      if (k > upto) break;
      const off = i === n ? 0 : (rnd(seed, i) - 0.5) * 2 * amp;
      g.lineTo(lerp(x1, x2, k) + (nx / nl) * off, lerp(y1, y2, k) + (ny / nl) * off);
    }
    g.stroke();
  }
  /** A chain link: an oval ring centred at (x, y), long axis along `angle`. */
  function linkRing(x: number, y: number, size: number, angle: number, color: string, alpha: number, width: number): void {
    if (alpha <= 0.01) return;
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.ellipse(x, y, size, size * 0.52, angle, 0, Math.PI * 2);
    g.stroke();
  }

  // ----- DOM animations (time set from the clock) -----
  function anim(el: Element | null, keyframes: Keyframe[], dur: number, live: Live, composite: CompositeOperation = 'replace'): void {
    if (!el || typeof (el as HTMLElement).animate !== 'function') return;
    const a = (el as HTMLElement).animate(keyframes, { duration: Math.max(1, dur), fill: 'none', easing: 'linear', composite });
    a.pause();
    a.currentTime = 0;
    live.anims.push(a);
  }
  /** A brief decaying shake. The whole screen shakes only up and down, so it never pushes the page sideways. */
  const shakeFrames = (c: Cue, amp: number, verticalOnly = false): Keyframe[] => {
    const frames: Keyframe[] = [{ transform: 'translate(0px, 0px)' }];
    const n = 6;
    for (let i = 1; i < n; i++) {
      const fall = 1 - i / n;
      const x = verticalOnly ? 0 : (rnd(c.seed, i) - 0.5) * 2 * amp * fall;
      const y = (rnd(c.seed, i + 9) - 0.5) * (verticalOnly ? 2 : 1) * amp * fall;
      frames.push({ transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)` });
    }
    frames.push({ transform: 'translate(0px, 0px)' });
    return frames;
  };
  const pop = (scale: number, glow: string): Keyframe[] => [
    { transform: 'scale(1)', filter: 'brightness(1)' },
    { transform: `scale(${scale})`, filter: 'brightness(1.6)', color: glow, offset: 0.2 },
    { transform: 'scale(1)', filter: 'brightness(1)' },
  ];

  function activate(c: Cue): void {
    if (live.size >= MAX_LIVE && LOW_PRIORITY.has(c.kind)) return;
    const l: Live = { cue: c, anims: [] };
    live.set(c, l);
    const full = mode === 'full';
    const side = anchors[c.side];
    const tileEl = c.slot !== null ? anchors[c.from ?? c.side].lane.tiles[c.slot] ?? null : null;
    switch (c.kind) {
      case 'fire':
        if (full && tileEl) {
          // A wide tile pops less, so it does not swallow its neighbours.
          const w = Math.max(1, anchors[c.side].lane.box(c.slot!).width);
          const s = 1 + Math.min(0.14, 16 / w);
          anim(
            tileEl,
            [
              { transform: `scale(${s.toFixed(3)})`, opacity: 1, zIndex: 2, filter: c.flash ? 'brightness(1.75) saturate(1.3)' : 'brightness(1.25)' },
              { transform: `scale(${(2 - s * 0.3 - 0.7).toFixed(3)})`, opacity: 1, zIndex: 2, filter: 'brightness(1.15)', offset: 0.32 },
              { transform: 'scale(1)', offset: 0.6 },
              {},
            ],
            c.dur,
            l,
          );
        }
        break;
      case 'fizzle':
        if (full && tileEl) {
          anim(
            tileEl,
            [
              { transform: 'translateX(0)', filter: 'brightness(1.3)' },
              { transform: 'translateX(-5px) rotate(-1deg)', offset: 0.1 },
              { transform: 'translateX(4px) rotate(0.8deg)', offset: 0.22 },
              { transform: 'translateX(-3px)', filter: 'brightness(0.6) grayscale(1)', offset: 0.36 },
              { transform: 'translateX(2px)', offset: 0.5 },
              { transform: 'translateX(0)', filter: 'brightness(0.8) grayscale(1)', offset: 0.7 },
              {},
            ],
            c.dur,
            l,
          );
          anim(side.energy, [{ color: '#ff8a8a', transform: 'translateX(0)' }, { color: '#ff8a8a', transform: 'translateX(-3px)', offset: 0.15 }, { transform: 'translateX(3px)', offset: 0.3 }, { transform: 'translateX(0)' }], 500, l);
        }
        break;
      case 'cost':
        if (full) anim(side.energy, [{ transform: 'scale(1)' }, { transform: 'scale(0.82)', filter: 'brightness(0.7)', offset: 0.25 }, { transform: 'scale(1)' }], c.dur, l);
        break;
      case 'shake': {
        // The portrait takes the hit: it recoils (full) or dims for a moment (reduced).
        if (side.portrait) {
          const away = c.side === 'a' ? 1 : -1;
          anim(
            side.portrait,
            full
              ? [{ transform: 'translate(0px, 0px)', opacity: 1 }, { transform: `translate(${-3 * away}px, ${2 * away}px) rotate(${-4 * away}deg)`, opacity: 0.7, offset: 0.2 }, { transform: 'translate(0px, 0px)', opacity: 1 }]
              : [{ opacity: 1 }, { opacity: 0.55, offset: 0.3 }, { opacity: 1 }],
            Math.min(320, c.dur),
            l,
          );
        }
        if (!full) break;
        const amp = Math.min(7, 2 + 5 * c.mag);
        if (c.label === 'screen') anim(root, shakeFrames(c, Math.min(4, amp), true), c.dur, l, 'add');
        anim(side.panel, shakeFrames(c, amp), c.dur, l, 'add');
        if (c.flash) anim(side.hbar, [{ filter: 'brightness(2.2)' }, { filter: 'brightness(1)', offset: 0.45 }, {}], c.dur, l);
        break;
      }
      case 'shieldUp':
        if (full) anim(side.block, pop(1.45, COLOR.block), c.dur * 0.7, l);
        // The portrait braces behind its Block.
        if (full) anim(side.portrait ?? null, [{ transform: 'scale(1)' }, { transform: 'scale(0.92)', offset: 0.3 }, { transform: 'scale(1)' }], Math.min(360, c.dur), l);
        break;
      case 'blockDecay':
        // The pulse wearing Block down: the readout dims for a moment (its number says the rest).
        if (full) anim(side.block, [{ opacity: 1 }, { opacity: 0.45, offset: 0.3 }, { opacity: 1 }], c.dur, l);
        break;
      case 'shieldBreak':
        if (full) anim(side.block, [{ transform: 'scale(1)' }, { transform: 'scale(1.3) rotate(-6deg)', color: '#ffffff', offset: 0.25 }, { transform: 'scale(1)' }], c.dur, l);
        break;
      case 'heal':
        if (full) anim(side.hbar, [{ filter: 'brightness(1)' }, { filter: 'brightness(1.5)', offset: 0.25 }, { filter: 'brightness(1)' }], c.dur, l);
        break;
      case 'poisonSplash':
      case 'poisonTick':
        if (full) anim(side.chips.poison, pop(c.kind === 'poisonTick' ? 1.15 : 1.35, COLOR.poison), Math.min(600, c.dur), l);
        break;
      case 'energyGain':
        if (full) anim(side.energy, pop(1.45, COLOR.energy), c.dur, l);
        break;
      case 'energyDrain':
        if (full)
          anim(
            side.energy,
            [{ transform: 'translateX(0) scale(1)' }, { transform: 'translateX(-4px) scale(0.85)', filter: 'brightness(0.5)', offset: 0.3 }, { transform: 'translateX(3px) scale(0.9)', offset: 0.5 }, { transform: 'translateX(0) scale(1)' }],
            c.dur,
            l,
          );
        break;
      case 'might':
        if (full) anim(side.chips.might, pop(1.4, COLOR.might), c.dur * 0.7, l);
        break;
      case 'thorns':
        if (full) anim(side.chips.thorns, pop(1.4, COLOR.thorns), c.dur * 0.7, l);
        break;
      case 'primed':
        if (full) anim(side.chips.primed, pop(1.4, COLOR.primed), c.dur * 0.7, l);
        break;
      case 'link':
        if (full) anim(side.chips.chain, pop(1.3 + 0.35 * c.mag, COLOR.chain), Math.min(c.dur, 700), l);
        break;
      case 'chainBreak':
        l.data = linkedSlotsAt(plan, c.side, c.eventIndex).map((x) => x.slot);
        break;
      case 'overtimeTick':
        // The red pulse at the edges is a flash: only when the screen-wide flash limit allows it.
        if (full && c.flash) anim(pulse, [{ opacity: 0 }, { opacity: 0.85, offset: 0.2 }, { opacity: 0 }], c.dur, l);
        break;
      case 'knockout':
        // The fallen side's portrait sinks and fades (it stays dimmed: is-defeated, below).
        anim(
          side.portrait ?? null,
          full
            ? [{ transform: 'translateY(0) rotate(0deg)', opacity: 1 }, { transform: 'translateY(3px) rotate(-6deg)', opacity: 0.45 }]
            : [{ opacity: 1 }, { opacity: 0.45 }],
          Math.min(600, c.dur),
          l,
        );
        if (full) {
          anim(
            side.lane.root,
            [
              { filter: 'brightness(2.2)', transform: 'translateY(0)' },
              { filter: 'brightness(1) grayscale(0.3)', transform: 'translateY(0)', offset: 0.15 },
              { filter: 'grayscale(1) brightness(0.55)', transform: 'translateY(4px)', offset: 0.8 },
              { filter: 'grayscale(1) brightness(0.55)', transform: 'translateY(4px)' },
            ],
            c.dur,
            l,
          );
        }
        break;
      case 'banner': {
        // How the fight ended comes from the simulation: a knockout, or the time limit (nobody down).
        const words = bannerText(plan.winner, plan.endReason, plan.cues.filter((x) => x.kind === 'knockout').length > 1);
        bannerWord.textContent = words.word;
        bannerSub.textContent = words.sub;
        banner.dataset.tone = words.tone;
        banner.hidden = false;
        anim(
          banner,
          full
            ? [
                { opacity: 0, transform: 'translate(-50%, -50%) scale(1.6)' },
                { opacity: 1, transform: 'translate(-50%, -50%) scale(0.96)', offset: 0.1 },
                { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.16 },
                { opacity: 1, transform: 'translate(-50%, -50%) scale(1.03)', offset: 0.8 },
                { opacity: 0, transform: 'translate(-50%, -62%) scale(0.9)' },
              ]
            : [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }],
          c.dur,
          l,
        );
        break;
      }
      default:
        break;
    }
  }

  function retire(l: Live): void {
    for (const a of l.anims) a.cancel();
    if (l.cue.kind === 'banner') banner.hidden = true;
    live.delete(l.cue);
  }
  function retireAll(): void {
    for (const l of [...live.values()]) retire(l);
  }

  // ----- canvas drawing per cue -----
  function draw(c: Cue, ft: number, v: BattleView, l: Live): void {
    const full = mode === 'full';
    const p = clamp01((ft - c.start) / c.dur);
    const sv = v[c.side];
    const R = rects[c.side];
    const color = COLOR[c.tone];
    switch (c.kind) {
      case 'fire': {
        const t = tileRect(c.side, c.slot);
        if (!t) return;
        if (full) {
          const k = easeOut(p);
          roundRect(t, 2 + 10 * k, 7, color, (1 - p) * 0.9, 3 - 2 * p);
          if (c.flash) roundRect(t, 0, 7, '#ffffff', (1 - clamp01(p * 3)) * 0.45, 0, 'rgba(255,255,255,0.16)');
          burst(c, cx(t), c.side === 'a' ? t.y : t.y + t.h, p, 7, 26, color, { spread: Math.PI * 0.9, base: c.side === 'a' ? -Math.PI / 2 : Math.PI / 2 });
        } else {
          roundRect(t, 1, 7, color, fade(p, 0.05, 0.6) * 0.9, 2);
        }
        return;
      }
      case 'fizzle': {
        const t = tileRect(c.side, c.slot);
        if (!t) return;
        if (full) {
          jagged(t.x + 4, t.y + t.h * 0.25, t.x + t.w - 4, t.y + t.h * 0.75, c.seed, Math.min(10, t.h / 6), '#ff8a8a', fade(p, 0.05, 0.4), 2, clamp01(p * 3));
          for (let i = 0; i < 5; i++) {
            const k = clamp01(p * 1.2 - i * 0.06);
            const x = t.x + t.w * (0.2 + 0.6 * rnd(c.seed, i));
            const y = t.y + t.h * 0.5 - 26 * easeOut(k) * (c.side === 'a' ? 1 : -1);
            dot(x, y, 3 + 6 * k, '#8a91a3', (1 - k) * 0.5);
          }
          text('fizzle', cx(t), t.y + t.h / 2, 13, '#ff9a9a', fade(p, 0.1, 0.4), 1 + 0.2 * (1 - clamp01(p * 4)));
        } else {
          roundRect(t, 1, 7, '#ff8a8a', fade(p, 0.05, 0.6), 2);
        }
        return;
      }
      case 'cost': {
        if (!full) return;
        const [tx, ty] = launchPoint(c.side, c.slot);
        const e = R.energy;
        if (!visible(e)) return;
        const n = Math.max(1, Math.min(6, c.amount));
        for (let i = 0; i < n; i++) {
          const k = clamp01((p - i * 0.06) / 0.7);
          if (k <= 0 || k >= 1) continue;
          const [x, y] = curve(cx(e), cy(e), tx, ty, (rnd(c.seed, i) - 0.5) * 80, easeIn(k));
          dot(x, y, 2.6, COLOR.energy, 0.9);
        }
        return;
      }
      case 'badge': {
        const t = tileRect(c.side, c.slot);
        if (!t) return;
        const stamp = full ? 1 + 0.9 * (1 - easeOut(clamp01(p / 0.14))) : 1;
        const y = c.side === 'a' ? t.y + 12 : t.y + t.h - 12;
        const size = 12;
        setFont();
        const w = (g.measureText(c.label.toUpperCase()).width * size) / BASE_PX + 14;
        const x = Math.max(R.scroller.x + w / 2 + 2, Math.min(R.scroller.x + R.scroller.w - w / 2 - 2, cx(t)));
        const a = full ? fade(p, 0.04, 0.3) : fade(p, 0.1, 0.4);
        g.save();
        g.translate(x, y);
        g.scale(stamp, stamp);
        g.rotate(full ? -0.06 : 0);
        roundRect({ x: -w / 2, y: -10, w, h: 20 }, 0, 6, color, a, 2, 'rgba(18,20,26,0.92)');
        g.restore();
        text(c.label.toUpperCase(), x, y, size, '#ffffff', a, stamp, 800);
        return;
      }
      case 'strike':
      case 'thornsJab': {
        const target = v[c.side];
        const from = c.from ?? c.side;
        const blockedOnly = c.amount === 0 && c.extra > 0;
        const [bx, by] = blockedOnly ? [cx(R.block), cy(R.block)] : healthPoint(c.side, target);
        const travel = c.impact - c.start;
        const pt = travel > 0 ? clamp01((ft - c.start) / travel) : 1;
        const charged = c.label === '×2';
        const col = c.kind === 'thornsJab' ? COLOR.thorns : charged ? '#ffd34d' : color;
        if (full && pt < 1) {
          const [ax, ay] = c.kind === 'thornsJab' ? [cx(chipRect(from, 'thorns')), cy(chipRect(from, 'thorns'))] : launchPoint(from, c.slot);
          const bend = c.kind === 'thornsJab' ? 0 : (rnd(c.seed, 1) - 0.5) * 120 + (c.index % 2 ? 30 : -30);
          const width = c.kind === 'thornsJab' ? 2 : 2.5 + 3.5 * c.mag + (charged ? 2 : 0);
          streak(ax, ay, bx, by, bend, easeIn(pt) * 0.85 + pt * 0.15, c.kind === 'thornsJab' ? 0.2 : 0.32, col, charged ? '#ffffff' : (CORE[c.tone] ?? '#ffffff'), width);
          return;
        }
        // Impact.
        const pi = clamp01((ft - c.impact) / (c.dur - travel));
        const mh = target.maxHealth;
        if (full) {
          if (c.amount > 0) {
            ring(bx, by, 6 + (18 + 30 * c.mag) * easeOut(pi), col, (1 - pi) * 0.8, 2 + 2 * c.mag);
            burst(c, bx, by, Math.min(1, pi * 1.6), Math.round(5 + 12 * c.mag), 18 + 40 * c.mag, col, { up: 10 });
            if (charged) ring(bx, by, 4 + 50 * easeOut(pi), '#ffffff', (1 - pi) * 0.6, 2);
          }
          if (c.extra > 0) {
            // Absorbed by Block: a shield arc and sparks glancing off it.
            const sx = blockedOnly ? bx : bx - 4;
            const sy = by;
            g.globalAlpha = (1 - pi) * 0.9;
            g.strokeStyle = COLOR.block;
            g.lineWidth = 3;
            g.beginPath();
            g.arc(sx, sy + (c.side === 'a' ? 14 : -14), 16, c.side === 'a' ? Math.PI * 1.15 : Math.PI * 0.15, c.side === 'a' ? Math.PI * 1.85 : Math.PI * 0.85);
            g.stroke();
            burst(c, sx, sy, Math.min(1, pi * 1.8), 7, 26, '#dbe8ff', { spread: Math.PI * 0.8, base: c.side === 'a' ? -Math.PI / 2 : Math.PI / 2 });
          }
        }
        const a = full ? fade(pi, 0.02, 0.35) : fade(pi, 0.08, 0.4);
        // Numbers sit on the bar and drift toward the middle of the screen, away from the clock and controls.
        const dir = toMiddle(c.side);
        const drift = full ? 16 * easeOut(pi) : 0;
        if (c.amount > 0) {
          const size = c.kind === 'thornsJab' ? 15 : numberSize(c.amount, mh);
          const sc = full ? 1 + 0.5 * (1 - easeOut(clamp01(pi / 0.12))) : 1;
          const str = `−${c.amount}`;
          const nx = onBar(c.side, bx + (c.index % 4) * 14 - (c.index > 0 ? 10 : 0), str, size);
          const ny = by + dir * (size * 0.3 + (c.index % 2) * 8 + drift);
          text(str, nx, ny, size, c.kind === 'thornsJab' ? '#d6f5b8' : charged ? '#fff1b8' : '#ffd1d3', a, sc, 800);
          if (charged && c.index === 0) text('PRIMED ×2', nx, ny + dir * (size * 0.5 + 9), 11, '#ffd34d', a, 1, 800);
          if (c.kind === 'thornsJab' && c.index === 0) text('Thorns', nx, ny + dir * 16, 10, '#d6f5b8', a, 1, 700);
        }
        if (c.extra > 0) {
          const str = `${c.extra} blocked`;
          const ox = c.amount > 0 ? -56 : 0;
          text(str, blockedOnly ? bx : onBar(c.side, bx + ox, str, 12), by + dir * 18, 12, '#cfe0ff', a, 1, 700);
        }
        return;
      }
      case 'shieldUp': {
        const hb = R.hbar;
        if (full) {
          const a = fade(p, 0.05, 0.5);
          roundRect(hb, 5, 7, COLOR.block, a * 0.9, 2, 'rgba(91,155,255,0.12)');
          // A sheen sliding across the shield.
          const sx = hb.x - 20 + (hb.w + 40) * easeOut(clamp01(p / 0.7));
          g.save();
          g.beginPath();
          roundRectPath(g, hb.x - 5, hb.y - 5, hb.w + 10, hb.h + 10, 12);
          g.clip();
          line(sx, hb.y - 8, sx - 14, hb.y + hb.h + 8, '#ffffff', a * 0.7, 6);
          g.restore();
          burst(c, cx(R.block), cy(R.block), p, 6, 18, COLOR.block);
        } else {
          roundRect(hb, 4, 7, COLOR.block, fade(p, 0.1, 0.5) * 0.8, 2);
        }
        text(`+${c.amount} Block`, cx(R.block), R.block.y - 10 - (full ? 14 * easeOut(p) : 0), 13, '#cfe0ff', fade(p, 0.06, 0.35));
        return;
      }
      case 'shieldBreak': {
        const travel = c.impact - c.start;
        if (full && travel > 0 && ft < c.impact && c.from) {
          const [ax, ay] = launchPoint(c.from, c.slot);
          streak(ax, ay, cx(R.block), cy(R.block), 40, easeIn(clamp01((ft - c.start) / travel)), 0.3, '#8fa6c9', '#ffffff', 2.5);
          return;
        }
        const pi = clamp01((ft - c.impact) / (c.dur - travel));
        const bx = cx(R.block);
        const by = cy(R.block);
        if (full) {
          for (let i = 0; i < 9; i++) {
            const ang = rnd(c.seed, i) * Math.PI * 2;
            const d = 10 + 34 * easeOut(pi) * (0.5 + rnd(c.seed, i + 20));
            const x = bx + Math.cos(ang) * d;
            const y = by + Math.sin(ang) * d + 30 * pi * pi;
            const s = 3 + 3 * rnd(c.seed, i + 40);
            g.globalAlpha = 1 - pi;
            g.fillStyle = i % 2 ? COLOR.block : '#dbe8ff';
            g.beginPath();
            g.moveTo(x, y - s);
            g.lineTo(x + s, y + s * 0.6);
            g.lineTo(x - s * 0.8, y + s * 0.4);
            g.fill();
          }
        }
        text(c.label === 'removed' ? `−${c.amount} Block` : 'Block broken', bx, by + 34 + (full ? 8 * pi : 0), 12, '#cfe0ff', fade(pi, 0.05, 0.4), 1, 800);
        return;
      }
      case 'heal': {
        const [x, y] = healthPoint(c.side, sv);
        if (full) {
          for (let i = 0; i < 10; i++) {
            const k = clamp01(p * 1.3 - rnd(c.seed, i) * 0.3);
            const px = R.hbar.x + R.hbar.w * (sv.health / sv.maxHealth) * rnd(c.seed, i + 10);
            dot(px, y - 22 * easeOut(k), 2 + 1.5 * (1 - k), COLOR.heal, (1 - k) * 0.9);
          }
        }
        text(`+${c.amount}`, onBar(c.side, x - 18, `+${c.amount}`, 18), y + toMiddle(c.side) * (12 + (full ? 12 * easeOut(p) : 0)), 18, '#c9f5e8', fade(p, 0.05, 0.35), 1, 800);
        return;
      }
      case 'selfHarm':
      case 'poisonTick':
      case 'overtimeTick': {
        const [x, y] = healthPoint(c.side, sv);
        const col = c.kind === 'poisonTick' ? COLOR.poison : c.kind === 'overtimeTick' ? COLOR.overtime : COLOR.health;
        if (full) {
          for (let i = 0; i < 4; i++) {
            const k = clamp01(p * 1.4 - i * 0.12);
            if (c.kind === 'overtimeTick') {
              // Embers rising from the bar.
              dot(x - 30 + 60 * rnd(c.seed, i), y - 26 * easeOut(k), 2.2, i % 2 ? '#ffb347' : COLOR.overtime, (1 - k) * 0.9);
            } else {
              const dx = x - 12 + 24 * rnd(c.seed, i);
              dot(dx, y + 4 + 26 * easeIn(k), 2.4 + 1.4 * (1 - k), col, (1 - k) * 0.9);
            }
          }
        }
        const size = Math.max(14, numberSize(c.amount, sv.maxHealth) - 4);
        const fill = c.kind === 'poisonTick' ? '#ddd2ff' : c.kind === 'overtimeTick' ? '#ffc6a8' : '#ffc2c4';
        const off = c.kind === 'poisonTick' ? 22 : c.kind === 'overtimeTick' ? -22 : 10;
        text(`−${c.amount}`, onBar(c.side, x + off, `−${c.amount}`, size), y + toMiddle(c.side) * (14 + (full ? 10 * easeOut(p) : 0)), size, fill, fade(p, 0.05, 0.35), 1, 800);
        return;
      }
      case 'poisonSplash': {
        const travel = c.impact - c.start;
        const tr = chipRect(c.side, 'poison');
        const [bx, by] = [cx(R.hbar), cy(R.hbar)];
        if (full && travel > 0 && ft < c.impact && c.from) {
          const [ax, ay] = launchPoint(c.from, c.slot);
          const k = easeIn(clamp01((ft - c.start) / travel));
          const [x, y] = curve(ax, ay, bx, by, (rnd(c.seed, 3) - 0.5) * 140, k);
          dot(x, y, 5 + 3 * c.mag, COLOR.poison, 0.95);
          dot(x, y, 9 + 4 * c.mag, COLOR.poison, 0.25);
          return;
        }
        const pi = clamp01((ft - c.impact) / (c.dur - travel));
        if (full) {
          for (let i = 0; i < 12; i++) {
            const ang = rnd(c.seed, i) * Math.PI * 2;
            const d = (14 + 40 * rnd(c.seed, i + 30)) * easeOut(pi) * (0.6 + c.mag * 0.6);
            dot(bx + Math.cos(ang) * d * 1.6, by + Math.sin(ang) * d * 0.6 + 14 * pi * pi, 2 + 3 * rnd(c.seed, i + 60) * (1 - pi), COLOR.poison, (1 - pi) * 0.9);
          }
          dot(bx, by, 10 + 20 * easeOut(pi), COLOR.poison, (1 - pi) * 0.25);
        }
        text(`+${c.amount} Poison`, cx(tr), tr.y - 12 - (full ? 10 * easeOut(pi) : 0), 13, '#ddd2ff', fade(pi, 0.05, 0.35), 1, 800);
        return;
      }
      case 'energyGain': {
        const e = R.energy;
        const travel = c.impact - c.start;
        if (full && travel > 0 && ft < c.impact) {
          const [ax, ay] = launchPoint(c.side, c.slot);
          const k = clamp01((ft - c.start) / travel);
          for (let i = 0; i < 5; i++) {
            const kk = clamp01(k * 1.25 - i * 0.06);
            if (kk <= 0 || kk >= 1) continue;
            const [x, y] = curve(ax, ay, cx(e), cy(e), (rnd(c.seed, i) - 0.5) * 120, easeIn(kk));
            line(x, y, x + 3, y - 5, COLOR.energy, 0.95, 2.5);
            dot(x, y, 2, '#fff6c8', 1);
          }
          return;
        }
        const pi = clamp01((ft - c.impact) / (c.dur - travel));
        if (full) burst(c, cx(e), cy(e), pi, 8, 22, COLOR.energy);
        text(`+${fmtEnergy(c.amount)}`, cx(e), e.y - 10 - (full ? 12 * easeOut(pi) : 0), 14, '#ffe9a3', fade(pi, 0.05, 0.35), 1, 800);
        return;
      }
      case 'energyDrain': {
        const e = R.energy;
        const travel = c.impact - c.start;
        const k = travel > 0 ? clamp01((ft - c.start) / travel) : 1;
        if (full && c.from) {
          const [tx, ty] = launchPoint(c.from, c.slot);
          for (let i = 0; i < 6; i++) {
            const kk = clamp01(k * 1.3 - i * 0.07);
            if (kk <= 0 || kk >= 1) continue;
            const [x, y] = curve(cx(e), cy(e), tx, ty, (rnd(c.seed, i) - 0.5) * 90, easeIn(kk));
            dot(x, y, 2.6 * (1 - kk) + 1, COLOR.energy, 0.85 * (1 - kk));
          }
        }
        text(`−${fmtEnergy(c.amount)} energy`, cx(e), e.y - 12, 13, '#ffe9a3', fade(p, 0.05, 0.35), 1, 800);
        return;
      }
      case 'might':
      case 'thorns':
      case 'primed': {
        const chip = chipRect(c.side, c.kind);
        const x = cx(chip);
        const y = cy(chip);
        if (full) {
          if (c.kind === 'might') {
            for (let i = 0; i < 3; i++) {
              const k = clamp01(p * 1.3 - i * 0.12);
              const yy = y - 6 - 26 * easeOut(k);
              const a = 1 - k;
              g.globalAlpha = a;
              g.strokeStyle = COLOR.might;
              g.lineWidth = 3;
              g.beginPath();
              g.moveTo(x - 9, yy + 6);
              g.lineTo(x, yy - 2);
              g.lineTo(x + 9, yy + 6);
              g.stroke();
            }
          } else if (c.kind === 'thorns') {
            const k = easeOut(p);
            for (let i = 0; i < 10; i++) {
              const ang = (i / 10) * Math.PI * 2 + rnd(c.seed, 1);
              const r0 = 8 + 10 * k;
              const r1 = r0 + 9 * (1 - p);
              g.globalAlpha = 1 - p;
              g.fillStyle = COLOR.thorns;
              g.beginPath();
              g.moveTo(x + Math.cos(ang - 0.18) * r0, y + Math.sin(ang - 0.18) * r0 * 0.7);
              g.lineTo(x + Math.cos(ang) * r1, y + Math.sin(ang) * r1 * 0.7);
              g.lineTo(x + Math.cos(ang + 0.18) * r0, y + Math.sin(ang + 0.18) * r0 * 0.7);
              g.fill();
            }
          } else {
            const k = easeOut(p);
            ring(x, y, 34 * (1 - k) + 6, COLOR.primed, Math.min(1, p * 4) * (1 - p), 2.5);
            ring(x, y, 22 * (1 - k) + 4, '#ffffff', Math.min(1, p * 4) * (1 - p) * 0.6, 1.5);
          }
        }
        const label = c.kind === 'primed' ? 'Primed' : `+${c.amount} ${c.kind === 'might' ? 'Might' : 'Thorns'}`;
        text(label, x, chip.y - 12 - (full ? 12 * easeOut(p) : 0), 13, c.kind === 'might' ? '#ffd0b8' : c.kind === 'thorns' ? '#e0f6c8' : '#ffe9a3', fade(p, 0.05, 0.35), 1, 800);
        return;
      }
      case 'link':
        drawLink(c, ft, p);
        return;
      case 'chainBreak': {
        const t = tileRect(c.side, c.slot);
        const slots = l.data ?? [];
        if (full) {
          for (let s = 0; s < slots.length; s++) {
            const pt = boundary(c.side, slots[s]!);
            if (!pt) continue;
            const [x, y] = pt;
            const k = easeOut(p);
            linkRing(x - 6 - 16 * k, y + 20 * p * p, 7, -0.5 - k, COLOR.chain, 1 - p, 2.5);
            linkRing(x + 6 + 16 * k, y + 26 * p * p, 7, 0.5 + k, COLOR.chain, 1 - p, 2.5);
            burst(c, x, y, Math.min(1, p * 2), 6, 20, '#ffb35c');
          }
        }
        const ax = t ? cx(t) : cx(R.scroller);
        const ay = t ? (c.side === 'a' ? t.y - 14 : t.y + t.h + 14) : cy(R.scroller);
        text(`Chain ${c.extra} broken`, ax, ay, 14, '#ffb3a0', fade(p, 0.05, 0.35), full ? 1 + 0.3 * (1 - clamp01(p / 0.1)) : 1, 800);
        return;
      }
      case 'reloadSweep': {
        if (!full) return;
        const lane = anchors[c.side].lane;
        const rb = lane.reloadBox();
        const k = easeOut(p);
        const trackX = rb.left * (1 - k);
        const x = R.scroller.x + trackX - R.scrollLeft;
        const y0 = R.scroller.y + R.tileTop;
        g.save();
        g.beginPath();
        g.rect(R.scroller.x, R.scroller.y, R.scroller.w, R.scroller.h);
        g.clip();
        const a = Math.min(1, p * 6) * (1 - easeIn(p)) * 0.8;
        if (a > 0.01) {
          const grad = g.createLinearGradient(x, 0, x + 120, 0);
          grad.addColorStop(0, 'rgba(201,207,219,0.5)');
          grad.addColorStop(1, 'rgba(201,207,219,0)');
          g.globalAlpha = a;
          g.fillStyle = grad;
          g.fillRect(x, y0, 120, R.tileH);
          line(x, y0 - 2, x, y0 + R.tileH + 2, '#ffffff', a, 2);
        }
        // Rewind chevrons inside the reload segment.
        const rx = R.scroller.x + rb.left - R.scrollLeft;
        for (let i = 0; i < 3; i++) {
          const ph = (p * 3 + i / 3) % 1;
          const xx = rx + rb.width * (1 - ph) - 10;
          const yy = y0 + R.tileH / 2;
          g.globalAlpha = Math.sin(ph * Math.PI) * 0.7;
          g.strokeStyle = '#c9cfdb';
          g.lineWidth = 2.5;
          g.beginPath();
          g.moveTo(xx + 6, yy - 8);
          g.lineTo(xx, yy);
          g.lineTo(xx + 6, yy + 8);
          g.stroke();
        }
        g.restore();
        return;
      }
      case 'rowReset': {
        if (!full) return;
        const y0 = R.scroller.y + R.tileTop;
        const x = R.scroller.x + (R.scroller.w + 80) * easeOut(p) - 40;
        g.save();
        g.beginPath();
        g.rect(R.scroller.x, R.scroller.y, R.scroller.w, R.scroller.h);
        g.clip();
        const grad = g.createLinearGradient(x - 60, 0, x + 20, 0);
        grad.addColorStop(0, 'rgba(255,255,255,0)');
        grad.addColorStop(0.75, 'rgba(255,255,255,0.22)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.globalAlpha = 1 - p * 0.6;
        g.fillStyle = grad;
        g.fillRect(x - 60, y0, 80, R.tileH);
        g.restore();
        return;
      }
      case 'overtimeStart': {
        const k = clamp01(p / 0.15);
        const y = Math.max(70, Math.min(vh * 0.32, cy(rects.a.scroller) - 140));
        if (full && c.flash) {
          g.globalAlpha = (1 - clamp01(p * 4)) * 0.18;
          g.fillStyle = COLOR.overtime;
          g.fillRect(0, 0, vw, vh);
        }
        text('OVERTIME', vw / 2, y, Math.min(46, vw / 9), '#ffb08a', fade(p, 0.06, 0.3), full ? 1.5 - 0.5 * easeOut(k) : 1, 800);
        text('both sides lose more health every second', vw / 2, y + 30, 13, '#ffd6c6', fade(p, 0.1, 0.3), 1, 600);
        return;
      }
      case 'knockout': {
        if (!full) return;
        const [x, y] = healthPoint(c.side, sv);
        if (c.flash) {
          g.globalAlpha = (1 - clamp01(p * 7)) * 0.32;
          g.fillStyle = '#ffffff';
          g.fillRect(0, 0, vw, vh);
        }
        ring(x, y, 10 + 140 * easeOut(clamp01(p * 2)), '#ffffff', (1 - clamp01(p * 2)) * 0.8, 4);
        ring(x, y, 6 + 90 * easeOut(clamp01(p * 2.4)), COLOR.health, (1 - clamp01(p * 2.4)) * 0.9, 6);
        burst(c, x, y, clamp01(p * 1.5), 26, 120, '#ffd1d3', { up: 40, width: 2.5 });
        // The loser's row cracks.
        const s = R.scroller;
        const cracks = 4;
        for (let i = 0; i < cracks; i++) {
          const x0 = s.x + s.w * ((i + 0.3 + 0.4 * rnd(c.seed, i)) / cracks);
          jagged(x0, s.y + R.tileTop, x0 + (rnd(c.seed, i + 5) - 0.5) * 40, s.y + R.tileTop + R.tileH, c.seed + i, 9, '#ffe1e1', clamp01(p * 3) * (1 - easeIn(p)) * 0.9, 2, clamp01((p - 0.05) * 4));
        }
        for (let i = 0; i < 14; i++) {
          const k = clamp01((p - 0.1) * 1.4);
          if (k <= 0) break;
          const px = s.x + s.w * rnd(c.seed, i + 70);
          const py = s.y + R.tileTop + R.tileH * 0.5 + 90 * k * k * (0.5 + rnd(c.seed, i + 90));
          const sz = 3 + 4 * rnd(c.seed, i + 110);
          g.globalAlpha = 1 - k;
          g.fillStyle = '#6a7285';
          g.fillRect(px, py, sz, sz);
        }
        return;
      }
      default:
        return;
    }
  }

  /** The banner sits over the loser's row (dead by then), never over the log or the controls. */
  function placeBanner(c: Cue): void {
    const loser: SideId | null = c.label === 'a' ? 'b' : c.label === 'b' ? 'a' : null;
    const r = loser ? rects[loser].scroller : null;
    const y = r && r.w > 0 && cy(r) > 50 && cy(r) < vh - 50 ? cy(r) : vh * 0.44;
    setStyle(banner, 'banner:top', 'top', `${Math.round(y)}px`);
  }

  /** Screen point of the join between slot-1 and slot on a row (null when scrolled out of view). */
  function boundary(side: SideId, slot: number): [number, number] | null {
    const R = rects[side];
    const b = anchors[side].lane.box(slot);
    const x = R.scroller.x + b.left - R.scrollLeft;
    if (x < R.scroller.x - 2 || x > R.scroller.x + R.scroller.w + 2) return null;
    // On the cards' top edge, where the chain is drawn on the row.
    return [x, R.scroller.y + Math.max(4, R.tileTop - 4)];
  }

  /** The signature effect: two links swing in from the joined cards and lock together, with a jolt between them. */
  function drawLink(c: Cue, ft: number, p: number): void {
    if (c.slot === null) return;
    const R = rects[c.side];
    const pt = boundary(c.side, c.slot);
    const chain = c.extra;
    const hot = chain >= 5 ? '#ffffff' : chain >= 3 ? '#ffb14a' : COLOR.chain;
    const textY = (y: number): number => (c.side === 'a' ? y - 14 : y + R.tileH + 18);
    // Left of the join, clear of the playhead's label (which sits to the right of the playhead).
    const textX = (x: number, size: number, str: string): number => Math.max(R.scroller.x + (str.length * size * 0.62) / 2, x - (str.length * size * 0.62) / 2 - 8);
    // A newer link on the row takes over the words.
    const words = c.start >= latestLink[c.side];
    if (mode !== 'full') {
      if (pt && words) text(`Chain ${chain}`, textX(pt[0], 14, `Chain ${chain}`), textY(pt[1]), 14, '#ffe6a8', fade(p, 0.08, 0.4), 1, 800);
      return;
    }
    if (!pt) {
      // Scrolled away: the Chain still pops at the row's edge.
      if (words) text(`CHAIN ×${chain}`, cx(R.scroller), cy(R.scroller), 16, hot, fade(p, 0.05, 0.3), 1, 800);
      return;
    }
    const [x, y] = pt;
    const prev = tileRect(c.side, c.slot - 1);
    const cur = tileRect(c.side, c.slot);
    const lock = LINK_LOCK;
    const k = clamp01(p / lock);
    const size = 8 + 3 * c.mag;
    // The words: in from the start, stamped bigger the moment the links lock, fading at the end.
    if (words) {
      const sc = p < lock ? 0.85 + 0.15 * k : 1 + 0.6 * (1 - easeOut(clamp01((p - lock) / 0.14)));
      const lift = (c.side === 'a' ? 10 : -10) * easeOut(clamp01((p - lock) / (1 - lock)));
      const size = 15 + 2.2 * Math.min(6, chain);
      text(`CHAIN ×${chain}`, textX(x, size, `CHAIN ×${chain}`), textY(y) - lift, size, hot, Math.min(clamp01(p / 0.06), (1 - p) / 0.3), sc, 800);
    }
    if (p < lock) {
      const e = easeIn(k);
      const lx = lerp(prev ? cx(prev) : x - 30, x - size * 0.55, e);
      const rx = lerp(cur ? cx(cur) : x + 30, x + size * 0.55, e);
      linkRing(lx, y, size, 0, hot, 0.95, 3);
      linkRing(rx, y, size, Math.PI / 2, hot, 0.95, 3);
      return;
    }
    const q = (p - lock) / (1 - lock);
    // Locked: the two rings stay joined while the flare plays out.
    const a = 1 - easeIn(q);
    linkRing(x - size * 0.55, y, size, 0, hot, a, 3);
    linkRing(x + size * 0.55, y, size, Math.PI / 2, hot, a, 3);
    ring(x, y, 6 + (28 + 40 * c.mag) * easeOut(clamp01(q * 2.2)), hot, (1 - clamp01(q * 2.2)) * 0.9, 3);
    if (c.flash) dot(x, y, 18 + 14 * c.mag, '#fff4d0', (1 - clamp01(q * 5)) * 0.6);
    burst(c, x, y, clamp01(q * 1.4), Math.round(8 + 14 * c.mag), 26 + 36 * c.mag, hot, { up: 14 });
    // The jolt: a jagged arc from the previous card's centre to this one's.
    if (prev && cur && q < 0.55) {
      const fadeArc = 1 - q / 0.55;
      jagged(cx(prev), y - 4, cx(cur), y - 4, c.seed + Math.floor(q * 8), 6 + 6 * c.mag, hot, fadeArc * 0.9, 2);
      jagged(cx(prev), y + 4, cx(cur), y + 4, c.seed + 7 + Math.floor(q * 8), 4 + 4 * c.mag, '#ffffff', fadeArc * 0.5, 1.2);
    }
  }

  // ----- static states -----
  function renderStatic(ft: number, v: BattleView, ended: boolean): void {
    const on = mode !== 'off';
    for (const side of ['a', 'b'] as const) {
      const a = anchors[side];
      const sv = v[side];
      const max = sv.maxHealth;
      const hp = Math.max(0, sv.health);
      const trail = on ? healthTrail(plan.drops[side], ft, hp, mode === 'reduced') : hp;
      setStyle(a.lost, `${side}:lost`, 'width', `${((100 * Math.max(hp, trail)) / max).toFixed(2)}%`);
      const glow = on ? healGlow(plan.gains[side], Math.min(ft, endMs)) : null;
      if (glow) {
        setStyle(a.healEl, `${side}:hl`, 'left', `${((100 * glow.from) / max).toFixed(2)}%`);
        setStyle(a.healEl, `${side}:hw`, 'width', `${((100 * Math.max(0, glow.to - glow.from)) / max).toFixed(2)}%`);
        setStyle(a.healEl, `${side}:ho`, 'opacity', glow.alpha.toFixed(2));
      } else {
        setStyle(a.healEl, `${side}:ho`, 'opacity', '0');
      }
      toggle(a.panel, 'is-low', on && hp > 0 && hp <= max * 0.25);
      toggle(a.panel, 'has-block', on && sv.block > 0);
      const level = on ? String(Math.min(6, sv.chain)) : '0';
      if (a.chips.chain.dataset.level !== level) a.chips.chain.dataset.level = level;
      // Primed: the card the simulation used it on carries the charge (none if it is never used).
      const lane = a.lane;
      const nextSlot = on && !ended ? chargedSlotAt(plan, side, v.eventCount) : null;
      if (nextSlot !== charged[side]) {
        if (charged[side] !== null) lane.tiles[charged[side]!]?.classList.remove('fx-charged');
        if (nextSlot !== null) lane.tiles[nextSlot]?.classList.add('fx-charged');
        charged[side] = nextSlot;
      }
    }
    // The chain drawn on each row (recomputed when events happen).
    if (v.eventCount !== lastEventCount) {
      lastEventCount = v.eventCount;
      for (const side of ['a', 'b'] as const) syncLinks(side, on ? linkedSlotsAt(plan, side, v.eventCount) : []);
    }
    const ot = on && plan.cues.some((c) => c.kind === 'overtimeStart' && c.start <= ft);
    toggle(vignette, 'is-on', ot);
    // Once the effects timeline is over (and after Skip), every looping effect stops: the final
    // state stays on screen, still.
    const over = ended && ft >= (mode === 'off' ? endMs : plan.finaleEnd);
    toggle(root, 'is-fx-done', over);
    toggle(vignette, 'is-fx-done', over);
    // The finish: the loser's row stays broken, the winner's panel lit.
    const done = on && ended && (plan.koImpact === null || ft >= plan.koImpact + (mode === 'full' ? 1200 : 0));
    for (const side of ['a', 'b'] as const) {
      const lost = done && plan.koImpact !== null && (v.winner === (side === 'a' ? 'b' : 'a') || v.winner === 'draw');
      toggle(anchors[side].lane.root, 'is-defeated', lost);
      toggle(anchors[side].panel, 'is-defeated', lost);
      toggle(anchors[side].panel, 'is-winner', done && v.winner === side);
    }
  }

  function syncLinks(side: SideId, links: { slot: number; chain: number }[]): void {
    const key = links.map((l) => `${l.slot}:${l.chain}`).join(',');
    if (key === linkKey[side]) return;
    linkKey[side] = key;
    const els = linkEls[side];
    const want = new Map(links.map((l) => [l.slot, l.chain]));
    for (const [slot, el] of els) if (!want.has(slot)) el.hidden = true;
    for (const [slot, chain] of want) {
      let el = els.get(slot);
      if (!el) {
        el = h('span', { class: 'fx-link', attrs: { 'aria-hidden': 'true' } }, h('span', { class: 'fx-link__a' }), h('span', { class: 'fx-link__b' }));
        anchors[side].lane.linkLayer.append(el);
        els.set(slot, el);
      }
      el.hidden = false;
      el.style.left = `${anchors[side].lane.box(slot).left}px`;
      el.dataset.level = String(Math.min(6, chain));
    }
  }

  const stage: FxStage = {
    get mode() {
      return mode;
    },
    get plan() {
      return plan;
    },
    setMode(m, p) {
      retireAll();
      mode = m;
      plan = p;
      cursor = 0;
      lastFt = -Infinity;
      lastEventCount = -1;
      linkKey.a = linkKey.b = '';
      root.dataset.fx = m;
      vignette.dataset.fx = m;
      if (m === 'off') {
        if (ctx) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
        drewLast = false;
        canvas.hidden = true;
      }
    },
    setPaused(p) {
      vignette.classList.toggle('is-paused', p);
    },
    setAway(away) {
      for (const el of [vignette, canvas, banner]) el.classList.toggle('is-away', away);
    },
    setSpeed(s) {
      vignette.style.setProperty('--fx-speed', String(s));
      root.style.setProperty('--fx-speed', String(s));
    },
    measure() {
      if (mode === 'off') return;
      for (const side of ['a', 'b'] as const) {
        const a = anchors[side];
        const r = rects[side];
        r.panel = rectOf(a.panel);
        r.hbar = rectOf(a.hbar);
        r.block = layoutRect(a.block);
        r.energy = layoutRect(a.energy);
        for (const k of ['might', 'thorns', 'poison', 'primed', 'chain'] as const) r.chips[k] = a.chips[k].hidden ? ZERO : layoutRect(a.chips[k]);
        r.scroller = rectOf(a.lane.scroller);
        r.scrollLeft = a.lane.scroller.scrollLeft;
        const t0 = a.lane.tiles[0];
        if (t0) {
          r.tileTop = t0.offsetTop;
          r.tileH = t0.offsetHeight;
        }
      }
    },
    render(ft, v, ended) {
      renderStatic(ft, v, ended);
      if (mode === 'off') return;
      const cues = plan.cues;
      if (ft < lastFt) {
        retireAll();
        cursor = firstLiveIndex(plan, ft);
      } else if (ft - lastFt > plan.maxDur) {
        cursor = Math.max(cursor, firstLiveIndex(plan, ft));
      }
      lastFt = ft;
      while (cursor < cues.length && cues[cursor]!.start <= ft) {
        const c = cues[cursor++]!;
        if (ft < c.start + c.dur) activate(c);
      }
      latestLink.a = latestLink.b = -Infinity;
      for (const l of live.values()) {
        const k = l.cue.kind;
        if (k === 'link' || k === 'chainBreak') latestLink[l.cue.side] = Math.max(latestLink[l.cue.side], l.cue.start);
        if (k === 'banner') placeBanner(l.cue);
      }
      let canvasWork = false;
      for (const l of live.values()) {
        const c = l.cue;
        if (ft >= c.start + c.dur || ft < c.start) {
          retire(l);
          continue;
        }
        const local = ft - c.start;
        for (const a of l.anims) a.currentTime = local;
        if (!DOM_ONLY.has(c.kind)) canvasWork = true;
      }
      if (!ctx) return;
      if (!canvasWork && !drewLast) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, vw, vh);
      drewLast = canvasWork;
      // An empty canvas is not composited at all.
      if (canvas.hidden === canvasWork) canvas.hidden = !canvasWork;
      if (!canvasWork) return;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      let drawn = 0;
      for (const l of live.values()) {
        if (DOM_ONLY.has(l.cue.kind)) continue;
        if (++drawn > 90) break;
        draw(l.cue, ft, v, l);
      }
      g.globalAlpha = 1;
    },
    destroy() {
      // Each step on its own, so one that fails (this also runs after a failure) leaves nothing behind.
      const steps: (() => void)[] = [
        () => canvas.remove(),
        () => vignette.remove(),
        () => banner.remove(),
        () => window.removeEventListener('resize', resize),
        () => document.fonts?.removeEventListener?.('loadingdone', fontsReady),
        () => {
          for (const side of ['a', 'b'] as const) for (const el of linkEls[side].values()) el.remove();
        },
        () => {
          for (const l of live.values()) for (const a of l.anims) a.cancel();
          live.clear();
        },
        () => sprites.clear(),
      ];
      for (const step of steps) {
        try {
          step();
        } catch {
          // keep going
        }
      }
    },
  };
  return stage;
}

function fmtEnergy(units: number): string {
  const e = units / 1000;
  return Number.isInteger(e) ? String(e) : e.toFixed(1);
}
