// Content loading and validation. Content is plain JSON (content/*.json).

import cardsJson from '../../content/cards.json';
import charactersJson from '../../content/characters.json';
import enemiesJson from '../../content/enemies.json';
import rulesJson from '../../content/rules.json';
import type {
  CardDef,
  CharacterDef,
  CharacterId,
  Content,
  EnemyDef,
  Rules,
} from './types';
import type { RarityWeights, RowRange } from './types';

export class ContentError extends Error {
  readonly errors: string[];
  constructor(errors: string[]) {
    super(`Invalid content:\n  ${errors.join('\n  ')}`);
    this.name = 'ContentError';
    this.errors = errors;
  }
}

export interface RawContent {
  cards: unknown;
  characters: unknown;
  enemies: unknown;
  rules: unknown;
}

/** The characters in their fixed order (DESIGN.md 4.9: the Stage 6 ones after the first three). */
export const CHARACTER_IDS = ['kessa', 'orrin', 'nettle', 'vex', 'brakka', 'odalys'] as const satisfies readonly CharacterId[];
const OWNERS = [...CHARACTER_IDS, 'neutral'] as const;
const RARITIES = ['common', 'uncommon', 'rare'] as const;
const CARD_TYPES = ['attack', 'guard', 'skill'] as const;
const ENEMY_KINDS = ['normal', 'elite', 'boss'] as const;
const ENEMY_TIERS = ['early', 'middle', 'late'] as const;
const BONUS_KEYS = ['block', 'might', 'thorns', 'energy'] as const;
const VALUE_REFS = ['chain', 'block', 'enemyPoison', 'energySpent', 'thorns', 'reloads', 'cardsBefore', 'nextCost', 'missingHealth'] as const;
const AMOUNT_OPS = [
  'damage',
  'damageBonus',
  'block',
  'energy',
  'might',
  'thorns',
  'heal',
  'loseHealth',
  'poison',
  'drainEnergy',
  'removeBlock',
] as const;
const BARE_OPS = ['prime', 'repeatPrevious'] as const;
const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isNonNegInt = (v: unknown): v is number => isInt(v) && v >= 0;
const isPosInt = (v: unknown): v is number => isInt(v) && v > 0;
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function checkKeys(o: Rec, allowed: readonly string[], path: string, errors: string[]): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) errors.push(`${path}: unknown field "${k}"`);
  }
}

function checkValue(v: unknown, path: string, errors: string[]): void {
  if (isNonNegInt(v)) return;
  if (!isRec(v)) {
    errors.push(`${path}: expected a non-negative integer or {ref, mul?, div?, add?}`);
    return;
  }
  checkKeys(v, ['ref', 'mul', 'div', 'add'], path, errors);
  if (!isOneOf(VALUE_REFS, v.ref)) errors.push(`${path}.ref: must be one of ${VALUE_REFS.join(', ')}`);
  if (v.mul !== undefined && !isNonNegInt(v.mul)) errors.push(`${path}.mul: must be a non-negative integer`);
  if (v.div !== undefined && !isPosInt(v.div)) errors.push(`${path}.div: must be a positive integer`);
  if (v.add !== undefined && !isNonNegInt(v.add)) errors.push(`${path}.add: must be a non-negative integer`);
}

function checkOps(ops: unknown, path: string, errors: string[]): void {
  if (!Array.isArray(ops) || ops.length === 0) {
    errors.push(`${path}: expected a non-empty array of ops`);
    return;
  }
  ops.forEach((op: unknown, i) => {
    const p = `${path}[${i}]`;
    if (!isRec(op)) {
      errors.push(`${p}: expected an object`);
      return;
    }
    if (isOneOf(BARE_OPS, op.op)) {
      checkKeys(op, ['op'], p, errors);
    } else if (isOneOf(AMOUNT_OPS, op.op)) {
      checkKeys(op, op.op === 'damage' ? ['op', 'amount', 'hits'] : ['op', 'amount'], p, errors);
      checkValue(op.amount, `${p}.amount`, errors);
      if (op.op === 'damage' && op.hits !== undefined && !isPosInt(op.hits)) {
        errors.push(`${p}.hits: must be a positive integer`);
      }
    } else {
      errors.push(`${p}.op: unknown op "${String(op.op)}"`);
    }
  });
}

