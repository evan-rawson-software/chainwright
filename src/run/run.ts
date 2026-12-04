// The run (DESIGN.md 5.1 and 5.2) as plain state and pure transitions.

import {
  defaultContent,
  draftOffers,
  forecastPass,
  getCharacter,
  getEnemy,
  instanceErrors,
  instanceKey,
  isUpgraded,
  normalizeInstance,
  resolveCard,
  upgradeInstance,
  type BattleResult,
  type CharacterId,
  type CombatantExtras,
  type Content,
  type DeckEntry,
  type EnemyDef,
  type ForecastExtras,
  type ResolvedCard,
} from '../sim';
import { RunError } from './errors';
import {
  chooseEventOption,
  continueEvent,
  enterEvent,
  leaveEvent,
  pickEventCard,
  remapEventTargets,
  takeEventCard,
} from './eventEngine';
import { eventsOf } from './events';
import { battleOf, fightOpponent, playerExtras, recordFight, rivalOfFight, type FightOpponent, type RivalView } from './fights';
import { findNode, generateMap } from './map';
import { checkRivalSlots, planRivals, rivalHealthFor } from './rivals';
import {
  chooseBoss,
  chooseEnemy,
  chooseEventEnemy,
  fightGoldFor,
  fightKindOf,
  rewardOfferForKind,
  shopStockFor,
} from './seeded';
import { buyCard, buyRemoval, buyUpgrade, leaveShop } from './shop';
import type { FightRecord, MapNode, RivalFight, RivalPools, RivalSlot, RunAction, RunPhase, RunState } from './types';

export { RunError };

// ---------------------------------------------------------------------------
// Starting a run
// ---------------------------------------------------------------------------

/**
 * A new run in the "draft" phase, at full health with an empty deck, on floor 1.
 *
 * `rivals` are the rivals available to the run (DESIGN.md 6.1): the collected list (from run links)
 * and the bundled pool (defaultRivals). Each Rival node of every floor is given its opponent now
 * (planRivals) and the chosen snapshots are stored in the run (`rivals`), so later changes to
 * either list never affect it. Without rivals (or with empty lists) every Rival node fights one of
 * its floor's elites. Illegal snapshots in the lists are ignored.
 *
 *   createRun(seed, 'kessa')                                   // no rivals
 *   createRun(seed, 'kessa', { collected, bundled: defaultRivals })
 *   createRun(seed, 'kessa', content) / createRun(seed, 'kessa', pools, content)
 */
export function createRun(seed: number, characterId: CharacterId, content?: Content): RunState;
export function createRun(seed: number, characterId: CharacterId, rivals: RivalPools, content?: Content): RunState;
export function createRun(seed: number, characterId: CharacterId, a?: RivalPools | Content, b?: Content): RunState {
  const isContent = a !== undefined && 'cardById' in a;
  const content = (isContent ? (a as Content) : b) ?? defaultContent;
  const pools = isContent ? {} : ((a as RivalPools | undefined) ?? {});
  checkStart(seed, characterId, content);
  return startRun(seed, characterId, planRivals(seed, pools, content), content);
}

function checkStart(seed: number, characterId: CharacterId, content: Content): void {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RunError('createRun', 'seed must be an unsigned 32-bit integer');
  }
  if (!content.characterById.has(characterId)) throw new RunError('createRun', `unknown character "${characterId}"`);
}

/**
 * A new run with its Rival slots already chosen (a save's; checked with checkRivalSlots). For
 * loading saves; use createRun to start a run.
 */
export function createRunWithSlots(seed: number, characterId: CharacterId, slots: unknown, content: Content = defaultContent): RunState {
  checkStart(seed, characterId, content);
  return startRun(seed, characterId, checkRivalSlots(seed, slots, content), content);
}

