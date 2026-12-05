// The run screens' words and numbers: all derived from the run module, never re-computed rules.
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createRun,
  currentFight,
  currentNode,
  defaultRivals,
  getNode,
  removalPrice,
  restHealAmount,
  selectableNodes,
  upgradePrice,
  upgradeableSlots,
  type RunState,
} from '../../src/run';
import { defaultContent, loadContent, passLengthMs } from '../../src/sim';
import { formatClock } from '../../src/ui/format';
import {
  deckLine,
  deckMakeup,
  describeNode,
  draftProgress,
  afterFightLabel,
  fightOutcome,
  recapFight,
  fizzleFlag,
  floorClearedView,
  healthLine,
  healthPercent,
  mapTitle,
  placeBar,
  placeWords,
  rowLabel,
  runBrief,
  runSummary,
  climbWords,
} from '../../src/ui/runView';
import { advanceTo, multiFloor, nextAction, playRun, restFirst, toRivalEncounter } from '../run/helpers';
// One-floor wording is tested on explicit one-floor content; three-floor wording on multiFloor(3).
import { oneFloorWith, STRONG1 as STRONG, WEAK1 as WEAK } from './oneFloor';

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
    expect(runBrief(run, WEAK)).toEqual({ character: 'Nettle', where: 'Not on the map yet', health: '60 / 60', doing: 'Opening draft, pick 1 of 6', over: false });
    expect(draftProgress(run)).toBe('Pick 1 of 6');
    run = advanceTo(run, 'map', WEAK);
    expect(draftProgress(run)).toBeNull();
    expect(runBrief(run, WEAK)).toMatchObject({ where: 'Choosing a first stop', doing: 'Choosing a first stop' });
    run = advanceTo(run, 'encounter', WEAK);
    expect(runBrief(run, WEAK)).toMatchObject({ where: 'Row 1 of 9', doing: 'About to fight' });
    run = advanceTo(run, 'fight', WEAK);
    expect(runBrief(run, WEAK).doing).toBe('In a fight');
    run = advanceTo(run, 'reward', WEAK);
    expect(runBrief(run, WEAK).doing).toBe('Choosing a reward');
    expect(runBrief({ ...run, health: 17 }, WEAK).health).toBe('17 / 60');
    const over = playRun(42, 'nettle', WEAK).state;
    expect(runBrief(over, WEAK)).toMatchObject({ where: 'The floor cleared', doing: 'Victory', over: true });
    expect(runBrief(playRun(42, 'nettle', STRONG).state, STRONG)).toMatchObject({ where: 'Row 1 of 9', doing: 'Defeated', over: true });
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
  it('a shop names its cards, its card upgrade and its card removal, with prices from the run module', () => {
    const shop = { ...atMap.map.nodes[0]!, type: 'shop' as const };
    const run: RunState = { ...atMap, gold: 123 };
    expect(describeNode(run, shop, WEAK).text).toBe(
      `Five cards for sale, one card upgrade for ${upgradePrice(WEAK)} gold, and card removal for ${removalPrice(run, WEAK)} gold. You have 123 gold.`,
    );
    // The prices follow the content and the run, not a number in the UI.
    const s = WEAK.rules.run.shop;
    const dear = loadContent({ ...WEAK, rules: { ...WEAK.rules, run: { ...WEAK.rules.run, shop: { ...s, upgradePrice: s.upgradePrice + 7 } } } });
    expect(describeNode(run, shop, dear).text).toContain(`one card upgrade for ${s.upgradePrice + 7} gold`);
    const twice: RunState = { ...run, removalsBought: 2 };
    expect(describeNode(twice, shop, WEAK).text).toContain(`card removal for ${s.removalPrice + 2 * s.removalPriceStep} gold`);
    const allUp: RunState = { ...run, deck: [{ cardId: 'strike', upgraded: true }] };
    // A card bought here can be upgraded on the same visit, so the upgrade is still offered.
    expect(describeNode(allUp, shop, WEAK).text).toBe(
      `Five cards for sale, one card upgrade for ${upgradePrice(WEAK)} gold (every card you hold now is already upgraded, but a card bought here can be), and card removal for ${removalPrice(allUp, WEAK)} gold. You have 123 gold.`,
    );
    expect(describeNode(allUp, shop, dear).text).toContain(`one card upgrade for ${s.upgradePrice + 7} gold`);
  });
});

