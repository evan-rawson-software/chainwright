// DESIGN.md 5.1 and 5.2: the run as state and transitions (shops, events, floors: see run3.test.ts).
import { describe, expect, it } from 'vitest';
import {
  defaultContent,
  draftOffers,
  enemyCombatant,
  getCard,
  getEnemy,
  simulateBattle,
  type Content,
} from '../../src/sim';
import {
  applyAction,
  battleOf,
  battleSeedFor,
  bossOf,
  canUpgradeCard,
  chooseBoss,
  chooseEnemy,
  createRun,
  currentBattle,
  currentDraftOffer,
  currentEnemy,
  currentFight,
  currentNode,
  currentRow,
  fightsWon,
  firstPassFizzles,
  getNode,
  moveCard,
  restHealAmount,
  rewardOfferFor,
  RunError,
  selectableNodes,
  tierForRow,
  tryApplyAction,
  type MapNode,
  type RunAction,
  type RunPhase,
  type RunState,
} from '../../src/run';
import { advanceTo, deepFreeze, nextAction, playRun, restFirst, STRONG, WEAK, withEnemies } from './helpers';

const draftDone = (seed = 1, content: Content = defaultContent): RunState => advanceTo(createRun(seed, 'kessa', content), 'map', content);
const expectReject = (s: RunState, a: RunAction, msg: RegExp, content: Content = defaultContent): void => {
  expect(() => applyAction(s, a, content)).toThrow(RunError);
  expect(() => applyAction(s, a, content)).toThrow(msg);
  const r = tryApplyAction(s, a, content);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error).toMatch(msg);
};

describe('starting a run', () => {
  it('starts in the draft at full health with an empty deck, a map and a boss', () => {
    const s = createRun(99, 'orrin');
    expect(s).toMatchObject({ seed: 99, characterId: 'orrin', maxHealth: 60, health: 60, deck: [], phase: 'draft', path: [], history: [], reward: null, outcome: null });
    expect(s.draftOffers).toEqual(draftOffers(99, 'orrin'));
    expect(getEnemy(s.bossId).kind).toBe('boss');
    expect(bossOf(s).id).toBe(s.bossId);
    expect(currentDraftOffer(s)).toEqual(s.draftOffers[0]);
    expect(selectableNodes(s)).toEqual([]);
    expect(currentNode(s)).toBeNull();
    expect(currentRow(s)).toBe(0);
  });

  it('chooses both bosses across seeds, from the seed alone', () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 100; seed++) {
      seen.add(createRun(seed, 'kessa').bossId);
      expect(createRun(seed, 'nettle').bossId).toBe(chooseBoss(seed).id);
    }
    expect(seen.size).toBe(2);
  });

  it('rejects a bad seed or character', () => {
    expect(() => createRun(-1, 'kessa')).toThrow(RunError);
    expect(() => createRun(1.5, 'kessa')).toThrow(/seed/);
    expect(() => createRun(1, 'bob' as 'kessa')).toThrow(/unknown character/);
  });
});

describe('the opening draft', () => {
  it('takes 6 picks, one from each offer, then goes to the map', () => {
    let s = createRun(5, 'nettle');
    const picks = [2, 0, 1, 1, 0, 2];
    picks.forEach((p, i) => {
      expect(s.phase).toBe('draft');
      s = applyAction(s, { type: 'draftPick', index: p });
      expect(s.deck).toHaveLength(i + 1);
    });
    expect(s.deck).toEqual(picks.map((p, i) => s.draftOffers[i]![p]));
    expect(s.phase).toBe('map');
    expect(currentDraftOffer(s)).toBeNull();
  });

  it('rejects a bad pick index and draft picks outside the draft', () => {
    const s = createRun(5, 'nettle');
    for (const index of [-1, 3, 1.5, NaN]) expectReject(s, { type: 'draftPick', index }, /index must be an integer in 0\.\.2/);
    expectReject(draftDone(), { type: 'draftPick', index: 0 }, /only allowed in the "draft" phase/);
  });
});

