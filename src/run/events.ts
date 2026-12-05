// Event content (content/events.json): loading, validation, and the data-driven pieces the event
// engine (eventEngine.ts) and the screens share: card filters, requirements and choice availability.

import eventsJson from '../../content/events.json';
import {
  bonusErrors,
  CHARACTER_IDS as SIM_CHARACTER_IDS,
  ContentError,
  defaultContent,
  MAX_FLOORS,
  resolveCard,
  type CharacterId,
  type Content,
  type DeckEntry,
  type ValidationResult,
} from '../sim';
import { drawCandidates } from './seeded';
import type {
  CardFilter,
  EventChoiceDef,
  EventDef,
  EventEffect,
  EventEffectOp,
  EventRequirement,
  EventRequirementKind,
  RunState,
} from './types';

/** Content with its events (withEvents). Run functions also take plain Content: see eventsOf. */
export interface RunContent extends Content {
  events: readonly EventDef[];
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isPosInt = (v: unknown): v is number => isInt(v) && v > 0;
const isNonNegInt = (v: unknown): v is number => isInt(v) && v >= 0;
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const CHARACTER_IDS: readonly CharacterId[] = SIM_CHARACTER_IDS;
const OWNERS: readonly string[] = [...SIM_CHARACTER_IDS, 'neutral'];
const RARITIES = ['common', 'uncommon', 'rare'];
const CARD_TYPES = ['attack', 'guard', 'skill'];
const MODES = ['choose', 'random', 'same'];
const BONUS_KEYS = ['block', 'might', 'thorns', 'energy'] as const;

/** Every effect op the engine implements. */
export const EVENT_EFFECT_OPS: readonly EventEffectOp[] = [
  'heal',
  'loseHealth',
  'changeMaxHealth',
  'gainGold',
  'loseGold',
  'addCard',
  'addRandomCard',
  'removeCard',
  'upgradeCard',
  'duplicateCard',
  'transformCard',
  'fight',
  'chance',
  'startingBonus',
  'changeReload',
  'changeDuration',
];
/** Every requirement kind the engine implements. */
export const EVENT_REQUIREMENT_KINDS: readonly EventRequirementKind[] = ['character', 'floor', 'goldAtLeast', 'healthAbove', 'deckHasCards'];
/** The card-targeting effects. */
export const CARD_OPS = ['removeCard', 'upgradeCard', 'duplicateCard', 'transformCard', 'changeDuration'] as const;
/** The most chance effects one choice may contain (each has its own seed stream). */
export const MAX_CHANCES_PER_CHOICE = 8;

function checkKeys(o: Rec, allowed: readonly string[], path: string, errors: string[]): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) errors.push(`${path}: unknown field "${k}"`);
}

function checkFilter(f: unknown, path: string, errors: string[]): void {
  if (!isRec(f)) {
    errors.push(`${path}: expected an object`);
    return;
  }
  checkKeys(f, ['type', 'owner', 'rarity', 'minDurationMs', 'maxDurationMs', 'upgraded'], path, errors);
  if (f.type !== undefined && !CARD_TYPES.includes(f.type as string)) errors.push(`${path}.type: must be one of ${CARD_TYPES.join(', ')}`);
  if (f.owner !== undefined && !OWNERS.includes(f.owner as string)) errors.push(`${path}.owner: must be one of ${OWNERS.join(', ')}`);
  if (f.rarity !== undefined && !RARITIES.includes(f.rarity as string)) errors.push(`${path}.rarity: must be one of ${RARITIES.join(', ')}`);
  for (const k of ['minDurationMs', 'maxDurationMs']) {
    if (f[k] !== undefined && !isPosInt(f[k])) errors.push(`${path}.${k}: must be a positive integer`);
  }
  if (isPosInt(f.minDurationMs) && isPosInt(f.maxDurationMs) && f.minDurationMs > f.maxDurationMs) {
    errors.push(`${path}: minDurationMs is above maxDurationMs`);
  }
  if (f.upgraded !== undefined && typeof f.upgraded !== 'boolean') errors.push(`${path}.upgraded: must be true or false`);
}

