// The one-floor run (DESIGN.md 5.1) as plain state and pure transitions.

import {
  createRng,
  defaultContent,
  draftOffers,
  enemyCombatant,
  forecastPass,
  generateOfferWith,
  getCharacter,
  getEnemy,
  nextInt,
  nextU32,
  simulateBattle,
  stateAt,
  type BattleResult,
  type CharacterId,
  type Content,
  type EnemyDef,
} from '../sim';
import { findNode, generateMap } from './map';
import { nodeKey, RUN_STREAM } from './streams';
import type {
  FightNodeType,
  FightRecord,
  MapNode,
  RunAction,
  RunPhase,
  RunState,
} from './types';

/** An illegal action, or a call that does not fit the run's current state. */
export class RunError extends Error {
  readonly action: string;
  constructor(action: string, message: string) {
    super(`${action}: ${message}`);
    this.name = 'RunError';
    this.action = action;
  }
}

// ---------------------------------------------------------------------------
// Seeded choices, each a pure function of the seed and the node (plus the previous enemy)
// ---------------------------------------------------------------------------

/** The floor's boss: one of the bosses, chosen from the seed alone. */
export function chooseBoss(seed: number, content: Content = defaultContent): EnemyDef {
  const bosses = content.enemies.filter((e) => e.kind === 'boss');
  return bosses[nextInt(createRng(seed, RUN_STREAM.boss), bosses.length)]!;
}

/** Which normal-enemy tier a row draws from (rules.run.tierRows). */
export function tierForRow(row: number, content: Content = defaultContent) {
  const tr = content.rules.run.tierRows;
  for (const t of ['early', 'middle', 'late'] as const) if (row >= tr[t].from && row <= tr[t].to) return t;
  throw new RunError('tierForRow', `row ${row} is in no tier`);
}

/**
 * The enemy a fight node holds: the boss for the boss node; otherwise drawn from the node's pool
 * (elites, or the row's tier) excluding the previous fight's enemy, from the seed and the node.
 */
export function chooseEnemy(
  seed: number,
  node: MapNode,
  bossId: string,
  previousEnemyId: string | null,
  content: Content = defaultContent,
): EnemyDef {
  if (node.type === 'boss') return getEnemy(bossId, content);
  if (node.type === 'rest') throw new RunError('chooseEnemy', `node ${node.id} is a rest site`);
  const tier = node.type === 'combat' ? tierForRow(node.row, content) : null;
  const pool = content.enemies.filter((e) =>
    node.type === 'elite' ? e.kind === 'elite' : e.kind === 'normal' && e.tier === tier,
  );
  const candidates = pool.filter((e) => e.id !== previousEnemyId);
  return candidates[nextInt(createRng(seed, RUN_STREAM.enemy + nodeKey(node)), candidates.length)]!;
}

/** The reward offer after winning at a node: fixed by the seed and the node. */
export function rewardOfferFor(
  seed: number,
  characterId: CharacterId,
  node: MapNode,
  content: Content = defaultContent,
): string[] {
  if (node.type === 'rest') throw new RunError('rewardOfferFor', `node ${node.id} is a rest site`);
  const weights = content.rules.run.rewardRarityWeights[node.type];
  return generateOfferWith(createRng(seed, RUN_STREAM.reward + nodeKey(node)), characterId, weights, content);
}

/** The seed passed to simulateBattle for a node's fight. */
export function battleSeedFor(seed: number, node: MapNode): number {
  return nextU32(createRng(seed, RUN_STREAM.battle + nodeKey(node)));
}

// ---------------------------------------------------------------------------
// Starting a run
// ---------------------------------------------------------------------------