function checkCondition(c: unknown, path: string, errors: string[]): void {
  if (!isRec(c)) {
    errors.push(`${path}: expected an object`);
    return;
  }
  switch (c.kind) {
    case 'link':
      checkKeys(c, ['kind', 'after'], path, errors);
      if (!isOneOf(CARD_TYPES, c.after)) errors.push(`${path}.after: must be a card type`);
      return;
    case 'energyAtLeast':
      checkKeys(c, ['kind', 'amount'], path, errors);
      if (!isPosInt(c.amount)) errors.push(`${path}.amount: must be a positive integer`);
      return;
    case 'opener':
    case 'closer':
    case 'hasBlock':
    case 'enemyPoisoned':
    case 'bloodied':
      checkKeys(c, ['kind'], path, errors);
      return;
    default:
      errors.push(`${path}.kind: unknown condition "${String(c.kind)}"`);
  }
}

function checkCard(c: unknown, i: number, rules: Rules | null, errors: string[]): void {
  const path = `cards[${i}]`;
  if (!isRec(c)) {
    errors.push(`${path}: expected an object`);
    return;
  }
  const p = isStr(c.id) ? `card "${c.id}"` : path;
  const before = errors.length;
  checkCardBody(c, p, rules, errors, true);
  // DESIGN.md 2.10: every card has exactly one upgrade. Check it only once the base card is sound.
  if (errors.length === before) checkUpgrade(c, p, rules, errors);
}

/** The fields an upgrade may change (plus text, which it always states in full). */
const UPGRADE_FIELDS = ['cost', 'durationMs', 'spendLimit', 'effect', 'conditional'] as const;

function checkUpgrade(c: Rec, p: string, rules: Rules | null, errors: string[]): void {
  const up = c.upgrade;
  const u = `${p}.upgrade`;
  if (up === undefined) {
    errors.push(`${u}: required (every card has exactly one upgrade)`);
    return;
  }
  if (!isRec(up)) {
    errors.push(`${u}: expected an object`);
    return;
  }
  const before = errors.length;
  checkKeys(up, [...UPGRADE_FIELDS, 'text'], u, errors);
  if (!isStr(up.text)) errors.push(`${u}.text: required (the full upgraded text)`);
  const same = (k: string): boolean => JSON.stringify(up[k]) === JSON.stringify(c[k]);
  for (const k of UPGRADE_FIELDS) {
    if (up[k] !== undefined && same(k)) errors.push(`${u}.${k}: same as the base card (list only what changes)`);
  }
  if (!UPGRADE_FIELDS.some((k) => up[k] !== undefined)) {
    errors.push(`${u}: changes nothing (needs at least one of ${UPGRADE_FIELDS.join(', ')})`);
  }
  if (up.cost !== undefined && (up.cost === 'all') !== (c.cost === 'all')) {
    errors.push(`${u}.cost: cannot change to or from "all"`);
  }
  if (up.conditional !== undefined) {
    const base = c.conditional;
    const cond = isRec(up.conditional) ? up.conditional.condition : undefined;
    if (!isRec(base)) errors.push(`${u}.conditional: the base card has no conditional line (an upgrade never adds a keyword)`);
    else if (isRec(cond) && isRec(base.condition)) {
      // Same keyword; only an energy threshold may change.
      const keyOf = (x: Rec): string => JSON.stringify({ ...x, amount: x.kind === 'energyAtLeast' ? 0 : x.amount });
      if (keyOf(cond) !== keyOf(base.condition)) errors.push(`${u}.conditional.condition: must keep the base card's keyword`);
    }
  }
  if (errors.length !== before) return;
  // The upgraded card must be a valid card in its own right.
  const merged: Rec = { ...c, ...up };
  delete merged.upgrade;
  checkCardBody(merged, u, rules, errors, false);
}

