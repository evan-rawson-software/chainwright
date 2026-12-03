// Running and recording a fight: the player's extras (permanent starting bonus and reload), the
// enemy with any extra bonus from an event, and the stored record a battle is replayed from.

import {
  defaultContent,
  enemyCombatant,
  getCharacter,
  getEnemy,
  simulateBattle,
  stateAt,
  type BattleResult,
  type CharacterId,
  type CombatantExtras,
  type Combatant,
  type Content,
  type DeckEntry,
  type EnemyDef,
  type StartingBonus,
} from '../sim';
import { battleSeedFor } from './seeded';
import type { FightNodeType, FightRecord, MapNode, RivalFight, RivalSource, RunState } from './types';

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

/** The opponent's side of a battle: a scripted enemy (with any extra bonus from an event), or a rival. */
type Opponent = { enemy: EnemyDef; enemyBonus: StartingBonus | null } | { rival: RivalFight };

function opponentCombatant(o: Opponent, content: Content): Combatant {
  if ('rival' in o) {
    const { snapshot, health } = o.rival;
    return { deck: [...snapshot.deck], health, maxHealth: health, ...extrasOf(snapshot.bonus, snapshot.reloadMs, content) };
  }
  const b = enemyCombatant(o.enemy);
  if (o.enemyBonus && !isEmptyBonus(o.enemyBonus)) b.bonus = addBonus(o.enemy.bonus, o.enemyBonus, content);
  return b;
}

function simulate(
  deck: readonly DeckEntry[],
  health: number,
  maxHealth: number,
  extras: CombatantExtras,
  opponent: Opponent,
  battleSeed: number,
  content: Content,
): BattleResult {
  const b = opponentCombatant(opponent, content);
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
    record.rival ? { rival: record.rival } : { enemy: getEnemy(record.enemyId, content), enemyBonus: record.enemyBonus },
    record.battleSeed,
    content,
  );
  battleCache.set(record, r);
  return r;
}

/** The prefix of a rival fight's enemyId ("rival:kessa"); never a content id (ids are kebab-case). */
export const RIVAL_ENEMY_PREFIX = 'rival:';

export interface FightSetup {
  kind: FightNodeType;
  /** The scripted enemy, or null for a rival fight. */
  enemy: EnemyDef | null;
  /** The rival (kind "rival"), else null. */
  rival: RivalFight | null;
  enemyBonus: StartingBonus | null;
  eventId: string | null;
  gold: number;
  cardReward: boolean;
}

/** Run a fight at a node with the player's current deck, health and extras, and record it. */
export function recordFight(state: RunState, node: MapNode, setup: FightSetup, content: Content): FightRecord {
  const battleSeed = battleSeedFor(state.seed, node);
  const enemyBonus = setup.enemyBonus && !isEmptyBonus(setup.enemyBonus) ? addBonus(setup.enemyBonus, null, content) : null;
  const opponent: Opponent = setup.rival ? { rival: setup.rival } : { enemy: setup.enemy!, enemyBonus };
  const result = simulate(state.deck, state.health, state.maxHealth, playerExtras(state, content), opponent, battleSeed, content);
  const finalHealth = stateAt(result, result.endMs, content).a.health;
  const record: FightRecord = {
    floor: state.floor,
    nodeId: node.id,
    row: node.row,
    nodeType: setup.kind,
    eventId: setup.eventId,
    enemyId: setup.rival ? `${RIVAL_ENEMY_PREFIX}${setup.rival.snapshot.characterId}` : setup.enemy!.id,
    rival: setup.rival,
    enemyBonus: setup.rival ? null : enemyBonus,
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

// ---------------------------------------------------------------------------
// The opponent, for screens (DESIGN.md 6.1: nothing about it is shown before the fight starts)
// ---------------------------------------------------------------------------

/** A rival as screens show it once its fight has started. */
export interface RivalView {
  /** The display name (plain text, at most 20 characters). */
  name: string;
  characterId: CharacterId;
  /** "Kessa" and "the Duelist". */
  characterName: string;
  characterTitle: string;
  /** Where the deck was recorded in its own run. */
  recordedFloor: number;
  recordedRow: number;
  /** The rival's deck in play order. */
  deck: DeckEntry[];
  /** The rival's permanent starting bonus ({} = none) and reload, as recorded. */
  bonus: StartingBonus;
  reloadMs: number;
  /** The rival's health in this fight (from the rules, by the node's floor and row). */
  health: number;
  /** "collected" (from a run link) or "bundled". */
  source: RivalSource;
}

/** The rival of a recorded rival fight, or null for any other fight. */
export function rivalOfFight(record: FightRecord, content: Content = defaultContent): RivalView | null {
  const r = record.rival;
  if (!r) return null;
  const ch = getCharacter(r.snapshot.characterId, content);
  return {
    name: r.snapshot.name,
    characterId: r.snapshot.characterId,
    characterName: ch.name,
    characterTitle: ch.title,
    recordedFloor: r.snapshot.floor,
    recordedRow: r.snapshot.row,
    deck: [...r.snapshot.deck],
    bonus: { ...r.snapshot.bonus },
    reloadMs: r.snapshot.reloadMs,
    health: r.health,
    source: r.source,
  };
}

/** Whoever the player fought in a recorded fight: a scripted enemy or a rival, in one shape. */
export interface FightOpponent {
  kind: 'enemy' | 'rival';
  /** The enemy's name, or the rival's display name. */
  name: string;
  /** An enemy's plan; for a rival, its character and where the deck was recorded. */
  plan: string;
  /** Starting (and maximum) health in this fight. */
  health: number;
  /** The deck it fought with, in order. */
  deck: DeckEntry[];
  /** Its starting bonus in this fight (an enemy's own plus any an event gave it; a rival's recorded one). */
  bonus: StartingBonus;
  reloadMs: number;
  /** Set for a scripted enemy. */
  enemy: EnemyDef | null;
  /** Set for a rival. */
  rival: RivalView | null;
}

/** The opponent of a recorded fight (use this instead of getEnemy(record.enemyId), which fails for a rival). */
export function fightOpponent(record: FightRecord, content: Content = defaultContent): FightOpponent {
  const rival = rivalOfFight(record, content);
  if (rival) {
    return {
      kind: 'rival',
      name: rival.name,
      plan: `A rival: ${rival.characterName}, ${rival.characterTitle}, with a deck recorded on floor ${rival.recordedFloor}, row ${rival.recordedRow} of another run.`,
      health: rival.health,
      deck: [...rival.deck],
      bonus: { ...rival.bonus },
      reloadMs: rival.reloadMs,
      enemy: null,
      rival,
    };
  }
  const enemy = getEnemy(record.enemyId, content);
  return {
    kind: 'enemy',
    name: enemy.name,
    plan: enemy.plan,
    health: enemy.health,
    deck: [...enemy.deck],
    bonus: addBonus(enemy.bonus, record.enemyBonus, content),
    reloadMs: content.rules.reloadMs,
    enemy,
    rival: null,
  };
}