describe('moving on the map', () => {
  it('starts with any row 1 node, then follows connections one row at a time', () => {
    let s = draftDone(3);
    const row1 = s.map.nodes.filter((n) => n.row === 1).map((n) => n.id);
    expect(selectableNodes(s)).toEqual(row1);
    s = applyAction(s, { type: 'chooseNode', nodeId: row1[row1.length - 1]! });
    expect(s.phase).toBe('encounter');
    expect(s.path).toEqual([row1[row1.length - 1]]);
    expect(currentRow(s)).toBe(1);
    expect(selectableNodes(s)).toEqual([]); // not in the map phase
    s = advanceTo(s, 'map', WEAK);
    expect(selectableNodes(s)).toEqual(currentNode(s)!.next);
  });

  it('rejects a node that is not selectable, unknown, or chosen outside the map phase', () => {
    const s = draftDone(3);
    const row2 = s.map.nodes.find((n) => n.row === 2)!;
    expectReject(s, { type: 'chooseNode', nodeId: row2.id }, /not selectable/);
    expectReject(s, { type: 'chooseNode', nodeId: 'boss' }, /not selectable/);
    expectReject(s, { type: 'chooseNode', nodeId: 'nowhere' }, /not selectable/);
    expectReject(createRun(3, 'kessa'), { type: 'chooseNode', nodeId: s.map.nodes[0]!.id }, /"map" phase/);
  });

  it('a rest node leads to the rest phase, a shop to the shop, an event to the event; fight nodes to an encounter', () => {
    const want = { rest: 'rest', shop: 'shop', event: 'event', combat: 'encounter', elite: 'encounter', rival: 'encounter', boss: 'encounter' } as const;
    const { state } = playRun(11, 'orrin', WEAK, {
      path: restFirst,
      onState: (st, a) => {
        if (a?.type !== 'chooseNode') return;
        const n = getNode(st, a.nodeId);
        expect(st.phase).toBe(want[n.type]);
      },
    });
    expect(state.path.some((id) => getNode(state, id).type === 'rest')).toBe(true);
  });
});

