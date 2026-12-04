// How strong a contributed deck is next to the generated pool, for the pull request body, so the
// owner can spot an outlier before merging. Two figures, both from scripts/lib/lethality.ts: the
// deck, as a rival at its floor's SCORE_HEALTH, fights each generated deck recorded at the same
// floor and row (the panel), and the figure is the average health it takes from them.
//
// - Lethality: the panel at PANEL_HEALTH (48) of 60, exactly as scripts/generate-rivals.ts chooses
//   the generated pool. It is capped at 48 (every panel deck killed), so at the deeper floors the
//   strongest decks all read 48 and cannot be told apart: the range then says "at the cap".
// - Damage before falling: the panel at DEEP_PANEL_HEALTH (240), so the deck nearly always falls
//   before the panel does; the figure is how much damage it does before that. It keeps separating
//   decks that kill the panel at 48.
//
// The verdict looks at both: "above" when either figure is above its generated range, else "below"
// when either is below, else "within". When one is above and the other below, "above" wins: a deck
// deadlier than every generated deck by any measure is what the owner must see.
//
// Each range is the same measure for each generated deck there against the rest of the panel.
// The panel is the reference characters' generated decks at that floor and row (REFERENCE_CHARACTERS
// in scripts/lib/lethality.ts): the yardstick the generated pool itself is chosen by, so a deck is
// judged the same way whichever characters the pool has grown to include.
// Deterministic; no network.

import { generatedRivals, type RivalSnapshot } from '../../src/run';
import { defaultContent, type Content } from '../../src/sim';
import { DEEP_PANEL_HEALTH, lethalityOf, PANEL_HEALTH, REFERENCE_CHARACTERS } from '../lib/lethality';

export interface Range {
  min: number;
  median: number;
  max: number;
  decks: number;
  /** The range's maximum is the most the measure can give (every panel deck killed): it cannot show a deadlier deck. */
  atCap: boolean;
}

export interface Strength {
  /** Lethality: health taken from the panel at 48, on average (at most 48). */
  lethality: number;
  /** Damage before falling: health taken from the panel at 240, on average (at most 240). */
  deep: number;
  /** The generated decks' lethality here (null when the generated pool has fewer than 2 here). */
  range: Range | null;
  /** The generated decks' damage before falling here (null likewise). */
  deepRange: Range | null;
  /** Above when either figure is above its generated range (this wins), below when either is below, else within; or no range. */
  verdict: 'within' | 'above' | 'below' | 'no range';
}

const rangeOf = (scores: number[], cap: number): Range | null => {
  if (!scores.length) return null;
  const s = [...scores].sort((a, b) => a - b);
  const max = s[s.length - 1]!;
  return { min: s[0]!, median: s[Math.floor(s.length / 2)]!, max, decks: s.length, atCap: max >= cap };
};

/**
 * The verdict from (figure, generated range) pairs: 'above' when any figure is above its range (it
 * wins over 'below'), 'below' when any is below, 'within' otherwise; 'no range' when no range is known.
 */
export function verdictOf(pairs: readonly (readonly [number, Range | null])[]): Strength['verdict'] {
  const known = pairs.filter((p): p is readonly [number, Range] => p[1] !== null);
  if (!known.length) return 'no range';
  if (known.some(([v, r]) => v > r.max)) return 'above';
  if (known.some(([v, r]) => v < r.min)) return 'below';
  return 'within';
}

/** A measurer with the generated ranges cached per floor and row. */
export function strengthMeter(generated: readonly RivalSnapshot[] = generatedRivals, content: Content = defaultContent): (s: RivalSnapshot) => Strength {
  const slots = new Map<string, { panel: RivalSnapshot[]; range: Range | null; deepRange: Range | null }>();
  const deepOf = (s: RivalSnapshot, panel: readonly RivalSnapshot[]) => lethalityOf(s, panel, content, DEEP_PANEL_HEALTH, DEEP_PANEL_HEALTH);
  const slot = (floor: number, row: number) => {
    const key = `${floor}|${row}`;
    let got = slots.get(key);
    if (!got) {
      const panel = generated.filter((g) => g.floor === floor && g.row === row && REFERENCE_CHARACTERS.includes(g.characterId));
      const ok = panel.length >= 2;
      got = {
        panel,
        range: ok ? rangeOf(panel.map((g) => lethalityOf(g, panel, content)), PANEL_HEALTH) : null,
        deepRange: ok ? rangeOf(panel.map((g) => deepOf(g, panel)), DEEP_PANEL_HEALTH) : null,
      };
      slots.set(key, got);
    }
    return got;
  };
  return (s) => {
    const { panel, range, deepRange } = slot(s.floor, s.row);
    const lethality = lethalityOf(s, panel, content);
    const deep = deepOf(s, panel);
    const verdict = verdictOf([
      [lethality, range],
      [deep, deepRange],
    ]);
    return { lethality, deep, range, deepRange, verdict };
  };
}
