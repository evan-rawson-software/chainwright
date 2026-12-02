// The draft (DESIGN.md section 5) and scripted enemy choice, both deterministic from a seed.

import { defaultContent, getCharacter } from './content';
import { createRng, nextInt, pickWeighted, type Rng } from './rng';
import type { CardDef, CharacterId, Content, EnemyDef, Rarity } from './types';

/** Stream numbers so the draft and the enemy choice draw independent numbers from one seed. */
export const RNG_STREAM = { draft: 1, enemy: 2 } as const;

const RARITIES: Rarity[] = ['common', 'uncommon', 'rare'];

/**
 * One offer: offerSize distinct card ids. Each card is independently a character card or a neutral
 * card (poolWeights), with a rarity (rarityWeights), then uniform within that bucket. A card already
 * in the offer is re-rolled from scratch. Advances rng.
 */
export function generateOffer(rng: Rng, characterId: CharacterId, content: Content = defaultContent): string[] {
  getCharacter(characterId, content);
  const d = content.rules.draft;
  const offer: string[] = [];
  let guard = 0;
  while (offer.length < d.offerSize) {
    if (++guard > 10_000) throw new Error('generateOffer: card pool too small for a distinct offer');
    const owner = pickWeighted(rng, [d.poolWeights.character, d.poolWeights.neutral]) === 0 ? characterId : 'neutral';
    const rarity = RARITIES[
      pickWeighted(rng, [d.rarityWeights.common, d.rarityWeights.uncommon, d.rarityWeights.rare])
    ]!;
    const bucket: CardDef[] = content.cards.filter((c) => c.owner === owner && c.rarity === rarity);
    if (bucket.length === 0) continue;
    const id = bucket[nextInt(rng, bucket.length)]!.id;
    if (!offer.includes(id)) offer.push(id);
  }
  return offer;
}

/**
 * The opening draft: `picks` offers (default rules.draft.openingPicks = 6) for a seed and character.
 * The pool is unlimited, so offers do not depend on what the player picks.
 */
export function draftOffers(
  seed: number,
  characterId: CharacterId,
  picks?: number,
  content: Content = defaultContent,
): string[][] {
  const rng = createRng(seed, RNG_STREAM.draft);
  const n = picks ?? content.rules.draft.openingPicks;
  const out: string[][] = [];
  for (let i = 0; i < n; i++) out.push(generateOffer(rng, characterId, content));
  return out;
}

/** Choose a scripted enemy, uniformly, from a seed. */
export function pickEnemy(seed: number, content: Content = defaultContent): EnemyDef {
  const rng = createRng(seed, RNG_STREAM.enemy);
  return content.enemies[nextInt(rng, content.enemies.length)]!;
}