describe('after a fight: where it leads, and which screen recaps it (no after-fight screen)', () => {
  it('a win with a reward: the reward recaps it, and the button says so', () => {
    const fight = advanceTo(advanceTo(createRun(3, 'orrin', WEAK), 'encounter', WEAK), 'fight', WEAK);
    const f = currentFight(fight)!;
    expect(afterFightLabel(f)).toBe('Choose a reward');
    expect(afterFightLabel({ ...f, nodeType: 'boss' })).toBe("Claim the boss's reward");
    expect(afterFightLabel({ ...f, cardReward: false, eventId: null })).toBe('Continue');
    expect(recapFight(fight)).toBeNull(); // during the fight, nothing to recap yet
    const reward = advanceTo(fight, 'reward', WEAK);
    expect(recapFight(reward)).toBe(currentFight(reward));
    // Once the reward is taken, the recap is gone.
    expect(recapFight(advanceTo(reward, 'map', WEAK))).toBeNull();
  });
  it('a loss: the button leads to the run summary, which recaps the last fight', () => {
    const over = playRun(3, 'orrin', STRONG).state;
    const f = currentFight(over)!;
    expect(afterFightLabel(f)).toBe('See the run summary');
    expect(afterFightLabel({ ...f, winner: 'draw' })).toBe('See the run summary');
    expect(over.outcome).toBe('defeat');
    expect(recapFight(over)).toBe(f);
  });
  it('a won run: the summary has no recap (the boss fight was recapped on its reward)', () => {
    expect(recapFight({ ...playRun(3, 'orrin', STRONG).state, outcome: 'victory' })).toBeNull();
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
    expect(o.recap).toBe(`You beat ${WEAK.enemyById.get(f.enemyId)!.name} in ${formatClock(f.endMs)}.`);
  });
  it('a loss and a draw', () => {
    const run = playRun(3, 'orrin', STRONG).state;
    const f = currentFight(run)!;
    const o = fightOutcome(f, 9, STRONG);
    expect(o.won).toBe(false);
    expect(o.verdict).toBe('Defeat');
    expect(o.healthAfter).toBe(f.healthAfter);
    expect(o.recap).toBe(`${o.enemyName} beat you in ${formatClock(f.endMs)}. The run ends.`);
    expect(fightOutcome({ ...f, winner: 'draw' }, 9, STRONG)).toMatchObject({ verdict: 'Draw', won: false });
    expect(fightOutcome({ ...f, winner: 'draw' }, 9, STRONG).recap).toMatch(/came out ahead in \d+:\d\d\.\d\. A draw counts as a loss/);
    expect(fightOutcome({ ...f, nodeType: 'boss', row: 10 }, 9, STRONG).where).toBe('Boss');
  });
  it("lists the enemy's deck by name, an upgraded card with its plus sign (DESIGN.md 5.1)", () => {
    const content = oneFloorWith((e) => ({ ...e, health: 1, deck: ['focus', { cardId: 'strike', upgraded: true }, 'jab'] }));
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
    expect(s).toMatchObject({ victory: true, verdict: 'Victory', reached: 'The floor cleared', endedBy: null, endedAt: null, draw: false, seed: 11, character: 'Kessa', floor: null });
    expect(s.floors).toEqual([{ floor: 1, boss: WEAK.enemyById.get(state.bossId)!.name, reached: true, cleared: true, fightsWon: s.fightsWon, fightsFought: s.fightsFought }]);
    expect(s.lastBoss).toBe(WEAK.enemyById.get(state.bossId)!.name);
    expect(s.fightsWon).toBe(state.history.length);
    expect(s.fightsFought).toBe(state.history.length);
    expect(s.deck).toEqual(state.deck);
  });
  it('a defeat: the row reached and the enemy that ended the run', () => {
    const { state } = playRun(11, 'kessa', STRONG);
    const s = runSummary(state, STRONG);
    const last = state.history[state.history.length - 1]!;
    expect(s).toMatchObject({ victory: false, verdict: 'Defeat', reached: 'Row 1 of 9', fightsWon: 0, fightsFought: 1, endedAt: 'Fight, row 1 of 9' });
    expect(s.endedBy).toBe(STRONG.enemyById.get(last.enemyId)!.name);
    expect(s.health).toBe(`${state.health} / 60`);
  });
  it('counts fights and the row reached part-way through a run', () => {
    // A normal fight among the reachable nodes (rows 1 and 2 are combat or events).
    const fightNode = (r: RunState): string => selectableNodes(r).find((id) => getNode(r, id).type === 'combat') ?? selectableNodes(r)[0]!;
    let run = advanceTo(createRun(7, 'nettle', WEAK), 'map', WEAK);
    for (let i = 0; i < 2; i++) {
      run = applyAction(run, { type: 'chooseNode', nodeId: fightNode(run) }, WEAK);
      run = advanceTo(run, 'map', WEAK);
    }
    const s = runSummary(run, WEAK);
    expect(s.fightsWon).toBe(2);
    expect(s.fightsFought).toBe(2);
    expect(s.reached).toBe(rowLabel(2, 9));
    // The same on a run of several floors names the floor too.
    const THREE = multiFloor(3);
    let multi = advanceTo(createRun(7, 'nettle', THREE), 'map', THREE);
    for (let i = 0; i < 2; i++) {
      multi = applyAction(multi, { type: 'chooseNode', nodeId: fightNode(multi) }, THREE);
      multi = advanceTo(multi, 'map', THREE);
    }
    expect(runSummary(multi, THREE)).toMatchObject({ fightsWon: 2, fightsFought: 2, reached: 'Floor 1 of 3, row 2 of 9', floor: 'Floor 1 of 3' });
  });
});