function checkCardBody(c: Rec, p: string, rules: Rules | null, errors: string[], allowUpgrade: boolean): void {
  const keys = ['id', 'name', 'owner', 'rarity', 'type', 'cost', 'durationMs', 'text', 'spendLimit', 'effect', 'conditional'];
  checkKeys(c, allowUpgrade ? [...keys, 'upgrade'] : keys, p, errors);
  if (!isStr(c.id) || !ID_RE.test(c.id)) errors.push(`${p}.id: must be kebab-case`);
  if (!isStr(c.name)) errors.push(`${p}.name: required`);
  if (!isOneOf(OWNERS, c.owner)) errors.push(`${p}.owner: must be one of ${OWNERS.join(', ')}`);
  if (!isOneOf(RARITIES, c.rarity)) errors.push(`${p}.rarity: must be one of ${RARITIES.join(', ')}`);
  if (!isOneOf(CARD_TYPES, c.type)) errors.push(`${p}.type: must be one of ${CARD_TYPES.join(', ')}`);
  if (!(isNonNegInt(c.cost) || c.cost === 'all')) errors.push(`${p}.cost: must be a non-negative integer or "all"`);
  const minD = rules?.minDurationMs ?? 100;
  const stepD = rules?.durationStepMs ?? 100;
  if (!isInt(c.durationMs) || c.durationMs < minD || c.durationMs % stepD !== 0) {
    errors.push(`${p}.durationMs: must be an integer >= ${minD} in steps of ${stepD}`);
  }
  if (!isStr(c.text)) errors.push(`${p}.text: required`);
  if (c.spendLimit !== undefined) {
    if (!isPosInt(c.spendLimit)) errors.push(`${p}.spendLimit: must be a positive integer`);
    if (c.cost !== 'all') errors.push(`${p}.spendLimit: only allowed with cost "all"`);
  }
  checkOps(c.effect, `${p}.effect`, errors);
  if (c.conditional !== undefined) {
    const cond = c.conditional;
    if (!isRec(cond)) {
      errors.push(`${p}.conditional: expected an object`);
    } else {
      checkKeys(cond, ['condition', 'mode', 'effect'], `${p}.conditional`, errors);
      checkCondition(cond.condition, `${p}.conditional.condition`, errors);
      if (cond.mode !== 'instead' && cond.mode !== 'also') {
        errors.push(`${p}.conditional.mode: must be "instead" or "also"`);
      }
      checkOps(cond.effect, `${p}.conditional.effect`, errors);
    }
  }
  // Cross-field checks.
  const allOps = [
    ...(Array.isArray(c.effect) ? c.effect : []),
    ...(isRec(c.conditional) && Array.isArray(c.conditional.effect) ? c.conditional.effect : []),
  ] as unknown[];
  const usesSpent = JSON.stringify(allOps).includes('"energySpent"');
  if (usesSpent && c.cost !== 'all') errors.push(`${p}: energySpent is only meaningful with cost "all"`);
  const hasDamage = allOps.some((o) => isRec(o) && o.op === 'damage');
  const hasBonus = allOps.some((o) => isRec(o) && o.op === 'damageBonus');
  if (hasBonus && !hasDamage) errors.push(`${p}: damageBonus needs a damage op`);
  const hasEcho = allOps.some((o) => isRec(o) && o.op === 'repeatPrevious');
  if (hasEcho && (allOps.length !== 1 || c.conditional !== undefined)) {
    errors.push(`${p}: repeatPrevious must be the card's only op`);
  }
}

/** Problems with a starting bonus (DESIGN.md 2.9); empty when it is valid. Never throws. */
export function bonusErrors(b: unknown, path: string): string[] {
  const errors: string[] = [];
  if (!isRec(b)) return [`${path}: expected an object`];
  checkKeys(b, BONUS_KEYS, path, errors);
  for (const k of BONUS_KEYS) {
    if (b[k] !== undefined && !isNonNegInt(b[k])) errors.push(`${path}.${k}: must be a non-negative integer`);
  }
  return errors;
}