describe('fights', () => {
  it('the battle is simulated when the fight starts, recorded with its row and deck, and fixed', () => {
    let s = draftDone(8);
    s = applyAction(s, { type: 'chooseNode', nodeId: selectableNodes(s)[0]! });
    expect(currentFight(s)).toBeNull();
    expect(currentBattle(s)).toBeNull();
    s = applyAction(s, { type: 'startFight' });
    expect(s.phase).toBe('fight');
    const f = s.history[0]!;
    const node = currentNode(s)!;
    expect(f).toMatchObject({ nodeId: node.id, row: 1, nodeType: 'combat', deck: s.deck, healthBefore: 60, maxHealth: 60 });
    expect(currentFight(s)).toBe(f);
    expect(currentEnemy(s)!.id).toBe(f.enemyId);
    // The stored result is the simulation of exactly this fight.
    const direct = simulateBattle({
      seed: battleSeedFor(s.seed, node),
      a: { deck: s.deck, health: 60, maxHealth: 60 },
      b: enemyCombatant(getEnemy(f.enemyId)),
    });
    const replay = currentBattle(s)!;
    expect(replay).toEqual(direct);
    expect([f.winner, f.endMs]).toEqual([direct.winner, direct.endMs]);
    expect(currentBattle(s)).toBe(replay); // cached
    // Fixed: it cannot be restarted, and the deck cannot change until it is acknowledged.
    expectReject(s, { type: 'startFight' }, /"encounter" phase/);
    expectReject(s, { type: 'reorderDeck', deck: [...s.deck].reverse() }, /between fights/);
    expectReject(s, { type: 'chooseNode', nodeId: node.next[0]! }, /"map" phase/);
  });

  it('health carries from fight to fight', () => {
    const { state } = playRun(21, 'kessa', WEAK);
    const h = state.history;
    expect(h.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < h.length; i++) {
      // A new floor starts at full health (its first fight is in row 1, before any rest site or event).
      if (h[i]!.floor !== h[i - 1]!.floor) {
        expect(h[i]!.healthBefore).toBe(h[i]!.maxHealth);
        continue;
      }
      // run.path is the last floor's path; earlier floors are covered by the line above only.
      if (h[i]!.floor !== state.floor) continue;
      // Between fights only rest sites and events change health (the WEAK path here takes the first node).
      const between = state.path
        .slice(state.path.indexOf(h[i - 1]!.nodeId) + 1, state.path.indexOf(h[i]!.nodeId))
        .filter((id) => ['rest', 'event'].includes(getNode(state, id).type)).length;
      if (between === 0 && h[i]!.eventId === null) expect(h[i]!.healthBefore).toBe(h[i - 1]!.healthAfter);
    }
  });

  it('health is taken from the fight when it is acknowledged', () => {
    // Enemies that chip the player but die quickly: health goes down and carries.
    const content = withEnemies((e) => {
      const { bonus: _b, ...rest } = e;
      return { ...rest, health: 30, deck: ['strike'] };
    });
    let s = advanceTo(createRun(4, 'orrin', content), 'fight', content);
    const f = s.history[0]!;
    expect(s.health).toBe(60);
    s = applyAction(s, { type: 'finishFight' }, content);
    expect(s.health).toBe(f.healthAfter);
    if (f.winner === 'a') {
      expect(s.phase).toBe('reward');
      s = advanceTo(s, 'fight', content);
      expect(s.history[1]!.healthBefore).toBe(f.healthAfter);
    }
  });

  it('losing ends the run in defeat; finishFight is only allowed during a fight', () => {
    let s = advanceTo(createRun(2, 'kessa', STRONG), 'fight', STRONG);
    expect(s.history[0]!.winner).toBe('b');
    expectReject(createRun(2, 'kessa'), { type: 'finishFight' }, /"fight" phase/);
    s = applyAction(s, { type: 'finishFight' }, STRONG);
    expect(s).toMatchObject({ phase: 'over', outcome: 'defeat', health: 0, reward: null });
    expect(currentFight(s)).toBe(s.history[0]);
    expect(fightsWon(s)).toBe(0);
    // Nothing else is allowed once the run is over.
    for (const a of [
      { type: 'chooseNode', nodeId: 'r2l0' },
      { type: 'startFight' },
      { type: 'finishFight' },
      { type: 'skipReward' },
      { type: 'restHeal' },
      { type: 'reorderDeck', deck: s.deck },
      { type: 'draftPick', index: 0 },
    ] as RunAction[]) {
      expect(() => applyAction(s, a, STRONG)).toThrow(RunError);
    }
  });

  it('a draw ends the run (a draw is a loss)', () => {
    // Both sides only gain Block, no Overtime: equal health at the safety stop.
    const content = withEnemies(
      (e) => {
        const { bonus: _b, ...rest } = e;
        return { ...rest, health: 60, deck: ['quick-step'] };
      },
      { ...defaultContent.rules, overtimeStartMs: 1_000_000 },
    );
    let s = advanceTo(createRun(6, 'kessa', content), 'encounter', content);
    s = { ...s, deck: ['quick-step'] }; // a test-only deck that cannot hurt
    s = applyAction(s, { type: 'startFight' }, content);
    expect(s.history[0]).toMatchObject({ winner: 'draw', healthAfter: 60 });
    s = applyAction(s, { type: 'finishFight' }, content);
    expect(s).toMatchObject({ phase: 'over', outcome: 'defeat' });
  });

  it('a win in a double knockout counts, and the player carries on at 1 health', () => {
    // Player Strike (6) takes the enemy from 1 to -5; its Heavy Blow (14) takes the player from 12
    // to -2. Both fall at t=0; the player has less overkill and wins.
    const content = withEnemies((e) => {
      const { bonus: _b, ...rest } = e;
      return { ...rest, health: 1, deck: ['heavy-blow'] };
    });
    let s = advanceTo(createRun(6, 'kessa', content), 'encounter', content);
    s = { ...s, deck: ['strike'], health: 12 };
    s = applyAction(s, { type: 'startFight' }, content);
    expect(s.history[0]).toMatchObject({ winner: 'a', healthAfter: 1 });
    expect(battleOf(s.history[0]!, content).events.filter((e) => e.kind === 'defeated')).toHaveLength(2);
    s = applyAction(s, { type: 'finishFight' }, content);
    expect(s).toMatchObject({ phase: 'reward', health: 1 });
  });
});