// Part B (DESIGN.md 5.2): a run of several floors, on the harness's kind of content (every enemy
// weak and copied onto each floor), and one where floor 2 is deadly.
describe('a run of several floors', () => {
  const THREE = multiFloor(3);
  const firstOf = (run: RunState): RunState => applyAction(run, { type: 'chooseNode', nodeId: selectableNodes(run)[0]! }, THREE);
  const toFloorCleared = (seed: number): RunState => advanceTo(createRun(seed, 'kessa', THREE), 'floorCleared', THREE);

  it('placeBar names the floor and the row, and the start of a floor reads naturally', () => {
    let run = advanceTo(createRun(7, 'kessa', THREE), 'map', THREE);
    expect(placeBar(run, THREE)).toEqual({ label: 'Floor', value: '1 of 3 · choosing a first stop' });
    run = firstOf(run);
    expect(placeBar(run, THREE)).toEqual({ label: 'Floor', value: '1 of 3 · row 1 of 9' });
    run = toFloorCleared(7);
    expect(placeBar(run, THREE)).toEqual({ label: 'Floor', value: '1 of 3 · cleared' });
    run = applyAction(run, { type: 'nextFloor' }, THREE);
    expect(placeBar(run, THREE)).toEqual({ label: 'Floor', value: '2 of 3 · choosing a first stop' });
    const atBoss = advanceTo(run, 'encounter', THREE, { path: (_s, o) => o.find((n) => n.type === 'boss') ?? o[0]! });
    for (let r = atBoss; r.phase !== 'floorCleared'; r = applyAction(r, nextAction(r, {}, THREE), THREE)) {
      if (r.phase === 'encounter' && currentNode(r)!.type === 'boss') {
        expect(placeBar(r, THREE)).toEqual({ label: 'Floor', value: '2 of 3 · the boss' });
        break;
      }
    }
  });
  it('placeBar on a one-floor run keeps the row', () => {
    let run = advanceTo(createRun(7, 'kessa', WEAK), 'map', WEAK);
    expect(placeBar(run, WEAK)).toEqual({ label: 'Row', value: 'Choosing a first stop' });
    run = applyAction(run, { type: 'chooseNode', nodeId: selectableNodes(run)[0]! }, WEAK);
    expect(placeBar(run, WEAK)).toEqual({ label: 'Row', value: '1 of 9' });
  });
  it('placeWords for the title and the summary', () => {
    const start = createRun(7, 'kessa', THREE);
    expect(placeWords(start, THREE)).toBe('Not on the map yet');
    const map = advanceTo(start, 'map', THREE);
    expect(placeWords(map, THREE)).toBe('Floor 1 of 3, choosing a first stop');
    expect(placeWords(firstOf(map), THREE)).toBe('Floor 1 of 3, row 1 of 9');
    expect(placeWords(toFloorCleared(7), THREE)).toBe('Floor 1 of 3 cleared');
    expect(runBrief(toFloorCleared(7), THREE)).toMatchObject({ where: 'Floor 1 of 3 cleared', doing: 'Floor 1 cleared, about to climb to floor 2' });
    const won = playRun(7, 'kessa', THREE).state;
    expect(placeWords(won, THREE)).toBe('All 3 floors cleared');
  });
  it('mapTitle names the floor and its boss', () => {
    expect(mapTitle(2, 3, 'The Foundry Tyrant')).toBe('Floor 2 of 3 · Boss: The Foundry Tyrant');
    expect(mapTitle(1, 1, 'The Mire Queen')).toBe('The floor · Boss: The Mire Queen');
  });
  it('describeNode: a boss before the last clears the floor; the last wins the run', () => {
    const run = advanceTo(createRun(7, 'kessa', THREE), 'map', THREE);
    expect(describeNode(run, getNode(run, 'boss'), THREE).text).toBe('Beat the boss to clear floor 1 of 3 and climb to floor 2.');
    expect(describeNode({ ...run, floor: 3 }, getNode(run, 'boss'), THREE).text).toBe('The last boss: beat it to win the run.');
  });
  it('fightOutcome puts the floor in where, and names which boss was beaten', () => {
    const run = advanceTo(advanceTo(createRun(3, 'orrin', THREE), 'encounter', THREE), 'reward', THREE);
    const f = currentFight(run)!;
    expect(fightOutcome(f, 9, THREE).where).toBe('Floor 1 · Fight, row 1 of 9');
    const boss = { ...f, nodeType: 'boss' as const, row: 10, enemyId: run.bossIds[0]! };
    expect(fightOutcome(boss, 9, THREE).where).toBe('Floor 1 · Boss');
    expect(fightOutcome(boss, 9, THREE).line).toBe(`You beat ${THREE.enemyById.get(run.bossIds[0]!)!.name}, the boss of floor 1.`);
    expect(fightOutcome({ ...boss, floor: 3 }, 9, THREE).line).toMatch(/, the last boss\.$/);
    const one = currentFight(advanceTo(advanceTo(createRun(3, 'orrin', WEAK), 'encounter', WEAK), 'reward', WEAK))!;
    expect(fightOutcome({ ...one, nodeType: 'boss', row: 10 }, 9, WEAK).line).toMatch(/, the boss\.$/);
    expect(fightOutcome(one, 9, WEAK).where).toBe('Fight, row 1 of 9');
  });
  it('floorClearedView: health from the boss fight to full, the next boss, and what carries over', () => {
    const run = toFloorCleared(7);
    const v = floorClearedView(run, THREE)!;
    expect(v).toMatchObject({ floor: 1, floors: 3, nextFloor: 2, nextIsLast: false, health: run.maxHealth });
    expect(v.boss).toBe(THREE.enemyById.get(run.bossIds[0]!)!.name);
    expect(v.nextBoss).toBe(THREE.enemyById.get(run.bossIds[1]!)!.name);
    expect(v.fightsWon).toBe(run.history.filter((r) => r.floor === 1 && r.winner === 'a').length);
    expect(v.healthText).toBe(`${run.maxHealth} / ${run.maxHealth} (already full)`);
    // Hurt in the boss fight: the record's health after, then full.
    const history = run.history.map((r, i) => (i === run.history.length - 1 ? { ...r, healthAfter: 23 } : r));
    expect(floorClearedView({ ...run, history }, THREE)!.healthText).toBe(`23 / ${run.maxHealth} → ${run.maxHealth} / ${run.maxHealth}`);
    expect(v.carries[0]).toBe(`Your deck: ${deckMakeup(run.deck)}, in the order you set`);
    expect(v.carries).toContain(`${run.gold} gold`);
    const withExtras: RunState = { ...run, bonus: { might: 1 }, reloadMs: 2500 };
    expect(floorClearedView(withExtras, THREE)!.carries).toEqual(expect.arrayContaining(['Every fight starts with 1 Might', 'Your reload: 2.5s (usually 3.0s)']));
    const next = applyAction(run, { type: 'nextFloor' }, THREE);
    expect(floorClearedView(next, THREE)).toBeNull();
    expect(floorClearedView({ ...toFloorCleared(7), floor: 2 }, THREE)!.nextIsLast).toBe(true);
  });
  it('runSummary of a three-floor victory: every floor cleared, its boss and fights', () => {
    const { state } = playRun(7, 'kessa', THREE);
    const s = runSummary(state, THREE);
    expect(s).toMatchObject({ victory: true, reached: 'All 3 floors cleared', floor: 'Floor 3 of 3', endedBy: null });
    expect(s.floors.map((f) => [f.floor, f.reached, f.cleared])).toEqual([[1, true, true], [2, true, true], [3, true, true]]);
    expect(s.floors.map((f) => f.boss)).toEqual(state.bossIds.map((id) => THREE.enemyById.get(id)!.name));
    expect(s.floors.reduce((n, f) => n + f.fightsWon, 0)).toBe(s.fightsWon);
    expect(s.lastBoss).toBe(THREE.enemyById.get(state.bossIds[2]!)!.name);
  });
  it('runSummary of a defeat on floor 2: where, by whom, and the floors not reached', () => {
    const deadly = loadContent({
      cards: THREE.cards,
      characters: THREE.characters,
      enemies: THREE.enemies.map((e) => (e.floor === 2 ? { ...e, health: 999, deck: ['heavy-blow', 'deep-breath'] } : e)),
      rules: THREE.rules,
    });
    const { state } = playRun(7, 'kessa', deadly);
    const s = runSummary(state, deadly);
    const last = state.history[state.history.length - 1]!;
    expect(s.victory).toBe(false);
    expect(s.reached).toBe('Floor 2 of 3, row 1 of 9');
    expect(s.endedBy).toBe(deadly.enemyById.get(last.enemyId)!.name);
    expect(s.endedAt).toBe('Floor 2 · Fight, row 1 of 9');
    expect(s.floors.map((f) => [f.reached, f.cleared])).toEqual([[true, true], [true, false], [false, false]]);
    expect(s.floors[1]).toMatchObject({ fightsWon: 0, fightsFought: 1 });
  });
  it('deckMakeup counts upgraded and duration-changed cards', () => {
    expect(deckMakeup(['strike'])).toBe('1 card');
    expect(deckMakeup(['strike', { cardId: 'guard', upgraded: true }, { cardId: 'jab', durationDeltaMs: 300 }, { cardId: 'jab', upgraded: true, durationDeltaMs: -300 }])).toBe(
      '4 cards, 2 upgraded, 2 with a changed duration',
    );
  });
});