function startRun(seed: number, characterId: CharacterId, rivals: RivalSlot[], content: Content): RunState {
  eventsOf(content); // the events must be valid for this content
  const character = getCharacter(characterId, content);
  const floors = content.rules.run.floors;
  const bossIds = Array.from({ length: floors }, (_, i) => chooseBoss(seed, content, i + 1).id);
  return {
    seed,
    characterId,
    maxHealth: character.startingHealth,
    health: character.startingHealth,
    gold: content.rules.run.startingGold,
    bonus: {},
    reloadMs: content.rules.reloadMs,
    deck: [],
    phase: 'draft',
    floor: 1,
    map: generateMap(seed, content, 1),
    bossId: bossIds[0]!,
    bossIds,
    draftOffers: draftOffers(seed, characterId, undefined, content),
    path: [],
    history: [],
    reward: null,
    shop: null,
    event: null,
    seenEvents: [],
    removalsBought: 0,
    outcome: null,
    rivals,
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

/** The node the player is at on this floor (last of the path), or null before the floor's first choice. */
export function currentNode(state: RunState): MapNode | null {
  const id = state.path[state.path.length - 1];
  return id === undefined ? null : getNode(state, id);
}

/** Row of the current node on this floor (0 before the first node; rows + 1 at the boss). */
export function currentRow(state: RunState): number {
  return currentNode(state)?.row ?? 0;
}

/** Node ids the player may choose now: row 1 at the start of a floor, then the current node's connections. Empty outside "map". */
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

/** The current floor's boss. */
export function bossOf(state: RunState, content: Content = defaultContent): EnemyDef {
  return getEnemy(state.bossId, content);
}

/** The number of floors in a run (rules.run.floors). */
export function floorCount(content: Content = defaultContent): number {
  return content.rules.run.floors;
}

/** A floor's boss (1-based floor). */
export function bossForFloor(state: RunState, floor: number, content: Content = defaultContent): EnemyDef {
  const id = state.bossIds[floor - 1];
  if (id === undefined) throw new RunError('bossForFloor', `no floor ${floor}`);
  return getEnemy(id, content);
}

/** In "floorCleared": the next floor's number and boss. null otherwise. */
export function nextFloorInfo(state: RunState, content: Content = defaultContent): { floor: number; boss: EnemyDef } | null {
  if (state.phase !== 'floorCleared') return null;
  return { floor: state.floor + 1, boss: bossForFloor(state, state.floor + 1, content) };
}

/**
 * The fight being shown or just finished: during "fight" and "reward", and in "over" when the run
 * ended on a fight at the current node. null otherwise.
 */
export function currentFight(state: RunState): FightRecord | null {
  if (state.phase !== 'fight' && state.phase !== 'reward' && state.phase !== 'over') return null;
  const last = state.history[state.history.length - 1];
  if (!last) return null;
  if (state.phase === 'over' && (last.nodeId !== state.path[state.path.length - 1] || last.floor !== state.floor)) return null;
  return last;
}

/** The scripted enemy of currentFight; null for no fight or a rival fight (see currentRival, currentOpponent). */
export function currentEnemy(state: RunState, content: Content = defaultContent): EnemyDef | null {
  const f = currentFight(state);
  return f && !f.rival ? getEnemy(f.enemyId, content) : null;
}

/**
 * The rival of currentFight (DESIGN.md 6.1): its name, character and deck, once the fight has
 * started (during "fight" and "reward", and in "over" after losing to it). null otherwise: nothing
 * about a Rival node's opponent is exposed before its fight starts.
 */
export function currentRival(state: RunState, content: Content = defaultContent): RivalView | null {
  const f = currentFight(state);
  return f ? rivalOfFight(f, content) : null;
}

/** The opponent of currentFight, enemy or rival, in one shape (fightOpponent); null when there is no fight. */
export function currentOpponent(state: RunState, content: Content = defaultContent): FightOpponent | null {
  const f = currentFight(state);
  return f ? fightOpponent(f, content) : null;
}

/** How many Rival nodes the current floor's map has, and how many of them hold a recorded deck (the rest hold elites). */
export function rivalNodeCounts(state: RunState): { nodes: number; withDeck: number } {
  const here = state.rivals.filter((s) => s.floor === state.floor);
  return { nodes: here.length, withDeck: here.filter((s) => s.snapshot !== null).length };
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

/** Deck slots whose card is not yet upgraded (what a rest site may upgrade). */
export function upgradeableSlots(state: RunState): number[] {
  return state.deck.flatMap((e, i) => (isUpgraded(e) ? [] : [i]));
}

/** Whether a rest site may upgrade a card (some card is not yet upgraded). */
export function canUpgradeCard(state: RunState): boolean {
  return upgradeableSlots(state).length > 0;
}

/** A card before and after its upgrade (for the rest site and event choices). Throws if already upgraded. */
export function upgradePreview(entry: DeckEntry, content: Content = defaultContent): { before: ResolvedCard; after: ResolvedCard } {
  return { before: resolveCard(entry, content), after: resolveCard(upgradeInstance(entry, content), content) };
}

/** Split the optional (extras, content) arguments. */
function extrasArgs(a: CombatantExtras | Content | undefined, b: Content | undefined): { extras: CombatantExtras; content: Content } {
  if (a !== undefined && 'cardById' in a) return { extras: {}, content: a };
  return { extras: a ?? {}, content: b ?? defaultContent };
}

/**
 * Slots of a deck whose card fizzles on its first pass (forecastPass), with the player's extras
 * when given (deckFizzles passes the run's own). Empty for an empty deck.
 */
export function firstPassFizzles(deck: readonly DeckEntry[], content?: Content): number[];
export function firstPassFizzles(deck: readonly DeckEntry[], extras: CombatantExtras, content?: Content): number[];
export function firstPassFizzles(deck: readonly DeckEntry[], a?: CombatantExtras | Content, b?: Content): number[] {
  const { extras, content } = extrasArgs(a, b);
  if (deck.length === 0) return [];
  return forecastPass(deck, extras, content)
    .cards.filter((c) => c.fizzles)
    .map((c) => c.slot);
}

/**
 * firstPassFizzles of the run's deck with the player's real extras (starting bonus, reload) and
 * current health (a Bloodied line can change the energy a card has), as the deck screen forecasts it.
 */
export function deckFizzles(state: RunState, content: Content = defaultContent): number[] {
  const extras: ForecastExtras = { ...playerExtras(state, content), health: Math.max(1, state.health), maxHealth: state.maxHealth };
  return firstPassFizzles(state.deck, extras, content);
}

/** The phases in which the deck may be reordered ("between fights"). */
export const REORDER_PHASES: readonly RunPhase[] = ['draft', 'map', 'encounter', 'reward', 'rest', 'shop', 'event', 'floorCleared'];

/** The fights won so far. */
export function fightsWon(state: RunState): number {
  return state.history.filter((f) => f.winner === 'a').length;
}

/** A copy of deck with the card at `from` moved to `to` (for building a reorderDeck action). */
export function moveCard<T extends DeckEntry>(deck: readonly T[], from: number, to: number): T[] {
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
  const logged = copyAction(action, next);
  const last = state.actions[state.actions.length - 1];
  const actions =
    logged.type === 'reorderDeck' && last?.type === 'reorderDeck'
      ? [...state.actions.slice(0, -1), logged]
      : [...state.actions, logged];
  return { ...next, actions };
}

/** A plain copy of a (legal) action with only its own fields; a reorder logs the deck as stored. */
function copyAction(a: RunAction, next: RunState): RunAction {
  switch (a.type) {
    case 'draftPick':
    case 'takeReward':
    case 'restUpgrade':
    case 'buyCard':
    case 'buyRemoval':
    case 'buyUpgrade':
    case 'chooseEventOption':
    case 'pickEventCard':
    case 'takeEventCard':
      return { type: a.type, index: a.index };
    case 'chooseNode':
      return { type: a.type, nodeId: a.nodeId };
    case 'reorderDeck':
      return { type: a.type, deck: next.deck.map((e) => (typeof e === 'string' ? e : { ...e })) };
    default:
      return { type: a.type };
  }
}

/** Start the pending fight: a fight node's (encounter) or an event's. */
function startFight(state: RunState, action: RunAction, content: Content): RunState {
  const node = currentNode(state)!;
  const prev = state.history[state.history.length - 1]?.enemyId ?? null;
  if (state.phase === 'encounter' && node.type === 'rival') {
    const slot = state.rivals.find((s) => s.floor === state.floor && s.nodeId === node.id);
    if (slot?.snapshot && slot.source) {
      const rival: RivalFight = { snapshot: slot.snapshot, source: slot.source, health: rivalHealthFor(node.floor, node.row, content) };
      const record = recordFight(
        state,
        node,
        { kind: 'rival', enemy: null, rival, enemyBonus: null, eventId: null, gold: fightGoldFor(state.seed, node, 'rival', content), cardReward: true },
        content,
      );
      return { ...state, history: [...state.history, record], phase: 'fight' };
    }
    // No snapshot for this floor: one of the floor's elites, exactly as an elite node.
    const record = recordFight(
      state,
      node,
      {
        kind: 'elite',
        enemy: chooseEnemy(state.seed, node, state.bossId, prev, content),
        rival: null,
        enemyBonus: null,
        eventId: null,
        gold: fightGoldFor(state.seed, node, 'elite', content),
        cardReward: true,
      },
      content,
    );
    return { ...state, history: [...state.history, record], phase: 'fight' };
  }
  if (state.phase === 'encounter') {
    const kind = fightKindOf(node)!;
    const record = recordFight(
      state,
      node,
      {
        kind,
        enemy: chooseEnemy(state.seed, node, state.bossId, prev, content),
        rival: null,
        enemyBonus: null,
        eventId: null,
        gold: fightGoldFor(state.seed, node, kind, content),
        cardReward: true,
      },
      content,
    );
    return { ...state, history: [...state.history, record], phase: 'fight' };
  }
  if (state.phase === 'event' && state.event?.step?.kind === 'fight') {
    const ev = state.event;
    const f = state.event.step.effect;
    const kind = f.kind === 'normal' ? 'combat' : 'elite';
    const record = recordFight(
      state,
      node,
      {
        kind,
        enemy: chooseEventEnemy(state.seed, node, f.kind, prev, content),
        rival: null,
        enemyBonus: f.enemyBonus ?? null,
        eventId: ev.eventId,
        gold: f.standardRewards ? fightGoldFor(state.seed, node, kind, content) : 0,
        cardReward: f.standardRewards,
      },
      content,
    );
    return {
      ...state,
      history: [...state.history, record],
      phase: 'fight',
      event: { ...ev, step: null, queue: [...(f.onWin ?? []), ...ev.queue] },
    };
  }
  throw new RunError(
    action.type,
    state.phase === 'event'
      ? 'the event has no fight waiting'
      : `only allowed in the "encounter" phase or at an event's fight (the run is in "${state.phase}")`,
  );
}

/** After a reward (taken or skipped) or a won fight without one: where the run goes next. */
function afterWin(state: RunState, nodeId: string, content: Content): RunState {
  if (state.event && state.event.nodeId === nodeId) return continueEvent(state, content);
  if (getNode(state, nodeId).type !== 'boss') return { ...state, phase: 'map' };
  if (state.floor >= content.rules.run.floors) return { ...state, phase: 'over', outcome: 'victory' };
  return { ...state, health: state.maxHealth, phase: 'floorCleared' };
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
      const moved: RunState = { ...state, path: [...state.path, node.id] };
      switch (node.type) {
        case 'rest':
          return { ...moved, phase: 'rest' };
        case 'shop':
          return {
            ...moved,
            phase: 'shop',
            shop: { nodeId: node.id, items: shopStockFor(state.seed, state.characterId, node, content), removalBought: false, upgradeBought: false },
          };
        case 'event':
          return enterEvent(moved, node, content);
        default:
          return { ...moved, phase: 'encounter' };
      }
    }

    case 'startFight':
      return startFight(state, action, content);

    case 'finishFight': {
      need(state, action, 'fight');
      const f = state.history[state.history.length - 1]!;
      const won = f.winner === 'a';
      let s: RunState = { ...state, health: f.healthAfter };
      if (s.event && f.eventId !== null) {
        s = { ...s, event: { ...s.event, log: [...s.event.log, { kind: 'fight', won, enemyId: f.enemyId }] } };
      }
      if (!won) return { ...s, phase: 'over', outcome: 'defeat' };
      s = { ...s, gold: s.gold + f.gold };
      if (f.cardReward) {
        const node = getNode(state, f.nodeId);
        return {
          ...s,
          phase: 'reward',
          reward: { nodeId: node.id, offer: rewardOfferForKind(state.seed, state.characterId, node, f.nodeType, content), gold: f.gold },
        };
      }
      return afterWin(s, f.nodeId, content);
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
      return afterWin({ ...state, deck, reward: null }, reward.nodeId, content);
    }

    case 'restHeal': {
      need(state, action, 'rest');
      return { ...state, health: state.health + restHealAmount(state, content), phase: 'map' };
    }

    case 'restUpgrade': {
      need(state, action, 'rest');
      const i = needIndex(action, action.index, state.deck.length, 'index');
      if (isUpgraded(state.deck[i]!)) throw new RunError(action.type, `the card at slot ${i} is already upgraded`);
      const deck = [...state.deck];
      deck[i] = upgradeInstance(deck[i]!, content);
      return { ...state, deck, phase: 'map' };
    }

    case 'buyCard':
      return buyCard(state, action.index, content);
    case 'buyRemoval':
      return buyRemoval(state, action.index, content);
    case 'buyUpgrade':
      return buyUpgrade(state, action.index, content);
    case 'leaveShop':
      return leaveShop(state);

    case 'chooseEventOption':
      return chooseEventOption(state, action.index, content);
    case 'pickEventCard':
      return pickEventCard(state, action.index, content);
    case 'takeEventCard':
      return takeEventCard(state, action.index, content);
    case 'leaveEvent':
      return leaveEvent(state);

    case 'nextFloor': {
      need(state, action, 'floorCleared');
      const floor = state.floor + 1;
      return {
        ...state,
        floor,
        map: generateMap(state.seed, content, floor),
        bossId: state.bossIds[floor - 1]!,
        path: [],
        phase: 'map',
      };
    }

    case 'reorderDeck': {
      if (!REORDER_PHASES.includes(state.phase)) {
        throw new RunError(action.type, `the deck can only be reordered between fights (the run is in "${state.phase}")`);
      }
      const next = action.deck;
      if (!Array.isArray(next) || next.some((e) => instanceErrors(e, 'card', content).length > 0)) {
        throw new RunError(action.type, 'the new order must contain exactly the same cards as the deck');
      }
      const deck = next.map((e) => normalizeInstance(e, content));
      if (!sameCards(deck, state.deck.map((e) => normalizeInstance(e, content)))) {
        throw new RunError(action.type, 'the new order must contain exactly the same cards as the deck');
      }
      const event = state.event ? remapEventTargets(state, deck, instanceKey) : null;
      return { ...state, deck, event };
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

/** Same multiset of instances (same card, upgrade and duration change). */
function sameCards(a: readonly DeckEntry[], b: readonly DeckEntry[]): boolean {
  if (a.length !== b.length) return false;
  const count = new Map<string, number>();
  for (const x of b) count.set(instanceKey(x), (count.get(instanceKey(x)) ?? 0) + 1);
  for (const x of a) {
    const k = instanceKey(x);
    const c = count.get(k) ?? 0;
    if (c === 0) return false;
    count.set(k, c - 1);
  }
  return true;
}
