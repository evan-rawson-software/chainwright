// Seeded map generation for one floor (DESIGN.md 5.1 "Map" for the shape, 5.2 "Map" and 6.1
// "Rival nodes" for the types).
//
// Shape: rows of 2..4 nodes in up to 4 lanes. Between two rows the connections form a monotone
// "staircase": walking both rows left to right, each step connects the current pair and then
// advances one row's node or both. That covers every node of both rows (so every node is
// reachable and leads on) and two connections can never cross. Connections only join nodes whose
// lanes differ by at most 1, so a node has 1 to 3 connections onward.

import { createRng, defaultContent, nextInt, pickWeighted, shuffled, type Content, type Rng } from '../sim';
import { FLOOR_STREAM_STEP, RUN_STREAM } from './streams';
import type { MapNode, NodeType, RunMap } from './types';

export const BOSS_NODE_ID = 'boss';

export const nodeId = (row: number, lane: number): string => `r${row}l${lane}`;

/** At most this many attempts; each fails only if the type minimums are not met. */
const MAX_ATTEMPTS = 5000;
/** Tries to find a next row compatible with the previous one before copying its lanes. */
const ROW_TRIES = 30;

function randomLaneSet(rng: Rng, content: Content): number[] {
  const r = content.rules.run;
  const size = r.minNodesPerRow + nextInt(rng, r.maxNodesPerRow - r.minNodesPerRow + 1);
  const lanes = Array.from({ length: r.lanes }, (_, i) => i);
  return shuffled(rng, lanes)
    .slice(0, size)
    .sort((x, y) => x - y);
}

/**
 * feasible[i][j]: a staircase from pair (i, j) to the last pair exists using only pairs whose
 * lanes differ by at most 1.
 */
function feasibility(a: number[], b: number[]): boolean[][] {
  const n = a.length;
  const m = b.length;
  const ok = (i: number, j: number): boolean => Math.abs(a[i]! - b[j]!) <= 1;
  const f: boolean[][] = Array.from({ length: n }, () => Array<boolean>(m).fill(false));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (!ok(i, j)) continue;
      if (i === n - 1 && j === m - 1) f[i]![j] = true;
      else f[i]![j] = (f[i + 1]?.[j] ?? false) || (f[i]![j + 1] ?? false) || (f[i + 1]?.[j + 1] ?? false);
    }
  }
  return f;
}

/** Connections (pairs of indices) between two rows, chosen at random among valid staircases. */
function staircase(rng: Rng, a: number[], b: number[]): [number, number][] {
  const f = feasibility(a, b);
  const n = a.length;
  const m = b.length;
  let i = 0;
  let j = 0;
  const out: [number, number][] = [[0, 0]];
  while (i < n - 1 || j < m - 1) {
    const moves: [number, number][] = [];
    if (f[i + 1]?.[j]) moves.push([i + 1, j]);
    if (f[i]![j + 1]) moves.push([i, j + 1]);
    if (f[i + 1]?.[j + 1]) moves.push([i + 1, j + 1]);
    const [ni, nj] = moves[nextInt(rng, moves.length)]!;
    i = ni;
    j = nj;
    out.push([i, j]);
  }
  return out;
}

function inRange(row: number, range: { from: number; to: number }): boolean {
  return row >= range.from && row <= range.to;
}

/** The types drawn by weight, with the rows each may appear in and whether two may be connected. */
const WEIGHTED: { type: Exclude<NodeType, 'boss'>; rows: (r: Content['rules']['run']) => { from: number; to: number } | null; apart: boolean }[] = [
  { type: 'combat', rows: () => null, apart: false },
  { type: 'event', rows: (r) => r.eventRows, apart: false },
  { type: 'elite', rows: (r) => r.eliteRows, apart: true },
  { type: 'rest', rows: (r) => r.restRows, apart: true },
  { type: 'shop', rows: (r) => r.shopRows, apart: true },
  { type: 'rival', rows: (r) => r.rivals.rows, apart: true },
];

