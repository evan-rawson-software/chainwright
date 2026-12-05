// Combat: run the battle once, then replay it with a requestAnimationFrame clock and stateAt.
// renderCombat shows the run's fight; renderFight is the screen itself, given a fight through a
// small interface (FightSource), so Training (DESIGN.md 9.1) can show its own fights on it.

import { battleOf, fightOpponent } from '../../run';
import {
  getCharacter,
  playedEntry,
  reloadMsOf,
  resolveCard,
  stateAt,
  type BattleResult,
  type Content,
  type PlayRecord,
  type SideId,
  type SideView,
} from '../../sim';
import type { ResolvedTarget } from '../../tutorial';
import type { App } from '../app';
import { characterArt, opponentArt, resourceIcon, statusIcon } from '../art';
import { cardDetail, reloadSegment, tile, type Tile } from '../cards';
import { cardView, type CardView } from '../cardView';
import { opponentRole } from '../rivalView';
import { afterFightLabel, bonusWords, shownFight } from '../runView';
import { buildLog, floatsFor, visibleLog, type FloatLabel, type LogEntry } from '../battleLog';
import { advanceClock, planEffects, type FxMode } from '../combatFx';
import { createFxStage, type ChipKind, type FxLaneAnchor, type FxSideAnchor, type FxStage } from '../combatFxStage';
import { h, PARK_EVENT, prefersReducedMotion, setText, UNPARK_EVENT } from '../dom';
import { FX_MODES, loadFxMode, saveFxMode } from '../fxSetting';
import { motion } from '../motion';
import { createResultMover, letGo, noPoint, pointAt, type Pick, type PointHow } from '../resultMove';
import { conditionName, formatClock, formatEnergy, formatSeconds, typeLabel } from '../format';
import { clampLabelX, followScroll, layoutRow, playsByPass, pxPerMsWithMinimum } from '../layout';
import { missingHealthWords, readRefsOfCard, readWords } from '../valueReads';

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

const LOG_LINES = 9;
/** Largest frame step, so a backgrounded tab does not jump the fight forward in one go. */
const MAX_FRAME_MS = 100;
/** Floats are skipped when more than this many events arrive in one frame (e.g. after Skip). */
const MAX_FLOAT_EVENTS = 40;
/**
 * The shortest card is never drawn narrower than this (a touch target on a touch screen); a long
 * deck's row then scrolls inside its own box and follows its playhead.
 */
const minCardPx = (): number => (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 44 : 24);
/** After the player scrolls a row by hand, it does not follow the playhead for this long. */
const HAND_SCROLL_MS = 2500;


/** Focus the browser would show a ring for (the keyboard), as opposed to focus from a click or tap. */
const keyboardFocus = (el: Element): boolean => {
  try {
    return el.matches(':focus-visible');
  } catch {
    return true;
  }
};

interface Lane {
  root: HTMLElement;
  anchor: FxLaneAnchor;
  reloadEl: HTMLElement;
  update(v: SideView): void;
  layout(pxPerMs: number): void;
  addFloats(labels: FloatLabel[], v: SideView): void;
  playAt(pass: number, slot: number): PlayRecord | undefined;
}

