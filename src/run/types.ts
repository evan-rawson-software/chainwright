// Plain-data types of the run (DESIGN.md 5.1, 5.2). Everything here is JSON-compatible.

import type {
  CardType,
  CharacterId,
  DeckEntry,
  Owner,
  Rarity,
  Rng,
  StartingBonus,
  Winner,
} from '../sim';

/** combat = normal combat; rival = a Rival node (DESIGN.md 6.1). */
export type NodeType = 'combat' | 'elite' | 'rival' | 'rest' | 'event' | 'shop' | 'boss';
/**
 * The kind of a fight: "rival" is a fight against a recorded deck. A Rival node with no snapshot
 * fights one of its floor's elites instead, and that fight is an "elite" one.
 */
export type FightNodeType = 'combat' | 'elite' | 'rival' | 'boss';

export interface MapNode {
  /** Stable id within a floor: "r{row}l{lane}" (e.g. "r3l2"), or "boss". */
  id: string;
  /** The floor this node is on (1-based). */
  floor: number;
  /** 1..rows for ordinary nodes; rows + 1 for the boss. */
  row: number;
  /** 0..lanes-1, left to right. null for the boss (draw it centred above the last row). */
  lane: number | null;
  type: NodeType;
  /** Ids of the nodes in the next row this node leads to, left to right. The boss has none. */
  next: string[];
}

export interface RunMap {
  /** The floor this map is (1-based). */
  floor: number;
  /** Rows of ordinary nodes (the boss is above them, at row rows + 1). */
  rows: number;
  /** Lanes per row. */
  lanes: number;
  /** Every node: row 1 first, left to right within a row, the boss last. */
  nodes: MapNode[];
  bossNodeId: string;
}

/**
 * draft:        the opening draft (pick 1 of 3, rules.draft.openingPicks times)
 * map:          choose a node (selectableNodes)
 * encounter:    at a combat, elite or boss node; the fight has not started
 * fight:        the fight was simulated and stored; the UI replays it, then sends finishFight
 * reward:       after a win: take one of the offered cards or skip
 * rest:         at a rest site: heal or upgrade a card
 * shop:         at a shop: buy cards, card removal and a card upgrade, then leave
 * event:        at an event: choose, answer its card choices, maybe start its fight, then leave
 * floorCleared: the floor's boss is beaten and more floors remain; health is full; nextFloor goes on
 * over:         the run ended (outcome says how)
 */
export type RunPhase =
  | 'draft'
  | 'map'
  | 'encounter'
  | 'fight'
  | 'reward'
  | 'rest'
  | 'shop'
  | 'event'
  | 'floorCleared'
  | 'over';

export type RunOutcome = 'victory' | 'defeat';

// ---------------------------------------------------------------------------
// Rivals (DESIGN.md 6.1)
// ---------------------------------------------------------------------------

/**
 * One recorded deck: what a player was fighting with at one fight of their run. Plain JSON; a
 * snapshot from anywhere outside the run module is validated with validateRivalSnapshot.
 */
export interface RivalSnapshot {
  characterId: CharacterId;
  /** The floor (1-based) and row (in rules.run.rivals.rows) of the fight it was recorded at. */
  floor: number;
  row: number;
  /** The deck in play order, in the sim's canonical form (plain ids, or instances). */
  deck: DeckEntry[];
  /** The player's permanent starting bonus then (only positive fields; {} = none). */
  bonus: StartingBonus;
  /** The player's reload then, in ms. */
  reloadMs: number;
  /** The display name chosen by the player who shared it: plain text, at most 20 characters (sanitizeRivalName). */
  name: string;
}

/** Where a run's rival came from: a run link the player collected, or the bundled pool. */
export type RivalSource = 'collected' | 'bundled';

/** The rivals available to a new run (DESIGN.md 6.1). Either list may be empty or absent. */
export interface RivalPools {
  /** Rivals collected from run links (preferred). */
  collected?: readonly RivalSnapshot[];
  /** The bundled pool (defaultRivals). */
  bundled?: readonly RivalSnapshot[];
}

/**
 * One Rival node's opponent, chosen when the run starts and stored with it. `snapshot` null: the
 * node fights one of its floor's elites instead. Screens must not read this before the fight
 * starts (use currentRival / fightOpponent once it has).
 */
export interface RivalSlot {
  floor: number;
  nodeId: string;
  snapshot: RivalSnapshot | null;
  /** Where the snapshot came from; null when there is none. */
  source: RivalSource | null;
}

/** A rival as fought: the snapshot and the health the rules gave it at the node. */
export interface RivalFight {
  snapshot: RivalSnapshot;
  source: RivalSource;
  /** From rules.run.rivals.health by the node's floor and row. */
  health: number;
}

