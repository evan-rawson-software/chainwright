// Pure: where the floor map's nodes go on screen, and how each node and connection is shown.
// The map itself (nodes, connections, which nodes are selectable) comes from the run module.

import type { MapNode, RunMap } from '../run';

/**
 * across: rows run left to right (row 1 at the left, the boss at the right), lanes top to bottom.
 * up:     rows run bottom to top (row 1 at the bottom, the boss at the top), lanes left to right.
 */
export type MapOrientation = 'across' | 'up';

/** Below this width the map turns to run bottom to top, so a phone never scrolls sideways. */
export const ACROSS_MIN_WIDTH = 760;

export function mapOrientation(availableWidthPx: number): MapOrientation {
  return availableWidthPx >= ACROSS_MIN_WIDTH ? 'across' : 'up';
}

export interface Point {
  x: number;
  y: number;
}

export interface MapGeometry {
  orientation: MapOrientation;
  width: number;
  height: number;
  /** Diameter of an ordinary node and of the boss. */
  nodeSize: number;
  bossSize: number;
  /** Centre of every node, by id. */
  centres: Record<string, Point>;
  /** Row labels ("1".."9", "Boss"): where to centre each. */
  rowLabels: { text: string; row: number; x: number; y: number }[];
  /** Where to centre the boss's name. */
  bossName: Point;
}

export const NODE_SIZE = 56;
export const BOSS_SIZE = 88;
/** Width of the boss's name label. */
export const BOSS_NAME_WIDTH = 140;

// across
const ACROSS_HEIGHT = 450;
const ACROSS_PAD_LEFT = 70;
/** Wider on the right, so the boss's name (centred under it) stays inside. */
const ACROSS_PAD_RIGHT = 84;
const ACROSS_LANE_TOP = 70;
const ACROSS_LANE_BOTTOM = 400;
const ACROSS_LABEL_Y = 18;
// up
const UP_PAD_X = 58;
const UP_MIN_LANE_STEP = 66;
const UP_LABEL_X = 10;
const UP_BOSS_NAME_Y = 16;
const UP_BOSS_Y = 82;
const UP_BOSS_TO_TOP_ROW = 118;
const UP_ROW_STEP = 84;
const UP_PAD_BOTTOM = 52;
/** The narrowest map drawn; below it the map panel scrolls rather than overlapping nodes. */
export const MIN_MAP_WIDTH = 300;

const round = (n: number): number => Math.round(n * 10) / 10;

/**
 * Node centres for a map in the given orientation. `availableWidth` is the inner width of the map's
 * container; the result is never wider than that (down to MIN_MAP_WIDTH).
 */
export function layoutMap(map: RunMap, orientation: MapOrientation, availableWidth: number): MapGeometry {
  const width = Math.max(MIN_MAP_WIDTH, Math.floor(availableWidth));
  const lanes = Math.max(1, map.lanes);
  const rows = map.rows;
  const centres: Record<string, Point> = {};
  const rowLabels: MapGeometry['rowLabels'] = [];
  const boss = map.nodes.find((n) => n.id === map.bossNodeId);

  if (orientation === 'across') {
    // rows + 1 columns (the boss is the last), evenly spaced.
    const step = (width - ACROSS_PAD_LEFT - ACROSS_PAD_RIGHT) / rows;
    const colX = (row: number): number => round(ACROSS_PAD_LEFT + (row - 1) * step);
    const laneY = (lane: number): number =>
      round(lanes === 1 ? (ACROSS_LANE_TOP + ACROSS_LANE_BOTTOM) / 2 : ACROSS_LANE_TOP + (lane * (ACROSS_LANE_BOTTOM - ACROSS_LANE_TOP)) / (lanes - 1));
    for (const n of map.nodes) {
      centres[n.id] = n.lane === null ? { x: colX(rows + 1), y: round((ACROSS_LANE_TOP + ACROSS_LANE_BOTTOM) / 2) } : { x: colX(n.row), y: laneY(n.lane) };
    }
    for (let r = 1; r <= rows + 1; r++) rowLabels.push({ text: r <= rows ? String(r) : 'Boss', row: r, x: colX(r), y: ACROSS_LABEL_Y });
    const b = boss ? centres[boss.id]! : { x: colX(rows + 1), y: ACROSS_HEIGHT / 2 };
    return {
      orientation,
      width,
      height: ACROSS_HEIGHT,
      nodeSize: NODE_SIZE,
      bossSize: BOSS_SIZE,
      centres,
      rowLabels,
      bossName: { x: b.x, y: round(b.y + BOSS_SIZE / 2 + 16) },
    };
  }

  // up
  // Side margin: room for the row labels, shrinking on very narrow maps so lanes stay apart.
  const padX = Math.min(UP_PAD_X, (width - (lanes - 1) * UP_MIN_LANE_STEP) / 2);
  const laneX = (lane: number): number =>
    round(lanes === 1 ? width / 2 : padX + (lane * (width - 2 * padX)) / (lanes - 1));
  const rowY = (row: number): number => UP_BOSS_Y + UP_BOSS_TO_TOP_ROW + (rows - row) * UP_ROW_STEP;
  for (const n of map.nodes) {
    centres[n.id] = n.lane === null ? { x: round(width / 2), y: UP_BOSS_Y } : { x: laneX(n.lane), y: rowY(n.row) };
  }
  for (let r = 1; r <= rows; r++) rowLabels.push({ text: String(r), row: r, x: UP_LABEL_X, y: rowY(r) });
  return {
    orientation,
    width,
    height: rowY(1) + NODE_SIZE / 2 + UP_PAD_BOTTOM,
    nodeSize: NODE_SIZE,
    bossSize: BOSS_SIZE,
    centres,
    rowLabels,
    bossName: { x: round(width / 2), y: UP_BOSS_NAME_Y },
  };
}