function checkRarityWeights(w: unknown, path: string, errors: string[]): w is RarityWeights {
  if (
    !isRec(w) ||
    !isNonNegInt(w.common) ||
    !isNonNegInt(w.uncommon) ||
    !isNonNegInt(w.rare) ||
    w.common + w.uncommon + w.rare <= 0
  ) {
    errors.push(`${path}: invalid (non-negative integers common, uncommon, rare; at least one positive)`);
    return false;
  }
  checkKeys(w, ['common', 'uncommon', 'rare'], path, errors);
  return true;
}

function checkRowRange(v: unknown, path: string, rows: number, errors: string[]): v is RowRange {
  if (!isRec(v) || !isPosInt(v.from) || !isPosInt(v.to) || v.from > v.to || v.to > rows) {
    errors.push(`${path}: expected {from, to} with 1 <= from <= to <= rows`);
    return false;
  }
  checkKeys(v, ['from', 'to'], path, errors);
  return true;
}

function checkIntRange(v: unknown, path: string, errors: string[]): void {
  if (!isRec(v) || !isNonNegInt(v.min) || !isNonNegInt(v.max) || v.min > v.max) {
    errors.push(`${path}: expected {min, max} with 0 <= min <= max`);
    return;
  }
  checkKeys(v, ['min', 'max'], path, errors);
}

const NODE_WEIGHT_KEYS = ['combat', 'event', 'elite', 'rest', 'shop', 'rival'] as const;
/** The most floors a run may have (keeps per-node seed streams apart; see src/run/streams.ts). */
export const MAX_FLOORS = 4;