function makeLane(
  side: SideId,
  result: BattleResult,
  label: string,
  onPoint: (p: Pick | null, how: PointHow) => void,
  content: Content,
): Lane {
  const deck: CardView[] = result.input[side].deck.map((entry) => cardView(entry, content));
  const schedule = result.schedule[side];
  const byPass = playsByPass(schedule.plays);
  const reloadMs = reloadMsOf(result.input[side], content);
  const tiles: Tile[] = deck.map((c) => tile(c));
  const states: string[] = deck.map(() => '');
  const reloadEl = reloadSegment(reloadMs);
  const playhead = h('div', { class: 'playhead', attrs: { 'aria-hidden': 'true' } });
  const phLabel = h('div', { class: `playhead__label playhead__label--${side}`, attrs: { 'aria-hidden': 'true' } });
  const floats = h('div', { class: 'floats', attrs: { 'aria-hidden': 'true' } });
  // The chain drawn between linked cards (combatFxStage.ts): inside the track, so it scrolls with them.
  const linkLayer = h('div', { class: 'fx-links', attrs: { 'aria-hidden': 'true' } });
  const track = h('div', { class: 'lane__track', attrs: { role: 'group', 'aria-label': label } }, ...tiles.map((t) => t.el), reloadEl, linkLayer);
  // The track scrolls inside its own box when the row is wider than the screen; the playhead, its
  // label and the floats stay outside it, placed at the playhead's position minus the scroll.
  const scroller = h('div', { class: 'lane__scroll' }, track);
  const root = h('div', { class: `lane lane--${side}` }, scroller, playhead, phLabel, floats);
  let px = 0.1;
  let width = 0;
  let lay: ReturnType<typeof layoutRow> | null = null;
  let reloadActive = false;
  let lastPass = 0;
  let lastX = 0;
  let lastLabel = '';
  /** The scrollLeft this code last set, to tell the player's own scrolling from ours. */
  let setLeft = 0;
  let handScrollAt = -Infinity;
  const placeHead = (): void => {
    const sl = scroller.scrollLeft;
    const view = scroller.clientWidth || root.clientWidth;
    const hx = lastX - sl;
    playhead.style.transform = `translateX(${hx - 1}px)`;
    const off = hx < -1 || hx > view + 1;
    playhead.hidden = off;
    phLabel.hidden = off;
    phLabel.style.transform = `translateX(${clampLabelX(hx + 6, phLabel.offsetWidth || 90, view)}px)`;
  };
  scroller.addEventListener(
    'scroll',
    () => {
      if (Math.abs(scroller.scrollLeft - setLeft) > 1) handScrollAt = performance.now();
      placeHead();
    },
    { passive: true },
  );

  tiles.forEach((t, slot) => {
    const pick = { side, slot };
    t.el.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') onPoint(pick, 'hover');
    });
    t.el.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') onPoint(null, 'hover');
    });
    t.el.addEventListener('focus', () => onPoint(pick, keyboardFocus(t.el) ? 'keyfocus' : 'focus'));
    t.el.addEventListener('blur', () => onPoint(null, 'focus'));
    t.el.addEventListener('click', () => onPoint(pick, 'pin'));
  });

  const lane: Lane = {
    root,
    reloadEl,
    anchor: {
      root,
      scroller,
      tiles: tiles.map((t) => t.el),
      box: (slot) => lay?.cards[slot] ?? { left: 0, width: 0 },
      reloadBox: () => lay?.reload ?? { left: 0, width: 0 },
      linkLayer,
    },
    playAt(pass, slot) {
      return byPass[pass - 1]?.[slot];
    },
    layout(pxPerMs) {
      px = pxPerMs;
      lay = layoutRow(
        deck.map((c) => c.durationMs),
        reloadMs,
        px,
      );
      width = lay.width;
      track.style.width = `${lay.width}px`;
      root.classList.toggle('is-scrolling', lay.width > scroller.clientWidth + 1);
      root.style.setProperty('--sec', `${1000 * px}px`);
      tiles.forEach((t, i) => t.setWidth(lay!.cards[i]!.left, lay!.cards[i]!.width));
      reloadEl.style.left = `${lay.reload.left}px`;
      reloadEl.style.width = `${lay.reload.width}px`;
      reloadEl.classList.toggle('reload--narrow', lay.reload.width < 110);
      states.fill(''); // force headers to refresh for the new densities
    },
    update(v) {
      const pass = v.position.pass;
      const plays = byPass[pass - 1] ?? [];
      tiles.forEach((t, slot) => {
        const p = plays[slot];
        const triggered = !!p && p.index < v.playsTriggered;
        const state = !triggered ? 'up' : p.fizzled ? 'fz' : 'done';
        const key = `${state}:${t.density}`;
        if (states[slot] === key) return;
        states[slot] = key;
        t.el.classList.toggle('is-done', state !== 'up');
        t.el.classList.toggle('is-fizzled', state === 'fz');
        if (state === 'fz' && p) {
          const need = t.card.cost === 'all' ? 1 : t.card.cost;
          t.setHeader(t.density === 'full' && t.el.offsetWidth >= 200 ? `Fizzled · needed ${need}, had ${formatEnergy(p.energyBefore)}` : 'Fizzled');
        } else {
          t.setHeader(typeLabel(t.card.type));
        }
        const status = state === 'up' ? 'upcoming' : state === 'fz' ? 'fizzled' : 'triggered';
        const marks = t.card.marks?.label ? `. ${t.card.marks.label}` : '';
        t.el.setAttribute('aria-label', `${t.card.name}, ${typeLabel(t.card.type)}, ${status}${marks}`);
      });
      const inReload = v.position.phase === 'reload';
      if (inReload !== reloadActive) {
        reloadActive = inReload;
        reloadEl.classList.toggle('is-active', inReload);
      }
      if (pass !== lastPass) {
        lastPass = pass;
        root.dataset.pass = String(pass);
      }
      const x = v.position.passElapsedMs * px;
      lastX = x;
      // Follow the playhead in a row that scrolls, unless the player just scrolled it by hand.
      if (width > scroller.clientWidth && performance.now() - handScrollAt > HAND_SCROLL_MS) {
        const target = followScroll(x, scroller.scrollLeft, scroller.clientWidth, width);
        if (Math.abs(target - scroller.scrollLeft) > 1) {
          setLeft = target;
          scroller.scrollLeft = target;
        }
      }
      const text = `Pass ${pass} · ${formatSeconds(v.position.passElapsedMs)}`;
      if (text !== lastLabel) {
        lastLabel = text;
        setText(phLabel, text);
      }
      placeHead();
    },
    addFloats(labels, v) {
      const x0 = v.position.passElapsedMs * px - scroller.scrollLeft;
      const max = scroller.clientWidth || root.clientWidth;
      const rows = Math.max(1, Math.floor((root.clientHeight - 8) / 24));
      labels.forEach((l) => {
        // Use the first free row so labels never overlap; if all are taken, replace the oldest.
        const taken = new Set([...floats.children].map((c) => Number((c as HTMLElement).dataset.row)));
        let i = 0;
        while (i < rows && taken.has(i)) i++;
        if (i >= rows) {
          const oldest = floats.firstElementChild as HTMLElement | null;
          i = Number(oldest?.dataset.row ?? 0);
          oldest?.remove();
        }
        const el = h('div', { class: `float float--${l.tone}`, text: l.text });
        el.style.left = `${clampLabelX(x0 + 8, 96, max)}px`;
        el.dataset.row = String(i);
        el.style.top = `${6 + i * 24}px`;
        el.addEventListener('animationend', () => el.remove());
        floats.append(el);
      });
    },
  };
  return lane;
}

interface StatusBar {
  root: HTMLElement;
  anchor: Omit<FxSideAnchor, 'lane'>;
  update(v: SideView): void;
}

const CHIP_KINDS: readonly ChipKind[] = ['might', 'thorns', 'poison', 'primed', 'chain'];

