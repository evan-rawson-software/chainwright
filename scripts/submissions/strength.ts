// How strong a contributed deck is next to the generated pool, for the pull request body, so the
// owner can spot an outlier before merging. Measured as scripts/generate-rivals.ts measures the
// candidates for the generated pool (scripts/lib/lethality.ts): the deck, as a rival at its floor's
// SCORE_HEALTH, fights each generated deck recorded at the same floor and row (the panel, as players
// at PANEL_HEALTH of 60); its lethality is the average health it takes from them. The generated
// pool's range is the same measure for each of the panel's own decks against the rest of the panel.
// Deterministic; no network.

import { generatedRivals, type RivalSnapshot } from '../../src/run';
import { defaultContent, type Content } from '../../src/sim';
import { lethalityOf } from '../lib/lethality';

export interface Strength {
  /** The deck's lethality against the panel (health taken from a player at 48, on average). */
  lethality: number;
  /** The generated decks' lethality at this floor and row (null when the generated pool has fewer than 2 there). */
  range: { min: number; median: number; max: number; decks: number } | null;
  /** Where the deck falls: inside the range, above it, below it, or no range to compare with. */
  verdict: 'within' | 'above' | 'below' | 'no range';
}

/** A measurer with the generated ranges cached per floor and row. */
export function strengthMeter(generated: readonly RivalSnapshot[] = generatedRivals, content: Content = defaultContent): (s: RivalSnapshot) => Strength {
  const ranges = new Map<string, { panel: RivalSnapshot[]; range: Strength['range'] }>();
  const slot = (floor: number, row: number) => {
    const key = `${floor}|${row}`;
    let got = ranges.get(key);
    if (!got) {
      const panel = generated.filter((g) => g.floor === floor && g.row === row);
      const scores = panel.length >= 2 ? panel.map((g) => lethalityOf(g, panel, content)).sort((a, b) => a - b) : [];
      const range = scores.length ? { min: scores[0]!, median: scores[Math.floor(scores.length / 2)]!, max: scores[scores.length - 1]!, decks: scores.length } : null;
      got = { panel, range };
      ranges.set(key, got);
    }
    return got;
  };
  return (s) => {
    const { panel, range } = slot(s.floor, s.row);
    const lethality = lethalityOf(s, panel, content);
    const verdict: Strength['verdict'] = !range || panel.length === 0 ? 'no range' : lethality > range.max ? 'above' : lethality < range.min ? 'below' : 'within';
    return { lethality, range, verdict };
  };
}
