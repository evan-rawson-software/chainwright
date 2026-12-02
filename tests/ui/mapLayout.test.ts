// Map layout (both orientations) and how each node and connection is shown.
import { describe, expect, it } from 'vitest';
import { applyAction, createRun, generateMap, getNode, selectableNodes, type RunMap } from '../../src/run';
import {
  ACROSS_MIN_WIDTH,
  BOSS_NAME_WIDTH,
  BOSS_SIZE,
  NODE_SIZE,
  layoutMap,
  mapOrientation,
  mapView,
  nodeLabel,
  nodeTypeWord,
} from '../../src/ui/mapLayout';
import { advanceTo, WEAK } from '../run/helpers';

const SEEDS = [1, 7, 42, 20261202, 4294967295];
const maps: RunMap[] = SEEDS.map((s) => generateMap(s));

function boxes(map: RunMap, g: ReturnType<typeof layoutMap>) {
  return map.nodes.map((n) => {
    const c = g.centres[n.id]!;
    const r = (n.type === 'boss' ? g.bossSize : g.nodeSize) / 2;
    return { id: n.id, row: n.row, lane: n.lane, x: c.x, y: c.y, r };
  });
}

describe('mapOrientation', () => {
  it('reads across on wide screens and turns upright at phone width', () => {
    expect(mapOrientation(1216)).toBe('across');
    expect(mapOrientation(ACROSS_MIN_WIDTH)).toBe('across');
    expect(mapOrientation(ACROSS_MIN_WIDTH - 1)).toBe('up');
    expect(mapOrientation(358)).toBe('up');
  });
});

