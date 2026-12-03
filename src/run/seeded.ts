// Seeded choices, each a pure function of the seed and the node (plus what the arguments say):
// bosses, enemies, rewards, battle seeds, gold, shop stock, and drawing random cards.

import {
  createRng,
  defaultContent,
  generateOfferWith,
  getEnemy,
  nextInt,
  nextU32,
  pickWeighted,
  type CardDef,
  type CardType,
  type CharacterId,
  type Content,
  type EnemyDef,
  type EnemyTier,
  type Rarity,
  type RarityWeights,
  type Rng,
} from '../sim';
import { RunError } from './errors';
import { FLOOR_STREAM_STEP, nodeKey, RUN_STREAM } from './streams';
import type { FightNodeType, MapNode, ShopItem } from './types';

const RARITIES: Rarity[] = ['common', 'uncommon', 'rare'];

/** The enemies of a floor's pools (an enemy without a floor is on floor 1). */
export function enemiesOnFloor(floor: number, content: Content = defaultContent): EnemyDef[] {
  return content.enemies.filter((e) => (e.floor ?? 1) === floor);
}

/** A floor's boss (default floor 1): one of that floor's bosses, chosen from the seed alone. */
export function chooseBoss(seed: number, content: Content = defaultContent, floor = 1): EnemyDef {
  const bosses = enemiesOnFloor(floor, content).filter((e) => e.kind === 'boss');
  if (bosses.length === 0) throw new RunError('chooseBoss', `floor ${floor} has no boss`);
  return bosses[nextInt(createRng(seed, RUN_STREAM.boss + FLOOR_STREAM_STEP * (floor - 1)), bosses.length)]!;
}

/** Which normal-enemy tier a row draws from (rules.run.tierRows). */
export function tierForRow(row: number, content: Content = defaultContent): EnemyTier {
  const tr = content.rules.run.tierRows;
  for (const t of ['early', 'middle', 'late'] as const) if (row >= tr[t].from && row <= tr[t].to) return t;
  throw new RunError('tierForRow', `row ${row} is in no tier`);
}

/**
 * An enemy of the node's floor for a fight of the given kind at the node's row (an elite, or a
 * normal enemy of the row's tier), never previousEnemyId, from the seed and the node.
 */
function drawEnemy(
  seed: number,
  node: MapNode,
  kind: 'combat' | 'elite',
  previousEnemyId: string | null,
  content: Content,
): EnemyDef {
  const tier = kind === 'combat' ? tierForRow(node.row, content) : null;
  const pool = enemiesOnFloor(node.floor, content).filter((e) =>
    kind === 'elite' ? e.kind === 'elite' : e.kind === 'normal' && e.tier === tier,
  );
  const candidates = pool.filter((e) => e.id !== previousEnemyId);
  if (candidates.length === 0) throw new RunError('chooseEnemy', `no ${kind} enemy for node ${node.id} on floor ${node.floor}`);
  return candidates[nextInt(createRng(seed, RUN_STREAM.enemy + nodeKey(node)), candidates.length)]!;
}

/**
 * The enemy a fight node holds: the boss for the boss node; otherwise drawn from the node's floor
 * and pool (elites, or the row's tier) excluding the previous fight's enemy, from the seed and the node.
 * A Rival node draws an elite this way; it is used only when the node has no snapshot (DESIGN.md 6.1).
 */
export function chooseEnemy(
  seed: number,
  node: MapNode,
  bossId: string,
  previousEnemyId: string | null,
  content: Content = defaultContent,
): EnemyDef {
  if (node.type === 'boss') return getEnemy(bossId, content);
  if (node.type === 'rival') return drawEnemy(seed, node, 'elite', previousEnemyId, content);
  if (node.type !== 'combat' && node.type !== 'elite') {
    throw new RunError('chooseEnemy', `node ${node.id} is not a fight node (${node.type})`);
  }
  return drawEnemy(seed, node, node.type, previousEnemyId, content);
}

/** The enemy of a fight started by an event at a node: drawn as for a combat or elite node in that row. */
export function chooseEventEnemy(
  seed: number,
  node: MapNode,
  kind: 'normal' | 'elite',
  previousEnemyId: string | null,
  content: Content = defaultContent,
): EnemyDef {
  return drawEnemy(seed, node, kind === 'normal' ? 'combat' : 'elite', previousEnemyId, content);
}

/** The fight kind of a fight node, or null for other nodes (a Rival node's is "rival"; its fallback elite fights as "elite"). */
export function fightKindOf(node: MapNode): FightNodeType | null {
  return node.type === 'combat' || node.type === 'elite' || node.type === 'rival' || node.type === 'boss' ? node.type : null;
}

/** The kind whose reward and gold a fight kind pays: a rival pays an elite's (DESIGN.md 6.1). */
export function rewardKindOf(kind: FightNodeType): 'combat' | 'elite' | 'boss' {
  return kind === 'rival' ? 'elite' : kind;
}

/** The card reward offered after winning a fight of a kind at a node: fixed by the seed and the node. */
export function rewardOfferForKind(
  seed: number,
  characterId: CharacterId,
  node: MapNode,
  kind: FightNodeType,
  content: Content = defaultContent,
): string[] {
  const weights = content.rules.run.rewardRarityWeights[rewardKindOf(kind)];
  return generateOfferWith(createRng(seed, RUN_STREAM.reward + nodeKey(node)), characterId, weights, content);
}

/** The reward offer after winning at a fight node: fixed by the seed and the node. */
export function rewardOfferFor(
  seed: number,
  characterId: CharacterId,
  node: MapNode,
  content: Content = defaultContent,
): string[] {
  const kind = fightKindOf(node);
  if (!kind) throw new RunError('rewardOfferFor', `node ${node.id} is not a fight node (${node.type})`);
  return rewardOfferForKind(seed, characterId, node, kind, content);
}

