// Explicit one-floor test content for the screens' one-floor wording, so these tests do not depend
// on how many floors the bundled content has (rules.run.floors). Three-floor wording is tested on
// multiFloor(3) (tests/run/helpers).
import { defaultContent, loadContent, type Content, type EnemyDef } from '../../src/sim';

function oneFloor(map: (e: EnemyDef) => EnemyDef): Content {
  return loadContent({
    cards: defaultContent.cards,
    characters: defaultContent.characters,
    enemies: defaultContent.enemies
      .filter((e) => (e.floor ?? 1) === 1)
      .map((e) => {
        const { bonus: _bonus, ...rest } = JSON.parse(JSON.stringify(e)) as EnemyDef;
        return map(rest);
      }),
    rules: { ...defaultContent.rules, run: { ...defaultContent.rules.run, floors: 1 } },
  });
}

/** One floor; every enemy has 1 health and only gains energy: the player always wins. */
export const WEAK1 = oneFloor((e) => ({ ...e, health: 1, deck: ['focus'] }));

/** One floor; every enemy is huge and hits hard: the player always loses. */
export const STRONG1 = oneFloor((e) => ({ ...e, health: 999, deck: ['heavy-blow', 'deep-breath'] }));

/** One floor with each enemy's own deck kept, replaced by `map`. */
export const oneFloorWith = oneFloor;
