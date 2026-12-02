// The run screens' words and numbers: all derived from the run module, never re-computed rules.
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createRun,
  currentFight,
  getNode,
  restHealAmount,
  selectableNodes,
  upgradeableSlots,
  type RunState,
} from '../../src/run';
import { defaultContent, passLengthMs } from '../../src/sim';
import {
  deckLine,
  describeNode,
  draftProgress,
  fightOutcome,
  fizzleFlag,
  healthLine,
  healthPercent,
  rowLabel,
  runBrief,
  runSummary,
} from '../../src/ui/runView';
import { advanceTo, playRun, restFirst, STRONG, WEAK, withEnemies } from '../run/helpers';

describe('small labels', () => {
  it('rowLabel', () => {
    expect(rowLabel(0, 9)).toBe('Not started');
    expect(rowLabel(4, 9)).toBe('Row 4 of 9');
    expect(rowLabel(10, 9)).toBe('The boss');
  });
  it('fizzleFlag', () => {
    expect(fizzleFlag(0)).toBeNull();
    expect(fizzleFlag(1)).toBe('1 card will fizzle');
    expect(fizzleFlag(3)).toBe('3 cards will fizzle');
  });
  it('deckLine uses the simulation pass length (cards plus reload)', () => {
    const deck = ['strike', 'guard'];
    expect(deckLine(deck, defaultContent)).toBe(`2 cards · ${(passLengthMs(deck) / 1000).toFixed(1)}s per pass`);
    expect(deckLine(['strike'], defaultContent)).toMatch(/^1 card · /);
    expect(deckLine([], defaultContent)).toBe('No cards yet');
  });
  it('health', () => {
    expect(healthLine(41, 60)).toBe('41 / 60');
    expect(healthLine(-3, 60)).toBe('0 / 60');
    expect(healthPercent(30, 60)).toBe(50);
    expect(healthPercent(-1, 60)).toBe(0);
    expect(healthPercent(5, 0)).toBe(0);
  });
});

describe('runBrief', () => {
  it('describes each phase with the row and health', () => {
    let run = createRun(42, 'nettle', WEAK);
    expect(runBrief(run, WEAK)).toEqual({ character: 'Nettle', row: 'Not on the map yet', health: '60 / 60', doing: 'Opening draft, pick 1 of 6', over: false });
    expect(draftProgress(run)).toBe('Pick 1 of 6');
    run = advanceTo(run, 'map', WEAK);
    expect(draftProgress(run)).toBeNull();
    expect(runBrief(run, WEAK)).toMatchObject({ row: 'Not on the map yet', doing: 'Choosing a path' });
    run = advanceTo(run, 'encounter', WEAK);
    expect(runBrief(run, WEAK)).toMatchObject({ row: 'Row 1 of 9', doing: 'About to fight' });
    run = advanceTo(run, 'fight', WEAK);
    expect(runBrief(run, WEAK).doing).toBe('In a fight');
    run = advanceTo(run, 'reward', WEAK);
    expect(runBrief(run, WEAK).doing).toBe('Choosing a reward');
    expect(runBrief({ ...run, health: 17 }, WEAK).health).toBe('17 / 60');
    const over = playRun(42, 'nettle', WEAK).state;
    expect(runBrief(over, WEAK)).toMatchObject({ row: 'The boss', doing: 'Victory', over: true });
    expect(runBrief(playRun(42, 'nettle', STRONG).state, STRONG)).toMatchObject({ row: 'Row 1 of 9', doing: 'Defeated', over: true });
  });
});

describe('describeNode', () => {
  const atMap = advanceTo(createRun(20261202, 'kessa', WEAK), 'map', WEAK);
  it('never names the enemy of a fight or elite node', () => {
    const enemyNames = WEAK.enemies.filter((e) => e.kind !== 'boss').map((e) => e.name);
    for (const n of atMap.map.nodes.filter((x) => x.type === 'combat' || x.type === 'elite')) {
      const info = describeNode(atMap, n, WEAK);
      for (const name of enemyNames) expect(`${info.title} ${info.text}`).not.toContain(name);
      expect(info.title).toContain(`row ${n.row}`);
    }
  });
  it('names the boss', () => {
    const run = atMap;
    const info = describeNode(run, getNode(run, 'boss'), WEAK);
    expect(info.title).toBe(`Boss: ${WEAK.enemyById.get(run.bossId)!.name}`);
    expect(info.go).toBe('Face the boss');
  });
  it('a rest site says what a rest would heal, from restHealAmount', () => {
    const rest = atMap.map.nodes.find((n) => n.type === 'rest')!;
    const hurt: RunState = { ...atMap, health: 20 };
    const heal = restHealAmount(hurt, WEAK);
    expect(heal).toBeGreaterThan(0);
    expect(describeNode(hurt, rest, WEAK).text).toBe(`Heal ${heal} health (20 / 60 to ${20 + heal} / 60), or upgrade one card in your deck.`);
    expect(describeNode(atMap, rest, WEAK).text).toMatch(/^You are at full health/);
    const allUp: RunState = { ...hurt, deck: [{ cardId: 'strike', upgraded: true }] };
    expect(describeNode(allUp, rest, WEAK).text).toMatch(/already upgraded\.$/);
    expect(describeNode(hurt, rest, WEAK).go).toBe('Go to the rest site');
  });
});