function checkRequirements(reqs: unknown, path: string, errors: string[]): void {
  if (reqs === undefined) return;
  if (!Array.isArray(reqs)) {
    errors.push(`${path}: expected an array`);
    return;
  }
  reqs.forEach((r: unknown, i) => {
    const p = `${path}[${i}]`;
    if (!isRec(r)) {
      errors.push(`${p}: expected an object`);
      return;
    }
    switch (r.kind) {
      case 'character':
        checkKeys(r, ['kind', 'ids'], p, errors);
        if (!Array.isArray(r.ids) || r.ids.length === 0 || !r.ids.every((id) => CHARACTER_IDS.includes(id as CharacterId))) {
          errors.push(`${p}.ids: expected a non-empty list of character ids (${CHARACTER_IDS.join(', ')})`);
        }
        return;
      case 'floor':
        checkKeys(r, ['kind', 'floors'], p, errors);
        if (!Array.isArray(r.floors) || r.floors.length === 0 || !r.floors.every((f) => isPosInt(f) && f <= MAX_FLOORS)) {
          errors.push(`${p}.floors: expected a non-empty list of floor numbers 1..${MAX_FLOORS}`);
        }
        return;
      case 'goldAtLeast':
        checkKeys(r, ['kind', 'amount'], p, errors);
        if (!isPosInt(r.amount)) errors.push(`${p}.amount: must be a positive integer`);
        return;
      case 'healthAbove':
        checkKeys(r, ['kind', 'amount'], p, errors);
        if (!isNonNegInt(r.amount)) errors.push(`${p}.amount: must be a non-negative integer`);
        return;
      case 'deckHasCards':
        checkKeys(r, ['kind', 'atLeast', 'filter'], p, errors);
        if (!isPosInt(r.atLeast)) errors.push(`${p}.atLeast: must be a positive integer`);
        if (r.filter !== undefined) checkFilter(r.filter, `${p}.filter`, errors);
        return;
      default:
        errors.push(`${p}.kind: unknown requirement "${String(r.kind)}"`);
    }
  });
}

interface EffectCtx {
  content: Content;
  /** The characters the event can be drawn for (its character requirement, or all). */
  characters: CharacterId[];
  /** Inside a fight's onWin (no nested fights). */
  inOnWin: boolean;
  /** Counts the choice's chance effects. */
  chances: { n: number };
}

/**
 * Check a list of effects. `targeted` says whether an earlier card-targeting effect of the choice
 * exists (mode "same" needs one). Returns that flag after the list.
 */