describe.each([
  ['across', 1216],
  ['across', 760],
  ['up', 358],
  ['up', 300],
] as const)('layoutMap %s at %ipx', (orientation, width) => {
  it.each(maps.map((m, i) => [SEEDS[i]!, m] as const))('seed %i: every node fits, none overlap, rows in order', (_, map) => {
    const g = layoutMap(map, orientation, width);
    expect(g.width).toBe(width);
    expect(g.orientation).toBe(orientation);
    const b = boxes(map, g);
    // Inside the drawing.
    for (const n of b) {
      expect(n.x - n.r).toBeGreaterThanOrEqual(0);
      expect(n.x + n.r).toBeLessThanOrEqual(g.width);
      expect(n.y - n.r).toBeGreaterThanOrEqual(0);
      expect(n.y + n.r).toBeLessThanOrEqual(g.height);
    }
    // No two nodes overlap (with a gap for the focus and selection rings).
    for (const a of b)
      for (const c of b) {
        if (a.id >= c.id) continue;
        const d = Math.hypot(a.x - c.x, a.y - c.y);
        expect(d, `${a.id} vs ${c.id}`).toBeGreaterThan(a.r + c.r + 8);
      }
    // Row 1 first in reading direction, the boss last; lanes in order across the other axis.
    const along = (n: { x: number; y: number }) => (orientation === 'across' ? n.x : -n.y);
    const across = (n: { x: number; y: number }) => (orientation === 'across' ? n.y : n.x);
    for (const a of b)
      for (const c of b) {
        if (a.row < c.row) expect(along(a)).toBeLessThan(along(c));
        if (a.row === c.row && a.lane !== null && c.lane !== null && a.lane < c.lane) expect(across(a)).toBeLessThan(across(c));
      }
    const boss = b.find((n) => n.id === map.bossNodeId)!;
    expect(boss.r).toBe(BOSS_SIZE / 2);
    expect(b.filter((n) => n.id !== boss.id).every((n) => n.r === NODE_SIZE / 2)).toBe(true);
  });

  it('labels every row (and the boss when reading across) in order', () => {
    const g = layoutMap(maps[0]!, orientation, width);
    const texts = g.rowLabels.map((l) => l.text);
    expect(texts.slice(0, 9)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    if (orientation === 'across') expect(texts[9]).toBe('Boss');
    for (const l of g.rowLabels) {
      expect(l.x).toBeGreaterThanOrEqual(0);
      expect(l.x).toBeLessThanOrEqual(g.width);
    }
  });
});

describe('layoutMap sizes', () => {
  it('matches the mockup at 1216px: 118px between rows, lanes 110px apart', () => {
    const g = layoutMap(maps[0]!, 'across', 1216);
    expect(g.height).toBe(450);
    const r1 = maps[0]!.nodes.find((n) => n.row === 1)!;
    const r2 = maps[0]!.nodes.find((n) => n.row === 2 && n.lane === r1.lane);
    if (r2) expect(g.centres[r2.id]!.x - g.centres[r1.id]!.x).toBeCloseTo(118, 0);
    expect(g.centres[maps[0]!.bossNodeId]!.x).toBeCloseTo(1132, 0);
  });
  it('never draws narrower than its minimum (the panel scrolls instead)', () => {
    expect(layoutMap(maps[0]!, 'up', 200).width).toBe(300);
  });
  it('puts the boss name clear of the boss node', () => {
    for (const o of ['across', 'up'] as const) {
      const g = layoutMap(maps[1]!, o, o === 'across' ? 1216 : 358);
      const boss = g.centres[maps[1]!.bossNodeId]!;
      expect(Math.abs(g.bossName.y - boss.y)).toBeGreaterThan(BOSS_SIZE / 2);
      expect(g.bossName.y).toBeGreaterThan(0);
      expect(g.bossName.y).toBeLessThan(g.height);
      expect(g.bossName.x - BOSS_NAME_WIDTH / 2).toBeGreaterThanOrEqual(0);
      expect(g.bossName.x + BOSS_NAME_WIDTH / 2).toBeLessThanOrEqual(g.width);
    }
  });
});

describe('mapView', () => {
  it('at the start: row 1 reachable, everything else ahead, no path', () => {
    const run = advanceTo(createRun(42, 'kessa', WEAK), 'map', WEAK);
    const v = mapView(run.map, run.path, selectableNodes(run));
    for (const n of run.map.nodes) expect(v.status[n.id]).toBe(n.row === 1 ? 'reachable' : 'ahead');
    expect(v.edges.every((e) => e.status === 'ahead')).toBe(true);
    expect(v.edges.length).toBe(run.map.nodes.reduce((s, n) => s + n.next.length, 0));
  });

  it('after moving: path, current, reachable, ahead and closed are consistent with the run', () => {
    let run = advanceTo(createRun(7, 'orrin', WEAK), 'map', WEAK);
    // Walk along the rightmost option three times.
    for (let i = 0; i < 3; i++) {
      const options = selectableNodes(run);
      run = applyAction(run, { type: 'chooseNode', nodeId: options[options.length - 1]! }, WEAK);
      run = advanceTo(run, 'map', WEAK, { rest: () => 'heal' });
    }
    const sel = selectableNodes(run);
    const v = mapView(run.map, run.path, sel);
    const cur = run.path[run.path.length - 1]!;
    expect(v.status[cur]).toBe('current');
    for (const id of run.path.slice(0, -1)) expect(v.status[id]).toBe('visited');
    for (const id of sel) expect(v.status[id]).toBe('reachable');
    // Taken edges are exactly the path's steps.
    expect(v.edges.filter((e) => e.status === 'taken').map((e) => `${e.from}>${e.to}`)).toEqual(
      run.path.slice(1).map((id, i) => `${run.path[i]}>${id}`),
    );
    // "next" edges go from the current node to each reachable node.
    expect(v.edges.filter((e) => e.status === 'next').map((e) => e.to).sort()).toEqual([...sel].sort());
    // Nodes in rows already passed and not on the path are closed; so is anything not connected onward.
    const row = getNode(run, cur).row;
    for (const n of run.map.nodes) {
      if (n.row <= row && !run.path.includes(n.id)) expect(v.status[n.id]).toBe('closed');
      if (v.status[n.id] === 'ahead') expect(n.row).toBeGreaterThan(row + 1);
    }
    // The boss is always still ahead mid-floor.
    expect(v.status.boss).toBe('ahead');
    // An ahead edge joins two live nodes; a closed edge touches a node that is not.
    const live = (id: string) => v.status[id] === 'reachable' || v.status[id] === 'ahead';
    for (const e of v.edges) {
      if (e.status === 'ahead') expect(live(e.from) && live(e.to)).toBe(true);
      if (e.status === 'closed') expect(live(e.from) && live(e.to)).toBe(false);
    }
  });
});

describe('node words', () => {
  const run = createRun(42, 'kessa');
  const restNode = { id: 'r5l1', floor: 1, row: 5, lane: 1, type: 'rest' as const, next: [] };
  it('names every type in words, not only colour', () => {
    expect(['combat', 'elite', 'rest', 'event', 'shop', 'boss'].map((t) => nodeTypeWord(t as 'combat'))).toEqual(['Fight', 'Elite', 'Rest', 'Event', 'Shop', 'Boss']);
  });
  it('labels nodes for screen readers', () => {
    expect(nodeLabel(restNode, 'reachable', true, 'X')).toBe('Row 5, rest site, reachable now, selected');
    expect(nodeLabel(restNode, 'visited', false, 'X')).toBe('Row 5, rest site, visited');
    expect(nodeLabel({ ...restNode, type: 'shop' }, 'visited', false, 'X')).toBe('Row 5, shop, visited');
    expect(nodeLabel({ ...restNode, type: 'event' }, 'reachable', false, 'X')).toBe('Row 5, event, reachable now');
    expect(nodeLabel({ ...restNode, type: 'elite' }, 'current', false, 'X')).toBe('Row 5, elite fight, won. You are here');
    expect(nodeLabel({ ...restNode, type: 'combat' }, 'closed', false, 'X')).toBe('Row 5, fight, out of reach');
    expect(nodeLabel(getNode(run, 'boss'), 'ahead', false, 'The Mire Queen')).toBe('Boss: The Mire Queen');
  });
});
