// Public API of the Chainwright simulation. Pure, deterministic, integer-only, no DOM.
// See src/sim/README.md.

export type * from './types';
export {
  ContentError,
  bonusErrors,
  cardPool,
  defaultContent,
  getCard,
  getCharacter,
  getEnemy,
  loadContent,
  passLengthMs,
  validateContent,
  validateDeck,
  type RawContent,
  type ValidationResult,
} from './content';
export { enemyCombatant, simulateBattle, stateAt, type BattleView, type SideView, type SidePosition } from './battle';
export { forecastPass, type ForecastCard, type EnergyPoint, type PassForecast } from './forecast';
export { draftOffers, generateOffer, generateOfferWith, pickEnemy, RNG_STREAM } from './draft';
export { createRng, nextInt, nextU32, pickWeighted, shuffled, type Rng } from './rng';
export { opsFor } from './engine';
