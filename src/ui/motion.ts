// Motion outside the fight (DESIGN.md 10.3), played from the table in motionPlan.ts. Every screen
// goes through this one object, so the Effects setting, the timings and the clean-up are the same
// everywhere.
//
// What it promises:
// - Decoration only. Nothing in the game waits for it; with Effects off it does nothing at all.
// - Controls never move under the pointer: a control is only ever faded (opacity), never moved, so
//   it is where it will be from the first frame. Things without controls (text, pictures, a card's
//   face, map lines) may also slide or turn.
// - Assistive technology reads the final state at once: a counting figure keeps its real text in
//   the page (made transparent) and the ticking copy over it is aria-hidden; ghosts (a travelling
//   card, the step on the map) are aria-hidden copies outside the controls; no live region and no
//   focus is touched.
// - Any key or pointer press finishes everything at once (so input acts on the final picture), as
//   does hiding the tab; leaving a screen cancels what it started.

import { loadFxMode } from './fxSetting';
import { prefersReducedMotion } from './dom';
import { countAt, countFrom, figureText, keyframes, parseFigures, timing, type MotionKind, type MotionLevel } from './motionPlan';

/** Elements that are, or hold, something the player can operate. */
const CONTROLS = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea, summary, [tabindex]:not([tabindex="-1"]), [role="button"]';
const holdsControl = (el: Element): boolean => el.matches(CONTROLS) || el.querySelector(CONTROLS) !== null;

interface Counter {
  finish(): void;
}

class Motion {
  private lvl: MotionLevel = 'off';
  private readonly anims = new Set<Animation>();
  private readonly ghosts = new Set<Element>();
  private readonly counters = new Set<Counter>();
  /** The last value shown for each counted figure (data-count keys), for the run `memoryOf`. */
  private readonly memory = new Map<string, number>();
  private memoryOf = '';
  /** A picked card on its way: drawn once the next picture of the deck is on screen. */
  private pending: { ghost: HTMLElement; rect: DOMRect } | null = null;
  private started = false;