/** A new run in the "draft" phase, at full health with an empty deck. */
export function createRun(seed: number, characterId: CharacterId, content: Content = defaultContent): RunState {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RunError('createRun', 'seed must be an unsigned 32-bit integer');
  }
  if (!content.characterById.has(characterId)) throw new RunError('createRun', `unknown character "${characterId}"`);
  const character = getCharacter(characterId, content);
  return {
    seed,
    characterId,
    maxHealth: character.startingHealth,
    health: character.startingHealth,
    deck: [],
    phase: 'draft',
    map: generateMap(seed, content),
    bossId: chooseBoss(seed, content).id,
    draftOffers: draftOffers(seed, characterId, undefined, content),
    path: [],
    history: [],
    reward: null,
    outcome: null,
    actions: [],
  };
}

// ---------------------------------------------------------------------------
// Queries for the UI
// ---------------------------------------------------------------------------

export function getNode(state: RunState, id: string): MapNode {
  const n = findNode(state.map, id);
  if (!n) throw new RunError('getNode', `no node "${id}"`);
  return n;
}

/** The node the player is at (last of the path), or null before the first choice. */
export function currentNode(state: RunState): MapNode | null {
  const id = state.path[state.path.length - 1];
  return id === undefined ? null : getNode(state, id);
}

/** Row of the current node (0 before the first node; rows + 1 at the boss). */
export function currentRow(state: RunState): number {
  return currentNode(state)?.row ?? 0;
}

/** Node ids the player may choose now: row 1 at the start, then the current node's connections. Empty outside "map". */
export function selectableNodes(state: RunState): string[] {
  if (state.phase !== 'map') return [];
  const cur = currentNode(state);
  if (!cur) return state.map.nodes.filter((n) => n.row === 1).map((n) => n.id);
  return [...cur.next];
}

/** The opening-draft offer to pick from now, or null outside "draft". */
export function currentDraftOffer(state: RunState): string[] | null {
  return state.phase === 'draft' ? (state.draftOffers[state.deck.length] ?? null) : null;
}

export function bossOf(state: RunState, content: Content = defaultContent): EnemyDef {
  return getEnemy(state.bossId, content);
}

/**
 * The fight being shown or just finished: during "fight" and "reward", and in "over" when the run
 * ended on a fight (always, in Stage 2). null otherwise.
 */
export function currentFight(state: RunState): FightRecord | null {
  if (state.phase !== 'fight' && state.phase !== 'reward' && state.phase !== 'over') return null;
  const last = state.history[state.history.length - 1];
  if (!last) return null;
  if (state.phase === 'over' && last.nodeId !== state.path[state.path.length - 1]) return null;
  return last;
}

export function currentEnemy(state: RunState, content: Content = defaultContent): EnemyDef | null {
  const f = currentFight(state);
  return f ? getEnemy(f.enemyId, content) : null;
}

const battleCache = new WeakMap<FightRecord, BattleResult>();

/**
 * The full BattleResult of a recorded fight, for replaying with stateAt. The outcome stored in the
 * record (winner, healthAfter) is what the run uses; this re-runs the deterministic simulation from
 * the record (cached per record), so the save stays small.
 */
export function battleOf(record: FightRecord, content: Content = defaultContent): BattleResult {
  const hit = battleCache.get(record);
  if (hit) return hit;
  const r = simulateFight(record.deck, record.healthBefore, record.maxHealth, getEnemy(record.enemyId, content), record.battleSeed, content);
  battleCache.set(record, r);
  return r;
}

/** The BattleResult of currentFight, or null. */
export function currentBattle(state: RunState, content: Content = defaultContent): BattleResult | null {
  const f = currentFight(state);
  return f ? battleOf(f, content) : null;
}

/** Health a rest-site heal would restore now (rules.run.restHealPercent of max, rounded down, up to the missing health). */
export function restHealAmount(state: RunState, content: Content = defaultContent): number {
  const want = Math.floor((state.maxHealth * content.rules.run.restHealPercent) / 100);
  return Math.max(0, Math.min(want, state.maxHealth - state.health));
}

/** Whether a rest site may remove a card (the deck never goes below 1 card). */
export function canRemoveCard(state: RunState): boolean {
  return state.deck.length > 1;
}

