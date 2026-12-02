// Core data types for Chainwright content and battles.
// Everything here is plain data (JSON-compatible): no classes, no functions.

export type SideId = 'a' | 'b';
export type CharacterId = 'kessa' | 'orrin' | 'nettle';
export type Owner = CharacterId | 'neutral';
export type Rarity = 'common' | 'uncommon' | 'rare';
export type CardType = 'attack' | 'guard' | 'skill';
/** Whole energy, or "all" (spend every whole point, need at least 1). */
export type Cost = number | 'all';

// ---------------------------------------------------------------------------
// Effect vocabulary (data only; see content/cards.json)
// ---------------------------------------------------------------------------

/**
 * Values a card can read when it resolves.
 * - chain: your Chain counter
 * - block: your Block
 * - enemyPoison: the enemy's Poison
 * - energySpent: whole energy spent on this play (cost "all")
 */
export type ValueRef = 'chain' | 'block' | 'enemyPoison' | 'energySpent';

/** A literal integer, or floor(ref * mul / div) + add (defaults mul 1, div 1, add 0). */
export type Value = number | { ref: ValueRef; mul?: number; div?: number; add?: number };

export type Op =
  // damage step (2.5 step 4)
  | { op: 'damage'; amount: Value; hits?: number }
  | { op: 'damageBonus'; amount: Value }
  // self step (2.5 step 2)
  | { op: 'block'; amount: Value }
  | { op: 'energy'; amount: Value }
  | { op: 'might'; amount: Value }
  | { op: 'thorns'; amount: Value }
  | { op: 'heal'; amount: Value }
  | { op: 'loseHealth'; amount: Value }
  | { op: 'prime' }
  // enemy non-damage step (2.5 step 3)
  | { op: 'poison'; amount: Value }
  | { op: 'drainEnergy'; amount: Value }
  | { op: 'removeBlock'; amount: Value }
  // Echo
  | { op: 'repeatPrevious' };

export type OpName = Op['op'];

export type Condition =
  | { kind: 'link'; after: CardType }
  | { kind: 'opener' }
  | { kind: 'closer' }
  | { kind: 'hasBlock' }
  | { kind: 'enemyPoisoned' }
  | { kind: 'energyAtLeast'; amount: number };

export interface Conditional {
  condition: Condition;
  /** "instead" replaces the base effect; "also" adds to it. */
  mode: 'instead' | 'also';
  effect: Op[];
}

export interface CardDef {
  id: string;
  name: string;
  owner: Owner;
  rarity: Rarity;
  type: CardType;
  cost: Cost;
  durationMs: number;
  /** Display text, exactly as in the design. */
  text: string;
  /**
   * Only with cost "all": the most whole energy the card spends (DESIGN.md 2.3). Absent means no
   * limit.
   */
  spendLimit?: number;
  effect: Op[];
  conditional?: Conditional;
}

export interface CharacterDef {
  id: CharacterId;
  name: string;
  title: string;
  identity: string;
  startingHealth: number;
}

/**
 * What a combatant has in place when a fight starts (DESIGN.md 2.9). Every field is optional and
 * absent means 0. Block, Might and Thorns are plain amounts; energy is extra whole energy on top of
 * rules.startingEnergy. Each is capped like any gain (DESIGN.md 2.8).
 */
export interface StartingBonus {
  block?: number;
  might?: number;
  thorns?: number;
  energy?: number;
}

export type EnemyTier = 'early' | 'middle' | 'late';
export type EnemyKind = 'normal' | 'elite' | 'boss';

export interface EnemyDef {
  id: string;
  name: string;
  /** normal enemies have a tier; elites and bosses do not. */
  kind: EnemyKind;
  tier?: EnemyTier;
  health: number;
  /** One line describing how the enemy plays. */
  plan: string;
  deck: string[];
  bonus?: StartingBonus;
}

export interface DraftRules {
  offerSize: number;
  openingPicks: number;
  poolWeights: { character: number; neutral: number };
  rarityWeights: RarityWeights;
}

export interface RarityWeights {
  common: number;
  uncommon: number;
  rare: number;
}

/** An inclusive range of map rows (1-based). */
export interface RowRange {
  from: number;
  to: number;
}

/** Tunable numbers of the one-floor run (DESIGN.md 5.1), used by src/run. */
export interface RunRules {
  /** Rows of ordinary nodes; the boss sits above the last one. The first row is all normal combat, the last all rest sites. */
  rows: number;
  /** Lanes (columns) per row. */
  lanes: number;
  minNodesPerRow: number;
  maxNodesPerRow: number;
  /** Weights for the type of a node in rows 2..rows-1, subject to the placement rules. */
  nodeWeights: { combat: number; elite: number; rest: number };
  eliteRows: RowRange;
  restRows: RowRange;
  /** Minimum elites and rest sites, not counting the last row. */
  minElites: number;
  minRests: number;
  /** Which rows draw normal enemies from which tier. Must cover every combat row. */
  tierRows: Record<EnemyTier, RowRange>;
  /** Rest site heal, percent of maximum health, rounded down. */
  restHealPercent: number;
  /** Reward rarity odds by node type. */
  rewardRarityWeights: { combat: RarityWeights; elite: RarityWeights; boss: RarityWeights };
}

