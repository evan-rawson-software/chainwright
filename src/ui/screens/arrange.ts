// Arrange deck: reorder by dragging or with move buttons, with the first-pass forecast. In a run
// (renderArrange) every move is saved to the run with reorderDeck, and Back returns to the screen for
// the run's phase. renderDeck is the screen itself, given a deck through a small interface
// (DeckSource), so Training (DESIGN.md 9.1) can set its tasks on it.

import { playerExtras } from '../../run';
import { forecastPass, type Content, type DeckEntry, type ForecastExtras, type PassForecast } from '../../sim';
import type { App } from '../app';
import { cardDetail, reloadSegment, tile, type Tile } from '../cards';
import { cardView, type CardView } from '../cardView';
import { extrasSummary, type ExtrasSummary } from '../runView';
import { h, PARK_EVENT, prefersReducedMotion } from '../dom';
import { energyAmount, formatEnergy } from '../format';
import { curveDescription, forecastHealthWords, forecastNotes, forecastSummary, readsHealth, tileAriaLabel, type SlotNote } from '../forecastView';
import { curvePoints, dropIndex, energyY, layoutRow, moveItem, pxPerMsWithMinimum, type RowLayout } from '../layout';

interface Item {
  key: number;
  card: CardView;
  tile: Tile;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const CURVE_H = 110;
/** The shortest card is never drawn narrower than this; the row scrolls instead. */
const MIN_CARD_PX = 30;
const DRAG_THRESHOLD = 6;

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

export function renderArrange(root: HTMLElement, app: App): () => void {
  const run = app.run!;
  const backLabels: Partial<Record<string, string>> = {
    encounter: 'Back to the fight',
    map: 'Back to the map',
    event: 'Back to the event',
    shop: 'Back to the shop',
    rest: 'Back to the rest site',
    reward: 'Back to the reward',
    floorCleared: 'Back',
  };
  return renderDeck(root, app, {
    title: 'Your deck',
    deck: run.deck,
    // The forecast works Bloodied and missing health out at the run's current health (it says so).
    extras: { ...playerExtras(run, app.content), health: Math.max(1, run.health), maxHealth: run.maxHealth },
    reloadMs: run.reloadMs,
    summaryExtras: extrasSummary(run, app.content),
    action: h('button', {
      class: 'btn btn--primary',
      text: backLabels[run.phase] ?? 'Back',
      attrs: { type: 'button' },
      on: { click: () => app.go() },
    }),
    lede: 'Cards play left to right, then the deck reloads and starts again. Drag a card to move it, or select it and use the move buttons. With a card focused, Alt + arrow keys move it too, and Alt + Home or End moves it to either end. The new order is saved as you go and used in your next fight.',
    /**
     * Save the order shown to the run. False (and the run's own order shown again) if it refused; when
     * the run was reloaded from another tab instead, the app already shows its screen.
     */
    save: (deck) => {
      const before = app.run;
      if (app.act({ type: 'reorderDeck', deck })) return true;
      if (app.run === before) app.showDeck();
      return false;
    },
    // DESIGN.md 9.2: the deck screen's tip.
    pre: [app.tip('arrange') ?? null],
  });
}

/** A deck to arrange, from a run or from elsewhere (a Training task). */
export interface DeckSource {
  /** The top bar's title. */
  title: string;
  /** The deck in its current order. */
  deck: readonly DeckEntry[];
  /**
   * The player's bonus and reload, for the forecast, and their current health when known (Bloodied
   * and missing health are worked out at it; without it, at full health).
   */
  extras: ForecastExtras;
  reloadMs: number;
  /** The forecast summary's lines about the player's reload and bonus (null: not shown). */
  summaryExtras: ExtrasSummary;
  /** The top bar's button (Back to the map, or Training's Start the fight). */
  action: HTMLElement;
  /** The line under the top bar. */
  lede: string;
  /** Keep a new order. False when it was refused: the source then shows what is true instead. */
  save(deck: DeckEntry[]): boolean;
  /** Called with the forecast of every order shown, the first one included. */
  onChange?(forecast: PassForecast, deck: readonly DeckEntry[]): void;
  /** Shown under the top bar (a tip, Training's bar and task). Nulls are skipped. */
  pre?: readonly (Node | null)[];
}

/** The arrange screen for any deck. Returns its cleanup. */
export function renderDeck(root: HTMLElement, app: { content: Content; header: App['header'] }, src: DeckSource): () => void {
  const content = app.content;
  root.classList.add('screen--arrange');
  const extras = src.extras;
  const reloadMs = src.reloadMs;

  let items: Item[] = src.deck.map((entry, key) => {
    const card = cardView(entry, content);
    return { key, card, tile: tile(card, { tall: true }) };
  });
  let selected: number | null = null;
  /** Ends the drag in progress without moving the card (null: no drag). */
  let cancelDrag: (() => void) | null = null;
  let forecast: PassForecast;
  let notes: SlotNote[] = [];
  let layout: RowLayout = { cards: [], reload: { left: 0, width: 0 }, width: 0 };
  let pxPerMs = 0.1;

  // ----- structure -----------------------------------------------------------------------------
  const runExtras = src.summaryExtras;
  const back = src.action;
  /** Keep the order shown. False when the source refused it (it then shows what is true). */
  const commitOrder = (): boolean => src.save(items.map((i): DeckEntry => i.card.entry));
  const live = h('p', { class: 'visually-hidden', attrs: { 'aria-live': 'polite' } });
  const row = h('div', { class: 'deckrow deckrow--tall', attrs: { role: 'group', 'aria-label': 'Deck in play order' } });
  const reloadEl = reloadSegment(reloadMs, true);
  row.append(reloadEl);
  const curveSvg = svg('svg', { class: 'curve', height: CURVE_H, role: 'img' });
  const track = h(
    'div',
    { class: 'track' },
    h('div', { class: 'track__row' }, row),
    h('div', { class: 'track__curve' }, h('h2', { class: 'eyebrow', text: 'Energy on the first pass' }), curveSvg),
  );
  const scroller = h('div', { class: 'scroller' }, track);
  const rowHint = h('p', { class: 'muted small arrange__count' });

  const selectedBody = h('div', { class: 'selected__body' });
  const noteBox = h('div', { class: 'notebox' });
  const pos = h('span', { class: 'muted small' });
  const left = h('button', { class: 'btn', text: 'Move left', attrs: { type: 'button' }, on: { click: () => moveSelected(-1) } });
  const right = h('button', { class: 'btn', text: 'Move right', attrs: { type: 'button' }, on: { click: () => moveSelected(1) } });
  // With a long deck, a card can go straight to either end.
  const first = h('button', { class: 'btn', text: 'Move to start', attrs: { type: 'button' }, on: { click: () => moveSelectedTo('start') } });
  const last = h('button', { class: 'btn', text: 'Move to end', attrs: { type: 'button' }, on: { click: () => moveSelectedTo('end') } });
  const selectedPanel = h(
    'section',
    { class: 'panel selected', attrs: { 'aria-label': 'Selected card' } },
    h('div', { class: 'selected__main' }, h('h2', { class: 'eyebrow', text: 'Selected card' }), selectedBody, h('div', { class: 'selected__moves' }, left, right, first, last, pos)),
    noteBox,
  );
  const summary = h('dl', { class: 'summary' });
  const issues = h('ul', { class: 'issues' });
  const forecastPanel = h(
    'section',
    { class: 'panel forecast', attrs: { 'aria-label': 'First pass forecast' } },
    h('h2', { class: 'eyebrow', text: 'First pass forecast' }),
    summary,
    issues,
    h('p', { class: 'muted small forecast__foot', text: "The forecast covers your own cards only. You never see the enemy's deck before a fight." }),
    readsHealth(src.deck, content)
      ? h('p', { class: 'muted small forecast__foot', text: `It works out Bloodied and the health you are missing from ${forecastHealthWords(extras)}, with what your own cards lose or heal on the pass. In a fight they change as you are hurt or healed.` })
      : '',
  );

  root.append(
    app.header(src.title, null, back),
    ...(src.pre ?? []).filter((n): n is Node => n !== null),
    h('p', { class: 'lede' }, src.lede),
    rowHint,
    scroller,
    h('div', { class: 'arrange__panels' }, selectedPanel, forecastPanel),
    live,
  );

  // ----- updates ---------------------------------------------------------------------------------
  const index = (key: number): number => items.findIndex((i) => i.key === key);

  const relayout = (): void => {
    const avail = scroller.clientWidth || 320;
    const shortest = Math.min(...items.map((i) => i.card.durationMs));
    pxPerMs = pxPerMsWithMinimum(avail, forecast.passLengthMs, shortest, MIN_CARD_PX);
    layout = layoutRow(
      items.map((i) => i.card.durationMs),
      reloadMs,
      pxPerMs,
    );
    track.style.width = `${layout.width}px`;
    row.style.width = `${layout.width}px`;
    row.style.setProperty('--sec', `${1000 * pxPerMs}px`);
    items.forEach((it, i) => {
      const w = layout.cards[i]!.width;
      it.tile.setWidth(layout.cards[i]!.left, w);
      it.tile.setFlag(notes[i]?.fizzle ? (w >= 150 ? 'WILL FIZZLE' : 'FIZZLES') : '');
    });
    reloadEl.style.left = `${layout.reload.left}px`;
    reloadEl.style.width = `${layout.reload.width}px`;
    const n = items.length;
    rowHint.textContent = `${n} card${n === 1 ? '' : 's'} in play order${layout.width > avail + 1 ? '. The row scrolls sideways to show them all.' : '.'}`;
    drawCurve();
  };

  const recompute = (): void => {
    forecast = forecastPass(
      items.map((i) => i.card.entry),
      extras,
      content,
    );
    notes = forecastNotes(
      items.map((i) => i.card),
      forecast,
      content,
      extras,
    );
    // Put tiles in DOM order = play order, so Tab follows the row.
    for (const it of items) row.insertBefore(it.tile.el, reloadEl);
    items.forEach((it, i) => {
      const n = notes[i]!;
      const t = it.tile;
      t.el.classList.toggle('is-fizzle', !!n.fizzle);
      t.el.classList.toggle('is-selected', it.key === selected);
      t.el.setAttribute('aria-pressed', String(it.key === selected));
      if (n.defeated) t.setMarker('Defeated before it', 'off');
      else if (n.fizzle) t.setMarker(`Has ${formatEnergy(n.fizzle.hadUnits)}, needs ${energyAmount(n.fizzle.needUnits)}`, 'off');
      else if (n.condition) t.setMarker(n.condition.label, n.condition.met ? 'on' : 'off');
      else if (n.echo) t.setMarker(n.value && !n.value.ok ? n.value.marker : n.echo, n.why ? 'off' : 'on');
      else if (n.value) t.setMarker(n.value.marker, n.value.ok ? 'on' : 'off');
      else t.setMarker('');
      t.el.setAttribute('aria-label', tileAriaLabel(i, items.length, it.card, n, it.card.marks.label));
    });
    relayout();
    renderSelected();
    renderSummary();
    src.onChange?.(forecast, items.map((i) => i.card.entry));
  };

  const drawCurve = (): void => {
    const w = layout.width;
    curveSvg.setAttribute('width', String(w));
    curveSvg.setAttribute('viewBox', `0 0 ${w} ${CURVE_H}`);
    curveSvg.setAttribute('aria-label', curveDescription(items.map((i) => i.card), forecast));
    const maxUnits = Math.max(1000, ...forecast.energyCurve.map((p) => p.energy)) * 1.3;
    const kids: SVGElement[] = [];
    const base = energyY(0, CURVE_H, maxUnits);
    kids.push(svg('line', { x1: 0, y1: base, x2: w, y2: base, class: 'curve__base' }));
    for (const c of layout.cards.slice(1)) kids.push(svg('line', { x1: c.left, y1: 0, x2: c.left, y2: base, class: 'curve__grid' }));
    kids.push(svg('line', { x1: layout.reload.left, y1: 0, x2: layout.reload.left, y2: base, class: 'curve__grid' }));
    kids.push(svg('polyline', { points: curvePoints(forecast.energyCurve, pxPerMs, CURVE_H, maxUnits), class: 'curve__line' }));
    const label = (x: number, y: number, text: string, cls: string, anchor: 'start' | 'end' = 'start'): void => {
      const t = svg('text', { x, y, class: cls, 'text-anchor': anchor });
      t.textContent = text;
      kids.push(t);
    };
    const start = forecast.energyCurve[0]!;
    label(6, Math.max(14, energyY(start.energy, CURVE_H, maxUnits) - 8), formatEnergy(start.energy), 'curve__label');
    let labelled = false;
    forecast.cards.forEach((fc, i) => {
      if (!fc.fizzles) return;
      const x = fc.startMs * pxPerMs;
      const y = energyY(fc.energyAvailable, CURVE_H, maxUnits);
      kids.push(svg('circle', { cx: x, cy: y, r: 5, class: 'curve__fizzle' }));
      if (!labelled) {
        labelled = true;
        const n = notes[i]!;
        const text = `${formatEnergy(fc.energyAvailable)} energy here, ${items[i]!.card.name} needs ${formatEnergy(n.fizzle!.needUnits)}`;
        const nearEnd = x > w * 0.55;
        label(nearEnd ? x - 10 : x + 10, Math.max(14, y - 12), text, 'curve__label curve__label--bad', nearEnd ? 'end' : 'start');
      }
    });
    const endY = energyY(forecast.energyAtNextPass, CURVE_H, maxUnits);
    label(w - 6, Math.max(14, endY - 10), `${formatEnergy(forecast.energyAtNextPass)} banked when the deck restarts`, 'curve__label', 'end');
    curveSvg.replaceChildren(...kids);
  };

  const renderSelected = (): void => {
    const i = selected === null ? -1 : index(selected);
    if (i < 0) {
      selectedBody.replaceChildren(h('p', { class: 'muted', text: 'Select a card in the row to read it and move it.' }));
      noteBox.hidden = true;
      left.disabled = true;
      right.disabled = true;
      first.disabled = true;
      last.disabled = true;
      pos.textContent = '';
      return;
    }
    const it = items[i]!;
    const n = notes[i]!;
    selectedBody.replaceChildren(cardDetail(it.card));
    left.disabled = i === 0;
    right.disabled = i === items.length - 1;
    first.disabled = i === 0;
    last.disabled = i === items.length - 1;
    left.setAttribute('aria-label', `Move ${it.card.name} left`);
    right.setAttribute('aria-label', `Move ${it.card.name} right`);
    first.setAttribute('aria-label', `Move ${it.card.name} to the start`);
    last.setAttribute('aria-label', `Move ${it.card.name} to the end`);
    pos.textContent = `Position ${i + 1} of ${items.length}`;
    if (n.why) {
      noteBox.hidden = false;
      noteBox.className = 'notebox notebox--bad';
      const title = n.defeated
        ? 'You would be defeated before this card'
        : n.fizzle
        ? 'Will fizzle on the first pass'
        : n.condition && !n.condition.met
          ? `${n.condition.label} on the first pass`
          : n.value && !n.value.ok
            ? n.value.label
            : n.echo
              ? (n.echo === 'Echoes nothing' ? 'Nothing to repeat on the first pass' : n.echo)
              : 'On the first pass';
      noteBox.replaceChildren(h('h3', { class: 'notebox__title', text: title }), h('p', { text: n.why }));
    } else if (n.condition?.met || (n.echo && !n.why) || n.value?.ok) {
      noteBox.hidden = false;
      noteBox.className = 'notebox notebox--good';
      const [title, text] = n.condition?.met
        ? [`${n.condition.label} on the first pass`, 'Its conditional line will trigger.']
        : n.echo
          ? [n.echo, 'It will repeat that card’s effect.']
          : [n.value!.label, n.value!.detail];
      noteBox.replaceChildren(
        h('h3', { class: 'notebox__title', text: title }),
        h('p', { text }),
        // A met condition, or an Echo, can sit on a card that also reads its place in the deck (DESIGN.md 3.4).
        ...((n.condition?.met || n.echo) && n.value?.ok ? [h('p', { text: n.value.detail })] : []),
      );
    } else {
      noteBox.hidden = true;
    }
  };

  const renderSummary = (): void => {
    const cards = items.map((i) => i.card);
    const s = forecastSummary(cards, forecast);
    const row = (k: string, v: string, bad = false): HTMLElement[] => [
      h('dt', { text: k }),
      h('dd', { text: v, class: bad ? 'bad' : '' }),
    ];
    summary.replaceChildren(
      ...row('Pass length', s.passLabel),
      ...row('Cards that fizzle', `${s.fizzles} of ${s.cards}`, s.fizzles > 0),
      ...row('Conditions met', s.conditionsTotal ? `${s.conditionsMet} of ${s.conditionsTotal}` : 'None in deck'),
      ...row('Energy when pass 2 starts', formatEnergy(s.energyAtNextPass)),
      ...(runExtras.reload ? row('Your reload', runExtras.reload) : []),
      ...(runExtras.bonus ? row('Every fight starts with', runExtras.bonus) : []),
    );
    issues.replaceChildren(
      ...notes
        .map((n, i) => (n.why ? h('li', null, h('strong', { text: `${cards[i]!.name}: ` }), n.why) : null))
        .filter((x): x is HTMLLIElement => x !== null),
    );
  };

  const select = (key: number | null, focus = false): void => {
    selected = key;
    for (const it of items) {
      it.tile.el.classList.toggle('is-selected', it.key === key);
      it.tile.el.setAttribute('aria-pressed', String(it.key === key));
    }
    renderSelected();
    if (focus && key !== null) {
      const it = items[index(key)]!;
      it.tile.el.focus();
      scrollIntoView(it.tile.el);
    }
  };

  const moveTo = (key: number, to: number, focusTile: boolean): void => {
    const from = index(key);
    if (from < 0 || to === from || to < 0 || to >= items.length) return;
    items = moveItem(items, from, to);
    selected = key;
    if (!commitOrder()) return;
    recompute();
    const it = items[to]!;
    live.textContent = `${it.card.name} moved to position ${to + 1} of ${items.length}.`;
    if (focusTile) it.tile.el.focus();
    scrollIntoView(it.tile.el);
  };

  const moveSelected = (dir: -1 | 1): void => {
    if (selected === null) return;
    moveTo(selected, index(selected) + dir, false);
  };
  const moveSelectedTo = (end: 'start' | 'end'): void => {
    if (selected === null) return;
    moveTo(selected, end === 'start' ? 0 : items.length - 1, false);
  };

  const scrollIntoView = (el: HTMLElement): void => {
    const l = el.offsetLeft;
    const r = l + el.offsetWidth;
    if (l < scroller.scrollLeft) scroller.scrollLeft = l - 8;
    else if (r > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = r - scroller.clientWidth + 8;
  };

  // ----- input: click, keyboard, drag ------------------------------------------------------------
  let suppressClick = false;
  for (const it of items) wireTile(it);

  function wireTile(it: Item): void {
    const el = it.tile.el;
    el.addEventListener('click', () => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      select(it.key);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        const to = e.key === 'Home' ? 0 : items.length - 1;
        if (e.altKey || e.shiftKey) moveTo(it.key, to, true);
        else select(items[to]!.key, true);
        return;
      }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const i = index(it.key);
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      if (e.altKey || e.shiftKey) moveTo(it.key, i + dir, true);
      else {
        const next = items[i + dir];
        if (next) select(next.key, true);
      }
    });
    el.addEventListener('pointerdown', (e) => startDrag(e, it));
  }