function checkEffects(effects: unknown, path: string, ctx: EffectCtx, targeted: boolean, errors: string[]): boolean {
  if (!Array.isArray(effects)) {
    errors.push(`${path}: expected an array of effects`);
    return targeted;
  }
  const step = ctx.content.rules.durationStepMs;
  effects.forEach((e: unknown, i) => {
    const p = `${path}[${i}]`;
    if (!isRec(e)) {
      errors.push(`${p}: expected an object`);
      return;
    }
    const amount = (allowNegative: boolean) => {
      const ok = allowNegative ? isInt(e.amount) && e.amount !== 0 : isPosInt(e.amount);
      if (!ok) errors.push(`${p}.amount: must be ${allowNegative ? 'a non-zero integer' : 'a positive integer'}`);
    };
    const amountMs = () => {
      if (!(isInt(e.amountMs) && e.amountMs !== 0 && e.amountMs % step === 0)) {
        errors.push(`${p}.amountMs: must be a non-zero multiple of ${step}`);
      }
    };
    const cardTarget = (keys: string[]) => {
      checkKeys(e, ['op', 'mode', 'filter', ...keys], p, errors);
      if (!MODES.includes(e.mode as string)) errors.push(`${p}.mode: must be one of ${MODES.join(', ')}`);
      if (e.mode === 'same' && !targeted) errors.push(`${p}.mode: "same" needs an earlier card-targeting effect in the choice`);
      if (e.filter !== undefined) checkFilter(e.filter, `${p}.filter`, errors);
      targeted = true;
    };
    switch (e.op) {
      case 'heal':
      case 'loseHealth':
      case 'gainGold':
      case 'loseGold':
        checkKeys(e, ['op', 'amount'], p, errors);
        amount(false);
        return;
      case 'changeMaxHealth':
        checkKeys(e, ['op', 'amount'], p, errors);
        amount(true);
        return;
      case 'addCard':
        checkKeys(e, ['op', 'card'], p, errors);
        if (typeof e.card !== 'string' || !ctx.content.cardById.has(e.card)) errors.push(`${p}.card: unknown card id "${String(e.card)}"`);
        return;
      case 'addRandomCard': {
        checkKeys(e, ['op', 'count', 'choiceOf', 'rarity', 'pool', 'type'], p, errors);
        if (e.count !== undefined && !isPosInt(e.count)) errors.push(`${p}.count: must be a positive integer`);
        if (e.choiceOf !== undefined && !isPosInt(e.choiceOf)) errors.push(`${p}.choiceOf: must be a positive integer`);
        if (e.rarity !== undefined && !RARITIES.includes(e.rarity as string)) errors.push(`${p}.rarity: must be one of ${RARITIES.join(', ')}`);
        if (e.pool !== undefined && e.pool !== 'character' && e.pool !== 'neutral') errors.push(`${p}.pool: must be character or neutral`);
        if (e.type !== undefined && !CARD_TYPES.includes(e.type as string)) errors.push(`${p}.type: must be one of ${CARD_TYPES.join(', ')}`);
        const need = isPosInt(e.choiceOf) ? e.choiceOf : 1;
        for (const ch of ctx.characters) {
          const n = drawCandidates(ch, e as never, new Set(), ctx.content).length;
          if (n < need) errors.push(`${p}: only ${n} card(s) can be drawn for ${ch}; needs ${need}`);
        }
        return;
      }
      case 'removeCard':
      case 'upgradeCard':
        cardTarget(['count']);
        if (e.count !== undefined && !isPosInt(e.count)) errors.push(`${p}.count: must be a positive integer`);
        return;
      case 'duplicateCard':
      case 'transformCard':
        cardTarget([]);
        return;
      case 'changeDuration':
        cardTarget(['amountMs']);
        amountMs();
        return;
      case 'fight':
        checkKeys(e, ['op', 'kind', 'enemyBonus', 'standardRewards', 'onWin'], p, errors);
        if (ctx.inOnWin) errors.push(`${p}: a fight cannot start another fight`);
        if (e.kind !== 'normal' && e.kind !== 'elite') errors.push(`${p}.kind: must be normal or elite`);
        if (e.enemyBonus !== undefined) errors.push(...bonusErrors(e.enemyBonus, `${p}.enemyBonus`));
        if (typeof e.standardRewards !== 'boolean') errors.push(`${p}.standardRewards: must be true or false`);
        if (e.onWin !== undefined) targeted = checkEffects(e.onWin, `${p}.onWin`, { ...ctx, inOnWin: true }, targeted, errors);
        return;
      case 'chance': {
        checkKeys(e, ['op', 'outcomes'], p, errors);
        ctx.chances.n++;
        if (!Array.isArray(e.outcomes) || e.outcomes.length === 0) {
          errors.push(`${p}.outcomes: expected a non-empty array`);
          return;
        }
        let total = 0;
        let allTargeted = true;
        e.outcomes.forEach((o: unknown, j) => {
          const q = `${p}.outcomes[${j}]`;
          if (!isRec(o)) {
            errors.push(`${q}: expected an object`);
            return;
          }
          checkKeys(o, ['weight', 'effects', 'outcome'], q, errors);
          if (!isPosInt(o.weight)) errors.push(`${q}.weight: must be a positive integer`);
          else total += o.weight;
          if (!isStr(o.outcome)) errors.push(`${q}.outcome: required`);
          allTargeted = checkEffects(o.effects, `${q}.effects`, ctx, targeted, errors) && allTargeted;
        });
        if (total !== 100) errors.push(`${p}.outcomes: weights must sum to 100 (they sum to ${total})`);
        targeted = targeted || allTargeted;
        return;
      }
      case 'startingBonus': {
        checkKeys(e, ['op', ...BONUS_KEYS], p, errors);
        const { op: _op, ...bonus } = e;
        errors.push(...bonusErrors(bonus, p));
        if (!BONUS_KEYS.some((k) => isPosInt(e[k]))) errors.push(`${p}: needs at least one positive bonus (${BONUS_KEYS.join(', ')})`);
        return;
      }
      case 'changeReload':
        checkKeys(e, ['op', 'amountMs'], p, errors);
        amountMs();
        return;
      default:
        errors.push(`${p}.op: unknown effect "${String(e.op)}"`);
    }
  });
  return targeted;
}