describe('enemy selection', () => {
  const nodesOf = (seed: number) => createRun(seed, 'kessa').map.nodes;

  it('a combat node draws from its row’s tier; an elite node from the elites; the boss node is the run’s boss', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((r) => tierForRow(r))).toEqual(['early', 'early', 'early', 'middle', 'middle', 'middle', 'late', 'late']);
    for (let seed = 0; seed < 200; seed++) {
      const run = createRun(seed, 'kessa');
      for (const n of nodesOf(seed)) {
        if (n.type !== 'combat' && n.type !== 'elite' && n.type !== 'rival' && n.type !== 'boss') {
          expect(() => chooseEnemy(seed, n, run.bossId, null)).toThrow(RunError);
          continue;
        }
        const e = chooseEnemy(seed, n, run.bossId, null);
        if (n.type === 'boss') expect(e.id).toBe(run.bossId);
        // A Rival node draws an elite (used only when it has no snapshot: DESIGN.md 6.1).
        else if (n.type === 'elite' || n.type === 'rival') expect(e.kind).toBe('elite');
        else expect([e.kind, e.tier]).toEqual(['normal', tierForRow(n.row)]);
      }
    }
  });

  it('never repeats the previous fight’s enemy, and every enemy of a pool is used', () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 300; seed++) {
      for (const n of nodesOf(seed)) {
        if (n.type !== 'combat' && n.type !== 'elite') continue;
        const pool = defaultContent.enemies.filter((e) => (n.type === 'elite' ? e.kind === 'elite' : e.tier === tierForRow(n.row)));
        for (const prev of pool) {
          const e = chooseEnemy(seed, n, 'mire-queen', prev.id);
          expect(e.id).not.toBe(prev.id);
          seen.add(e.id);
        }
      }
    }
    expect(seen.size).toBe(12); // 9 normal + 3 elites
  });

  it('in real runs, consecutive fights never face the same enemy', () => {
    for (let seed = 0; seed < 60; seed++) {
      const { state } = playRun(seed, (['kessa', 'orrin', 'nettle'] as const)[seed % 3]!, WEAK, { path: restFirst });
      expect(state.outcome).toBe('victory');
      state.history.forEach((f, i) => {
        if (i > 0) expect(f.enemyId).not.toBe(state.history[i - 1]!.enemyId);
        if (f.eventId !== null) return;
        const e = getEnemy(f.enemyId);
        if (f.nodeType === 'combat') expect(e.tier).toBe(tierForRow(f.row));
        else expect(e.kind).toBe(f.nodeType);
      });
    }
  });

  it('is fixed by the seed and the node: other choices (reward taken or skipped) do not change it', () => {
    const take = playRun(31, 'nettle', WEAK, { reward: () => 0 }).state;
    const skip = playRun(31, 'nettle', WEAK, { reward: () => null }).state;
    expect(skip.history.map((f) => f.enemyId)).toEqual(take.history.map((f) => f.enemyId));
    expect(skip.path).toEqual(take.path);
  });
});