/** One fight, recorded the moment it starts (its result is fixed then). */
export interface FightRecord {
  floor: number;
  nodeId: string;
  row: number;
  /** The kind of fight: a fight node's type, or for an event fight "combat" (normal) or "elite". */
  nodeType: FightNodeType;
  /** The event that started this fight, or null for a fight node. */
  eventId: string | null;
  /** The scripted enemy's id; for a rival fight, "rival:" and the rival's character (never a content id). */
  enemyId: string;
  /** The rival fought (nodeType "rival"), else null. */
  rival: RivalFight | null;
  /** The extra starting bonus an event gave the enemy, on top of its own (null when none). */
  enemyBonus: StartingBonus | null;
  /** The player's deck, in order, for this fight (for Rival nodes in Stage 4). */
  deck: DeckEntry[];
  /** The player's permanent starting bonus for this fight ({} when none). */
  bonus: StartingBonus;
  /** The player's reload for this fight, in ms. */
  reloadMs: number;
  /** Seed passed to simulateBattle. */
  battleSeed: number;
  healthBefore: number;
  maxHealth: number;
  /** The player's health when the fight ended: at least 1 after a win (even a double knockout), at least 0 otherwise. */
  healthAfter: number;
  winner: Winner;
  endMs: number;
  /** Gold a win pays (fixed by the seed and the node; 0 when the fight gives no standard rewards). */
  gold: number;
  /** Whether a win offers the card reward. */
  cardReward: boolean;
}

export interface RewardOffer {
  nodeId: string;
  /** Distinct card ids. */
  offer: string[];
  /** The gold the fight just paid (already added to RunState.gold). */
  gold: number;
}

// ---------------------------------------------------------------------------
// Shops (DESIGN.md 5.2)
// ---------------------------------------------------------------------------

export interface ShopItem {
  cardId: string;
  price: number;
  bought: boolean;
}

export interface ShopState {
  nodeId: string;
  /** The stock, fixed by the seed and the node: character cards first, then neutral. */
  items: ShopItem[];
  /** Card removal can be bought once per visit. */
  removalBought: boolean;
  /** A card upgrade can be bought once per visit (Part B). */
  upgradeBought: boolean;
}

// ---------------------------------------------------------------------------
// Events (content/events.json)
// ---------------------------------------------------------------------------

/** A card is eligible only if it matches every field given. */
export interface CardFilter {
  type?: CardType;
  owner?: Owner;
  rarity?: Rarity;
  /** The card's current (effective) duration is at least this. */
  minDurationMs?: number;
  /** The card's current (effective) duration is at most this. */
  maxDurationMs?: number;
  upgraded?: boolean;
}

export type CardTargetMode = 'choose' | 'random' | 'same';

/** The event effects that target cards in the deck. */
export type CardOp = 'removeCard' | 'upgradeCard' | 'duplicateCard' | 'transformCard' | 'changeDuration';

export interface ChanceOutcome {
  weight: number;
  effects: EventEffect[];
  outcome: string;
}

export type EventEffect =
  | { op: 'heal'; amount: number }
  | { op: 'loseHealth'; amount: number }
  | { op: 'changeMaxHealth'; amount: number }
  | { op: 'gainGold'; amount: number }
  | { op: 'loseGold'; amount: number }
  | { op: 'addCard'; card: string }
  | {
      op: 'addRandomCard';
      count?: number;
      choiceOf?: number;
      rarity?: Rarity;
      pool?: 'character' | 'neutral';
      type?: CardType;
    }
  | { op: 'removeCard'; count?: number; mode: CardTargetMode; filter?: CardFilter }
  | { op: 'upgradeCard'; count?: number; mode: CardTargetMode; filter?: CardFilter }
  | { op: 'duplicateCard'; mode: CardTargetMode; filter?: CardFilter }
  | { op: 'transformCard'; mode: CardTargetMode; filter?: CardFilter }
  | { op: 'changeDuration'; amountMs: number; mode: CardTargetMode; filter?: CardFilter }
  | {
      op: 'fight';
      kind: 'normal' | 'elite';
      enemyBonus?: StartingBonus;
      standardRewards: boolean;
      onWin?: EventEffect[];
    }
  | { op: 'chance'; outcomes: ChanceOutcome[] }
  | ({ op: 'startingBonus' } & StartingBonus)
  | { op: 'changeReload'; amountMs: number };

export type EventEffectOp = EventEffect['op'];

export type EventRequirement =
  | { kind: 'character'; ids: CharacterId[] }
  | { kind: 'floor'; floors: number[] }
  | { kind: 'goldAtLeast'; amount: number }
  | { kind: 'healthAbove'; amount: number }
  | { kind: 'deckHasCards'; atLeast: number; filter?: CardFilter };

export type EventRequirementKind = EventRequirement['kind'];

export interface EventChoiceDef {
  label: string;
  /** A plain statement of exactly what the choice does (odds included). */
  summary: string;
  requires?: EventRequirement[];
  effects: EventEffect[];
  /** Shown as soon as the choice is made, before any fight it starts. */
  outcome: string;
}

export interface EventDef {
  id: string;
  name: string;
  text: string;
  /** Every entry must hold for the event to be drawn. */
  requires?: EventRequirement[];
  choices: EventChoiceDef[];
}

