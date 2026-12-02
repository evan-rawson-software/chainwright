// Plain-data types of the one-floor run (DESIGN.md 5.1). Everything here is JSON-compatible.

import type { CharacterId, Winner } from '../sim';

/** combat = normal combat. */
export type NodeType = 'combat' | 'elite' | 'rest' | 'boss';
export type FightNodeType = 'combat' | 'elite' | 'boss';

export interface MapNode {
  /** Stable id: "r{row}l{lane}" (e.g. "r3l2"), or "boss". */
  id: string;
  /** 1..rows for ordinary nodes; rows + 1 for the boss. */
  row: number;
  /** 0..lanes-1, left to right. null for the boss (draw it centred above the last row). */
  lane: number | null;
  type: NodeType;
  /** Ids of the nodes in the next row this node leads to, left to right. The boss has none. */
  next: string[];
}

export interface RunMap {
  /** Rows of ordinary nodes (the boss is above them, at row rows + 1). */
  rows: number;
  /** Lanes per row. */
  lanes: number;
  /** Every node: row 1 first, left to right within a row, the boss last. */
  nodes: MapNode[];
  bossNodeId: string;
}

/**
 * draft:     the opening draft (pick 1 of 3, rules.draft.openingPicks times)
 * map:       choose a node (selectableNodes)
 * encounter: at a combat, elite or boss node; the fight has not started
 * fight:     the fight was simulated and stored; the UI replays it, then sends finishFight
 * reward:    after a win: take one of the offered cards or skip
 * rest:      at a rest site: heal or remove a card
 * over:      the run ended (outcome says how)
 */
export type RunPhase = 'draft' | 'map' | 'encounter' | 'fight' | 'reward' | 'rest' | 'over';

export type RunOutcome = 'victory' | 'defeat';

/** One fight, recorded the moment it starts (its result is fixed then). */
export interface FightRecord {
  nodeId: string;
  row: number;
  nodeType: FightNodeType;
  enemyId: string;
  /** The player's deck, in order, for this fight (for Rival nodes in Stage 4). */
  deck: string[];
  /** Seed passed to simulateBattle. */
  battleSeed: number;
  healthBefore: number;
  maxHealth: number;
  /** The player's health when the fight ended: at least 1 after a win (even a double knockout), at least 0 otherwise. */
  healthAfter: number;
  winner: Winner;
  endMs: number;
}

export interface RewardOffer {
  nodeId: string;
  /** Distinct card ids. */
  offer: string[];
}

export interface RunState {
  seed: number;
  characterId: CharacterId;
  maxHealth: number;
  health: number;
  /** Card ids in play order. */
  deck: string[];
  phase: RunPhase;
  map: RunMap;
  /** The floor's boss, chosen at run start (show its name on the map). */
  bossId: string;
  /** The opening draft's offers, fixed by the seed. deck.length is the number of picks made while in "draft". */
  draftOffers: string[][];
  /** Node ids entered, in order; the last is the current node. */
  path: string[];
  /** Every fight started, in order. */
  history: FightRecord[];
  /** Set in the "reward" phase only. */
  reward: RewardOffer | null;
  /** Set in the "over" phase only. */
  outcome: RunOutcome | null;
  /**
   * Every action applied since createRun, in order (applyAction appends a copy; consecutive
   * reorderDeck actions are collapsed into the last one). The save is this list: loading replays it.
   */
  actions: RunAction[];
}

export type RunAction =
  | { type: 'draftPick'; index: number }
  | { type: 'chooseNode'; nodeId: string }
  | { type: 'startFight' }
  | { type: 'finishFight' }
  | { type: 'takeReward'; index: number }
  | { type: 'skipReward' }
  | { type: 'restHeal' }
  | { type: 'restRemove'; index: number }
  | { type: 'reorderDeck'; deck: string[] };

export type RunActionType = RunAction['type'];