function checkChoice(c: unknown, path: string, ctx: Omit<EffectCtx, 'chances' | 'inOnWin'>, errors: string[]): void {
  if (!isRec(c)) {
    errors.push(`${path}: expected an object`);
    return;
  }
  checkKeys(c, ['label', 'summary', 'requires', 'effects', 'outcome'], path, errors);
  if (!isStr(c.label)) errors.push(`${path}.label: required`);
  if (!isStr(c.summary)) errors.push(`${path}.summary: required`);
  if (!isStr(c.outcome)) errors.push(`${path}.outcome: required`);
  checkRequirements(c.requires, `${path}.requires`, errors);
  const chances = { n: 0 };
  checkEffects(c.effects, `${path}.effects`, { ...ctx, chances, inOnWin: false }, false, errors);
  if (chances.n > MAX_CHANCES_PER_CHOICE) errors.push(`${path}: at most ${MAX_CHANCES_PER_CHOICE} chance effects per choice`);
}

/**
 * Validate the events file ({ vocabulary?, events }) against content (card ids, rules). Never
 * throws. Rejects unknown effects, requirements and fields, bad parameters, unknown card ids, odds
 * not summing to 100, an event without a choice free of requirements, and a vocabulary that
 * documents an effect or requirement the engine does not implement (or misses one it does).
 */
export function validateEvents(raw: unknown, content: Content = defaultContent): ValidationResult<EventDef[]> {
  const errors: string[] = [];
  if (!isRec(raw)) return { ok: false, errors: ['events file: expected an object { vocabulary?, events }'] };
  checkKeys(raw, ['vocabulary', 'events'], 'events file', errors);
  const v = raw.vocabulary;
  if (v !== undefined) {
    if (!isRec(v) || !isRec(v.effects) || !isRec(v.requirements)) errors.push('vocabulary: expected { effects, requirements, … }');
    else {
      const docEffects = Object.keys(v.effects);
      const docReqs = Object.keys(v.requirements);
      for (const k of docEffects) if (!EVENT_EFFECT_OPS.includes(k as EventEffectOp)) errors.push(`vocabulary.effects: "${k}" is not implemented`);
      for (const k of EVENT_EFFECT_OPS) if (!docEffects.includes(k)) errors.push(`vocabulary.effects: "${k}" is not documented`);
      for (const k of docReqs) if (!EVENT_REQUIREMENT_KINDS.includes(k as EventRequirementKind)) errors.push(`vocabulary.requirements: "${k}" is not implemented`);
      for (const k of EVENT_REQUIREMENT_KINDS) if (!docReqs.includes(k)) errors.push(`vocabulary.requirements: "${k}" is not documented`);
    }
  }
  if (!Array.isArray(raw.events)) {
    errors.push('events: expected an array');
    return { ok: false, errors };
  }
  const ids = new Set<string>();
  raw.events.forEach((ev: unknown, i) => {
    const p = isRec(ev) && isStr(ev.id) ? `event "${ev.id}"` : `events[${i}]`;
    if (!isRec(ev)) {
      errors.push(`${p}: expected an object`);
      return;
    }
    checkKeys(ev, ['id', 'name', 'text', 'requires', 'choices'], p, errors);
    if (!isStr(ev.id) || !ID_RE.test(ev.id)) errors.push(`${p}.id: must be kebab-case`);
    else if (ids.has(ev.id)) errors.push(`${p}.id: duplicate`);
    else ids.add(ev.id);
    if (!isStr(ev.name)) errors.push(`${p}.name: required`);
    if (!isStr(ev.text)) errors.push(`${p}.text: required`);
    checkRequirements(ev.requires, `${p}.requires`, errors);
    const charReq = Array.isArray(ev.requires)
      ? (ev.requires as unknown[]).find((r): r is { kind: 'character'; ids: CharacterId[] } => isRec(r) && r.kind === 'character' && Array.isArray(r.ids))
      : undefined;
    const characters = charReq ? charReq.ids.filter((id) => CHARACTER_IDS.includes(id)) : [...CHARACTER_IDS];
    if (!Array.isArray(ev.choices) || ev.choices.length === 0) {
      errors.push(`${p}.choices: expected a non-empty array`);
      return;
    }
    ev.choices.forEach((c, j) => checkChoice(c, `${p}.choices[${j}]`, { content, characters }, errors));
    if (!ev.choices.some((c) => isRec(c) && (c.requires === undefined || (Array.isArray(c.requires) && c.requires.length === 0)))) {
      errors.push(`${p}: needs at least one choice with no requirements`);
    }
  });
  if (!raw.events.some((ev) => isRec(ev) && (ev.requires === undefined || (Array.isArray(ev.requires) && ev.requires.length === 0)))) {
    errors.push('events: need at least one event with no requirements (so an event node always has an event)');
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: raw.events as EventDef[] };
}