describe('rewards', () => {
  it('after a win: three distinct cards from the character and neutral pools; take adds to the end, skip does not', () => {
    let s = advanceTo(createRun(12, 'orrin', WEAK), 'reward', WEAK);
    const node = currentNode(s)!;
    const offer = s.reward!.offer;
    expect(s.reward!.nodeId).toBe(node.id);
    expect(new Set(offer).size).toBe(3);
    for (const id of offer) expect(['orrin', 'neutral']).toContain(getCard(id).owner);
    expect(offer).toEqual(rewardOfferFor(12, 'orrin', node, WEAK));
    const before = s.deck;
    const taken = applyAction(s, { type: 'takeReward', index: 2 }, WEAK);
    expect(taken).toMatchObject({ phase: 'map', reward: null, deck: [...before, offer[2]] });
    const skipped = applyAction(s, { type: 'skipReward' }, WEAK);
    expect(skipped).toMatchObject({ phase: 'map', reward: null, deck: before });
    expectReject(s, { type: 'takeReward', index: 3 }, /index/, WEAK);
    expectReject(taken, { type: 'skipReward' }, /"reward" phase/, WEAK);
    s = taken;
  });

  it('cannot be re-rolled: fixed by the seed and the node, whatever the deck, health or path', () => {
    const a = playRun(40, 'kessa', WEAK, { reward: () => 0 });
    const b = playRun(40, 'kessa', WEAK, { reward: () => null });
    const offersA: string[][] = [];
    const offersB: string[][] = [];
    playRun(40, 'kessa', WEAK, { reward: () => 0, onState: (s) => s.reward && offersA.push(s.reward.offer) });
    playRun(40, 'kessa', WEAK, { reward: () => null, onState: (s) => s.reward && offersB.push(s.reward.offer) });
    expect(offersB).toEqual(offersA);
    expect(a.state.deck).not.toEqual(b.state.deck);
    // Same node reached on two different paths gives the same offer.
    for (let seed = 0; seed < 50; seed++) {
      const map = createRun(seed, 'kessa').map;
      for (const n of map.nodes) {
        if (n.type !== 'combat' && n.type !== 'elite' && n.type !== 'boss') continue;
        expect(rewardOfferFor(seed, 'kessa', n)).toEqual(rewardOfferFor(seed, 'kessa', n));
      }
    }
  });

  const rarityShare = (type: MapNode['type'], character: 'kessa' | 'orrin' | 'nettle') => {
    const count = { common: 0, uncommon: 0, rare: 0 };
    let total = 0;
    for (let seed = 0; seed < 1500; seed++) {
      for (let row = 1; row <= 8; row++) {
        const node: MapNode = { id: `r${row}l0`, floor: 1, row, lane: 0, type, next: [] };
        for (const id of rewardOfferFor(seed, character, node)) {
          count[getCard(id).rarity]++;
          total++;
        }
      }
    }
    return { common: count.common / total, uncommon: count.uncommon / total, rare: count.rare / total };
  };

  it('normal combat odds are about 60 / 30 / 10', () => {
    const r = rarityShare('combat', 'kessa');
    expect(r.common).toBeGreaterThan(0.52);
    expect(r.common).toBeLessThan(0.66);
    expect(r.uncommon).toBeGreaterThan(0.25);
    expect(r.uncommon).toBeLessThan(0.36);
    expect(r.rare).toBeGreaterThan(0.07);
    expect(r.rare).toBeLessThan(0.15);
  });

  it('elite odds are about 25 / 50 / 25', () => {
    const r = rarityShare('elite', 'nettle');
    expect(r.common).toBeGreaterThan(0.18);
    expect(r.common).toBeLessThan(0.32);
    expect(r.uncommon).toBeGreaterThan(0.42);
    expect(r.uncommon).toBeLessThan(0.56);
    expect(r.rare).toBeGreaterThan(0.2);
    expect(r.rare).toBeLessThan(0.34);
  });

  it('the boss offers three rares', () => {
    for (let seed = 0; seed < 300; seed++) {
      const boss = createRun(seed, 'orrin').map.nodes.find((n) => n.type === 'boss')!;
      const offer = rewardOfferFor(seed, 'orrin', boss);
      expect(new Set(offer).size).toBe(3);
      expect(offer.every((id) => getCard(id).rarity === 'rare')).toBe(true);
    }
  });
});

describe('rest sites', () => {
  const atRest = (seed: number): RunState => {
    let s = advanceTo(createRun(seed, 'kessa', WEAK), 'rest', WEAK, { path: restFirst });
    return s;
  };

  it('heal restores 30% of maximum health, rounded down, never above maximum', () => {
    const s = { ...atRest(3), health: 60, maxHealth: 60 };
    expect(restHealAmount(s)).toBe(0);
    expect(applyAction({ ...s, health: 60 }, { type: 'restHeal' }).health).toBe(60);
    const hurt = { ...s, health: 20 };
    expect(restHealAmount(hurt)).toBe(18);
    expect(applyAction(hurt, { type: 'restHeal' })).toMatchObject({ health: 38, phase: 'map' });
    expect(restHealAmount({ ...s, health: 50 })).toBe(10);
    expect(restHealAmount({ ...s, maxHealth: 67, health: 1 })).toBe(20);
  });

  it('upgrade replaces one card that is not yet upgraded with its upgraded instance, and does not heal', () => {
    const s = { ...atRest(3), health: 30 };
    const next = applyAction(s, { type: 'restUpgrade', index: 2 });
    expect(next.deck[2]).toEqual({ cardId: s.deck[2], upgraded: true });
    expect(next.deck.filter((_, i) => i !== 2)).toEqual(s.deck.filter((_, i) => i !== 2));
    expect(next).toMatchObject({ phase: 'map', health: 30 });
    expectReject(s, { type: 'restUpgrade', index: s.deck.length }, /index/);
    // A card already upgraded cannot be upgraded again.
    const up = { ...s, deck: [{ cardId: 'strike', upgraded: true }, 'guard'] };
    expectReject(up, { type: 'restUpgrade', index: 0 }, /already upgraded/);
    expect(applyAction(up, { type: 'restUpgrade', index: 1 }).deck).toEqual([{ cardId: 'strike', upgraded: true }, { cardId: 'guard', upgraded: true }]);
  });

  it('upgrading needs a card that is not upgraded; healing is always possible; removal is gone', () => {
    const s = { ...atRest(3), deck: [{ cardId: 'strike', upgraded: true }] };
    expect(canUpgradeCard(s)).toBe(false);
    expectReject(s, { type: 'restUpgrade', index: 0 }, /already upgraded/);
    expect(applyAction(s, { type: 'restHeal' }).phase).toBe('map');
    expect(canUpgradeCard(atRest(3))).toBe(true);
    expectReject(atRest(3), { type: 'restRemove', index: 0 } as unknown as RunAction, /unknown action/);
  });

  it('rest actions are only allowed at a rest site', () => {
    expectReject(draftDone(), { type: 'restHeal' }, /"rest" phase/);
    expectReject(draftDone(), { type: 'restUpgrade', index: 0 }, /"rest" phase/);
  });
});