/** Every tunable constant lives here (loaded from content/rules.json). */
export interface Rules {
  energyUnitsPerEnergy: number;
  /** In energy units (thousandths). */
  startingEnergy: number;
  energyRegenPerMs: number;
  reloadMs: number;
  pulseMs: number;
  blockDecay: number;
  overtimeStartMs: number;
  safetyStopMs: number;
  minDurationMs: number;
  durationStepMs: number;
  /**
   * Cap on Block, Poison, Might, Thorns and Chain, and on energy in whole points (DESIGN.md 2.8).
   * A gain that would pass it stops at it.
   */
  statCap: number;
  draft: DraftRules;
  run: RunRules;
}

export interface Content {
  cards: CardDef[];
  characters: CharacterDef[];
  enemies: EnemyDef[];
  rules: Rules;
  cardById: ReadonlyMap<string, CardDef>;
  characterById: ReadonlyMap<string, CharacterDef>;
  enemyById: ReadonlyMap<string, EnemyDef>;
}

// ---------------------------------------------------------------------------
// Battle input / output
// ---------------------------------------------------------------------------

export interface Combatant {
  /** Card ids in play order. At least one. */
  deck: readonly string[];
  health: number;
  maxHealth: number;
  /** Block, Might, Thorns or extra energy in place at time 0 (DESIGN.md 2.9). Absent means none. */
  bonus?: StartingBonus;
}

export interface BattleInput {
  a: Combatant;
  b: Combatant;
  /** Unsigned 32-bit integer. No current card uses randomness; kept for future cards. */
  seed: number;
}

export type Winner = SideId | 'draw';

/** A side's displayable state at one instant. energy is in units (1000 = 1 energy). */
export interface SideSnapshot {
  health: number;
  block: number;
  energy: number;
  might: number;
  thorns: number;
  poison: number;
  primed: boolean;
  chain: number;
}

export interface EchoInfo {
  /** The card whose effect was repeated. */
  cardId: string;
  conditionMet: boolean | null;
}

export interface PlayRecord {
  /** Index in this side's plays array. */
  index: number;
  cardId: string;
  /** 1-based pass number. */
  pass: number;
  /** 0-based position in the deck. */
  slot: number;
  startMs: number;
  endMs: number;
  fizzled: boolean;
  /** null if the card has no conditional line or it fizzled. */
  conditionMet: boolean | null;
  /** Energy units when the card started (before paying). */
  energyBefore: number;
  /** Energy units paid (0 if fizzled). */
  energySpent: number;
  /** For Echo: what was repeated, or null if nothing was. Always null for other cards. */
  echo: EchoInfo | null;
}

export interface ReloadWindow {
  /** The pass this reload ends. */
  pass: number;
  startMs: number;
  endMs: number;
}

export interface SideSchedule {
  plays: PlayRecord[];
  reloads: ReloadWindow[];
  /** Sum of card durations plus the reload. */
  passLengthMs: number;
}

interface EventBase {
  t: number;
  /** The side whose state this event changed. */
  side: SideId;
  /** That side's state right after this event. */
  after: SideSnapshot;
}

export type BattleEvent =
  | (EventBase & {
      kind: 'play';
      playIndex: number;
      cardId: string;
      pass: number;
      slot: number;
      fizzled: boolean;
      conditionMet: boolean | null;
      energySpent: number;
      echo: EchoInfo | null;
    })
  | (EventBase & { kind: 'reload'; pass: number; endMs: number })
  | (EventBase & { kind: 'blockDecay'; amount: number })
  | (EventBase & { kind: 'poisonTick'; damage: number; poisonBefore: number })
  | (EventBase & { kind: 'overtime'; damage: number })
  | (EventBase & { kind: 'chain'; chain: number; reason: 'link' | 'linkFailed' | 'fizzle' | 'reload' })
  | (EventBase & { kind: 'gainBlock'; amount: number; cardId: string })
  | (EventBase & { kind: 'gainEnergy'; amount: number; cardId: string })
  | (EventBase & { kind: 'gainMight'; amount: number; cardId: string })
  | (EventBase & { kind: 'gainThorns'; amount: number; cardId: string })
  | (EventBase & { kind: 'heal'; amount: number; cardId: string })
  | (EventBase & { kind: 'loseHealth'; amount: number; cardId: string })
  | (EventBase & { kind: 'primed'; primed: boolean; cardId: string })
  | (EventBase & { kind: 'poisoned'; amount: number; source: SideId; cardId: string })
  | (EventBase & { kind: 'energyDrained'; amount: number; source: SideId; cardId: string })
  | (EventBase & { kind: 'blockRemoved'; amount: number; source: SideId; cardId: string })
  | (EventBase & {
      kind: 'hit';
      source: SideId;
      cardId: string;
      hitIndex: number;
      amount: number;
      blocked: number;
      healthDamage: number;
    })
  | (EventBase & {
      kind: 'thorns';
      source: SideId;
      amount: number;
      blocked: number;
      healthDamage: number;
    })
  | (EventBase & { kind: 'defeated' });

export type BattleEventKind = BattleEvent['kind'];

export interface BattleResult {
  winner: Winner;
  endReason: 'knockout' | 'safetyStop';
  endMs: number;
  seed: number;
  input: { a: Combatant; b: Combatant };
  /** State of both sides at time 0, before anything happens. */
  initial: { a: SideSnapshot; b: SideSnapshot };
  events: BattleEvent[];
  schedule: { a: SideSchedule; b: SideSchedule };
}