/** rules.run (DESIGN.md 5.1 and 5.2). */
function checkRunRules(r: unknown, errors: string[]): void {
  const p = 'rules.run';
  if (!isRec(r)) {
    errors.push(`${p}: expected an object`);
    return;
  }
  checkKeys(
    r,
    [
      'floors', 'rows', 'lanes', 'minNodesPerRow', 'maxNodesPerRow', 'nodeWeights', 'eliteRows', 'restRows', 'shopRows',
      'eventRows', 'minElites', 'minRests', 'minEvents', 'minShops', 'tierRows', 'restHealPercent', 'rewardRarityWeights',
      'startingGold', 'gold', 'shop', 'rivals',
    ],
    p,
    errors,
  );
  if (!isPosInt(r.floors) || r.floors > MAX_FLOORS) errors.push(`${p}.floors: must be an integer 1..${MAX_FLOORS}`);
  const rows = isInt(r.rows) && r.rows >= 4 && r.rows <= 100 ? r.rows : 0;
  if (!rows) errors.push(`${p}.rows: must be an integer 4..100`);
  if (!isPosInt(r.lanes) || r.lanes > 100) errors.push(`${p}.lanes: must be an integer 1..100`);
  if (!isPosInt(r.minNodesPerRow)) errors.push(`${p}.minNodesPerRow: must be a positive integer`);
  if (!isPosInt(r.maxNodesPerRow)) errors.push(`${p}.maxNodesPerRow: must be a positive integer`);
  if (isPosInt(r.minNodesPerRow) && isPosInt(r.maxNodesPerRow) && isPosInt(r.lanes)) {
    if (r.minNodesPerRow > r.maxNodesPerRow || r.maxNodesPerRow > r.lanes) {
      errors.push(`${p}: need minNodesPerRow <= maxNodesPerRow <= lanes`);
    }
  }
  const nw = r.nodeWeights;
  if (!isRec(nw) || !NODE_WEIGHT_KEYS.every((k) => isNonNegInt(nw[k])) || !isPosInt(nw.combat)) {
    errors.push(`${p}.nodeWeights: need non-negative integers ${NODE_WEIGHT_KEYS.join(', ')} (combat positive)`);
  } else checkKeys(nw, NODE_WEIGHT_KEYS, `${p}.nodeWeights`, errors);
  if (rows) {
    // The first row is all combat and the last all rest sites, so the other types live in between.
    for (const k of ['eliteRows', 'shopRows', 'eventRows'] as const) {
      if (checkRowRange(r[k], `${p}.${k}`, rows - 1, errors) && r[k].from < 2) {
        errors.push(`${p}.${k}: must be within rows 2..rows-1`);
      }
    }
    // A rest site next to the last row (all rest sites) would connect two rest sites.
    if (checkRowRange(r.restRows, `${p}.restRows`, rows - 2, errors) && r.restRows.from < 2) {
      errors.push(`${p}.restRows: must be within rows 2..rows-2`);
    }
    const tr = r.tierRows;
    if (!isRec(tr)) errors.push(`${p}.tierRows: expected an object`);
    else {
      checkKeys(tr, ENEMY_TIERS, `${p}.tierRows`, errors);
      const covered: number[] = [];
      for (const t of ENEMY_TIERS) {
        if (checkRowRange(tr[t], `${p}.tierRows.${t}`, rows, errors)) {
          for (let row = tr[t].from; row <= tr[t].to; row++) covered.push(row);
        }
      }
      for (let row = 1; row < rows; row++) {
        if (covered.filter((x) => x === row).length !== 1) errors.push(`${p}.tierRows: row ${row} must be in exactly one tier`);
      }
    }
  }
  for (const k of ['minElites', 'minRests', 'minEvents', 'minShops'] as const) {
    if (!isNonNegInt(r[k])) errors.push(`${p}.${k}: must be a non-negative integer`);
  }
  if (!isInt(r.restHealPercent) || r.restHealPercent < 0 || r.restHealPercent > 100) {
    errors.push(`${p}.restHealPercent: must be an integer 0..100`);
  }
  const rw = r.rewardRarityWeights;
  if (!isRec(rw)) errors.push(`${p}.rewardRarityWeights: expected an object`);
  else {
    checkKeys(rw, ['combat', 'elite', 'boss'], `${p}.rewardRarityWeights`, errors);
    for (const k of ['combat', 'elite', 'boss']) checkRarityWeights(rw[k], `${p}.rewardRarityWeights.${k}`, errors);
  }
  if (!isNonNegInt(r.startingGold)) errors.push(`${p}.startingGold: must be a non-negative integer`);
  const g = r.gold;
  if (!isRec(g)) errors.push(`${p}.gold: expected an object`);
  else {
    checkKeys(g, ['combat', 'elite', 'boss'], `${p}.gold`, errors);
    for (const k of ['combat', 'elite', 'boss']) checkIntRange(g[k], `${p}.gold.${k}`, errors);
  }
  const sh = r.shop;
  if (!isRec(sh)) errors.push(`${p}.shop: expected an object`);
  else {
    checkKeys(sh, ['characterCards', 'neutralCards', 'rarityWeights', 'prices', 'removalPrice', 'removalPriceStep', 'upgradePrice'], `${p}.shop`, errors);
    for (const k of ['characterCards', 'neutralCards', 'removalPrice', 'removalPriceStep', 'upgradePrice'] as const) {
      if (!isNonNegInt(sh[k])) errors.push(`${p}.shop.${k}: must be a non-negative integer`);
    }
    checkRarityWeights(sh.rarityWeights, `${p}.shop.rarityWeights`, errors);
    const pr = sh.prices;
    if (!isRec(pr) || !RARITIES.every((k) => isNonNegInt(pr[k]))) errors.push(`${p}.shop.prices: need non-negative integers common, uncommon, rare`);
    else checkKeys(pr, RARITIES, `${p}.shop.prices`, errors);
  }
  checkRivalRules(r.rivals, rows, isPosInt(r.floors) ? r.floors : 0, errors);
}