  /** Read the Effects setting and listen for input and a hidden tab. Safe to call more than once. */
  start(): void {
    this.setLevel(loadFxMode(prefersReducedMotion()));
    if (this.started || typeof document === 'undefined') return;
    this.started = true;
    // Input cuts motion short before the input is handled (capture phase), so a click or a key acts
    // on the final picture. Nothing the player can press has moved: this only tidies up.
    const cut = (): void => this.finishAll();
    document.addEventListener('pointerdown', cut, true);
    document.addEventListener('keydown', cut, true);
    // A hidden tab finishes at once rather than playing everything on return.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.finishAll();
    });
  }

  get level(): MotionLevel {
    return this.lvl;
  }

  /** The Effects setting changed (or was read): from now on, motion follows it. */
  setLevel(level: MotionLevel): void {
    this.lvl = level;
    if (typeof document !== 'undefined') document.documentElement.dataset.motion = level;
    if (level === 'off') this.finishAll();
  }

  /** Whether anything is moving now (for checks). */
  get busy(): boolean {
    return this.anims.size + this.counters.size + this.ghosts.size > 0;
  }

  // ----- the parts --------------------------------------------------------------------------

  /** Play `kind` on `el` (item `index` of a sequence); null when nothing moves at this level. */
  play(el: Element, kind: MotionKind, index = 0, opts: Parameters<typeof keyframes>[2] = {}): Animation | null {
    const t = timing(this.lvl, kind, index);
    if (!t || typeof (el as HTMLElement).animate !== 'function') return null;
    let frames = keyframes(this.lvl, kind, opts);
    // A control may fade but never move.
    if (this.lvl === 'full' && holdsControl(el) && kind !== 'travel' && kind !== 'step') frames = frames.map((f) => ({ opacity: f.opacity ?? 1, offset: f.offset }));
    if (frames.length === 0) return null;
    const a = (el as HTMLElement).animate(frames, { duration: t.duration, delay: t.delay, easing: t.easing, fill: 'backwards' });
    this.anims.add(a);
    const done = (): void => {
      this.anims.delete(a);
    };
    a.addEventListener('finish', done);
    a.addEventListener('cancel', done);
    return a;
  }

  /** Finish everything now: every element shows its final state, ghosts go. */
  finishAll(): void {
    for (const a of [...this.anims]) {
      try {
        a.finish();
      } catch {
        a.cancel();
      }
    }
    this.anims.clear();
    for (const c of [...this.counters]) c.finish();
    this.counters.clear();
    for (const g of [...this.ghosts]) g.remove();
    this.ghosts.clear();
  }

  /** Leaving a screen: stop what it started (a card on its way to the next screen is kept). */
  clear(): void {
    for (const a of [...this.anims]) a.cancel();
    this.anims.clear();
    for (const c of [...this.counters]) c.finish();
    this.counters.clear();
    for (const g of [...this.ghosts]) g.remove();
    this.ghosts.clear();
  }

  // ----- 1. screens ---------------------------------------------------------------------------

  /** A screen arriving: everything fades in; blocks without controls also slide up a little. */
  screenIn(main: HTMLElement): void {
    if (this.lvl === 'off') return;
    this.play(main, 'screen');
    if (this.lvl === 'full') for (const part of main.children) if (!holdsControl(part)) this.play(part, 'screen');
  }

  // ----- 2. dealing ---------------------------------------------------------------------------

  /**
   * Offered cards dealt in, one after another. The card (and its button) only fades, in its final
   * place; its face (picture and words) settles up from below.
   */
  deal(cards: readonly HTMLElement[]): void {
    if (this.lvl === 'off') return;
    cards.forEach((card, i) => {
      if (this.lvl === 'reduced') {
        this.play(card, 'deal', i);
        return;
      }
      const t = timing(this.lvl, 'deal', i)!;
      const fade = card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: t.duration * 0.8, delay: t.delay, easing: t.easing, fill: 'backwards' });
      this.track(fade);
      for (const part of card.children) if (!holdsControl(part)) this.track((part as HTMLElement).animate(keyframes('full', 'deal'), { duration: t.duration, delay: t.delay, easing: t.easing, fill: 'backwards' }));
    });
  }

  // ----- 3. a picked card travels ---------------------------------------------------------------

  /** Call before acting on a pick: the card's picture will fly to the deck once it is drawn (land()). */
  travel(from: HTMLElement | null): void {
    this.pending?.ghost.remove();
    this.pending = null;
    if (!from || !timing(this.lvl, 'travel') || !from.isConnected) return;
    const rect = from.getBoundingClientRect();
    if (rect.width === 0) return;
    // A copy of the card's face, hidden from assistive technology and from the pointer.
    const ghost = from.cloneNode(true) as HTMLElement;
    // No duplicate ids outside the picture (its gradients keep theirs, so it still draws).
    ghost.querySelectorAll('[id]').forEach((n) => n instanceof HTMLElement && n.removeAttribute('id'));
    ghost.querySelectorAll('button, a, input, select').forEach((n) => n.remove());
    ghost.removeAttribute('id');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.setAttribute('inert', '');
    ghost.classList.add('motion-ghost');
    Object.assign(ghost.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    this.pending = { ghost, rect };
  }

  /** Land a pending travel on the screen now drawn (its [data-travel-target] with the highest value). */
  private land(root: HTMLElement): void {
    const p = this.pending;
    this.pending = null;
    if (!p) return;
    const targets = [...root.querySelectorAll<HTMLElement>('[data-travel-target]')].sort((a, b) => Number(b.dataset.travelTarget) - Number(a.dataset.travelTarget));
    const target = targets[0];
    const t = timing(this.lvl, 'travel');
    if (!target || !t) return;
    const to = target.getBoundingClientRect();
    if (to.width === 0) return;
    const scale = Math.max(0.08, Math.min(1, to.width / p.rect.width, to.height / p.rect.height));
    // The ghost's centre goes to the target's centre (scaling about the ghost's centre).
    const dx = to.left + to.width / 2 - (p.rect.left + p.rect.width / 2);
    const dy = to.top + to.height / 2 - (p.rect.top + p.rect.height / 2);
    document.body.append(p.ghost);
    this.ghosts.add(p.ghost);
    const a = p.ghost.animate(keyframes('full', 'travel', { dx, dy, scale }), { duration: t.duration, easing: t.easing, fill: 'forwards' });
    this.track(a);
    const gone = (): void => {
      p.ghost.remove();
      this.ghosts.delete(p.ghost);
    };
    a.addEventListener('finish', gone);
    a.addEventListener('cancel', gone);
  }

  // ----- 4. the map ------------------------------------------------------------------------------

  /**
   * The map drawn: the path taken grows line by line (each from its start), the way on after it,
   * the other paths fade in; then the current node is marked.
   */
  mapDraw(drawn: readonly SVGElement[], others: readonly Element[], current: HTMLElement | null): void {
    if (this.lvl === 'off') return;
    if (this.lvl === 'reduced') {
      for (const el of [...drawn, ...others]) this.play(el, 'paths');
      return;
    }
    drawn.forEach((line, i) => this.play(line, 'path', i));
    for (const el of others) this.play(el, 'paths');
    if (current) {
      const a = this.play(current, 'mark');
      // After the path is drawn.
      if (a) a.effect?.updateTiming({ delay: (timing('full', 'path', drawn.length - 1)?.delay ?? 0) + (timing('full', 'mark')?.delay ?? 0) });
    }
  }

  /** The step to the chosen node: a mark travels from the current node (if any) and settles on it. */
  mapStep(layer: HTMLElement, from: { x: number; y: number } | null, to: { x: number; y: number }): void {
    if (this.lvl === 'off') return;
    for (const g of [...this.ghosts]) if (g.classList.contains('map__step')) g.remove();
    const dot = document.createElement('span');
    dot.className = 'map__step';
    dot.setAttribute('aria-hidden', 'true');
    dot.style.left = `${to.x}px`;
    dot.style.top = `${to.y}px`;
    layer.append(dot);
    this.ghosts.add(dot);
    const a = this.play(dot, 'step', 0, from ? { dx: from.x - to.x, dy: from.y - to.y } : {});
    const gone = (): void => {
      dot.remove();
      this.ghosts.delete(dot);
    };
    if (!a) return gone();
    a.addEventListener('finish', gone);
    a.addEventListener('cancel', gone);
  }

  // ----- 5. figures count ------------------------------------------------------------------------

  /**
   * Count the figures on a screen just drawn ([data-count]) from their last shown values, and land
   * a pending travel. Call after every render, including one in place (a shop after a purchase).
   * `memoryOf` names the run: figures remembered for another run are forgotten.
   */
  settle(root: HTMLElement, memoryOf: string): void {
    if (memoryOf !== this.memoryOf) {
      this.memory.clear();
      this.memoryOf = memoryOf;
    }
    const els = [...root.querySelectorAll<HTMLElement>('[data-count]')];
    const plans = els.map((el) => {
      const f = parseFigures(el.textContent ?? '');
      const keys = (el.dataset.count ?? '').split(',');
      return { el, f, keys, from: countFrom(keys, f.nums, this.memory) };
    });
    // Remember what is shown now (with any level: turning effects on later counts nothing stale).
    for (const p of plans) p.keys.forEach((k, i) => k && k !== '0' && this.memory.set(k, p.f.nums[i]!));
    for (const p of plans) if (p.from.some((v, i) => v !== p.f.nums[i])) this.count(p.el, p.f, p.from);
    for (const bar of root.querySelectorAll<HTMLElement>('[data-count-bar]')) this.countBar(bar);
    this.land(root);
  }

  /** A figure ticks to its value: an aria-hidden copy over the real text (which is final and only made transparent). */
  private count(el: HTMLElement, f: ReturnType<typeof parseFigures>, from: number[]): void {
    const t = timing(this.lvl, 'count');
    if (!t) return;
    const ghost = document.createElement('span');
    ghost.className = 'count-ghost';
    ghost.setAttribute('aria-hidden', 'true');
    ghost.textContent = figureText(f, from);
    ghost.style.color = getComputedStyle(el).color;
    el.classList.add('is-counting');
    el.append(ghost);
    const start = performance.now() + t.delay;
    let raf = 0;
    const counter: Counter = {
      finish: () => {
        cancelAnimationFrame(raf);
        ghost.remove();
        el.classList.remove('is-counting');
        this.counters.delete(counter);
      },
    };
    const tick = (): void => {
      const p = (performance.now() - start) / t.duration;
      if (p >= 1 || !el.isConnected) return counter.finish();
      ghost.textContent = figureText(f, countAt(from, f.nums, Math.max(0, p)));
      raf = requestAnimationFrame(tick);
    };
    this.counters.add(counter);
    raf = requestAnimationFrame(tick);
  }

  /** A bar beside a counting figure ([data-count-bar] = its memory key) grows or shrinks with it. */
  private countBar(bar: HTMLElement): void {
    const key = `bar:${bar.dataset.countBar}`;
    const now = parseFloat(bar.style.width) || 0;
    const was = this.memory.get(key);
    this.memory.set(key, now);
    const t = timing(this.lvl, 'count');
    if (!t || was === undefined || was === now || now <= 0) return;
    this.track(bar.animate([{ transform: `scaleX(${Math.min(4, was / now).toFixed(3)})` }, { transform: 'scaleX(1)' }], { duration: t.duration, delay: t.delay, easing: t.easing, fill: 'backwards' }));
  }

  // ----- 6. an upgraded card turns ------------------------------------------------------------------

  /** The card after an upgrade turns into view (after a moment showing the card before). */
  turn(card: HTMLElement): void {
    this.play(card, 'turn');
  }

  // ----- 7. lines in order -----------------------------------------------------------------------

  /** Recap and summary lines arrive in order. */
  lines(els: readonly Element[]): void {
    if (this.lvl === 'off') return;
    els.forEach((el, i) => this.play(el, 'line', i));
  }

  private track(a: Animation): void {
    this.anims.add(a);
    const done = (): void => {
      this.anims.delete(a);
    };
    a.addEventListener('finish', done);
    a.addEventListener('cancel', done);
  }
}

/** The one motion player every screen uses. */
export const motion = new Motion();