function makeStatus(side: SideId, name: string, sub: (v: SideView) => string, start: string | null, role = 'Enemy', portrait: HTMLElement | null = null): StatusBar {
  const subEl = h('div', { class: 'status__sub' });
  const fill = h('div', { class: 'hbar__fill' });
  // Behind the fill: the trailing "lost" segment; over it: the glow of a heal (combatFxStage.ts).
  const lost = h('div', { class: 'hbar__lost' });
  const healEl = h('div', { class: 'hbar__heal' });
  const hbar = h('div', { class: 'hbar', attrs: { 'aria-hidden': 'true' } }, lost, fill, healEl);
  const hnum = h('span', { class: 'status__num' });
  const block = h('span', { class: 'status__num status__num--block' });
  const energy = h('span', { class: 'status__num status__num--energy' });
  // One chip per status, kept in place (shown or hidden) so effects can find them.
  const chipEls = Object.fromEntries(CHIP_KINDS.map((k) => [k, h('span', { class: `chip chip--${k}` }, statusIcon(k, 'chip__icon'), h('span', { class: 'chip__text' }))])) as Record<ChipKind, HTMLElement>;
  const none = h('span', { class: 'muted small', text: 'None' });
  const chips = h('div', { class: 'chips' }, ...CHIP_KINDS.map((k) => chipEls[k]), none);
  let chipKey: string | null = null;
  const root = h(
    'section',
    { class: `status status--${side}`, attrs: { 'aria-label': side === 'a' ? 'You' : `${role}: ${name}` } },
    h(
      'div',
      { class: `status__who${portrait ? ' has-portrait' : ''}` },
      portrait,
      h('h2', { class: 'status__name', text: name, attrs: { dir: 'auto' } }),
      subEl,
      start ? h('div', { class: 'status__start', text: start }) : null,
    ),
    h(
      'div',
      { class: 'status__health' },
      h('span', { class: 'status__k' }, resourceIcon('health', 'status__icon'), 'Health'),
      hbar,
      hnum,
    ),
    h('div', { class: 'status__kv' }, h('span', { class: 'status__k' }, statusIcon('block', 'status__icon'), 'Block'), block),
    h('div', { class: 'status__kv' }, h('span', { class: 'status__k' }, resourceIcon('energy', 'status__icon'), 'Energy'), energy),
    h('div', { class: 'status__kv status__kv--chips' }, h('span', { class: 'status__k', text: 'Statuses' }), chips),
  );
  return {
    root,
    anchor: { panel: root, hbar, lost, healEl, block, energy, chips: chipEls, portrait },
    update(v) {
      setText(subEl, sub(v));
      const hp = Math.max(0, v.health);
      fill.style.width = `${(100 * hp) / v.maxHealth}%`;
      setText(hnum, `${hp} / ${v.maxHealth}`);
      setText(block, String(v.block));
      setText(energy, formatEnergy(v.energy));
      const text: Record<ChipKind, string> = {
        might: v.might ? `Might ${v.might}` : '',
        thorns: v.thorns ? `Thorns ${v.thorns}` : '',
        poison: v.poison ? `Poison ${v.poison}` : '',
        primed: v.primed ? 'Primed' : '',
        chain: v.chain ? `Chain ${v.chain}` : '',
      };
      const key = CHIP_KINDS.map((k) => text[k]).join('|');
      if (key !== chipKey) {
        chipKey = key;
        for (const k of CHIP_KINDS) {
          chipEls[k].hidden = !text[k];
          setText(chipEls[k].lastElementChild!, text[k]);
        }
        none.hidden = CHIP_KINDS.some((k) => text[k]);
      }
    },
  };
}

/**
 * Replay the run's current fight (stored at startFight). A live fight sends finishFight and moves
 * on by itself once it has played out (or at once on Skip; its button is the way on while something
 * holds that back), straight to where the run goes next, which opens with the fight's recap
 * (fightRecap.ts); in review (watching again from that recap) the button goes back to that screen.
 */
export function renderCombat(root: HTMLElement, app: App, opts: { review: boolean }): () => void {
  const run = app.run!;
  const content = app.content;
  const character = getCharacter(run.characterId, content);
  // The live fight is the run's current one; a replay may also be an event's fight the run has
  // already moved on from (shownFight).
  const record = shownFight(run)!;
  const enemy = fightOpponent(record, content);
  const finish = (): void => {
    if (opts.review) app.go();
    // The run moved on meanwhile (another tab): show where it is, never finish a fight twice.
    else if (app.run !== run) app.go();
    else if (app.act({ type: 'finishFight' })) app.go({ fromFight: true });
  };
  return renderFight(root, app, {
    result: battleOf(record, content),
    title: `${opts.review ? 'Replay · ' : ''}${character.name} vs ${enemy.name}${enemy.rival ? ' (rival)' : ''}`,
    opponent: { name: enemy.name, role: opponentRole(enemy), kind: enemy.rival ? 'Rival' : 'Enemy' },
    portraits: { a: () => characterArt(run.characterId, 'status__portrait'), b: () => opponentArt(enemy, 'status__portrait') },
    finishLabel: opts.review ? 'Back' : afterFightLabel(record),
    finishShown: opts.review,
    autoFinish: !opts.review,
    onFinish: finish,
    // DESIGN.md 9.2: the fight's tip, or a Rival node's fight's; a tip is about the live fight (it
    // says the game moves on by itself), so a replay has none.
    pre: [opts.review ? null : (app.tip(enemy.rival ? 'rivalFight' : 'fight') ?? null)],
  });
}