/** rules.run.rivals (DESIGN.md 6.1): Rival node rows, the per-floor minimum, legal deck size and the health table. */
function checkRivalRules(v: unknown, rows: number, floors: number, errors: string[]): void {
  const p = 'rules.run.rivals';
  if (!isRec(v)) {
    errors.push(`${p}: expected an object`);
    return;
  }
  checkKeys(v, ['rows', 'minPerFloor', 'deckSize', 'maxCopies', 'health'], p, errors);
  let span = 0;
  // Like elites: never in the first row (all normal combat) or the last (all rest sites).
  if (rows && checkRowRange(v.rows, `${p}.rows`, rows - 1, errors)) {
    if (v.rows.from < 2) errors.push(`${p}.rows: must be within rows 2..rows-1`);
    else span = v.rows.to - v.rows.from + 1;
  }
  if (!isNonNegInt(v.minPerFloor)) errors.push(`${p}.minPerFloor: must be a non-negative integer`);
  const d = v.deckSize;
  if (!isRec(d) || !isPosInt(d.min) || !isPosInt(d.max) || d.min > d.max || d.max > 255) {
    errors.push(`${p}.deckSize: expected {min, max} with 1 <= min <= max <= 255`);
  } else checkKeys(d, ['min', 'max'], `${p}.deckSize`, errors);
  if (!isPosInt(v.maxCopies) || v.maxCopies > 255) errors.push(`${p}.maxCopies: must be an integer 1..255`);
  const hp = v.health;
  if (!Array.isArray(hp) || (floors && hp.length < floors)) {
    errors.push(`${p}.health: expected one list of health values per floor`);
    return;
  }
  hp.forEach((list: unknown, i) => {
    if (!Array.isArray(list) || (span && list.length !== span) || !list.every((x) => isPosInt(x) && x <= 9999)) {
      errors.push(`${p}.health[${i}]: expected ${span || 'one'} health value(s) (integers 1..9999), one per row of ${p}.rows`);
    }
  });
}

