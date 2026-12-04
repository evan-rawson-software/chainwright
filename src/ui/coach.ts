// The coach panel of Training (DESIGN.md 9.1): it points at one part of the screen and explains it.
// It takes focus when it appears (its text is announced: it is a non-modal dialog described by its
// text), Enter or its button continues, and the highlighted target is named in it. It never covers
// its target: it sits beside it, or on a narrow screen docks to the bottom edge and the page scrolls
// the target clear. Its placement is pure (placeCoach) so that rule can be tested without a page.

import { h } from './dom';

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export type CoachPlacement =
  /** Fixed at left/top (viewport pixels). */
  | { mode: 'float'; left: number; top: number; scrollBy: number }
  /** Docked across the bottom (or top) edge of the viewport. */
  | { mode: 'dock'; edge: 'bottom' | 'top'; scrollBy: number };

/** Screens narrower than this dock the panel to the bottom edge. */
export const NARROW_PX = 700;
const GAP = 12;

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

/** Whether two boxes share any area. */
export function overlaps(a: Box, b: Box): boolean {
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
}

/** The box a placement puts the panel in, after its scroll (null: docked, see dockBox). */
export function panelBox(p: CoachPlacement, panel: Size, view: Size): Box {
  if (p.mode === 'float') return { left: p.left, top: p.top, width: panel.width, height: panel.height };
  return { left: 0, top: p.edge === 'bottom' ? view.height - panel.height : 0, width: view.width, height: panel.height };
}

/**
 * Where the panel goes so it does not cover the target (a box in viewport pixels, or null for
 * none), and how far to scroll the page first (`scrollBy`, positive = down; `canScroll` limits it to
 * what the page can actually scroll). Narrow screens dock; wide ones place the panel below, above,
 * right or left of the target, scrolling the target into view when it is not.
 */
export function placeCoach(target: Box | null, panel: Size, view: Size, canScroll: { up: number; down: number } = { up: 0, down: 0 }): CoachPlacement {
  const scroll = (want: number): number => clamp(Math.round(want), -canScroll.up, canScroll.down);
  if (view.width < NARROW_PX) {
    if (!target) return { mode: 'dock', edge: 'bottom', scrollBy: 0 };
    const avail = view.height - panel.height - GAP;
    const fits = target.top >= GAP && target.top + target.height <= avail;
    if (fits) return { mode: 'dock', edge: 'bottom', scrollBy: 0 };
    // Centre the target in the space above the panel (or its top at the top, when taller).
    const want = target.height > avail - GAP ? target.top - GAP : target.top - Math.max(GAP, (avail - target.height) / 2);
    const s = scroll(want);
    const moved = { ...target, top: target.top - s };
    if (moved.top + Math.min(moved.height, avail) <= avail) return { mode: 'dock', edge: 'bottom', scrollBy: s };
    // The page cannot scroll the target clear of the bottom edge: dock to the top instead, if it clears that.
    if (moved.top >= panel.height + GAP) return { mode: 'dock', edge: 'top', scrollBy: s };
    return { mode: 'dock', edge: 'bottom', scrollBy: s };
  }
  if (!target) return { mode: 'float', left: view.width - panel.width - GAP * 2, top: view.height - panel.height - GAP * 2, scrollBy: 0 };
  // Bring the target into view first.
  let s = 0;
  if (target.top < GAP || target.top + target.height > view.height - GAP) {
    s = scroll(target.top - Math.max(GAP * 4, (view.height - target.height - panel.height - GAP) / 2));
  }
  const t = { ...target, top: target.top - s };
  const left = clamp(t.left, GAP, view.width - panel.width - GAP);
  const below = t.top + t.height + GAP;
  if (below + panel.height <= view.height - GAP) return { mode: 'float', left, top: below, scrollBy: s };
  const above = t.top - GAP - panel.height;
  if (above >= GAP) return { mode: 'float', left, top: above, scrollBy: s };
  const top = clamp(t.top, GAP, view.height - panel.height - GAP);
  const right = t.left + t.width + GAP;
  if (right + panel.width <= view.width - GAP) return { mode: 'float', left: right, top, scrollBy: s };
  const leftSide = t.left - GAP - panel.width;
  if (leftSide >= GAP) return { mode: 'float', left: leftSide, top, scrollBy: s };
  // Nowhere beside it (a very wide, tall target): dock to whichever edge it leaves more room at.
  return { mode: 'dock', edge: t.top > view.height - (t.top + t.height) ? 'top' : 'bottom', scrollBy: s };
}