/** A fight to show on the combat screen, from a run or from elsewhere (a Training lesson). */
export interface FightSource {
  /** The battle to replay (the player is side a). */
  result: BattleResult;
  /** The top bar's title. */
  title: string;
  /** The opponent's name; `role` for its status line ("Elite", "Boss", …); `kind` names it to screen readers ("Enemy", "Rival"). */
  opponent: { name: string; role: string; kind: string };
  /**
   * When the shown fight stops, if before the fight's end (DESIGN.md 9.1: a lesson's fight stops
   * at a set time or at its end, whichever comes first). Absent: the fight's end.
   */
  stopMs?: number;
  /** The button shown once the fight is over. */
  finishLabel: string;
  /** Show that button from the start (watching a fight again). */
  finishShown: boolean;
  /**
   * Call onFinish by itself (resultMove.ts): a short beat after the fight has played out, unless
   * the player has paused or holds a card open (the button stays the way on meanwhile); and at once
   * on Skip. Only a run's live fight sets this; a replay or a lesson never moves on by itself.
   */
  autoFinish?: boolean;
  /** Leave the screen (its cleanup runs), or do nothing and leave the button to try again. */
  onFinish(): void;
  /** Shown under the top bar (a tip, the Training bar). Nulls are skipped. */
  pre?: readonly (Node | null)[];
  /** Pause at chosen moments (Training's coach steps). */
  coach?: FightCoach;
  /** Start playback here instead of at 0 (holds before it are dropped). Used to open a lesson at a step. */
  startMs?: number;
  /** Each side's portrait (decoration, DESIGN.md 10.1); absent: none. */
  portraits?: { a?: () => HTMLElement | null; b?: () => HTMLElement | null };
}

/**
 * Moments where playback holds (DESIGN.md 9.1, "coach step"). At holds[i] (ms, ascending) the clock
 * stops exactly there, the screen shows that instant, and onHold is called; nothing moves until
 * control.resume(). A hold is separate from the Pause button: a player who paused stays paused
 * after resume(). Skip drops every hold not yet reached (onSkip).
 */
export interface FightCoach {
  holds: readonly number[];
  onHold(index: number, control: FightControl): void;
  /** Skip was used: no more holds will come (and a hold showing now has been released). */
  onSkip(): void;
}

export interface FightControl {
  /** Leave the hold and play on (unless the player has paused). */
  resume(): void;
  /** Skip to the end of the shown fight, dropping the remaining holds. */
  skip(): void;
  /** The element a coach step points at, or null. */
  target(t: ResolvedTarget): HTMLElement | null;
}

/**
 * The first hold in holds[from..] reached when the clock moves to `to`, or null. Pure, so the
 * stop-exactly-at-the-moment rule can be tested without a page.
 */
export function holdReached(holds: readonly number[], from: number, to: number): number | null {
  return from < holds.length && holds[from]! <= to ? holds[from]! : null;
}

