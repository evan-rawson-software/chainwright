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

const OWNERS = ['kessa', 'orrin', 'nettle', 'neutral'] as const;
const CHARACTER_IDS = ['kessa', 'orrin', 'nettle'] as const;
const RARITIES = ['common', 'uncommon', 'rare'] as const;
const CARD_TYPES = ['attack', 'guard', 'skill'] as const;
const VALUE_REFS = ['chain', 'block', 'enemyPoison', 'energySpent'] as const;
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
  checkKeys(c, ['id', 'name', 'owner', 'rarity', 'type', 'cost', 'durationMs', 'text', 'effect', 'conditional'], p, errors);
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
    ['overtimeStartMs', isNonNegInt],
    ['safetyStopMs', isPosInt],
    ['minDurationMs', isPosInt],
    ['durationStepMs', isPosInt],
    ['statCap', isPosInt],
  ];
  checkKeys(r, [...ints.map(([k]) => k), 'draft'], 'rules', errors);
  for (const [k, pred] of ints) if (!pred(r[k])) errors.push(`rules.${k}: invalid`);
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
    const rw = d.rarityWeights;
    if (
      !isRec(rw) ||
      !isNonNegInt(rw.common) ||
      !isNonNegInt(rw.uncommon) ||
      !isNonNegInt(rw.rare) ||
      rw.common + rw.uncommon + rw.rare <= 0
    ) {
      errors.push('rules.draft.rarityWeights: invalid');
    }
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
    checkKeys(e, ['id', 'name', 'health', 'plan', 'deck'], p, errors);
    if (!isStr(e.id) || !ID_RE.test(e.id)) errors.push(`${p}.id: must be kebab-case`);
    else if (enemyIds.has(e.id)) errors.push(`${p}.id: duplicate`);
    else enemyIds.add(e.id);
    if (!isStr(e.name)) errors.push(`${p}.name: required`);
    if (!isStr(e.plan)) errors.push(`${p}.plan: required`);
    if (!isPosInt(e.health)) errors.push(`${p}.health: must be a positive integer`);
    if (!Array.isArray(e.deck) || e.deck.length === 0) {
      errors.push(`${p}.deck: expected a non-empty array of card ids`);
    } else {
      e.deck.forEach((id: unknown, j) => {
        if (typeof id !== 'string' || !cardIds.has(id)) errors.push(`${p}.deck[${j}]: unknown card id "${String(id)}"`);
      });
    }
  });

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

/**
 * Check a deck: at least one card, every id known, and (when a character is given) every card
 * owned by that character or neutral. Never throws.
 */
export function validateDeck(
  deck: readonly string[],
  characterId?: CharacterId,
  content: Content = defaultContent,
): ValidationResult<CardDef[]> {
  const errors: string[] = [];
  if (!Array.isArray(deck) || deck.length === 0) errors.push('deck: needs at least one card');
  const out: CardDef[] = [];
  (Array.isArray(deck) ? deck : []).forEach((id, i) => {
    const c = typeof id === 'string' ? content.cardById.get(id) : undefined;
    if (!c) {
      errors.push(`deck[${i}]: unknown card id "${String(id)}"`);
      return;
    }
    if (characterId !== undefined && c.owner !== 'neutral' && c.owner !== characterId) {
      errors.push(`deck[${i}]: "${id}" belongs to ${c.owner}, not ${characterId}`);
    }
    out.push(c);
  });
  if (characterId !== undefined && !content.characterById.has(characterId)) {
    errors.push(`unknown character id "${characterId}"`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: out };
}

/** Sum of card durations plus the reload: the length of one pass in ms. */
export function passLengthMs(deck: readonly string[], content: Content = defaultContent): number {
  let total = content.rules.reloadMs;
  for (const id of deck) total += getCard(id, content).durationMs;
  return total;
}
