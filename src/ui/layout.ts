// Pure layout maths for deck rows, the energy curve and reordering. No DOM.

import type { EnergyPoint, PlayRecord } from '../sim';

/**
 * Pixels per millisecond so that the longest pass fits the available width. Every row on a screen
 * uses the same value, so a second is the same width in each.
 */
export function fitPxPerMs(availablePx: number, passLengthsMs: readonly number[]): number {
  const longest = Math.max(1, ...passLengthsMs);
  return Math.max(0, availablePx) / longest;
}

/**
 * Like fitPxPerMs, but never so small that the shortest card is narrower than minCardPx. The row
 * then scrolls inside its own container instead of becoming impossible to touch.
 */
export function pxPerMsWithMinimum(
  availablePx: number,
  passLengthMs: number,
  shortestCardMs: number,
  minCardPx: number,
): number {
  const fit = fitPxPerMs(availablePx, [passLengthMs]);
  const floor = shortestCardMs > 0 ? minCardPx / shortestCardMs : 0;
  return Math.max(fit, floor);
}

export interface Segment {
  left: number;
  width: number;
}

export interface RowLayout {
  cards: Segment[];
  reload: Segment;
  /** Total width in pixels (cards plus reload). */
  width: number;
}

/**
 * Card and reload segments for one pass. Edges are rounded from the cumulative time, so a playhead
 * drawn at elapsedMs * pxPerMs lands on a card's left edge (within half a pixel) the moment it
 * starts, and widths never accumulate rounding drift.
 */
export function layoutRow(durationsMs: readonly number[], reloadMs: number, pxPerMs: number): RowLayout {
  const cards: Segment[] = [];
  let cum = 0;
  for (const d of durationsMs) {
    const left = Math.round(cum * pxPerMs);
    const right = Math.round((cum + d) * pxPerMs);
    cards.push({ left, width: right - left });
    cum += d;
  }
  const left = Math.round(cum * pxPerMs);
  const right = Math.round((cum + reloadMs) * pxPerMs);
  return { cards, reload: { left, width: right - left }, width: right };
}

/** How much of a card fits in a tile of this width. */
export type Density = 'full' | 'compact' | 'mini' | 'bare';

export function tileDensity(widthPx: number): Density {
  if (widthPx >= 92) return 'full'; // type label + cost, name, duration
  if (widthPx >= 40) return 'compact'; // cost, then name, then duration, centred
  if (widthPx >= 20) return 'mini'; // cost badge only
  return 'bare'; // colour only; the detail panel carries the rest
}

/** A copy of items with the item at `from` moved so that it ends up at index `to`. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const out = items.slice();
  if (from < 0 || from >= out.length) return out;
  const clamped = Math.max(0, Math.min(out.length - 1, to));
  const [item] = out.splice(from, 1);
  out.splice(clamped, 0, item as T);
  return out;
}

/**
 * Where a dragged card would land: the number of OTHER cards whose centre is left of x. This is the
 * `to` index for moveItem(items, from, to).
 */
export function dropIndex(centers: readonly number[], from: number, x: number): number {
  let n = 0;
  centers.forEach((c, i) => {
    if (i !== from && c < x) n++;
  });
  return n;
}

/**
 * SVG polyline points for an energy curve: x follows the same pxPerMs as the deck row, y runs from
 * `height - padBottom` (0 energy) up to padTop (maxUnits).
 */
export function curvePoints(
  curve: readonly EnergyPoint[],
  pxPerMs: number,
  height: number,
  maxUnits: number,
  padTop = 6,
  padBottom = 4,
): string {
  const span = height - padTop - padBottom;
  return curve
    .map((p) => `${round1(p.t * pxPerMs)},${round1(energyY(p.energy, height, maxUnits, padTop, padBottom, span))}`)
    .join(' ');
}

export function energyY(
  units: number,
  height: number,
  maxUnits: number,
  padTop = 6,
  padBottom = 4,
  span = height - padTop - padBottom,
): number {
  const frac = maxUnits > 0 ? Math.min(1, Math.max(0, units / maxUnits)) : 0;
  return height - padBottom - frac * span;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** A side's plays grouped by pass: result[pass - 1][slot]. */
export function playsByPass(plays: readonly PlayRecord[]): PlayRecord[][] {
  const out: PlayRecord[][] = [];
  for (const p of plays) {
    const row = (out[p.pass - 1] ??= []);
    row[p.slot] = p;
  }
  return out;
}

/**
 * Horizontal position for a floating label near the playhead, kept inside the row so it never
 * causes the page to scroll sideways.
 */
export function clampLabelX(x: number, labelWidth: number, rowWidth: number): number {
  return Math.max(0, Math.min(x, rowWidth - labelWidth));
}

/**
 * Where a row that scrolls inside its own box should be scrolled so that the playhead at `x` stays
 * in view: unchanged while x is well inside the view (between 10% and 85% of it), otherwise moved so
 * x sits a fifth of the way in. Moves in jumps, not continuously, so it suits reduced motion too.
 * Clamped to the row; 0 when the row fits.
 */
export function followScroll(x: number, scrollLeft: number, viewWidth: number, contentWidth: number): number {
  const max = Math.max(0, contentWidth - viewWidth);
  if (max === 0 || viewWidth <= 0) return 0;
  const current = Math.max(0, Math.min(max, scrollLeft));
  if (x >= current + viewWidth * 0.1 && x <= current + viewWidth * 0.85) return current;
  if (x < viewWidth * 0.1) return 0;
  return Math.max(0, Math.min(max, Math.round(x - viewWidth * 0.2)));
}