/** The combat screen for any fight. Returns its cleanup. */
export function renderFight(root: HTMLElement, app: { content: Content; header: App['header'] }, src: FightSource): () => void {
  const content = app.content;
  root.classList.add('screen--combat');
  const result = src.result;
  const opp = src.opponent;
  const events = result.events;
  /** Where the shown fight ends: its stop time, or the fight's end. */
  const endAt = Math.min(result.endMs, src.stopMs ?? result.endMs);
  const stopsEarly = endAt < result.endMs;
  const names = { a: 'You', b: opp.name } as const;
  const log: LogEntry[] = buildLog(events, {
    names,
    plays: { a: result.schedule.a.plays, b: result.schedule.b.plays },
    content,
    decks: { a: result.input.a.deck, b: result.input.b.deck },
    maxHealth: { a: result.input.a.maxHealth, b: result.input.b.maxHealth },
  });
  // Each card play's line, for the detail panel: what the card read and did.
  const playLines = new Map<string, LogEntry>();
  for (const l of log) if (l.playIndex !== null && l.side) playLines.set(`${l.side}:${l.playIndex}`, l);
  const reduced = prefersReducedMotion();

  // ----- playback state -----
  /** The fight's clock (what stateAt shows), always min(ft, endMs). */
  let t = Math.max(0, Math.min(src.startMs ?? 0, endAt));
  /** The effects clock: the fight's clock, then on through the finale after the end (combatFx.ts). */
  let ft = t;
  let speed = 1;
  let paused = false;
  let last: number | null = null;
  let raf = 0;
  let lastEventCount = -1;
  let ended = false;
  /** Holding at a coach moment (FightCoach); separate from the player's own pause. */
  let held = false;
  const holds = src.coach?.holds ?? [];
  /** The next hold not yet reached. */
  let nextHold = Math.max(0, holds.findIndex((x) => x >= t));
  if (holds.length && holds[holds.length - 1]! < t) nextHold = holds.length;

  // ----- controls -----
  const clock = h('div', { class: 'clock', attrs: { 'aria-hidden': 'true' } });
  // Overtime (DESIGN.md 2.4): shown from the simulation's first Overtime event, with its damage now.
  const overtime = events.flatMap((e, i) => (e.kind === 'overtime' ? [{ i, t: e.t, damage: e.damage }] : []));
  const otBadge = h('div', { class: 'overtime', attrs: { title: 'From now on, both sides lose more health every second, ignoring Block.' } });
  otBadge.hidden = true;
  let otShown = -1;
  const pauseBtn = h('button', { class: 'btn', text: 'Pause', attrs: { type: 'button' }, on: { click: () => setPaused(!paused) } });
  const speed1 = h('button', { class: 'btn btn--toggle', text: '1×', attrs: { type: 'button', 'aria-label': 'Normal speed', 'aria-pressed': 'true' }, on: { click: () => setSpeed(1) } });
  const speed2 = h('button', { class: 'btn btn--toggle', text: '2×', attrs: { type: 'button', 'aria-label': 'Double speed', 'aria-pressed': 'false' }, on: { click: () => setSpeed(2) } });
  const auto = !!src.autoFinish;
  const skipBtn = h('button', {
    class: 'btn',
    text: 'Skip',
    attrs: { type: 'button', 'aria-label': auto ? 'Skip to the end of the fight and move on' : 'Skip to the end of the fight' },
    on: { click: () => skip() },
  });
  const resultBtn = h('button', { class: 'btn btn--primary', text: src.finishLabel, attrs: { type: 'button' }, on: { click: () => moveOn() } });
  resultBtn.hidden = !src.finishShown;
  // Effects: full / reduced / off, defaulting from the system's reduced-motion setting (fxSetting.ts).
  const fxNames: Record<FxMode, string> = { full: 'Full', reduced: 'Reduced', off: 'Off' };
  const fxSelect = h(
    'select',
    { class: 'fxsel__select', attrs: { 'aria-label': 'Effects' }, on: { change: () => setFx(fxSelect.value as FxMode) } },
    ...FX_MODES.map((m) => h('option', { text: fxNames[m], attrs: { value: m } })),
  );
  const fxControl = h('label', { class: 'fxsel', attrs: { title: 'How much animation the fight shows' } }, h('span', { class: 'fxsel__k', text: 'Effects', attrs: { 'aria-hidden': 'true' } }), fxSelect);
  const controls = h('div', { class: 'controls', attrs: { role: 'group', 'aria-label': 'Playback' } }, pauseBtn, speed1, speed2, skipBtn, resultBtn, fxControl);
  const resultPill = h('div', { class: 'resultpill' });
  resultPill.hidden = true;
  const announce = h('p', { class: 'visually-hidden', attrs: { 'aria-live': 'polite' } });

  // ----- detail -----
  /** The cards under the mouse or focused, held open, and with keyboard focus (resultMove.ts). */
  let point = noPoint();
  let detailKey = '';
  const detailBody = h('div', { class: 'detail-wrap' });
  const detailStatus = h('p', { class: 'detail__status' });
  const onPoint = (p: Pick | null, how: PointHow): void => {
    point = pointAt(point, p, how);
    renderDetail(stateAt(result, t, content));
  };

  const laneB = makeLane('b', result, `${opp.name}'s deck`, onPoint, content);
  const laneA = makeLane('a', result, 'Your deck', onPoint, content);
  const lanes = { a: laneA, b: laneB };
  const passMs = (s: SideId): number => result.schedule[s].passLengthMs;
  const startLine = (s: SideId): string | null => {
    const parts: string[] = [];
    const bonus = bonusWords(result.input[s].bonus);
    if (bonus) parts.push(`Started with ${bonus}`);
    const reload = reloadMsOf(result.input[s], content);
    if (reload !== content.rules.reloadMs) parts.push(`reload ${formatSeconds(reload)}`);
    return parts.length ? parts.join(' · ') : null;
  };
  const statusB = makeStatus('b', opp.name, (v) => `${opp.role} · pass ${v.position.pass}`, startLine('b'), opp.kind, src.portraits?.b?.() ?? null);
  const statusA = makeStatus(
    'a',
    'You',
    (v) => `${result.input.a.deck.length} cards · ${formatSeconds(passMs('a'))} per pass · pass ${v.position.pass}`,
    startLine('a'),
    'Enemy',
    src.portraits?.a?.() ?? null,
  );

  const logList = h('ol', { class: 'log', attrs: { 'aria-label': 'What just happened, newest first' } });
  const logPanel = h('section', { class: 'panel logpanel', attrs: { 'aria-label': 'What just happened' } }, h('h2', { class: 'eyebrow', text: 'What just happened' }), logList);
  const detailPanel = h(
    'section',
    { class: 'panel detailpanel', attrs: { 'aria-label': 'Card detail' } },
    h('h2', { class: 'eyebrow', text: 'Card detail' }),
    detailBody,
    detailStatus,
    h('p', { class: 'muted small detail__hint', text: 'Point at, focus or tap any card in either row to read it here. Tap it again, or press Escape, to let it go.' }),
  );

  const pre = (src.pre ?? []).filter((n): n is Node => n !== null);
  // Below the top bar, in its own row of the grid (only when there is something to show).
  root.classList.toggle('has-pre', pre.length > 0);
  root.append(
    app.header(src.title, h('div', { class: 'clockwrap' }, clock, otBadge, resultPill), controls),
    ...(pre.length ? [h('div', { class: 'screen__pre' }, ...pre)] : []),
    statusB.root,
    laneB.root,
    logPanel,
    detailPanel,
    laneA.root,
    statusA.root,
    announce,
  );

  // ----- effects -----
  // The effects layer can never stop playback: every call into it goes through fx(), and the first
  // error switches it off for the rest of this fight (the plain screen, as Off shows it), is
  // reported once, and the fight plays on.
  const fxMode0: FxMode = loadFxMode(reduced);
  // A fight shown only up to its stop time: the effects are planned for that much of it, so every
  // effect has finished by the stop (none is left frozen half-way), and no finish is planned.
  const fxResult: BattleResult = stopsEarly
    ? { ...result, endMs: endAt, endReason: 'safetyStop', winner: 'draw', events: events.filter((e) => e.t <= endAt) }
    : result;
  fxSelect.value = fxMode0;
  const anchors = { a: { lane: laneA.anchor, ...statusA.anchor }, b: { lane: laneB.anchor, ...statusB.anchor } };
  let stage: FxStage | null = null;
  let fxFailed = false;
  const fxFail = (err: unknown): void => {
    const s = stage;
    stage = null;
    if (!fxFailed) {
      fxFailed = true;
      console.error('Chainwright: the combat effects failed and are off for the rest of this fight; the fight plays on.', err);
    }
    try {
      s?.destroy();
    } catch {
      // destroy is best-effort; the plain screen below does not depend on it
    }
    plainScreen();
  };
  /** A Web Animation the effects layer started (not one of the stylesheet's own animations or transitions). */
  const fxAnimation = (an: Animation): boolean =>
    !(typeof CSSAnimation !== 'undefined' && an instanceof CSSAnimation) && !(typeof CSSTransition !== 'undefined' && an instanceof CSSTransition);
  /** Undo what the effects layer may have left on the screen, so it shows as with Off. */
  const plainScreen = (): void => {
    try {
      root.dataset.fx = 'off';
      for (const side of ['a', 'b'] as const) {
        const a = anchors[side];
        a.lane.root.classList.remove('is-defeated');
        for (const tl of a.lane.tiles) tl.classList.remove('fx-charged');
        a.lane.linkLayer.replaceChildren();
        a.panel.classList.remove('is-low', 'has-block', 'is-winner', 'is-defeated');
        a.chips.chain.dataset.level = '0';
        for (const el of [a.lane.root, a.panel, a.hbar, a.block, a.energy, ...a.lane.tiles, ...Object.values(a.chips), ...(a.portrait ? [a.portrait] : [])]) {
          for (const an of el.getAnimations?.() ?? []) if (fxAnimation(an)) an.cancel();
        }
      }
      for (const an of root.getAnimations?.() ?? []) if (fxAnimation(an)) an.cancel();
      // The layer's own overlays, should it have failed while building them.
      for (const el of document.querySelectorAll('body > .fx-canvas, body > .fx-vignette, body > .fx-banner')) el.remove();
      fxSelect.value = 'off';
      fxSelect.disabled = true;
      fxControl.title = 'Effects are off for this fight (they hit an error)';
    } catch {
      // the fight plays on regardless
    }
  };
  /** Call into the effects layer; a throw turns the effects off for this fight instead of reaching playback. */
  const fx = <T>(f: (s: FxStage) => T): T | undefined => {
    if (!stage) return undefined;
    try {
      return f(stage);
    } catch (err) {
      fxFail(err);
      return undefined;
    }
  };
  try {
    stage = createFxStage({ root, anchors, plan: planEffects(fxResult, { content, mode: fxMode0 }), mode: fxMode0, endMs: fxResult.endMs });
  } catch (err) {
    fxFail(err);
  }
  const fxMode = (): FxMode => stage?.mode ?? 'off';
  /** Where the effects clock stops: after the finale (or at the end, with effects off; or at a lesson's stop time). */
  const stopAt = (): number => (stopsEarly ? endAt : stage && stage.mode !== 'off' ? stage.plan.finaleEnd : result.endMs);
  let lastView: ReturnType<typeof stateAt> | null = null;
  const setFx = (mode: FxMode): void => {
    if (!stage) return;
    saveFxMode(mode);
    // Every screen's motion follows the same setting (motion.ts).
    motion.setLevel(mode);
    fx((s) => s.setMode(mode, planEffects(fxResult, { content, mode })));
    // After the fight, a new setting shows the final state rather than replaying the finale.
    if (ended) ft = stopAt();
    render(true);
  };
  /** Advance the effects clock; the plain clock when the effects are off (or fail). */
  const advance = (dt: number): number => {
    const plain = Math.min(endAt, ft + dt * speed);
    if (!stage || stage.mode === 'off') return plain;
    return Math.min(stopAt(), fx((s) => advanceClock(s.plan, fxResult.endMs, ft, dt, speed, s.mode)) ?? plain);
  };

  // ----- rendering -----
  const shortestMs = Math.min(...(['a', 'b'] as const).flatMap((s) => result.input[s].deck.map((e) => resolveCard(e, content).durationMs)));
  const relayout = (): void => {
    const w = laneA.root.clientWidth;
    // Both rows share one scale (DESIGN.md 8); a long deck scrolls in its row rather than shrinking
    // its cards to slivers.
    const px = pxPerMsWithMinimum(w, Math.max(passMs('a'), passMs('b')), shortestMs, minCardPx());
    laneA.layout(px);
    laneB.layout(px);
    render(true);
  };

  const describePick = (p: Pick, v: ReturnType<typeof stateAt>): string => {
    const sv = v[p.side];
    const pass = sv.position.pass;
    const play = lanes[p.side].playAt(pass, p.slot);
    const whose = p.side === 'a' ? 'Your card' : `${opp.name}'s card`;
    const where = `${whose}, position ${p.slot + 1}`;
    if (!play || play.index >= sv.playsTriggered) {
      // A card that reads its place or the passes so far: say what it will read this pass. Bloodied
      // and the health missing are said as they stand now ("now"): both can change before it plays.
      const entry = result.input[p.side].deck[p.slot]!;
      const upcoming = resolveCard(entry, content);
      const refs = readRefsOfCard(upcoming).filter((r) => r !== 'thorns' && r !== 'missingHealth');
      const reads = readWords(refs, { pass, slot: p.slot, deck: result.input[p.side].deck, thorns: null, content });
      let now = upcoming.conditional?.condition.kind === 'bloodied' ? (sv.health * 2 <= sv.maxHealth ? ' Bloodied now.' : ' Not Bloodied now.') : '';
      if (readRefsOfCard(upcoming).includes('missingHealth')) now += ` ${cap(missingHealthWords(Math.max(0, sv.maxHealth - sv.health)))} now.`;
      return `${where}. Upcoming on pass ${pass}${reads.length ? `, with ${reads.join(', ')}` : ''}.${now}`;
    }
    const at = formatSeconds(play.startMs);
    const card = resolveCard(playedEntry(play), content);
    if (play.fizzled) {
      const need = card.cost === 'all' ? 1 : card.cost;
      return `${where}. Fizzled at ${at} on pass ${pass}: needed ${need} energy, had ${formatEnergy(play.energyBefore)}.`;
    }
    let extra = '';
    if (play.echo) extra = ` Repeated ${resolveCard(playedEntry(play.echo), content).name}.`;
    else if (card.conditional && play.conditionMet !== null) {
      extra = ` ${conditionName(card.conditional.condition)} ${play.conditionMet ? 'triggered' : 'did not trigger'}.`;
    }
    const line = playLines.get(`${p.side}:${play.index}`);
    const reads = line && line.reads.length ? `, with ${line.reads.join(', ')}` : '';
    const did = line?.effect ? ` It did: ${line.effect}.` : '';
    return `${where}. Triggered at ${at} on pass ${pass}${reads}.${extra}${did}`;
  };

  const renderDetail = (v: ReturnType<typeof stateAt>): void => {
    let p = point.hover ?? point.pinned;
    if (!p) p = { side: 'a', slot: v.a.position.slot };
    const card = cardView(result.input[p.side].deck[p.slot]!, content);
    const key = `${p.side}:${p.slot}`;
    if (key !== detailKey) {
      detailKey = key;
      detailBody.replaceChildren(cardDetail(card));
    }
    setText(detailStatus, describePick(p, v));
  };

  const renderLog = (eventCount: number): void => {
    const lines = visibleLog(log, eventCount, LOG_LINES);
    logList.replaceChildren(
      ...lines.map((l, i) =>
        h(
          'li',
          { class: `log__line log__line--${l.tone}${i === 0 ? ' is-new' : ''}${l.side ? ` log__line--${l.side}` : ''}` },
          h('span', { class: 'log__t', text: formatSeconds(l.t) }),
          h('span', { class: 'log__who', text: l.who }),
          h('span', { class: 'log__text', text: l.text }),
        ),
      ),
    );
  };

  const render = (force = false): void => {
    const v = stateAt(result, t, content);
    setText(clock, formatClock(v.t));
    laneA.update(v.a);
    laneB.update(v.b);
    statusA.update(v.a);
    statusB.update(v.b);
    if (v.eventCount !== lastEventCount || force) {
      if (lastEventCount >= 0 && !reduced && fxMode() === 'off' && v.eventCount > lastEventCount && v.eventCount - lastEventCount <= MAX_FLOAT_EVENTS) {
        const fl = floatsFor(events, lastEventCount, v.eventCount);
        laneA.addFloats(fl.filter((f) => f.side === 'a'), v.a);
        laneB.addFloats(fl.filter((f) => f.side === 'b'), v.b);
      }
      lastEventCount = v.eventCount;
      renderLog(v.eventCount);
    }
    renderDetail(v);
    renderOvertime(v.eventCount);
    if (v.winner && !ended) end(v.winner);
    else if (stopsEarly && !ended && t >= endAt) endStopped();
    lastView = v;
    fx((s) => s.render(ft, v, ended));
    settle();
  };
  /** The fight has played out: its end reached and its last effects over. */
  const playedOut = (): boolean => ended && ft >= stopAt();
  /**
   * Once the clock has stopped after the end, there is nothing left to pause, except in a fight
   * that moves on by itself: there Pause holds that move (resultMove.ts).
   */
  const settle = (): void => {
    if (!auto && playedOut() && !pauseBtn.disabled) {
      setPaused(false);
      pauseBtn.disabled = true;
    }
  };

  const renderOvertime = (eventCount: number): void => {
    let k = -1;
    while (k + 1 < overtime.length && overtime[k + 1]!.i < eventCount) k++;
    if (k === otShown) return;
    const first = otShown < 0;
    otShown = k;
    otBadge.hidden = k < 0;
    root.classList.toggle('is-overtime', k >= 0);
    if (k < 0) return;
    otBadge.textContent = `Overtime · ${overtime[k]!.damage} damage a second`;
    if (first && !ended) announce.textContent = `Overtime: from ${formatSeconds(overtime[0]!.t)}, both sides lose health every second, more each time, ignoring Block.`;
  };

  const end = (winner: BattleResult['winner']): void => {
    ended = true;
    skipBtn.hidden = true;
    resultBtn.hidden = false;
    const text = winner === 'a' ? 'You win.' : winner === 'b' ? `${opp.name} wins.` : 'Draw.';
    announce.textContent = `Fight over. ${text}`;
    root.classList.add('is-ended');
    resultPill.textContent = winner === 'a' ? 'Victory' : winner === 'b' ? 'Defeat' : 'Draw';
    resultPill.dataset.tone = winner === 'a' ? 'win' : winner === 'b' ? 'loss' : 'draw';
    resultPill.hidden = false;
    // A fight that moves on by itself leaves focus be: moving it to the button would cut off the
    // outcome's announcement just before the next screen takes focus anyway (on its verdict).
    if (auto) return;
    const active = document.activeElement;
    if (!active || active === document.body || active === skipBtn || active === pauseBtn) resultBtn.focus();
  };
  /** A lesson's fight reaching its stop time before anyone is down. */
  const endStopped = (): void => {
    ended = true;
    skipBtn.hidden = true;
    resultBtn.hidden = false;
    announce.textContent = `The fight stops here, at ${formatSeconds(endAt)}.`;
    root.classList.add('is-ended');
    resultPill.textContent = 'Stopped';
    resultPill.dataset.tone = 'draw';
    resultPill.hidden = false;
    const active = document.activeElement;
    if (!active || active === document.body || active === skipBtn || active === pauseBtn) resultBtn.focus();
  };

  // ----- holds (coach moments) -----
  const control: FightControl = {
    resume() {
      if (!held) return;
      held = false;
      nextHold++;
      root.classList.remove('is-held');
      fx((s) => s.setPaused(paused));
    },
    skip: () => skip(),
    target: (tg) => targetEl(tg),
  };
  /** Stop at holds[nextHold]: the clock is already there and the screen shows that instant. */
  const startHold = (): void => {
    held = true;
    root.classList.add('is-held');
    fx((s) => s.setPaused(true));
    src.coach?.onHold(nextHold, control);
  };
  const targetEl = (tg: ResolvedTarget): HTMLElement | null => {
    switch (tg.kind) {
      case 'card':
        return lanes[tg.side].anchor.tiles[tg.slot] ?? null;
      case 'energy':
        return anchors[tg.side].energy.parentElement;
      case 'block':
        return anchors[tg.side].block.parentElement;
      case 'health':
        return anchors[tg.side].hbar.parentElement;
      case 'reload':
        return lanes[tg.side].reloadEl;
      case 'controls':
        return controls;
      case 'log':
        return logPanel;
    }
  };

  const frame = (now: number): void => {
    // The next frame first, so nothing below can end the loop.
    raf = requestAnimationFrame(frame);
    const dt = last === null ? 0 : Math.min(now - last, MAX_FRAME_MS);
    last = now;
    // Read layout for the effects first, before this frame writes anything.
    fx((s) => s.measure());
    if (dt > 0 && !paused && !held && ft < stopAt()) {
      let next = advance(dt);
      // A coach moment between this frame and the last: stop exactly on it, not on this frame.
      const hold = holdReached(holds, nextHold, next);
      if (hold !== null) next = Math.max(ft, hold);
      ft = next;
      t = Math.min(ft, endAt);
      render();
      if (hold !== null) startHold();
    } else if (!held && holdReached(holds, nextHold, ft) !== null) {
      // A moment at the current time (the start of the fight, or two moments at one millisecond).
      startHold();
    } else if (lastView) {
      // Paused or finished: keep what is on screen lined up (rows can still be scrolled).
      const v = lastView;
      fx((s) => s.render(ft, v, ended));
      settle();
    }
    if (auto) mover.frame(playedOut(), { paused, point, parked: parkedAway, hidden: document.hidden }, dt);
  };

  // ----- moving on (autoFinish) -----
  /** The beat, the button and Skip (in a fight that moves on by itself) all move on through this. */
  const mover = createResultMover(() => src.onFinish());
  const moveOn = (): void => mover.now();

  const setPaused = (p: boolean): void => {
    paused = p;
    pauseBtn.textContent = p ? 'Resume' : 'Pause';
    root.classList.toggle('is-paused', p);
    fx((s) => s.setPaused(p || held));
  };
  const setSpeed = (s: number): void => {
    speed = s;
    fx((st) => st.setSpeed(s));
    speed1.setAttribute('aria-pressed', String(s === 1));
    speed2.setAttribute('aria-pressed', String(s === 2));
  };
  const skip = (): void => {
    // Skip drops every coach moment not yet shown (DESIGN.md 9.1), and releases one showing now.
    const hadHolds = nextHold < holds.length;
    nextHold = holds.length;
    if (held) {
      held = false;
      root.classList.remove('is-held');
      fx((s) => s.setPaused(paused));
    }
    if (hadHolds) src.coach?.onSkip();
    // Straight to the final state: every effect still in flight is retired.
    ft = stopAt();
    t = endAt;
    render();
    // A run's fight: Skip moves straight on (its outcome was just announced).
    if (auto) moveOn();
  };

  const ro = new ResizeObserver(() => relayout());
  ro.observe(laneA.root);
  relayout();
  announce.textContent = `Fight started against ${opp.name}.`;
  raf = requestAnimationFrame(frame);

  // Set aside while a learning screen shows (app.ts): no frame runs and the clock stands still, so
  // the fight comes back at the same instant, speed and pause state; the effects hold with it.
  let parkedAway = false;
  const onPark = (): void => {
    if (parkedAway) return;
    parkedAway = true;
    cancelAnimationFrame(raf);
    ro.disconnect();
    fx((s) => {
      s.setPaused(true);
      s.setAway(true);
    });
  };
  const onUnpark = (): void => {
    if (!parkedAway) return;
    parkedAway = false;
    last = null; // the time away is not fight time
    mover.restart(); // and the beat before moving on starts afresh
    fx((s) => {
      s.setAway(false);
      s.setPaused(paused || held);
    });
    ro.observe(laneA.root);
    relayout();
    raf = requestAnimationFrame(frame);
  };
  root.addEventListener(PARK_EVENT, onPark);
  root.addEventListener(UNPARK_EVENT, onUnpark);
  // Escape lets go of the card held open in the detail panel.
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || !point.pinned || e.defaultPrevented) return;
    point = letGo(point);
    renderDetail(stateAt(result, t, content));
  };
  root.addEventListener('keydown', onKey);
  // Back from a hidden tab: the time away is not fight time (a frame's step is capped, but it should
  // be none), and the beat before moving on starts afresh rather than finishing the instant the
  // player looks again.
  const onVisible = (): void => {
    if (document.hidden) return;
    last = null;
    mover.restart();
  };
  document.addEventListener('visibilitychange', onVisible);

  return () => {
    mover.dispose();
    document.removeEventListener('visibilitychange', onVisible);
    root.removeEventListener('keydown', onKey);
    root.removeEventListener(PARK_EVENT, onPark);
    root.removeEventListener(UNPARK_EVENT, onUnpark);
    cancelAnimationFrame(raf);
    ro.disconnect();
    fx((s) => s.destroy());
  };
}