describe('reordering the deck', () => {
  it('is allowed between fights (draft, map, encounter, reward, rest, shop, event) with exactly the same cards', () => {
    const seen = new Set<RunPhase>();
    playRun(14, 'orrin', WEAK, {
      path: restFirst,
      onState: (s) => {
        if (s.phase === 'fight' || s.phase === 'over' || s.deck.length < 2) return;
        seen.add(s.phase);
        const order = moveCard(s.deck, 0, s.deck.length - 1);
        const next = applyAction(s, { type: 'reorderDeck', deck: order }, WEAK);
        expect(next.deck).toEqual(order);
        expect(next.phase).toBe(s.phase);
      },
    });
    for (const p of ['draft', 'encounter', 'map', 'rest', 'reward', 'event']) expect(seen).toContain(p);
  });

  it('rejects a different set of cards', () => {
    const s = draftDone(4);
    expectReject(s, { type: 'reorderDeck', deck: s.deck.slice(1) }, /exactly the same cards/);
    expectReject(s, { type: 'reorderDeck', deck: [...s.deck.slice(1), 'avalanche'] }, /exactly the same cards/);
    expectReject(s, { type: 'reorderDeck', deck: 'strike' as unknown as string[] }, /exactly the same cards/);
  });

  it('the fight uses the order at the moment it starts', () => {
    let s = advanceTo(createRun(4, 'kessa', WEAK), 'encounter', WEAK);
    const order = [...s.deck].reverse();
    s = applyAction(s, { type: 'reorderDeck', deck: order }, WEAK);
    s = applyAction(s, { type: 'startFight' }, WEAK);
    expect(s.history[0]!.deck).toEqual(order);
  });

  it('moveCard and firstPassFizzles help the deck screen', () => {
    expect(moveCard(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveCard(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(() => moveCard(['a'], 0, 1)).toThrow(RunError);
    expect(firstPassFizzles(['avalanche', 'strike'])).toEqual([0]);
    expect(firstPassFizzles(['strike', 'guard'])).toEqual([]);
    expect(firstPassFizzles(['parry', 'parry', 'parry', 'overload'])).toEqual([3]);
    expect(firstPassFizzles([])).toEqual([]);
  });
});

describe('victory and full runs', () => {
  it('a scripted run from start to victory: boss beaten, three rares offered, run over', () => {
    const phases: RunPhase[] = [];
    const { state, actions } = playRun(77, 'nettle', WEAK, {
      path: restFirst,
      onState: (s) => {
        phases.push(s.phase);
        if (s.phase === 'reward' && getNode(s, s.reward!.nodeId).type === 'boss') {
          expect(s.reward!.offer.every((id) => getCard(id).rarity === 'rare')).toBe(true);
        }
      },
    });
    expect(state).toMatchObject({ phase: 'over', outcome: 'victory', reward: null });
    for (const p of ['draft', 'map', 'encounter', 'fight', 'reward', 'rest', 'over']) expect(phases).toContain(p);
    expect(state.path).toHaveLength(10);
    expect(state.path[9]).toBe('boss');
    expect(currentRow(state)).toBe(10);
    const last = state.history[state.history.length - 1]!;
    expect(last).toMatchObject({ nodeType: 'boss', enemyId: state.bossId, row: 10, winner: 'a' });
    expect(fightsWon(state)).toBe(state.history.length);
    expect(currentFight(state)).toBe(last);
    expect(state.deck.length).toBeGreaterThanOrEqual(6 + state.history.filter((f) => f.cardReward).length - 2); // took every reward
    // Each path step follows a connection.
    for (let i = 1; i < state.path.length; i++) expect(getNode(state, state.path[i - 1]!).next).toContain(state.path[i]);
    expect(actions.filter((a) => a.type === 'startFight')).toHaveLength(state.history.length);
  });

  it('a scripted run from start to defeat', () => {
    const { state } = playRun(78, 'kessa', STRONG);
    expect(state).toMatchObject({ phase: 'over', outcome: 'defeat', health: 0 });
    expect(state.history).toHaveLength(1);
    expect(currentEnemy(state, STRONG)!.id).toBe(state.history[0]!.enemyId);
  });

  it('real content: simple runs always end, with history consistent with the path', () => {
    for (let seed = 0; seed < 30; seed++) {
      const { state } = playRun(seed, (['kessa', 'orrin', 'nettle'] as const)[seed % 3]!, defaultContent, { path: restFirst });
      expect(state.phase).toBe('over');
      expect(state.history.filter((f) => f.eventId === null).map((f) => f.nodeId)).toEqual(
        state.path.filter((id) => ['combat', 'elite', 'rival', 'boss'].includes(getNode(state, id).type)),
      );
      for (const f of state.history.filter((x) => x.eventId !== null)) expect(getNode(state, f.nodeId).type).toBe('event');
      expect(state.history.slice(0, -1).every((f) => f.winner === 'a')).toBe(true);
    }
  });
});

describe('the action log', () => {
  it('records a copy of every applied action, in order; rejected actions are not recorded', () => {
    const { state, actions } = playRun(8, 'nettle', WEAK, { path: restFirst });
    expect(state.actions).toEqual(actions);
    expect(createRun(8, 'nettle').actions).toEqual([]);
    const s = createRun(8, 'kessa');
    const a = { type: 'draftPick', index: 1, extra: 'x' } as RunAction;
    const next = applyAction(s, a);
    (a as { index: number }).index = 2;
    expect(next.actions).toEqual([{ type: 'draftPick', index: 1 }]);
    expect(tryApplyAction(next, { type: 'startFight' }).ok).toBe(false);
  });

  it('collapses consecutive reorders into the last one', () => {
    let s = draftDone(5);
    const before = s.actions.length;
    const first = moveCard(s.deck, 0, 3);
    s = applyAction(s, { type: 'reorderDeck', deck: first });
    const second = moveCard(s.deck, 5, 1);
    s = applyAction(s, { type: 'reorderDeck', deck: second });
    s = applyAction(s, { type: 'reorderDeck', deck: moveCard(s.deck, 2, 2) });
    expect(s.actions.length).toBe(before + 1);
    expect(s.actions.at(-1)).toEqual({ type: 'reorderDeck', deck: second });
    s = applyAction(s, { type: 'chooseNode', nodeId: selectableNodes(s)[0]! });
    s = applyAction(s, { type: 'reorderDeck', deck: first });
    expect(s.actions.length).toBe(before + 3);
  });
});

describe('purity and determinism', () => {
  it('the same seed and actions give deeply equal states', () => {
    const one = playRun(55, 'orrin', defaultContent, { path: restFirst });
    let s = createRun(55, 'orrin');
    for (const a of one.actions) s = applyAction(s, a);
    expect(s).toEqual(one.state);
    expect(JSON.stringify(s)).toBe(JSON.stringify(one.state));
  });

  it('transitions never modify the state they are given', () => {
    let s = deepFreeze(createRun(56, 'kessa', WEAK));
    for (let i = 0; i < 80 && s.phase !== 'over'; i++) {
      const before = JSON.stringify(s);
      const next = applyAction(s, nextAction(s, { path: restFirst }, WEAK), WEAK);
      expect(JSON.stringify(s)).toBe(before);
      s = deepFreeze(next);
    }
  });

  it('rejects unknown actions', () => {
    expectReject(createRun(1, 'kessa'), { type: 'teleport' } as unknown as RunAction, /unknown action/);
  });
});