/** validateEvents, throwing a ContentError listing every problem. */
export function loadEvents(raw: unknown, content: Content = defaultContent): EventDef[] {
  const r = validateEvents(raw, content);
  if (!r.ok) throw new ContentError(r.errors);
  return r.value;
}

/** Content with the given events file attached (validated against that content). */
export function withEvents(content: Content, rawEvents: unknown): RunContent {
  return { ...content, events: loadEvents(rawEvents, content) };
}

const bundledFor = new WeakMap<Content, readonly EventDef[]>();

/**
 * The events a run with this content uses: the content's own `events` (withEvents), or else the
 * bundled content/events.json validated against it (cached).
 */
export function eventsOf(content: Content = defaultContent): readonly EventDef[] {
  const own = (content as Partial<RunContent>).events;
  if (own) return own;
  let hit = bundledFor.get(content);
  if (!hit) {
    hit = loadEvents(eventsJson, content);
    bundledFor.set(content, hit);
  }
  return hit;
}

/** The bundled events, validated when the module loads. */
export const defaultEvents: readonly EventDef[] = eventsOf(defaultContent);

/** An event by id; throws on an unknown id. */
export function getEvent(id: string, content: Content = defaultContent): EventDef {
  const e = eventsOf(content).find((x) => x.id === id);
  if (!e) throw new ContentError([`unknown event id "${id}"`]);
  return e;
}

// ---------------------------------------------------------------------------
// Filters, requirements and availability
// ---------------------------------------------------------------------------

/** Whether a deck entry matches a card filter (absent filter: every card). */
export function matchesFilter(entry: DeckEntry, filter: CardFilter | null | undefined, content: Content = defaultContent): boolean {
  if (!filter) return true;
  const c = resolveCard(entry, content);
  if (filter.type !== undefined && c.type !== filter.type) return false;
  if (filter.owner !== undefined && c.owner !== filter.owner) return false;
  if (filter.rarity !== undefined && c.rarity !== filter.rarity) return false;
  if (filter.minDurationMs !== undefined && c.durationMs < filter.minDurationMs) return false;
  if (filter.maxDurationMs !== undefined && c.durationMs > filter.maxDurationMs) return false;
  if (filter.upgraded !== undefined && c.upgraded !== filter.upgraded) return false;
  return true;
}

const seconds = (ms: number): string => `${Math.floor(ms / 1000)}.${Math.floor((ms % 1000) / 100)}s`;

/** A filter in words: "Nettle cards that are not upgraded and take 1.0s or less". */
export function describeFilter(filter: CardFilter | null | undefined, plural = true): string {
  const f = filter ?? {};
  const owner = f.owner === undefined ? '' : f.owner === 'neutral' ? 'neutral ' : `${f.owner[0]!.toUpperCase()}${f.owner.slice(1)} `;
  const words = [f.rarity, f.type].filter(Boolean).join(' ');
  const noun = `${owner}${words ? `${words} ` : ''}card${plural ? 's' : ''}`;
  const parts: string[] = [];
  if (f.upgraded === false) parts.push(plural ? 'are not upgraded' : 'is not upgraded');
  if (f.upgraded === true) parts.push(plural ? 'are upgraded' : 'is upgraded');
  if (f.minDurationMs !== undefined) parts.push(`take${plural ? '' : 's'} ${seconds(f.minDurationMs)} or longer`);
  if (f.maxDurationMs !== undefined) parts.push(`take${plural ? '' : 's'} ${seconds(f.maxDurationMs)} or less`);
  return parts.length ? `${noun} that ${parts.join(' and ')}` : noun;
}