export interface CoachOptions {
  /** Where the panel is added (the screen). */
  host: HTMLElement;
  text: string;
  /** What the highlight is on, in words ("Your energy"). */
  targetName: string;
  /** 1-based step number, and how many steps this fight has. */
  step: number;
  total: number;
  target: HTMLElement | null;
  /** Animate the highlight (effects not off, and no reduced-motion preference). */
  motion: boolean;
  onContinue(): void;
  /** Skip to the end of the fight (dropping the remaining steps). */
  onSkip(): void;
  /** Where focus goes when the panel closes and the element focused before is gone. */
  fallbackFocus(): HTMLElement | null;
}

export interface CoachPanel {
  readonly el: HTMLElement;
  /** Remove the panel and the highlight; focus goes back where it was. */
  close(): void;
}

let ids = 0;

export function showCoach(o: CoachOptions): CoachPanel {
  const n = ++ids;
  const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const textId = `coach-text-${n}`;
  const metaId = `coach-meta-${n}`;
  const cont = h('button', { class: 'btn btn--primary', text: o.step < o.total ? 'Continue' : 'Got it', attrs: { type: 'button' } });
  const skip = h('button', { class: 'btn btn--ghost', text: 'Skip to the end', attrs: { type: 'button' } });
  const el = h(
    'section',
    {
      class: `coach${o.motion ? ' coach--motion' : ''}`,
      attrs: { role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': metaId, 'aria-describedby': textId, tabindex: '-1' },
    },
    h('p', { class: 'coach__meta', attrs: { id: metaId } }, h('span', { class: 'coach__k', text: `Coach · ${o.step} of ${o.total}` }), ' ', h('span', { class: 'coach__look', text: `Look at: ${o.targetName}` })),
    h('p', { class: 'coach__text', text: o.text, attrs: { id: textId } }),
    h('div', { class: 'coach__actions' }, cont, o.step < o.total ? skip : null),
  );
  let closed = false;
  const target = o.target;
  target?.classList.add('coach-target');
  if (o.motion) target?.classList.add('coach-target--motion');

  const place = (allowScroll: boolean): void => {
    if (closed) return;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    el.style.maxWidth = vw < NARROW_PX ? '' : `${Math.min(380, vw - 2 * GAP)}px`;
    el.classList.toggle('coach--dock', vw < NARROW_PX);
    const r = target?.getBoundingClientRect() ?? null;
    const box = r && (r.width > 0 || r.height > 0) ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
    const size = { width: el.offsetWidth || 360, height: el.offsetHeight || 160 };
    const se = document.scrollingElement ?? document.documentElement;
    const canScroll = allowScroll ? { up: window.scrollY, down: Math.max(0, se.scrollHeight - vh - window.scrollY) } : { up: 0, down: 0 };
    const p = placeCoach(box, size, { width: vw, height: vh }, canScroll);
    if (p.scrollBy !== 0) {
      window.scrollBy(0, p.scrollBy);
      // Measure again where the page really ended up.
      place(false);
      return;
    }
    el.dataset.mode = p.mode === 'dock' ? `dock-${p.edge}` : 'float';
    if (p.mode === 'float') {
      el.style.left = `${Math.round(p.left)}px`;
      el.style.top = `${Math.round(p.top)}px`;
      el.style.bottom = '';
      el.style.right = '';
    } else {
      el.style.left = '0';
      el.style.right = '0';
      el.style.top = p.edge === 'top' ? '0' : '';
      el.style.bottom = p.edge === 'bottom' ? '0' : '';
    }
  };
  const onViewChange = (): void => place(false);
  const close = (): void => {
    if (closed) return;
    closed = true;
    const hadFocus = el.contains(document.activeElement) || document.activeElement === document.body;
    window.removeEventListener('resize', onViewChange);
    window.removeEventListener('scroll', onViewChange);
    target?.classList.remove('coach-target', 'coach-target--motion');
    el.remove();
    if (!hadFocus) return;
    const back = before && before.isConnected && before !== document.body && !(before as HTMLButtonElement).disabled && !before.closest('[hidden]') ? before : o.fallbackFocus();
    back?.focus({ preventScroll: true });
  };
  cont.addEventListener('click', () => {
    close();
    o.onContinue();
  });
  skip.addEventListener('click', () => {
    close();
    o.onSkip();
  });
  // Enter continues (DESIGN.md 9.1): on the panel itself here; on its buttons, as any button does.
  // Escape is not a key of the panel (it would read as "close", which the design does not offer).
  el.addEventListener('keydown', (e) => {
    if (e.target !== el) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      close();
      o.onContinue();
    }
  });
  // A card in a row that scrolls sideways: bring it into its row's view first.
  if (target && target.closest('.lane__scroll')) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  o.host.append(el);
  place(true);
  window.addEventListener('resize', onViewChange);
  window.addEventListener('scroll', onViewChange, { passive: true });
  el.focus({ preventScroll: true });
  return { el, close };
}
