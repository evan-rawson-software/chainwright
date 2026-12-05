// Core data types for Chainwright content and battles.
// Everything here is plain data (JSON-compatible): no classes, no functions.

export type SideId = 'a' | 'b';
/** The six characters, in their fixed order (DESIGN.md 4.9: the Stage 6 ones come after the first three). */
export type CharacterId = 'kessa' | 'orrin' | 'nettle' | 'vex' | 'brakka' | 'odalys';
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
 * - thorns: your Thorns
 * - reloads: how many times your deck has reloaded this fight (0 during the first pass)
 * - cardsBefore: how many cards are ahead of this one in your deck (0 for the first card)
 * - nextCost: the cost of the next card in your deck (0 for the last card, or a next card costing "all")
 * - missingHealth: your maximum health minus your health when the amount is worked out, never below
 *   0 (DESIGN.md 3.4: it counts health this same card has just made you lose)
 *
 * reloads, cardsBefore and nextCost are judged for the card being played: an Echo uses its own position.
 */
export type ValueRef =
  | 'chain'
  | 'block'
  | 'enemyPoison'
  | 'energySpent'
  | 'thorns'
  | 'reloads'
  | 'cardsBefore'
  | 'nextCost'
  | 'missingHealth';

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
  | { kind: 'energyAtLeast'; amount: number }
  /** Bloodied (DESIGN.md 3.3): your health is at or below half your maximum when the card starts. */
  | { kind: 'bloodied' };

export interface Conditional {
  condition: Condition;
  /** "instead" replaces the base effect; "also" adds to it. */
  mode: 'instead' | 'also';
  effect: Op[];
}

/**
 * The upgraded version of a card (DESIGN.md 2.10, 4.5), stored in content/cards.json alongside the
 * card. It holds only what changes, plus the full upgraded text. Type, owner and keyword never
 * change. Each field present replaces the base card's field whole (effect and conditional are full
 * replacements, not patches).
 */
export interface CardUpgrade {
  cost?: Cost;
  durationMs?: number;
  spendLimit?: number;
  /** The full upgraded text (the same as the base text when only cost or duration change). */
  text: string;
  effect?: Op[];
  conditional?: Conditional;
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
  /** The card's one upgrade. Present on every card of validated content. */
  upgrade?: CardUpgrade;
}

// ---------------------------------------------------------------------------
// Card instances (DESIGN.md 2.10)
// ---------------------------------------------------------------------------

/**
 * A card in a deck: the card, whether it is upgraded, and an optional permanent duration change.
 * Plain data. `{ cardId }` with no upgrade and no duration change behaves exactly like the plain id.
 */
export interface CardInstance {
  cardId: string;
  /** Absent or false: not upgraded. An instance can be upgraded once. */
  upgraded?: boolean;
  /**
   * Permanent change to the card's duration in ms (negative = shorter), a multiple of
   * rules.durationStepMs. Absent or 0: none. The effective duration is never below
   * rules.minDurationMs, whatever this says.
   */
  durationDeltaMs?: number;
}

/** One deck slot: a plain card id (not upgraded, no duration change) or an instance. */
export type DeckEntry = string | CardInstance;

/**
 * A deck entry resolved to its effective card (resolveCard): the base card with the upgrade applied
 * (name with a plus sign, upgraded cost, duration, spend limit, text, effect and conditional) and the
 * duration change applied and clamped. `id` is the base card's id. Never carries `upgrade`.
 * Assignable to CardDef, so anything that renders a CardDef renders it.
 */
export interface ResolvedCard extends CardDef {
  upgraded: boolean;
  /** The instance's duration change as stored (durationMs already includes it, clamped). */
  durationDeltaMs: number;
  /** The entry in its normalised form (normalizeInstance): the plain id when trivial. */
  entry: DeckEntry;
}

/**
 * Carried by play records, play events, forecast cards, Echo info and every effect event that
 * names a card: `cardId` is the base card id; `instance` is present only when the card played was
 * upgraded or had a duration change (normalised). `playedEntry(x)` (= `x.instance ?? x.cardId`) is
 * the entry to hand to resolveCard for the right name, text and width.
 */
