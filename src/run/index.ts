// Public API of the Chainwright run (DESIGN.md 5.1, 5.2). Pure, deterministic, no DOM, no storage.
// See src/run/README.md.

export type * from './types';
export { BOSS_NODE_ID, findNode, generateMap, nodeId } from './map';
export {
  REORDER_PHASES,
  RunError,
  applyAction,
  bossForFloor,
  bossOf,
  canUpgradeCard,
  createRun,
  currentBattle,
  currentDraftOffer,
  currentEnemy,
  currentFight,
  currentNode,
  currentRow,
  deckFizzles,
  fightsWon,
  firstPassFizzles,
  floorCount,
  getNode,
  moveCard,
  nextFloorInfo,
  restHealAmount,
  selectableNodes,
  tryApplyAction,
  upgradePreview,
  upgradeableSlots,
} from './run';
export {
  battleSeedFor,
  cardPrice,
  chooseBoss,
  chooseEnemy,
  chooseEventEnemy,
  drawCard,
  drawCandidates,
  drawDistinctCards,
  enemiesOnFloor,
  fightGoldFor,
  fightKindOf,
  rewardOfferFor,
  rewardOfferForKind,
  shopStockFor,
  tierForRow,
  type CardDrawSpec,
} from './seeded';
export { addBonus, battleOf, isEmptyBonus, playerExtras } from './fights';
export { removalPrice, shopView, upgradePrice, type ShopItemView, type ShopView } from './shop';
export {
  CARD_OPS,
  EVENT_EFFECT_OPS,
  EVENT_REQUIREMENT_KINDS,
  choiceStatus,
  defaultEvents,
  describeFilter,
  eventsOf,
  getEvent,
  loadEvents,
  matchesFilter,
  requirementProblem,
  requirementsProblem,
  validateEvents,
  withEvents,
  type ChoiceStatus,
  type RunContent,
} from './events';
export {
  chooseEvent,
  currentEvent,
  eligibleSlots,
  pendingCardChoice,
  pendingCardOffer,
  type CardChoiceView,
  type EventChoiceView,
  type EventView,
} from './eventEngine';
export {
  MAX_SAVE_ACTIONS,
  MAX_SAVE_LENGTH,
  RUN_SAVE_FORMAT,
  RUN_SAVE_VERSION,
  deserializeRun,
  serializeRun,
  type RunSave,
} from './save';
export { RUN_STREAM, FLOOR_STREAM_STEP } from './streams';