/** Slots of a deck whose card fizzles on its first pass (forecastPass). Empty for an empty deck. */
export function firstPassFizzles(deck: readonly string[], content: Content = defaultContent): number[] {
  if (deck.length === 0) return [];
  return forecastPass(deck, content)
    .cards.filter((c) => c.fizzles)
    .map((c) => c.slot);
}

/** The phases in which the deck may be reordered ("between fights"). */
export const REORDER_PHASES: readonly RunPhase[] = ['draft', 'map', 'encounter', 'reward', 'rest'];

/** The fights won so far. */
export function fightsWon(state: RunState): number {
  return state.history.filter((f) => f.winner === 'a').length;
}

/** A copy of deck with the card at `from` moved to `to` (for building a reorderDeck action). */
export function moveCard(deck: readonly string[], from: number, to: number): string[] {
  const out = [...deck];
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= out.length || to >= out.length) {
    throw new RunError('moveCard', `slots must be in 0..${out.length - 1}`);
  }
  const [card] = out.splice(from, 1);
  out.splice(to, 0, card!);
  return out;
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

function simulateFight(
  deck: readonly string[],
  health: number,
  maxHealth: number,
  enemy: EnemyDef,
  battleSeed: number,
  content: Content,
): BattleResult {
  return simulateBattle(
    { seed: battleSeed, a: { deck: [...deck], health, maxHealth }, b: enemyCombatant(enemy) },
    content,
  );
}

/** Run a fight and record it. */
function recordFight(state: RunState, node: MapNode, previousEnemyId: string | null, content: Content): { record: FightRecord; result: BattleResult } {
  const enemy = chooseEnemy(state.seed, node, state.bossId, previousEnemyId, content);
  const battleSeed = battleSeedFor(state.seed, node);
  const result = simulateFight(state.deck, state.health, state.maxHealth, enemy, battleSeed, content);
  const finalHealth = stateAt(result, result.endMs, content).a.health;
  const record: FightRecord = {
    nodeId: node.id,
    row: node.row,
    nodeType: node.type as FightNodeType,
    enemyId: enemy.id,
    deck: [...state.deck],
    battleSeed,
    healthBefore: state.health,
    maxHealth: state.maxHealth,
    // A win in a double knockout can leave the player at 0 or below (DESIGN.md 2.7): the fight is
    // still won, and the player carries on at 1 health. A loss or draw records 0 at the lowest.
    healthAfter: result.winner === 'a' ? Math.max(1, finalHealth) : Math.max(0, finalHealth),
    winner: result.winner,
    endMs: result.endMs,
  };
  return { record, result };
}

function need(state: RunState, action: RunAction, phase: RunPhase): void {
  if (state.phase !== phase) {
    throw new RunError(action.type, `only allowed in the "${phase}" phase (the run is in "${state.phase}")`);
  }
}

function needIndex(action: RunAction, index: unknown, length: number, what: string): number {
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= length) {
    throw new RunError(action.type, `${what} must be an integer in 0..${length - 1}`);
  }
  return index;
}

/**
 * Apply one player action and return the new state. Pure: `state` is never modified, and the same
 * state and action always give a deeply equal result. Throws RunError on an illegal action.
 * The new state's `actions` ends with a copy of the action (a reorderDeck right after another
 * reorderDeck replaces it).
 */
export function applyAction(state: RunState, action: RunAction, content: Content = defaultContent): RunState {
  const next = transition(state, action, content);
  const logged = copyAction(action);
  const last = state.actions[state.actions.length - 1];
  const actions =
    logged.type === 'reorderDeck' && last?.type === 'reorderDeck'
      ? [...state.actions.slice(0, -1), logged]
      : [...state.actions, logged];
  return { ...next, actions };
}

/** A plain copy of a (legal) action with only its own fields. */
function copyAction(a: RunAction): RunAction {
  switch (a.type) {
    case 'draftPick':
    case 'takeReward':
    case 'restRemove':
      return { type: a.type, index: a.index };
    case 'chooseNode':
      return { type: a.type, nodeId: a.nodeId };
    case 'reorderDeck':
      return { type: a.type, deck: [...a.deck] };
    default:
      return { type: a.type };
  }
}