/**
 * The step an event waits on, if any:
 * - chooseCard: the player picks a deck slot for a card-targeting effect with mode "choose"
 *   (pickEventCard). `remaining` counts the picks still to make for this effect.
 * - takeCard: the player takes one of `offer` (takeEventCard); addRandomCard with choiceOf > 1.
 *   `remaining` counts the picks still to make, this one included.
 * - fight: the event's fight is ready; startFight starts it (its result is fixed then).
 */
export type EventStep =
  | {
      kind: 'chooseCard';
      op: CardOp;
      remaining: number;
      filter: CardFilter | null;
      /** changeDuration only: the change in ms. */
      amountMs: number | null;
      /** Slots already targeted by this effect (after its changes), for a later "same". */
      targets: number[];
    }
  | {
      kind: 'takeCard';
      offer: string[];
      remaining: number;
      /** The effect, to draw the next offer when more picks remain. */
      effect: Extract<EventEffect, { op: 'addRandomCard' }>;
    }
  | { kind: 'fight'; effect: Extract<EventEffect, { op: 'fight' }> };

/** What an event did, in order, for the outcome screen. */
export type EventLogEntry =
  | { kind: 'health'; amount: number }
  | { kind: 'maxHealth'; amount: number }
  | { kind: 'gold'; amount: number }
  | { kind: 'cardAdded'; entry: DeckEntry; slot: number }
  | { kind: 'cardRemoved'; entry: DeckEntry; slot: number }
  | { kind: 'cardUpgraded'; before: DeckEntry; after: DeckEntry; slot: number }
  | { kind: 'cardDuplicated'; entry: DeckEntry; slot: number }
  | { kind: 'cardTransformed'; before: DeckEntry; after: DeckEntry; slot: number }
  | { kind: 'durationChanged'; before: DeckEntry; after: DeckEntry; slot: number }
  | { kind: 'startingBonus'; bonus: StartingBonus }
  | { kind: 'reload'; before: number; after: number }
  | { kind: 'chance'; index: number; outcome: string }
  | { kind: 'fight'; won: boolean; enemyId: string };

export interface EventState {
  nodeId: string;
  eventId: string;
  /** The choice made, or null before choosing. */
  choice: number | null;
  /** Outcome texts so far: the choice's, then each chance branch's. */
  outcomes: string[];
  /** The step the event waits on, or null (before choosing, or when done). */
  step: EventStep | null;
  /** Effects still to apply after the step, in order. */
  queue: EventEffect[];
  /** Slots the last finished card-targeting effect of this choice targeted (for mode "same"). */
  lastTargets: number[];
  /** Generator for random cards and random targets (plain data). */
  rng: Rng;
  /** Chance effects resolved so far (each draws from its own stream, so its odds are fixed by seed and node). */
  chances: number;
  log: EventLogEntry[];
  /** Every effect has resolved; leaveEvent returns to the map. */
  done: boolean;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export interface RunState {
  seed: number;
  characterId: CharacterId;
  maxHealth: number;
  health: number;
  gold: number;
  /** The player's permanent starting bonus (events), canonical: only positive fields. */
  bonus: StartingBonus;
  /** The player's reload in ms (rules.reloadMs unless an event changed it). */
  reloadMs: number;
  /** Deck entries in play order: plain card ids, or instances when upgraded or duration-changed. */
  deck: DeckEntry[];
  phase: RunPhase;
  /** The current floor (1-based). */
  floor: number;
  /** The current floor's map. */
  map: RunMap;
  /** The current floor's boss (show its name on the map). */
  bossId: string;
  /** Every floor's boss, chosen at run start (bossIds[floor - 1]). */
  bossIds: string[];
  /** The opening draft's offers, fixed by the seed. deck.length is the number of picks made while in "draft". */
  draftOffers: string[][];
  /** Node ids entered on the current floor, in order; the last is the current node. */
  path: string[];
  /** Every fight started, in order, on every floor. */
  history: FightRecord[];
  /** Set in the "reward" phase only. */
  reward: RewardOffer | null;
  /** Set in the "shop" phase only. */
  shop: ShopState | null;
  /** Set in the "event" phase, and during an event's fight and its reward. */
  event: EventState | null;
  /** Ids of the events seen this run (never drawn again). */
  seenEvents: string[];
  /** Card removals bought in shops this run (each raises the next one's price). */
  removalsBought: number;
  /** Set in the "over" phase only. */
  outcome: RunOutcome | null;
  /**
   * Every Rival node of every floor with its opponent, fixed when the run started (floor, then row,
   * then lane). Never shown before the node's fight starts.
   */
  rivals: RivalSlot[];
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
  | { type: 'restUpgrade'; index: number }
  | { type: 'buyCard'; index: number }
  | { type: 'buyRemoval'; index: number }
  | { type: 'buyUpgrade'; index: number }
  | { type: 'leaveShop' }
  | { type: 'chooseEventOption'; index: number }
  | { type: 'pickEventCard'; index: number }
  | { type: 'takeEventCard'; index: number }
  | { type: 'leaveEvent' }
  | { type: 'nextFloor' }
  | { type: 'reorderDeck'; deck: DeckEntry[] };

export type RunActionType = RunAction['type'];