// ---------------------------------------------------------------------------------------------
// Display state
// ---------------------------------------------------------------------------------------------

/**
 * visited:   on the path taken, behind the player
 * current:   where the player is
 * reachable: can be chosen now
 * ahead:     can still be reached later
 * closed:    can no longer be reached (dimmed)
 */
export type NodeStatus = 'visited' | 'current' | 'reachable' | 'ahead' | 'closed';
/** taken: part of the path; next: from the current node to a reachable one; ahead / closed as for nodes. */
export type EdgeStatus = 'taken' | 'next' | 'ahead' | 'closed';

export interface MapEdge {
  from: string;
  to: string;
  status: EdgeStatus;
}

export interface MapView {
  status: Record<string, NodeStatus>;
  edges: MapEdge[];
}

/**
 * How every node and connection is shown, given the path taken and the nodes selectable now (both
 * from the run). "Ahead" is everything still connected onward from the reachable nodes.
 */
export function mapView(map: RunMap, path: readonly string[], selectable: readonly string[]): MapView {
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const current = path.length ? path[path.length - 1]! : null;
  const onPath = new Set(path);
  const reach = new Set(selectable);
  const ahead = new Set<string>();
  const stack = [...selectable];
  while (stack.length) {
    const id = stack.pop()!;
    for (const nx of byId.get(id)?.next ?? []) {
      if (!ahead.has(nx) && !reach.has(nx)) {
        ahead.add(nx);
        stack.push(nx);
      }
    }
  }
  const status: Record<string, NodeStatus> = {};
  for (const n of map.nodes) {
    status[n.id] =
      n.id === current ? 'current' : onPath.has(n.id) ? 'visited' : reach.has(n.id) ? 'reachable' : ahead.has(n.id) ? 'ahead' : 'closed';
  }
  const taken = new Set<string>();
  for (let i = 1; i < path.length; i++) taken.add(`${path[i - 1]}>${path[i]}`);
  const live = (id: string): boolean => reach.has(id) || ahead.has(id);
  const edges: MapEdge[] = [];
  for (const n of map.nodes) {
    for (const to of n.next) {
      const st: EdgeStatus = taken.has(`${n.id}>${to}`)
        ? 'taken'
        : n.id === current && reach.has(to)
          ? 'next'
          : live(n.id) && live(to)
            ? 'ahead'
            : 'closed';
      edges.push({ from: n.id, to, status: st });
    }
  }
  return { status, edges };
}

/** The word on a node's button. */
export function nodeTypeWord(type: MapNode['type']): string {
  switch (type) {
    case 'combat':
      return 'Fight';
    case 'elite':
      return 'Elite';
    case 'rival':
      return 'Rival';
    case 'rest':
      return 'Rest';
    case 'event':
      return 'Event';
    case 'shop':
      return 'Shop';
    case 'boss':
      return 'Boss';
  }
}

/** The node's type in a sentence ("rest site"). */
export function nodeTypeName(type: MapNode['type']): string {
  switch (type) {
    case 'combat':
      return 'fight';
    case 'elite':
      return 'elite fight';
    case 'rival':
      return 'rival fight';
    case 'rest':
      return 'rest site';
    case 'event':
      return 'event';
    case 'shop':
      return 'shop';
    case 'boss':
      return 'boss';
  }
}

/** Accessible name of a node button, e.g. "Row 5, rest site, reachable now, selected". */
export function nodeLabel(node: MapNode, status: NodeStatus, selected: boolean, bossName: string): string {
  const what = node.type === 'boss' ? `Boss: ${bossName}` : `Row ${node.row}, ${nodeTypeName(node.type)}`;
  const past = node.type === 'rest' || node.type === 'event' || node.type === 'shop' ? 'visited' : 'won';
  const tail: Record<NodeStatus, string> = {
    visited: `, ${past}`,
    current: `, ${past}. You are here`,
    reachable: ', reachable now',
    ahead: '',
    closed: ', out of reach',
  };
  return `${what}${tail[status]}${selected ? ', selected' : ''}`;
}
