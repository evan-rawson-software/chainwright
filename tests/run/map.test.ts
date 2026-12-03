// DESIGN.md 5.1 "Map" (shape), 5.2 "Map" (node types) and 6.1 "Rival nodes": every rule asserted on
// thousands of seeds, on every floor.
import { describe, expect, it } from 'vitest';
import { defaultContent, loadContent } from '../../src/sim';
import { BOSS_NODE_ID, createRun, generateMap, type MapNode, type RunMap } from '../../src/run';

const SEEDS = 5000;
const R = defaultContent.rules.run;

/** Every rule of 5.1's map section (shape), 5.2's (types) and 6.1's (Rival nodes); returns the problems found. */
function mapProblems(map: RunMap, floor = 1): string[] {
  const p: string[] = [];
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  if (byId.size !== map.nodes.length) p.push('duplicate ids');
  const boss = byId.get(BOSS_NODE_ID);
  if (!boss || boss.type !== 'boss' || boss.row !== 10 || boss.lane !== null || boss.next.length !== 0) p.push('bad boss node');
  if (map.nodes.filter((n) => n.type === 'boss').length !== 1) p.push('not exactly one boss');
  if (map.rows !== 9 || map.lanes !== 4) p.push('shape');
  if (map.floor !== floor || map.nodes.some((n) => n.floor !== floor)) p.push('floor');

  for (let row = 1; row <= 9; row++) {
    const nodes = map.nodes.filter((n) => n.row === row);
    // 2 to 4 nodes in up to 4 lanes, distinct lanes, listed left to right.
    if (nodes.length < 2 || nodes.length > 4) p.push(`row ${row} has ${nodes.length} nodes`);
    const lanes = nodes.map((n) => n.lane!);
    if (new Set(lanes).size !== lanes.length) p.push(`row ${row} repeats a lane`);
    if (lanes.some((l) => !Number.isInteger(l) || l < 0 || l > 3)) p.push(`row ${row} lane out of range`);
    if (lanes.join() !== [...lanes].sort((a, b) => a - b).join()) p.push(`row ${row} not in lane order`);
    for (const n of nodes) {
      if (n.id !== `r${row}l${n.lane}`) p.push(`id ${n.id}`);
      if (row === 9) {
        // Every row 9 node connects to the boss (and only to it).
        if (n.next.join() !== BOSS_NODE_ID) p.push(`${n.id} does not lead only to the boss`);
        continue;
      }
      // 1 to 3 connections, to the next row, own or neighbouring lane, listed left to right.
      if (n.next.length < 1 || n.next.length > 3) p.push(`${n.id} has ${n.next.length} connections`);
      const targets = n.next.map((id) => byId.get(id));
      if (targets.some((t) => !t || t.row !== row + 1 || Math.abs(t.lane! - n.lane!) > 1)) p.push(`${n.id} bad connection`);
      if (new Set(n.next).size !== n.next.length) p.push(`${n.id} duplicate connection`);
      const tl = targets.map((t) => t?.lane ?? -9);
      if (tl.join() !== [...tl].sort((a, b) => a - b).join()) p.push(`${n.id} connections not in lane order`);
    }
    // Connections never cross.
    if (row < 9) {
      const edges = nodes.flatMap((n) => n.next.map((id) => [n.lane!, byId.get(id)!.lane!] as const));
      for (const [a, b] of edges) for (const [c, d] of edges) if (a < c && b > d) p.push(`row ${row}: ${a}->${b} crosses ${c}->${d}`);
    }
  }
  if (map.nodes.length !== map.nodes.filter((n) => n.row >= 1 && n.row <= 10).length) p.push('node outside rows');

  // Every node can be reached from row 1, and leads on to the boss.
  const reached = new Set(map.nodes.filter((n) => n.row === 1).map((n) => n.id));
  for (const n of map.nodes) if (reached.has(n.id)) n.next.forEach((id) => reached.add(id)); // nodes are row-ordered
  if (reached.size !== map.nodes.length) p.push('unreachable node');
  const leads = new Set([BOSS_NODE_ID]);
  for (const n of [...map.nodes].reverse()) if (n.next.some((id) => leads.has(id))) leads.add(n.id);
  if (leads.size !== map.nodes.length) p.push('node that does not lead to the boss');

  // Types.
  const typed = (t: MapNode['type']) => map.nodes.filter((n) => n.type === t);
  if (map.nodes.some((n) => n.row === 1 && n.type !== 'combat')) p.push('row 1 not all combat');
  if (map.nodes.some((n) => n.row === 9 && n.type !== 'rest')) p.push('row 9 not all rest');
  const allowed = ['combat', 'elite', 'rival', 'rest', 'event', 'shop', 'boss'];
  if (map.nodes.some((n) => !allowed.includes(n.type))) p.push('unknown node type');
  if (typed('elite').some((n) => n.row < 4 || n.row > 8)) p.push('elite outside rows 4-8');
  if (typed('rest').some((n) => !((n.row >= 3 && n.row <= 7) || n.row === 9))) p.push('rest outside rows 3-7 and 9');
  if (typed('shop').some((n) => n.row < 3 || n.row > 8)) p.push('shop outside rows 3-8');
  if (typed('event').some((n) => n.row < 2 || n.row > 8)) p.push('event outside rows 2-8');
  if (typed('rival').some((n) => n.row < 4 || n.row > 8)) p.push('rival outside rows 4-8');
  for (const n of map.nodes) {
    for (const id of n.next) {
      const m = byId.get(id)!;
      for (const t of ['elite', 'rest', 'shop', 'rival'] as const) if (n.type === t && m.type === t) p.push(`${t}s ${n.id}-${m.id} connected`);
    }
  }
  if (typed('elite').length < R.minElites) p.push(`fewer than ${R.minElites} elites`);
  if (typed('rest').filter((n) => n.row < 9).length < 2) p.push('fewer than 2 rest sites below row 9');
  if (typed('event').length < 2) p.push('fewer than 2 events');
  if (typed('shop').length < 1) p.push('no shop');
  if (typed('rival').length < 1) p.push('no rival');
  return p;
}