export interface CardRef {
  cardId: string;
  instance?: CardInstance;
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
  /** Card ids or card instances (DESIGN.md 5.1: an enemy's deck may contain upgraded cards). */
  deck: DeckEntry[];
  bonus?: StartingBonus;
  /** The floor whose pools this enemy belongs to (DESIGN.md 5.2). Absent means 1. */
  floor?: number;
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

/** An inclusive range of whole numbers (gold amounts). */
export interface IntRange {
  min: number;
  max: number;
}

/** The node types a map draws with weights (rows 2..rows-1). */
export interface NodeWeights {
  combat: number;
  event: number;
  elite: number;
  rest: number;
  shop: number;
  /** Rival nodes (DESIGN.md 6.1). */
  rival: number;
}

/** Rival nodes and recorded decks (DESIGN.md 6.1). Validated with the rest of rules.run. */
export interface RivalRules {
  /**
   * The rows Rival nodes appear in, and the rows whose fights give a run's shareable snapshots
   * (a snapshot's row must be in this range).
   */
  rows: RowRange;
  /** Rival nodes per floor, at least. */
  minPerFloor: number;
  /** A legal snapshot's deck size (DESIGN.md 6.1: 1 to 40 cards). */
  deckSize: IntRange;
  /** The most copies of any one card a legal snapshot holds, counted by card id (upgrades and duration changes alike). */
  maxCopies: number;
  /**
   * The rival's health by the Rival node's floor and row: health[floor - 1][row - rows.from].
   * One list per floor of the run, each with one entry per row of `rows`.
   */
  health: number[][];
}

/** Shop tuning (DESIGN.md 5.2, "Shops"). */
export interface ShopRules {
  /** Cards from the run's character's pool, then from the neutral pool. */
  characterCards: number;
  neutralCards: number;
  rarityWeights: RarityWeights;
  prices: { common: number; uncommon: number; rare: number };
  /** Card removal: the first costs removalPrice, each later one removalPriceStep more. */
  removalPrice: number;
  removalPriceStep: number;
  /** A card upgrade (Part B): once per visit, for a card not yet upgraded. */
  upgradePrice: number;
}

/** Tunable numbers of the run (DESIGN.md 5.1 and 5.2), used by src/run. */
export interface RunRules {
  /** Floors in a run; each has its own map, enemies and boss. */
  floors: number;
  /** Rows of ordinary nodes; the boss sits above the last one. The first row is all normal combat, the last all rest sites. */
  rows: number;
  /** Lanes (columns) per row. */
  lanes: number;
  minNodesPerRow: number;
  maxNodesPerRow: number;
  /** Weights for the type of a node in rows 2..rows-1, subject to the placement rules. */
  nodeWeights: NodeWeights;
  eliteRows: RowRange;
  restRows: RowRange;
  shopRows: RowRange;
  eventRows: RowRange;
  /** Minimum elites, rest sites (not counting the last row), events and shops per floor. */
  minElites: number;
  minRests: number;
  minEvents: number;
  minShops: number;
  /** Which rows draw normal enemies from which tier. Must cover every combat row. */
  tierRows: Record<EnemyTier, RowRange>;
  /** Rest site heal, percent of maximum health, rounded down. */
  restHealPercent: number;
  /** Reward rarity odds by node type. */
  rewardRarityWeights: { combat: RarityWeights; elite: RarityWeights; boss: RarityWeights };
  /** Gold a run starts with. */
  startingGold: number;
  /** Gold a won fight pays, by kind; the amount is fixed by the seed and the node. */
  gold: { combat: IntRange; elite: IntRange; boss: IntRange };
  shop: ShopRules;
  rivals: RivalRules;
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
  /** Poison lost at each pulse, after it deals its damage (DESIGN.md 2.4). */
  poisonDecay: number;
  overtimeStartMs: number;
  safetyStopMs: number;
  minDurationMs: number;
  durationStepMs: number;
  /** The shortest reload a combatant may have (DESIGN.md 2.10). */
  minReloadMs: number;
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

/**
 * The extras a combatant may carry besides its deck and health: the same object shape for
 * simulateBattle (inside Combatant), forecastPass and passLengthMs.
 */
export interface CombatantExtras {
  /** Block, Might, Thorns or extra energy in place at time 0 (DESIGN.md 2.9). Absent means none. */
  bonus?: StartingBonus;
  /**
   * This combatant's reload in ms (DESIGN.md 2.10). Absent means rules.reloadMs. An integer, at
   * least rules.minReloadMs.
   */
  reloadMs?: number;
}

export interface Combatant extends CombatantExtras {
  /** Cards in play order: plain ids or instances. At least one. */
  deck: readonly DeckEntry[];
  health: number;
  maxHealth: number;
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

export interface EchoInfo extends CardRef {
  /** The card whose effect was repeated (cardId, plus instance when it was upgraded or changed). */
  cardId: string;
  conditionMet: boolean | null;
}

export interface PlayRecord extends CardRef {
  /** Index in this side's plays array. */
  index: number;
  cardId: string;
  /** 1-based pass number. */
  pass: number;
  /** 0-based position in the deck. */
  slot: number;
  startMs: number;
  /** startMs + the card's effective duration: endMs - startMs is the card's width in the row. */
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
  /** Sum of effective card durations plus this side's reload. */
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
  | (EventBase &
      CardRef & {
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
  | (EventBase & CardRef & { kind: 'gainBlock'; amount: number })
  | (EventBase & CardRef & { kind: 'gainEnergy'; amount: number })
  | (EventBase & CardRef & { kind: 'gainMight'; amount: number })
  | (EventBase & CardRef & { kind: 'gainThorns'; amount: number })
  | (EventBase & CardRef & { kind: 'heal'; amount: number })
  | (EventBase & CardRef & { kind: 'loseHealth'; amount: number })
  | (EventBase & CardRef & { kind: 'primed'; primed: boolean })
  | (EventBase & CardRef & { kind: 'poisoned'; amount: number; source: SideId })
  | (EventBase & CardRef & { kind: 'energyDrained'; amount: number; source: SideId })
  | (EventBase & CardRef & { kind: 'blockRemoved'; amount: number; source: SideId })
  | (EventBase &
      CardRef & {
      kind: 'hit';
      source: SideId;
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