  const reduced = prefersReducedMotion();
  function startDrag(e: PointerEvent, it: Item): void {
    if (e.button !== 0) return;
    const el = it.tile.el;
    const from = index(it.key);
    const startX = e.clientX;
    const origin = layout.cards[from]!;
    const centers = layout.cards.map((c) => c.left + c.width / 2);
    let dragging = false;
    let target = from;
    const pointerId = e.pointerId;

    const preview = (to: number): void => {
      const order = moveItem(items, from, to);
      const lay = layoutRow(
        order.map((i) => i.card.durationMs),
        reloadMs,
        pxPerMs,
      );
      order.forEach((o, i) => {
        if (o !== it) o.tile.el.style.left = `${lay.cards[i]!.left}px`;
      });
    };

    const onMove = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      if (!dragging) {
        if (Math.abs(dx) < DRAG_THRESHOLD) return;
        dragging = true;
        try {
          el.setPointerCapture(pointerId);
        } catch {
          /* pointer already gone */
        }
        row.classList.add('is-dragging');
        el.classList.add('is-dragged');
        select(it.key);
      }
      const x = Math.max(-origin.width / 2, Math.min(layout.reload.left - origin.width / 2, origin.left + dx));
      el.style.left = `${x}px`;
      const to = dropIndex(centers, from, x + origin.width / 2);
      if (to !== target) {
        target = to;
        preview(to);
      }
      // Scroll the row when dragging near its edges.
      const box = scroller.getBoundingClientRect();
      if (ev.clientX > box.right - 24) scroller.scrollLeft += 10;
      else if (ev.clientX < box.left + 24) scroller.scrollLeft -= 10;
    };

    const finish = (ev: PointerEvent | null, commit: boolean): void => {
      if (ev && ev.pointerId !== pointerId) return;
      cancelDrag = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (!dragging) return;
      suppressClick = true;
      // A click may not follow (e.g. touch, or the pointer ended elsewhere); clear the flag soon.
      setTimeout(() => (suppressClick = false), 0);
      row.classList.remove('is-dragging');
      el.classList.remove('is-dragged');
      if (commit && target !== from) moveTo(it.key, target, true);
      else relayout();
    };
    const onUp = (ev: PointerEvent): void => finish(ev, true);
    const onCancel = (ev: PointerEvent): void => finish(ev, false);
    cancelDrag = () => finish(null, false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }
  if (reduced) row.classList.add('no-anim');

  // ----- go --------------------------------------------------------------------------------------
  recompute();
  const ro = new ResizeObserver(() => relayout());
  ro.observe(scroller);
  // Set aside while a learning screen shows (app.ts): a drag in progress is dropped where it started.
  const onPark = (): void => cancelDrag?.();
  root.addEventListener(PARK_EVENT, onPark);
  return () => {
    cancelDrag?.();
    root.removeEventListener(PARK_EVENT, onPark);
    ro.disconnect();
  };
}
