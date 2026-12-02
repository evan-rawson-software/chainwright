// Running and recording a fight: the player's extras (permanent starting bonus and reload), the
// enemy with any extra bonus from an event, and the stored record a battle is replayed from.

import {
  defaultContent,
  enemyCombatant,
  getEnemy,
  simulateBattle,
  stateAt,
  type BattleResult,
  type CombatantExtras,
  type Content,
  type DeckEntry,
  type EnemyDef,
  type StartingBonus,
} from '../sim';
import { battleSeedFor } from './seeded';
import type { FightNodeType, FightRecord, MapNode, RunState } from './types';

const BONUS_KEYS = ['block', 'might', 'thorns', 'energy'] as const;

/** Two starting bonuses added together, each field capped at rules.statCap; only positive fields kept. */
export function addBonus(a: StartingBonus | null | undefined, b: StartingBonus | null | undefined, content: Content = defaultContent): StartingBonus {
  const out: StartingBonus = {};
  for (const k of BONUS_KEYS) {
    const v = Math.min(content.rules.statCap, (a?.[k] ?? 0) + (b?.[k] ?? 0));
    if (v > 0) out[k] = v;
  }
  return out;
}

/** Whether a bonus has no positive field. */
export function isEmptyBonus(b: StartingBonus | null | undefined): boolean {
  return !b || BONUS_KEYS.every((k) => !b[k]);
}

/** The combatant extras for a bonus and reload: only what differs from the defaults is given. */
function extrasOf(bonus: StartingBonus, reloadMs: number, content: Content): CombatantExtras {
  const out: CombatantExtras = {};
  if (!isEmptyBonus(bonus)) out.bonus = { ...bonus };
  if (reloadMs !== content.rules.reloadMs) out.reloadMs = reloadMs;
  return out;
}

/**
 * The player's extras for the next fight (and for forecastPass / passLengthMs): the permanent
 * starting bonus and reload events gave. `{}` when there are none.
 */
export function playerExtras(state: RunState, content: Content = defaultContent): CombatantExtras {
  return extrasOf(state.bonus, state.reloadMs, content);
}

function simulate(
  deck: readonly DeckEntry[],
  health: number,
  maxHealth: number,
  extras: CombatantExtras,
  enemy: EnemyDef,
  enemyBonus: StartingBonus | null,
  battleSeed: number,
  content: Content,
): BattleResult {
  const b = enemyCombatant(enemy);
  if (enemyBonus && !isEmptyBonus(enemyBonus)) b.bonus = addBonus(enemy.bonus, enemyBonus, content);
  return simulateBattle({ seed: battleSeed, a: { deck: [...deck], health, maxHealth, ...extras }, b }, content);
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
  const r = simulate(
    record.deck,
    record.healthBefore,
    record.maxHealth,
    extrasOf(record.bonus, record.reloadMs, content),
    getEnemy(record.enemyId, content),
    record.enemyBonus,
    record.battleSeed,
    content,
  );
  battleCache.set(record, r);
  return r;
}

export interface FightSetup {
  kind: FightNodeType;
  enemy: EnemyDef;
  enemyBonus: StartingBonus | null;
  eventId: string | null;
  gold: number;
  cardReward: boolean;
}

/** Run a fight at a node with the player's current deck, health and extras, and record it. */
export function recordFight(state: RunState, node: MapNode, setup: FightSetup, content: Content): FightRecord {
  const battleSeed = battleSeedFor(state.seed, node);
  const enemyBonus = setup.enemyBonus && !isEmptyBonus(setup.enemyBonus) ? addBonus(setup.enemyBonus, null, content) : null;
  const result = simulate(state.deck, state.health, state.maxHealth, playerExtras(state, content), setup.enemy, enemyBonus, battleSeed, content);
  const finalHealth = stateAt(result, result.endMs, content).a.health;
  const record: FightRecord = {
    floor: state.floor,
    nodeId: node.id,
    row: node.row,
    nodeType: setup.kind,
    eventId: setup.eventId,
    enemyId: setup.enemy.id,
    enemyBonus,
    deck: [...state.deck],
    bonus: { ...state.bonus },
    reloadMs: state.reloadMs,
    battleSeed,
    healthBefore: state.health,
    maxHealth: state.maxHealth,
    // A win in a double knockout can leave the player at 0 or below (DESIGN.md 2.7): the fight is
    // still won, and the player carries on at 1 health. A loss or draw records 0 at the lowest.
    healthAfter: result.winner === 'a' ? Math.max(1, finalHealth) : Math.max(0, finalHealth),
    winner: result.winner,
    endMs: result.endMs,
    gold: setup.gold,
    cardReward: setup.cardReward,
  };
  battleCache.set(record, result);
  return record;
}