/** The seed passed to simulateBattle for a node's fight (a fight node's, or an event's). */
export function battleSeedFor(seed: number, node: MapNode): number {
  return nextU32(createRng(seed, RUN_STREAM.battle + nodeKey(node)));
}

/** The gold a won fight of a kind at a node pays (rules.run.gold), fixed by the seed and the node. */
export function fightGoldFor(seed: number, node: MapNode, kind: FightNodeType, content: Content = defaultContent): number {
  const { min, max } = content.rules.run.gold[rewardKindOf(kind)];
  return min + nextInt(createRng(seed, RUN_STREAM.gold + nodeKey(node)), max - min + 1);
}

/** What a random card may be (DESIGN.md 5.2 and the events' addRandomCard / transformCard). */
export interface CardDrawSpec {
  /** "character" (the run's character) or "neutral"; absent: rules.draft.poolWeights. */
  pool?: 'character' | 'neutral';
  /** A fixed rarity; absent: rarityWeights. */
  rarity?: Rarity;
  /** Rarity odds when no rarity is fixed (default rules.draft.rarityWeights). */
  rarityWeights?: RarityWeights;
  type?: CardType;
}

/** The cards a draw could give, before odds (for validation and tests). */
export function drawCandidates(
  characterId: CharacterId,
  spec: CardDrawSpec,
  exclude: ReadonlySet<string> = new Set(),
  content: Content = defaultContent,
): CardDef[] {
  const owners = spec.pool === 'character' ? [characterId] : spec.pool === 'neutral' ? ['neutral'] : [characterId, 'neutral'];
  return content.cards.filter(
    (c) =>
      owners.includes(c.owner) &&
      (spec.rarity === undefined || c.rarity === spec.rarity) &&
      (spec.type === undefined || c.type === spec.type) &&
      !exclude.has(c.id),
  );
}

/**
 * One random card id, drawn as a draft offer would be: the owner by rules.draft.poolWeights (unless
 * the spec fixes the pool), then the rarity by the weights (unless fixed), then uniformly within
 * that bucket; only buckets with an allowed card take part. Advances rng. null if no card is allowed.
 */
export function drawCard(
  rng: Rng,
  characterId: CharacterId,
  spec: CardDrawSpec,
  exclude: ReadonlySet<string> = new Set(),
  content: Content = defaultContent,
): string | null {
  const cands = drawCandidates(characterId, spec, exclude, content);
  const pw = content.rules.draft.poolWeights;
  const rw = spec.rarityWeights ?? content.rules.draft.rarityWeights;
  const owners: { owner: string; weight: number }[] =
    spec.pool === 'character'
      ? [{ owner: characterId, weight: 1 }]
      : spec.pool === 'neutral'
        ? [{ owner: 'neutral', weight: 1 }]
        : [
            { owner: characterId, weight: pw.character },
            { owner: 'neutral', weight: pw.neutral },
          ];
  const rarities = (owner: string) =>
    RARITIES.map((r) => ({ r, weight: spec.rarity ? (spec.rarity === r ? 1 : 0) : rw[r] })).filter(
      (x) => x.weight > 0 && cands.some((c) => c.owner === owner && c.rarity === x.r),
    );
  const ownerOptions = owners.filter((o) => o.weight > 0 && rarities(o.owner).length > 0);
  if (ownerOptions.length === 0) return null;
  const owner = ownerOptions[pickWeighted(rng, ownerOptions.map((o) => o.weight))]!.owner;
  const rOptions = rarities(owner);
  const rarity = rOptions[pickWeighted(rng, rOptions.map((x) => x.weight))]!.r;
  const bucket = cands.filter((c) => c.owner === owner && c.rarity === rarity);
  return bucket[nextInt(rng, bucket.length)]!.id;
}

/** `n` distinct random card ids (fewer if the pool runs out). Advances rng. */
export function drawDistinctCards(
  rng: Rng,
  characterId: CharacterId,
  spec: CardDrawSpec,
  n: number,
  content: Content = defaultContent,
): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = drawCard(rng, characterId, spec, new Set(out), content);
    if (id === null) break;
    out.push(id);
  }
  return out;
}

/** A card's shop price by rarity (rules.run.shop.prices). */
export function cardPrice(cardId: string, content: Content = defaultContent): number {
  const card = content.cardById.get(cardId);
  if (!card) throw new RunError('cardPrice', `unknown card "${cardId}"`);
  return content.rules.run.shop.prices[card.rarity];
}

/**
 * A shop's stock (DESIGN.md 5.2): rules.run.shop.characterCards distinct cards from the character's
 * pool, then neutralCards distinct neutral cards, with the shop's rarity odds and prices. Fixed by
 * the seed and the node.
 */
export function shopStockFor(
  seed: number,
  characterId: CharacterId,
  node: MapNode,
  content: Content = defaultContent,
): ShopItem[] {
  if (node.type !== 'shop') throw new RunError('shopStockFor', `node ${node.id} is not a shop`);
  const s = content.rules.run.shop;
  const rng = createRng(seed, RUN_STREAM.shop + nodeKey(node));
  const ids = [
    ...drawDistinctCards(rng, characterId, { pool: 'character', rarityWeights: s.rarityWeights }, s.characterCards, content),
    ...drawDistinctCards(rng, characterId, { pool: 'neutral', rarityWeights: s.rarityWeights }, s.neutralCards, content),
  ];
  return ids.map((cardId) => ({ cardId, price: cardPrice(cardId, content), bought: false }));
}