/** Why a requirement is not met now, or null when it is. */
export function requirementProblem(state: RunState, req: EventRequirement, content: Content = defaultContent): string | null {
  switch (req.kind) {
    case 'character':
      return req.ids.includes(state.characterId) ? null : `Only for ${req.ids.join(' or ')}`;
    case 'floor':
      return req.floors.includes(state.floor) ? null : `Only on floor ${req.floors.join(' or ')}`;
    case 'goldAtLeast':
      return state.gold >= req.amount ? null : `Needs ${req.amount} gold (you have ${state.gold})`;
    case 'healthAbove':
      return state.health > req.amount ? null : `Needs more than ${req.amount} health (you have ${state.health})`;
    case 'deckHasCards': {
      const n = state.deck.filter((e) => matchesFilter(e, req.filter, content)).length;
      if (n >= req.atLeast) return null;
      const what = req.filter ? describeFilter(req.filter, req.atLeast !== 1) : req.atLeast === 1 ? 'card' : 'cards';
      return `Needs at least ${req.atLeast} ${what} in your deck (you have ${n})`;
    }
  }
}

/** The first unmet requirement's reason, or null when all hold. */
export function requirementsProblem(state: RunState, reqs: readonly EventRequirement[] | undefined, content: Content = defaultContent): string | null {
  for (const r of reqs ?? []) {
    const p = requirementProblem(state, r, content);
    if (p) return p;
  }
  return null;
}

/**
 * Walk a choice's effects for the worst case: whether any outcome could take health to 0 (or
 * maximum health to 0), and the most gold it could need. A fight's own result is not counted (a
 * fight started by an event can end the run, DESIGN.md 5.2); its onWin effects are applied from 1
 * health, the least a won fight leaves.
 */
function worstCase(effects: readonly EventEffect[], h: number, m: number, gold: number): { fatal: boolean; h: number; m: number; gold: number; short: number } {
  let fatal = false;
  let short = 0;
  for (const e of effects) {
    switch (e.op) {
      case 'loseHealth':
        h -= e.amount;
        if (h <= 0) fatal = true;
        break;
      case 'heal':
        h = Math.min(m, h + e.amount);
        break;
      case 'changeMaxHealth':
        m += e.amount;
        if (e.amount > 0) h += e.amount;
        if (m <= 0) fatal = true;
        h = Math.min(h, m);
        break;
      case 'gainGold':
        gold += e.amount;
        break;
      case 'loseGold':
        gold -= e.amount;
        short = Math.max(short, -gold);
        break;
      case 'chance': {
        const ws = e.outcomes.map((o) => worstCase(o.effects, h, m, gold));
        for (const w of ws) {
          fatal ||= w.fatal;
          short = Math.max(short, w.short);
        }
        h = Math.min(...ws.map((w) => w.h));
        m = Math.min(...ws.map((w) => w.m));
        gold = Math.min(...ws.map((w) => w.gold));
        break;
      }
      case 'fight': {
        const w = worstCase(e.onWin ?? [], 1, m, gold);
        fatal ||= w.fatal;
        short = Math.max(short, w.short);
        h = 1;
        break;
      }
      default:
        break;
    }
  }
  return { fatal, h, m, gold, short };
}

export interface ChoiceStatus {
  available: boolean;
  /** Why not, in plain words (null when available). */
  reason: string | null;
}

/**
 * Whether a choice can be taken now: its requirements hold, it never needs more gold than the
 * player has, and no outcome of it can take the player's health to 0 (an event never ends a run;
 * only a fight it starts can).
 */
export function choiceStatus(state: RunState, choice: EventChoiceDef, content: Content = defaultContent): ChoiceStatus {
  const req = requirementsProblem(state, choice.requires, content);
  if (req) return { available: false, reason: req };
  const w = worstCase(choice.effects, state.health, state.maxHealth, state.gold);
  if (w.short > 0) return { available: false, reason: `Needs ${state.gold + w.short} gold (you have ${state.gold})` };
  if (w.fatal) return { available: false, reason: `Would cost all of your health (you have ${state.health})` };
  return { available: true, reason: null };
}