describe('fightOutcome', () => {
  it('a win', () => {
    const run = advanceTo(advanceTo(createRun(3, 'orrin', WEAK), 'encounter', WEAK), 'reward', WEAK);
    const f = currentFight(run)!;
    const o = fightOutcome(f, 9, WEAK);
    expect(o).toMatchObject({ verdict: 'Victory', won: true, healthBefore: f.healthBefore, healthAfter: f.healthAfter, maxHealth: 60, where: 'Fight, row 1 of 9' });
    expect(o.lost).toBe(f.healthBefore - f.healthAfter);
    expect(o.line).toBe(`You beat ${WEAK.enemyById.get(f.enemyId)!.name}.`);
  });
  it('a loss and a draw', () => {
    const run = playRun(3, 'orrin', STRONG).state;
    const f = currentFight(run)!;
    const o = fightOutcome(f, 9, STRONG);
    expect(o.won).toBe(false);
    expect(o.verdict).toBe('Defeat');
    expect(o.healthAfter).toBe(f.healthAfter);
    expect(fightOutcome({ ...f, winner: 'draw' }, 9, STRONG)).toMatchObject({ verdict: 'Draw', won: false });
    expect(fightOutcome({ ...f, nodeType: 'boss', row: 10 }, 9, STRONG).where).toBe('Boss');
  });
  it("lists the enemy's deck by name, an upgraded card with its plus sign (DESIGN.md 5.1)", () => {
    const content = withEnemies((e) => ({ ...e, bonus: undefined, health: 1, deck: ['focus', { cardId: 'strike', upgraded: true }, 'jab'] }));
    const run = advanceTo(advanceTo(createRun(3, 'orrin', content), 'encounter', content), 'reward', content);
    expect(fightOutcome(currentFight(run)!, 9, content).enemyDeck).toEqual(['Focus', 'Strike+', 'Jab']);
    const f = currentFight(playRun(3, 'orrin', STRONG).state)!;
    expect(fightOutcome(f, 9, STRONG).enemyDeck).toEqual(['Heavy Blow', 'Deep Breath']);
  });
});

describe('runSummary', () => {
  it('a victory: the boss reached, every fight won, no enemy ended it', () => {
    const { state } = playRun(11, 'kessa', WEAK, { path: restFirst, rest: (s) => (upgradeableSlots(s)[0] ?? 'heal') });
    const s = runSummary(state, WEAK);
    expect(s).toMatchObject({ victory: true, verdict: 'Victory', reached: 'The boss', endedBy: null, draw: false, seed: 11, character: 'Kessa' });
    expect(s.fightsWon).toBe(state.history.length);
    expect(s.fightsFought).toBe(state.history.length);
    expect(s.deck).toEqual(state.deck);
  });
  it('a defeat: the row reached and the enemy that ended the run', () => {
    const { state } = playRun(11, 'kessa', STRONG);
    const s = runSummary(state, STRONG);
    const last = state.history[state.history.length - 1]!;
    expect(s).toMatchObject({ victory: false, verdict: 'Defeat', reached: 'Row 1 of 9', fightsWon: 0, fightsFought: 1 });
    expect(s.endedBy).toBe(STRONG.enemyById.get(last.enemyId)!.name);
    expect(s.health).toBe(`${state.health} / 60`);
  });
  it('counts fights and the row reached part-way through a run', () => {
    let run = advanceTo(createRun(5, 'nettle', WEAK), 'map', WEAK);
    for (let i = 0; i < 2; i++) {
      run = applyAction(run, { type: 'chooseNode', nodeId: selectableNodes(run)[0]! }, WEAK);
      run = advanceTo(run, 'map', WEAK);
    }
    const s = runSummary(run, WEAK);
    expect(s.fightsWon).toBe(2);
    expect(s.fightsFought).toBe(2);
    expect(s.reached).toBe(rowLabel(2, 9));
  });
});