function tryGenerate(rng: Rng, floor: number, content: Content): RunMap | null {
  const r = content.rules.run;
  const rows = r.rows;

  // Lanes per row; each row must be joinable to the one before it.
  const laneRows: number[][] = [randomLaneSet(rng, content)];
  for (let row = 2; row <= rows; row++) {
    const prev = laneRows[laneRows.length - 1]!;
    let chosen: number[] | null = null;
    for (let t = 0; t < ROW_TRIES && !chosen; t++) {
      const cand = randomLaneSet(rng, content);
      if (feasibility(prev, cand)[0]![0]) chosen = cand;
    }
    laneRows.push(chosen ?? [...prev]);
  }

  // Nodes and connections.
  const grid: MapNode[][] = laneRows.map((lanes, i) =>
    lanes.map((lane) => ({ id: nodeId(i + 1, lane), floor, row: i + 1, lane, type: 'combat' as NodeType, next: [] as string[] })),
  );
  const parents = new Map<string, MapNode[]>();
  for (let i = 0; i < rows - 1; i++) {
    const lower = grid[i]!;
    const upper = grid[i + 1]!;
    for (const [x, y] of staircase(rng, laneRows[i]!, laneRows[i + 1]!)) {
      const from = lower[x]!;
      const to = upper[y]!;
      from.next.push(to.id);
      parents.set(to.id, [...(parents.get(to.id) ?? []), from]);
    }
  }
  for (const n of grid[rows - 1]!) n.next.push(BOSS_NODE_ID);

  // Types. Row 1 combat, last row rest sites; others weighted, subject to the placement rules.
  // Rows are typed bottom-up, so checking parents is enough to keep elites, rest sites, shops and
  // Rival nodes apart.
  const count = { combat: 0, event: 0, elite: 0, rest: 0, shop: 0, rival: 0 };
  for (let row = 2; row <= rows; row++) {
    for (const node of grid[row - 1]!) {
      if (row === rows) {
        node.type = 'rest';
        continue;
      }
      const ps = parents.get(node.id) ?? [];
      const options: NodeType[] = [];
      const weights: number[] = [];
      for (const w of WEIGHTED) {
        const weight = r.nodeWeights[w.type];
        const range = w.rows(r);
        if (weight <= 0 || (range && !inRange(row, range)) || (w.apart && ps.some((p) => p.type === w.type))) continue;
        options.push(w.type);
        weights.push(weight);
      }
      const type = options[pickWeighted(rng, weights)]! as Exclude<NodeType, 'boss'>;
      node.type = type;
      count[type]++;
    }
  }
  if (
    count.elite < r.minElites ||
    count.rest < r.minRests ||
    count.event < r.minEvents ||
    count.shop < r.minShops ||
    count.rival < r.rivals.minPerFloor
  ) {
    return null;
  }

  const boss: MapNode = { id: BOSS_NODE_ID, floor, row: rows + 1, lane: null, type: 'boss', next: [] };
  return { floor, rows, lanes: r.lanes, nodes: [...grid.flat(), boss], bossNodeId: BOSS_NODE_ID };
}

/**
 * A floor's map for a seed: a pure function of the seed, the floor (default 1) and rules.run (its
 * own seeded stream per floor, so nothing else in the run shifts it). Throws only if the rules make
 * a valid map impossible.
 */
export function generateMap(seed: number, content: Content = defaultContent, floor = 1): RunMap {
  const rng = createRng(seed, RUN_STREAM.map + FLOOR_STREAM_STEP * (floor - 1));
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const map = tryGenerate(rng, floor, content);
    if (map) return map;
  }
  throw new Error(`generateMap: no valid map for seed ${seed} in ${MAX_ATTEMPTS} attempts; check rules.run`);
}

/** Look up a node by id; undefined if there is none. */
export function findNode(map: RunMap, id: string): MapNode | undefined {
  return map.nodes.find((n) => n.id === id);
}

/** What a node type is, for screens: a label for the node, a noun for sentences and a description. */
export interface NodeTypeInfo {
  type: NodeType;
  /** The word on the map ("Rival"). */
  label: string;
  /** The type in a sentence ("rival fight"). */
  noun: string;
  /** What the node holds, without naming its opponent, event or stock (none is shown before it is entered). */
  description: string;
  /** Whether entering the node leads to a fight (always, for the fight node types). */
  fight: boolean;
}

/** Every node type's words (DESIGN.md 5.2, 6.1). */
export const NODE_TYPE_INFO: Readonly<Record<NodeType, NodeTypeInfo>> = {
  combat: { type: 'combat', label: 'Fight', noun: 'fight', description: 'A normal fight. You find out who you face when it starts.', fight: true },
  elite: {
    type: 'elite',
    label: 'Elite',
    noun: 'elite fight',
    description: 'A tougher enemy, which may start with a bonus. Its reward offers rarer cards.',
    fight: true,
  },
  rival: {
    type: 'rival',
    label: 'Rival',
    noun: 'rival fight',
    description:
      "Another player's deck, recorded at this depth of their run, with their bonuses and reload; where no such deck is available, one of this floor's elites instead. You find out who when the fight starts. The reward is an elite's either way.",
    fight: true,
  },
  rest: { type: 'rest', label: 'Rest', noun: 'rest site', description: 'Heal, or upgrade one card.', fight: false },
  event: { type: 'event', label: 'Event', noun: 'event', description: 'A short scene with a choice to make.', fight: false },
  shop: { type: 'shop', label: 'Shop', noun: 'shop', description: 'Cards, a card upgrade and card removal for gold.', fight: false },
  boss: { type: 'boss', label: 'Boss', noun: 'boss', description: "The floor's boss.", fight: true },
};