function transition(state: RunState, action: RunAction, content: Content): RunState {
  switch (action.type) {
    case 'draftPick': {
      need(state, action, 'draft');
      const offer = state.draftOffers[state.deck.length]!;
      const i = needIndex(action, action.index, offer.length, 'index');
      const deck = [...state.deck, offer[i]!];
      return { ...state, deck, phase: deck.length >= state.draftOffers.length ? 'map' : 'draft' };
    }

    case 'chooseNode': {
      need(state, action, 'map');
      if (!selectableNodes(state).includes(action.nodeId)) {
        throw new RunError(action.type, `node "${String(action.nodeId)}" is not selectable now (selectable: ${selectableNodes(state).join(', ')})`);
      }
      const node = getNode(state, action.nodeId);
      return { ...state, path: [...state.path, node.id], phase: node.type === 'rest' ? 'rest' : 'encounter' };
    }

    case 'startFight': {
      need(state, action, 'encounter');
      const node = currentNode(state)!;
      const prev = state.history[state.history.length - 1]?.enemyId ?? null;
      const { record } = recordFight(state, node, prev, content);
      return { ...state, history: [...state.history, record], phase: 'fight' };
    }

    case 'finishFight': {
      need(state, action, 'fight');
      const f = state.history[state.history.length - 1]!;
      if (f.winner !== 'a') return { ...state, health: f.healthAfter, phase: 'over', outcome: 'defeat' };
      const node = getNode(state, f.nodeId);
      return {
        ...state,
        health: f.healthAfter,
        phase: 'reward',
        reward: { nodeId: node.id, offer: rewardOfferFor(state.seed, state.characterId, node, content) },
      };
    }

    case 'takeReward':
    case 'skipReward': {
      need(state, action, 'reward');
      const reward = state.reward!;
      let deck = state.deck;
      if (action.type === 'takeReward') {
        const i = needIndex(action, action.index, reward.offer.length, 'index');
        deck = [...deck, reward.offer[i]!];
      }
      const atBoss = getNode(state, reward.nodeId).type === 'boss';
      return atBoss
        ? { ...state, deck, reward: null, phase: 'over', outcome: 'victory' }
        : { ...state, deck, reward: null, phase: 'map' };
    }

    case 'restHeal': {
      need(state, action, 'rest');
      return { ...state, health: state.health + restHealAmount(state, content), phase: 'map' };
    }

    case 'restRemove': {
      need(state, action, 'rest');
      if (!canRemoveCard(state)) throw new RunError(action.type, 'the deck can never go below 1 card');
      const i = needIndex(action, action.index, state.deck.length, 'index');
      return { ...state, deck: state.deck.filter((_, j) => j !== i), phase: 'map' };
    }

    case 'reorderDeck': {
      if (!REORDER_PHASES.includes(state.phase)) {
        throw new RunError(action.type, `the deck can only be reordered between fights (the run is in "${state.phase}")`);
      }
      const next = action.deck;
      if (!Array.isArray(next) || !sameCards(next, state.deck)) {
        throw new RunError(action.type, 'the new order must contain exactly the same cards as the deck');
      }
      return { ...state, deck: [...next] };
    }

    default: {
      const unknown: { type?: unknown } = action;
      throw new RunError(String(unknown.type), 'unknown action');
    }
  }
}

/** applyAction that returns an error message instead of throwing. */
export function tryApplyAction(
  state: RunState,
  action: RunAction,
  content: Content = defaultContent,
): { ok: true; state: RunState } | { ok: false; error: string } {
  try {
    return { ok: true, state: applyAction(state, action, content) };
  } catch (e) {
    if (e instanceof RunError) return { ok: false, error: e.message };
    throw e;
  }
}

function sameCards(a: readonly unknown[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const count = new Map<unknown, number>();
  for (const x of b) count.set(x, (count.get(x) ?? 0) + 1);
  for (const x of a) {
    const c = count.get(x) ?? 0;
    if (c === 0) return false;
    count.set(x, c - 1);
  }
  return true;
}
