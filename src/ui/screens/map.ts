// The floor map: nodes and connections, the path taken, where the player is, what can be reached
// now, and a strip that describes the selected node with a button to go there.

import { bossOf, floorCount, getNode, rivalNodeCounts, selectableNodes } from '../../run';
import type { App } from '../app';
import { floorArt, nodeIcon } from '../art';
import { h } from '../dom';
import { motion } from '../motion';
import {
  layoutMap,
  mapOrientation,
  mapView,
  nodeLabel,
  nodeTypeWord,
  type MapGeometry,
} from '../mapLayout';
import { rivalNodesNote } from '../rivalView';
import { runBar } from '../runBar';
import { describeNode, mapTitle } from '../runView';

const SVG_NS = 'http://www.w3.org/2000/svg';
const EDGE_ORDER = ['closed', 'ahead', 'taken', 'next'] as const;

export function renderMap(root: HTMLElement, app: App): () => void {
  const run = app.run!;
  root.classList.add('screen--map');
  const content = app.content;
  const boss = bossOf(run, content);
  const selectable = selectableNodes(run);
  const view = mapView(run.map, run.path, selectable);
  let selected: string | null = null;
  let geometry: MapGeometry | null = null;
  /** The map has been drawn in (motion.mapDraw runs once, not on every resize). */
  let drawnIn = false;

  // ----- map ---------------------------------------------------------------------------------
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'map__lines');
  svg.setAttribute('aria-hidden', 'true');
  const groups = Object.fromEntries(
    EDGE_ORDER.map((s) => {
      const g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', `edge edge--${s}`);
      svg.append(g);
      return [s, g];
    }),
  ) as Record<(typeof EDGE_ORDER)[number], SVGGElement>;

  const rowLabels = h('div', { class: 'map__rowlabels', attrs: { 'aria-hidden': 'true' } });
  const bossName = h('div', { class: 'map__bossname', text: boss.name, attrs: { 'aria-hidden': 'true' } });
  const hereLabel = h('div', { class: 'map__here', text: 'You are here', attrs: { 'aria-hidden': 'true' } });
  const current = run.path.length ? run.path[run.path.length - 1]! : null;
  hereLabel.hidden = current === null;

  // Buttons in row order (then lane), so Tab moves through the reachable nodes in order.
  const nodes = [...run.map.nodes].sort((a, b) => a.row - b.row || (a.lane ?? 0) - (b.lane ?? 0));
  const buttons = new Map<string, HTMLButtonElement>();
  for (const node of nodes) {
    const status = view.status[node.id]!;
    const b = h('button', {
      class: `mapnode mapnode--${node.type} is-${status}`,
      attrs: {
        type: 'button',
        'data-node': node.id,
        'aria-label': nodeLabel(node, status, false, boss.name),
        'aria-pressed': status === 'reachable' ? 'false' : null,
        disabled: status !== 'reachable',
      },
      on: { click: () => select(node.id) },
    }, nodeIcon(node.type, 'mapnode__icon'), h('span', { class: 'mapnode__word', text: nodeTypeWord(node.type) }));
    buttons.set(node.id, b);
  }

  const mapEl = h(
    'div',
    {
      class: 'map',
      attrs: { role: 'group', 'aria-label': `Map of floor ${run.floor}: ${run.map.rows} rows, then the boss, ${boss.name}` },
    },
    svg,
    rowLabels,
    ...buttons.values(),
    hereLabel,
    bossName,
  );
  const mapWrap = h('section', { class: 'panel mapwrap' }, floorArt(run.floor, 'mapwrap__backdrop'), mapEl);

  // ----- strip -------------------------------------------------------------------------------
  const infoTitle = h('h2', { class: 'strip__title' });
  const infoText = h('p', { class: 'strip__text' });
  const goBtn = h('button', {
    class: 'btn btn--fight strip__go',
    attrs: { type: 'button' },
    on: { click: () => go() },
  });
  const legend = h(
    'ul',
    { class: 'legend', attrs: { 'aria-label': 'Node types' } },
    ...(['combat', 'elite', 'rival', 'rest', 'event', 'shop', 'boss'] as const).map((t) =>
      h('li', { class: 'legend__item' }, nodeIcon(t, `legend__icon legend__icon--${t}`), t === 'rest' ? 'Rest site' : nodeTypeWord(t)),
    ),
  );
  // How many Rival nodes this floor has (never which rival any of them holds).
  const rivalsNote = rivalNodesNote(rivalNodeCounts(run));
  const strip = h(
    'section',
    { class: 'panel strip', attrs: { 'aria-label': 'Selected stop' } },
    h(
      'div',
      { class: 'strip__key' },
      legend,
      rivalsNote ? h('p', { class: 'strip__rivals' }, nodeIcon('rival', 'legend__icon legend__icon--rival'), rivalsNote) : null,
    ),
    h('div', { class: 'strip__info', attrs: { 'aria-live': 'polite' } }, infoTitle, infoText),
    goBtn,
  );

  root.append(
    app.header(
      mapTitle(run.floor, floorCount(content), boss.name),
      null,
      h('button', { class: 'btn', text: 'Abandon run', attrs: { type: 'button' }, on: { click: () => void app.abandon() } }),
    ),
    app.tip('map') ?? '',
    runBar(app),
    mapWrap,
    strip,
  );

  // ----- behaviour ---------------------------------------------------------------------------
  const renderStrip = (): void => {
    if (selected === null) {
      infoTitle.textContent =
        current === null
          ? floorCount(content) > 1
            ? `Choose your first stop on floor ${run.floor}`
            : 'Choose your first stop'
          : selectable.length === 1
            ? 'One way on'
            : 'Choose your next stop';
      infoText.textContent = `Select a node with a dashed ring (${selectable.length === 1 ? 'one is' : `${selectable.length} are`} reachable now) to see what it is.`;
      goBtn.hidden = true;
      return;
    }
    const info = describeNode(run, getNode(run, selected), content);
    infoTitle.textContent = info.title;
    infoText.textContent = info.text;
    goBtn.textContent = info.go;
    goBtn.hidden = false;
  };

  const select = (id: string): void => {
    if (!selectable.includes(id)) return;
    selected = id;
    for (const [nid, b] of buttons) {
      const status = view.status[nid]!;
      if (status !== 'reachable') continue;
      const on = nid === id;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', nodeLabel(getNode(run, nid), status, on, boss.name));
    }
    renderStrip();
    // The step from where the player is to the node just chosen.
    const g = geometry;
    if (g) motion.mapStep(mapEl, current ? g.centres[current]! : null, g.centres[id]!);
  };

  const go = (): void => {
    if (selected === null) return;
    if (app.act({ type: 'chooseNode', nodeId: selected })) app.go();
  };

  const relayout = (): void => {
    const avail = mapWrap.clientWidth;
    if (avail <= 0) return;
    const g = layoutMap(run.map, mapOrientation(avail), avail);
    if (geometry && geometry.width === g.width && geometry.orientation === g.orientation) return;
    geometry = g;
    mapEl.dataset.orientation = g.orientation;
    mapEl.style.width = `${g.width}px`;
    mapEl.style.height = `${g.height}px`;
    svg.setAttribute('width', String(g.width));
    svg.setAttribute('height', String(g.height));
    svg.setAttribute('viewBox', `0 0 ${g.width} ${g.height}`);
    for (const s of EDGE_ORDER) groups[s].replaceChildren();
    const walked: { line: SVGLineElement; row: number; next: boolean }[] = [];
    for (const e of view.edges) {
      const a = g.centres[e.from]!;
      const b = g.centres[e.to]!;
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', String(a.x));
      line.setAttribute('y1', String(a.y));
      line.setAttribute('x2', String(b.x));
      line.setAttribute('y2', String(b.y));
      groups[e.status].append(line);
      if (e.status === 'taken' || e.status === 'next') {
        // Drawn from its start (motion.mapDraw grows it from here).
        line.style.transformOrigin = `${a.x}px ${a.y}px`;
        walked.push({ line, row: getNode(run, e.from).row, next: e.status === 'next' });
      }
    }
    rowLabels.replaceChildren(
      ...g.rowLabels.map((l) => {
        const active = current !== null && getNode(run, current).row === l.row;
        return h('div', {
          class: `map__rowlabel${active ? ' is-active' : ''}`,
          text: l.text,
          style: { left: `${l.x}px`, top: `${l.y}px` },
        });
      }),
    );
    for (const node of nodes) {
      const c = g.centres[node.id]!;
      const size = node.type === 'boss' ? g.bossSize : g.nodeSize;
      const b = buttons.get(node.id)!;
      b.style.left = `${c.x - size / 2}px`;
      b.style.top = `${c.y - size / 2}px`;
    }
    if (current) {
      const c = g.centres[current]!;
      hereLabel.style.left = `${c.x}px`;
      hereLabel.style.top = `${c.y + g.nodeSize / 2 + 12}px`;
    }
    bossName.style.left = `${g.bossName.x}px`;
    bossName.style.top = `${g.bossName.y}px`;
    if (!drawnIn) {
      drawnIn = true;
      // The path taken, in order, then the way on; the rest of the map fades in; then the current node is marked.
      walked.sort((x, y) => Number(x.next) - Number(y.next) || x.row - y.row);
      motion.mapDraw(
        walked.map((w) => w.line),
        [groups.ahead, groups.closed, rowLabels, bossName, hereLabel],
        current ? buttons.get(current) ?? null : null,
      );
    }
  };

  renderStrip();
  const ro = new ResizeObserver(() => relayout());
  ro.observe(mapWrap);
  relayout();

  // On a tall (bottom-to-top) map, bring the nodes the player can reach into view.
  const raf = requestAnimationFrame(() => {
    if (geometry?.orientation !== 'up') return;
    const target = buttons.get(selectable[0] ?? '') ?? (current ? buttons.get(current) : undefined);
    target?.scrollIntoView({ block: 'center', inline: 'nearest' });
  });

  return () => {
    ro.disconnect();
    cancelAnimationFrame(raf);
  };
}
