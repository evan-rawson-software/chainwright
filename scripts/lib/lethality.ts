// How dangerous a recorded deck is to face, measured one way for both the generated pool
// (scripts/generate-rivals.ts) and contributed decks (scripts/submissions/strength.ts).
//
// A deck's lethality: the deck fights, as a rival at its floor's SCORE_HEALTH, each deck of a panel
// (as players at PANEL_HEALTH of 60 health); it is the average health it takes from them, a kill
// counting all of it. Deterministic (battle seed 1).

import { rivalKey, type RivalSnapshot } from '../../src/run';
import { defaultContent, simulateBattle, type Combatant, type Content } from '../../src/sim';
import { finalHealth } from './bots';

/** The panel's health (of 60) when it fights a candidate: about what players arrive at a Rival node with. */
export const PANEL_HEALTH = 48;
/** The candidates' health by floor when the panel fights them (about a Rival node's; fixed, independent of the rules). */
export const SCORE_HEALTH = [13, 18, 31];

/** A snapshot as a fighter with the given health. */
export function combatant(s: RivalSnapshot, health: number, maxHealth: number, content: Content = defaultContent): Combatant {
  return {
    deck: [...s.deck],
    health,
    maxHealth,
    ...(Object.keys(s.bonus).length ? { bonus: { ...s.bonus } } : {}),
    ...(s.reloadMs !== content.rules.reloadMs ? { reloadMs: s.reloadMs } : {}),
  };
}

/** A candidate's lethality against a panel (the panel's copy of the candidate itself, by rivalKey, is left out). */
export function lethalityOf(candidate: RivalSnapshot, panel: readonly RivalSnapshot[], content: Content = defaultContent): number {
  const health = SCORE_HEALTH[candidate.floor - 1] ?? SCORE_HEALTH[SCORE_HEALTH.length - 1]!;
  const key = rivalKey(candidate);
  const opponents = panel.filter((p) => rivalKey(p) !== key);
  let taken = 0;
  for (const p of opponents) {
    const r = simulateBattle({ seed: 1, a: combatant(p, PANEL_HEALTH, 60, content), b: combatant(candidate, health, health, content) }, content);
    taken += r.winner === 'a' ? PANEL_HEALTH - Math.max(0, finalHealth(r).a) : PANEL_HEALTH;
  }
  return opponents.length ? taken / opponents.length : 0;
}