function checkRules(r: unknown, errors: string[]): r is Rules {
  const before = errors.length;
  if (!isRec(r)) {
    errors.push('rules: expected an object');
    return false;
  }
  const ints: [string, (v: unknown) => boolean][] = [
    ['energyUnitsPerEnergy', isPosInt],
    ['startingEnergy', isNonNegInt],
    ['energyRegenPerMs', isNonNegInt],
    ['reloadMs', isNonNegInt],
    ['pulseMs', isPosInt],
    ['blockDecay', isNonNegInt],
    ['poisonDecay', isPosInt],
    ['overtimeStartMs', isNonNegInt],
    ['safetyStopMs', isPosInt],
    ['minDurationMs', isPosInt],
    ['durationStepMs', isPosInt],
    ['minReloadMs', isPosInt],
    ['statCap', isPosInt],
  ];
  checkKeys(r, [...ints.map(([k]) => k), 'draft', 'run'], 'rules', errors);
  checkRunRules(r.run, errors);
  for (const [k, pred] of ints) if (!pred(r[k])) errors.push(`rules.${k}: invalid`);
  if (isPosInt(r.minReloadMs) && isNonNegInt(r.reloadMs) && r.reloadMs < r.minReloadMs) {
    errors.push('rules.reloadMs: must be at least rules.minReloadMs');
  }
  // Capped energy (statCap points in units) must fit a signed 32-bit integer (DESIGN.md 2.8).
  if (isPosInt(r.statCap) && isPosInt(r.energyUnitsPerEnergy) && r.statCap * r.energyUnitsPerEnergy > 0x7fffffff) {
    errors.push('rules.statCap: statCap * energyUnitsPerEnergy must fit a 32-bit integer');
  }
  const d = r.draft;
  if (!isRec(d)) {
    errors.push('rules.draft: expected an object');
  } else {
    if (!isPosInt(d.offerSize)) errors.push('rules.draft.offerSize: invalid');
    if (!isPosInt(d.openingPicks)) errors.push('rules.draft.openingPicks: invalid');
    const pw = d.poolWeights;
    if (!isRec(pw) || !isNonNegInt(pw.character) || !isNonNegInt(pw.neutral) || pw.character + pw.neutral <= 0) {
      errors.push('rules.draft.poolWeights: invalid');
    }
    checkRarityWeights(d.rarityWeights, 'rules.draft.rarityWeights', errors);
  }
  return errors.length === before;
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

/** Validate raw JSON content. Never throws. */
export function validateContent(raw: RawContent): ValidationResult<Content> {
  const errors: string[] = [];
  const rulesOk = checkRules(raw.rules, errors);
  const rules = rulesOk ? (raw.rules as Rules) : null;

  if (!Array.isArray(raw.cards)) errors.push('cards: expected an array');
  const cards = Array.isArray(raw.cards) ? raw.cards : [];
  cards.forEach((c, i) => checkCard(c, i, rules, errors));
  const cardIds = new Set<string>();
  for (const c of cards) {
    if (isRec(c) && isStr(c.id)) {
      if (cardIds.has(c.id)) errors.push(`card "${c.id}": duplicate id`);
      cardIds.add(c.id);
    }
  }

  if (!Array.isArray(raw.characters)) errors.push('characters: expected an array');
  const characters = Array.isArray(raw.characters) ? raw.characters : [];
  const charIds = new Set<string>();
  characters.forEach((ch: unknown, i) => {
    const p = `characters[${i}]`;
    if (!isRec(ch)) {
      errors.push(`${p}: expected an object`);
      return;
    }
    checkKeys(ch, ['id', 'name', 'title', 'identity', 'startingHealth'], p, errors);
    if (!isOneOf(CHARACTER_IDS, ch.id)) errors.push(`${p}.id: must be one of ${CHARACTER_IDS.join(', ')}`);
    else if (charIds.has(ch.id)) errors.push(`${p}.id: duplicate`);
    else charIds.add(ch.id);
    if (!isStr(ch.name)) errors.push(`${p}.name: required`);
    if (!isStr(ch.title)) errors.push(`${p}.title: required`);
    if (!isStr(ch.identity)) errors.push(`${p}.identity: required`);
    if (!isPosInt(ch.startingHealth)) errors.push(`${p}.startingHealth: must be a positive integer`);
  });

  if (!Array.isArray(raw.enemies)) errors.push('enemies: expected an array');
  const enemies = Array.isArray(raw.enemies) ? raw.enemies : [];
  const enemyIds = new Set<string>();
  enemies.forEach((e: unknown, i) => {
    const p = `enemies[${i}]`;
    if (!isRec(e)) {
      errors.push(`${p}: expected an object`);
      return;
    }
    checkKeys(e, ['id', 'name', 'kind', 'tier', 'health', 'plan', 'deck', 'bonus', 'floor'], p, errors);
    if (e.floor !== undefined && !(isPosInt(e.floor) && e.floor <= MAX_FLOORS)) errors.push(`${p}.floor: must be an integer 1..${MAX_FLOORS}`);
    if (!isOneOf(ENEMY_KINDS, e.kind)) errors.push(`${p}.kind: must be one of ${ENEMY_KINDS.join(', ')}`);
    else if (e.kind === 'normal' && !isOneOf(ENEMY_TIERS, e.tier)) {
      errors.push(`${p}.tier: a normal enemy needs a tier (${ENEMY_TIERS.join(', ')})`);
    } else if (e.kind !== 'normal' && e.tier !== undefined) errors.push(`${p}.tier: only normal enemies have a tier`);
    if (e.bonus !== undefined) errors.push(...bonusErrors(e.bonus, `${p}.bonus`));
    if (!isStr(e.id) || !ID_RE.test(e.id)) errors.push(`${p}.id: must be kebab-case`);
    else if (enemyIds.has(e.id)) errors.push(`${p}.id: duplicate`);
    else enemyIds.add(e.id);
    if (!isStr(e.name)) errors.push(`${p}.name: required`);
    if (!isStr(e.plan)) errors.push(`${p}.plan: required`);
    if (!isPosInt(e.health)) errors.push(`${p}.health: must be a positive integer`);
    if (!Array.isArray(e.deck) || e.deck.length === 0) {
      errors.push(`${p}.deck: expected a non-empty array of card ids or card instances`);
    } else {
      e.deck.forEach((entry: unknown, j) => errors.push(...enemyDeckEntryErrors(entry, `${p}.deck[${j}]`, cardIds, rules)));
    }
  });

  // Each floor of a run needs two enemies per tier and two elites (never the same enemy twice in a
  // row) and a boss. An enemy without a floor is on floor 1.
  const countOf = (pred: (e: Rec) => boolean): number => enemies.filter((e: unknown) => isRec(e) && pred(e)).length;
  const floors = rules ? rules.run.floors : 1;
  for (let f = 1; f <= floors; f++) {
    const on = (e: Rec): boolean => (e.floor ?? 1) === f;
    const where = floors > 1 || f > 1 ? ` on floor ${f}` : '';
    for (const t of ENEMY_TIERS) {
      if (countOf((e) => on(e) && e.kind === 'normal' && e.tier === t) < 2) errors.push(`enemies: need at least 2 normal enemies in tier "${t}"${where}`);
    }
    if (countOf((e) => on(e) && e.kind === 'elite') < 2) errors.push(`enemies: need at least 2 elites${where}`);
    if (countOf((e) => on(e) && e.kind === 'boss') < 1) errors.push(`enemies: need at least 1 boss${where}`);
  }

  if (errors.length > 0) return { ok: false, errors };

  const cardList = cards as CardDef[];
  const charList = characters as CharacterDef[];
  const enemyList = enemies as EnemyDef[];
  return {
    ok: true,
    value: {
      cards: cardList,
      characters: charList,
      enemies: enemyList,
      rules: raw.rules as Rules,
      cardById: new Map(cardList.map((c) => [c.id, c])),
      characterById: new Map(charList.map((c) => [c.id, c])),
      enemyById: new Map(enemyList.map((e) => [e.id, e])),
    },
  };
}

/**
 * An enemy deck entry (DESIGN.md 5.1): a card id, or a card instance {cardId, upgraded?,
 * durationDeltaMs?} as in a player's deck (section 2.10). Mirrors deck.ts instanceErrors, which
 * needs a finished Content.
 */
function enemyDeckEntryErrors(entry: unknown, p: string, cardIds: ReadonlySet<string>, rules: Rules | null): string[] {
  if (typeof entry === 'string') return cardIds.has(entry) ? [] : [`${p}: unknown card id "${entry}"`];
  if (!isRec(entry)) return [`${p}: expected a card id or {cardId, upgraded?, durationDeltaMs?}`];
  const errors: string[] = [];
  checkKeys(entry, ['cardId', 'upgraded', 'durationDeltaMs'], p, errors);
  if (!isStr(entry.cardId)) errors.push(`${p}.cardId: required (a card id)`);
  else if (!cardIds.has(entry.cardId)) errors.push(`${p}: unknown card id "${entry.cardId}"`);
  if (entry.upgraded !== undefined && typeof entry.upgraded !== 'boolean') errors.push(`${p}.upgraded: must be true or false`);
  const d = entry.durationDeltaMs;
  const step = rules?.durationStepMs ?? 100;
  if (d !== undefined && !(typeof d === 'number' && Number.isSafeInteger(d) && d % step === 0)) {
    errors.push(`${p}.durationDeltaMs: must be an integer multiple of ${step}`);
  }
  return errors;
}

/** Validate raw JSON content and return it, or throw a ContentError listing every problem. */
export function loadContent(raw: RawContent): Content {
  const r = validateContent(raw);
  if (!r.ok) throw new ContentError(r.errors);
  return r.value;
}

/** The game's bundled content (content/*.json), validated at module load. */
export const defaultContent: Content = loadContent({
  cards: cardsJson,
  characters: charactersJson,
  enemies: enemiesJson,
  rules: rulesJson,
});

/** Look up a card; throws on an unknown id. */
export function getCard(id: string, content: Content = defaultContent): CardDef {
  const c = content.cardById.get(id);
  if (!c) throw new ContentError([`unknown card id "${id}"`]);
  return c;
}

export function getCharacter(id: string, content: Content = defaultContent): CharacterDef {
  const c = content.characterById.get(id);
  if (!c) throw new ContentError([`unknown character id "${id}"`]);
  return c;
}

export function getEnemy(id: string, content: Content = defaultContent): EnemyDef {
  const e = content.enemyById.get(id);
  if (!e) throw new ContentError([`unknown enemy id "${id}"`]);
  return e;
}

/** The cards a character can draft: their own cards, then the neutral cards, in content order. */
export function cardPool(characterId: CharacterId, content: Content = defaultContent): CardDef[] {
  return content.cards.filter((c) => c.owner === characterId || c.owner === 'neutral');
}