describe('map generation (DESIGN.md 5.1, 5.2)', () => {
  it(`satisfies every map rule on ${SEEDS} seeds, on every floor`, () => {
    const bad: string[] = [];
    for (let seed = 0; seed < SEEDS; seed++) {
      for (let floor = 1; floor <= R.floors; floor++) {
        const problems = mapProblems(generateMap(seed, defaultContent, floor), floor);
        if (problems.length) bad.push(`seed ${seed} floor ${floor}: ${problems.slice(0, 3).join('; ')}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  }, 60_000);

  it('the checker catches Rival-node rule breaks (sanity check of the test itself)', () => {
    const m = generateMap(3);
    const low: RunMap = JSON.parse(JSON.stringify(m));
    low.nodes.find((n) => n.row === 3)!.type = 'rival';
    expect(mapProblems(low)).toContain('rival outside rows 4-8');
    const none: RunMap = JSON.parse(JSON.stringify(m));
    none.nodes.filter((n) => n.type === 'rival').forEach((n) => (n.type = 'combat'));
    expect(mapProblems(none)).toContain('no rival');
    const pair: RunMap = JSON.parse(JSON.stringify(m));
    const a = pair.nodes.find((n) => n.row === 5)!;
    a.type = 'rival';
    pair.nodes.find((n) => n.id === a.next[0])!.type = 'rival';
    expect(mapProblems(pair).join()).toMatch(/rivals .* connected/);
  });

  it('also holds for large and odd seeds', () => {
    for (const seed of [0xffffffff, 0x80000000, 123456789, 2 ** 31 - 1]) expect(mapProblems(generateMap(seed))).toEqual([]);
  });

  it('the checker catches broken maps (sanity check of the test itself)', () => {
    const m = generateMap(1);
    const crossed: RunMap = JSON.parse(JSON.stringify(m));
    const row1 = crossed.nodes.filter((n) => n.row === 1);
    row1[0]!.type = 'rest';
    expect(mapProblems(crossed)).toContain('row 1 not all combat');
    const cut: RunMap = JSON.parse(JSON.stringify(m));
    cut.nodes.filter((n) => n.row === 4).forEach((n) => (n.next = []));
    expect(mapProblems(cut).join()).toMatch(/connections|lead to the boss|unreachable/);
  });

  it('is deterministic and varies with the seed', () => {
    expect(generateMap(42)).toEqual(generateMap(42));
    const shapes = new Set<string>();
    for (let s = 0; s < 50; s++) shapes.add(JSON.stringify(generateMap(s)));
    expect(shapes.size).toBe(50);
  });

  it('uses the weights: types are spread over the allowed rows, combat the most common, then events', () => {
    const counts = { combat: 0, elite: 0, rest: 0, event: 0, shop: 0, rival: 0 };
    const rowsWith = { elite: new Set<number>(), rest: new Set<number>(), event: new Set<number>(), shop: new Set<number>(), rival: new Set<number>() };
    for (let seed = 0; seed < 1000; seed++) {
      for (const n of generateMap(seed).nodes) {
        if (n.row < 2 || n.row > 8 || n.type === 'boss') continue;
        counts[n.type]++;
        if (n.type !== 'combat') rowsWith[n.type].add(n.row);
      }
    }
    expect([...rowsWith.elite].sort()).toEqual([4, 5, 6, 7, 8]);
    expect([...rowsWith.rest].sort()).toEqual([3, 4, 5, 6, 7]);
    expect([...rowsWith.shop].sort()).toEqual([3, 4, 5, 6, 7, 8]);
    expect([...rowsWith.event].sort()).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect([...rowsWith.rival].sort()).toEqual([4, 5, 6, 7, 8]);
    expect(counts.combat).toBeGreaterThan(counts.event * 1.5);
    expect(counts.event).toBeGreaterThan(counts.elite);
    expect(counts.event).toBeGreaterThan(counts.rest);
    expect(counts.rest).toBeGreaterThan(counts.shop);
    // Averages per map (rows 2-8), at or a little above the minimums.
    expect(counts.elite / 1000).toBeGreaterThanOrEqual(R.minElites);
    expect(counts.rest / 1000).toBeGreaterThanOrEqual(2);
    expect(counts.event / 1000).toBeGreaterThan(3);
    expect(counts.shop / 1000).toBeGreaterThanOrEqual(1);
    // Rivals (weight 8, rows 4-8, at least 1) and elites (weight 6, at least 1) together: the
    // elite-cost fights a floor offers, about one and a half of each per map.
    expect(counts.rival / 1000).toBeGreaterThanOrEqual(1);
    expect(counts.elite / 1000).toBeGreaterThanOrEqual(1);
    expect((counts.rival + counts.elite) / 1000).toBeGreaterThan(2.5);
    expect((counts.rival + counts.elite) / 1000).toBeLessThan(3.5);
    expect(R.nodeWeights).toEqual({ combat: 44, event: 22, elite: 6, rest: 12, shop: 8, rival: 8 });
    expect(R.minElites).toBe(1);
  });

  it('each floor has its own map from its own stream, satisfying every rule', () => {
    for (let seed = 0; seed < 1000; seed++) {
      for (const floor of [2, 3]) {
        const m = generateMap(seed, defaultContent, floor);
        expect(mapProblems(m, floor)).toEqual([]);
      }
    }
    expect(generateMap(5, defaultContent, 1)).toEqual(generateMap(5));
    expect(JSON.stringify(generateMap(5, defaultContent, 2).nodes.map((n) => [n.id, n.type, n.next]))).not.toBe(
      JSON.stringify(generateMap(5).nodes.map((n) => [n.id, n.type, n.next])),
    );
  });

  it('a run’s map depends only on the seed (not the character or anything chosen later)', () => {
    expect(createRun(7, 'kessa').map).toEqual(generateMap(7));
    expect(createRun(7, 'nettle').map).toEqual(generateMap(7));
  });

  it('follows rules.run: a different shape is honoured', () => {
    const content = loadContent({
      cards: defaultContent.cards,
      characters: defaultContent.characters,
      enemies: defaultContent.enemies,
      rules: {
        ...defaultContent.rules,
        run: {
          ...R,
          rows: 6,
          lanes: 5,
          maxNodesPerRow: 5,
          eliteRows: { from: 3, to: 5 },
          restRows: { from: 2, to: 4 },
          shopRows: { from: 3, to: 5 },
          eventRows: { from: 2, to: 5 },
          tierRows: { early: { from: 1, to: 2 }, middle: { from: 3, to: 4 }, late: { from: 5, to: 5 } },
          rivals: { ...R.rivals, rows: { from: 3, to: 5 }, health: [[40, 45, 50], [60, 65, 70], [80, 85, 90]] },
        },
      },
    });
    for (let seed = 0; seed < 300; seed++) {
      const m = generateMap(seed, content);
      expect(m.rows).toBe(6);
      expect(m.nodes.find((n) => n.type === 'boss')!.row).toBe(7);
      expect(m.nodes.every((n) => n.lane === null || (n.lane >= 0 && n.lane <= 4))).toBe(true);
      expect(m.nodes.filter((n) => n.row === 6).every((n) => n.type === 'rest')).toBe(true);
      expect(m.nodes.filter((n) => n.type === 'elite').every((n) => n.row >= 3 && n.row <= 5)).toBe(true);
      expect(m.nodes.filter((n) => n.type === 'rival').every((n) => n.row >= 3 && n.row <= 5)).toBe(true);
      expect(m.nodes.some((n) => n.type === 'rival')).toBe(true);
    }
  });
});