describe('rival fights on the run screens', () => {
  it('the map strip names no opponent; after the fight the rival’s name and deck are shown', () => {
    const content = multiFloor(3);
    let run = toRivalEncounter(createRun(21, 'kessa', { bundled: defaultRivals }, content), content);
    const node = getNode(run, run.path[run.path.length - 1]!);
    const info = describeNode(run, node, content);
    expect(info.title).toBe(`Rival, row ${node.row}`);
    const slot = run.rivals.find((r) => r.nodeId === node.id && r.floor === run.floor)!;
    expect(info.text).not.toContain(slot.snapshot!.name);
    run = applyAction(run, { type: 'startFight' }, content);
    const record = run.history[run.history.length - 1]!;
    const o = fightOutcome(record, run.map.rows, content);
    expect(o.enemyName).toBe(slot.snapshot!.name);
    expect(o.enemyDeck).toHaveLength(slot.snapshot!.deck.length);
    expect(o.where).toContain('Rival fight');
  });
});

describe('climbWords (the character select introduction)', () => {
  it('names the run’s floors', () => {
    expect(climbWords(3)).toBe('climb three floors of fights, each with a boss at the top; beat the last boss to win.');
    expect(climbWords(1)).toBe('climb a floor of fights to its boss.');
    expect(climbWords(12)).toMatch(/^climb 12 floors/);
  });
});
