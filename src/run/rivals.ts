// Rivals (DESIGN.md 6.1): recorded decks ("snapshots"), their legality, the bundled pool
// (content/rivals.json), the snapshots a run can share, and how a new run's Rival nodes are given
// their opponents. Pure and deterministic like the rest of the run module.

import rivalsJson from '../../content/rivals.json';
import {
  ContentError,
  createRng,
  defaultContent,
  instanceCardId,
  instanceDurationDeltaMs,
  instanceErrors,
  instanceKey,
  nextInt,
  normalizeInstance,
  type CharacterId,
  type Content,
  type DeckEntry,
  type IntRange,
  type RowRange,
  type StartingBonus,
  type ValidationResult,
} from '../sim';
import { RunError } from './errors';
import { eventsOf } from './events';
import { generateMap } from './map';
import { nodeKey, RUN_STREAM } from './streams';
import type { EventEffect, MapNode, RivalPools, RivalSlot, RivalSnapshot, RivalSource, RunState } from './types';

// ---------------------------------------------------------------------------
// Display names
// ---------------------------------------------------------------------------

/** The longest display name shown, in characters (Unicode code points). */
export const MAX_RIVAL_NAME_LENGTH = 20;
/** The name shown when none is given (or nothing is left after sanitising). */
export const RIVAL_NAME_FALLBACK = 'A rival';
/** Raw names longer than this (UTF-16 units) are refused outright, before sanitising. */
export const MAX_RAW_RIVAL_NAME_LENGTH = 200;

// Control characters (Cc), invisible format characters (Cf: bidi overrides, zero-width joiners,
// BOM …), lone surrogates (Cs), private-use and unassigned code points are removed; line and
// paragraph separators count as spaces.
const STRIP_RE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu;
const SPACE_RE = /[\s\p{Zl}\p{Zp}]+/gu;

/**
 * A display name as plain text (DESIGN.md 6.1): control and invisible formatting characters
 * removed, runs of white space collapsed to one space, trimmed, at most MAX_RIVAL_NAME_LENGTH
 * characters; "A rival" when nothing is left or the input is not a string. Never throws.
 */
export function sanitizeRivalName(raw: unknown): string {
  if (typeof raw !== 'string') return RIVAL_NAME_FALLBACK;
  // White space (tabs and line breaks included) becomes a space first; then the rest is stripped.
  const text = raw
    .slice(0, MAX_RAW_RIVAL_NAME_LENGTH * 2)
    .replace(SPACE_RE, ' ')
    .replace(STRIP_RE, '')
    .replace(SPACE_RE, ' ')
    .trim();
  const cut = Array.from(text).slice(0, MAX_RIVAL_NAME_LENGTH).join('').trim();
  return cut.length > 0 ? cut : RIVAL_NAME_FALLBACK;
}

// ---------------------------------------------------------------------------
// Legality bounds
// ---------------------------------------------------------------------------

const BONUS_KEYS = ['block', 'might', 'thorns', 'energy'] as const;
type BonusKey = (typeof BONUS_KEYS)[number];
export const RIVAL_CHARACTERS: readonly CharacterId[] = ['kessa', 'orrin', 'nettle'];

/**
 * What a legal snapshot may hold (DESIGN.md 6.1, "within what a run's events could plausibly
 * grant"), derived from the rules and the event content by rivalBounds:
 *
 * - maxEventVisits: the most event nodes one run can enter: one per row of rules.run.eventRows on
 *   each floor (a path enters one node per row). Events can repeat once all have been seen, so
 *   every visit may be the most generous event.
 * - bonus[k]: maxEventVisits times the most one event choice can add to that starting bonus field
 *   (the best outcome of each gamble, onWin effects included), capped at rules.statCap. A field
 *   no event grants must be absent (0).
 * - reloadMs: from rules.reloadMs, down by maxEventVisits times the largest reload cut one choice
 *   makes (never below rules.minReloadMs), up by maxEventVisits times the largest increase.
 * - durationDeltaMs: maxEventVisits times the largest total cut, and the largest total increase,
 *   one choice's changeDuration effects make; the stored change is also in canonical form (never
 *   more than is in effect, DESIGN.md 2.10).
 * - deckSize, floors and rows: rules.run.rivals.deckSize, rules.run.floors and rules.run.rivals.rows.
 */
export interface RivalBounds {
  floors: number;
  rows: RowRange;
  deckSize: IntRange;
  maxEventVisits: number;
  bonus: Record<BonusKey, number>;
  reloadMs: { min: number; max: number };
  durationDeltaMs: { min: number; max: number };
}

interface Gains {
  bonus: Record<BonusKey, number>;
  reloadCut: number;
  reloadRise: number;
  durationCut: number;
  durationRise: number;
}

const zeroGains = (): Gains => ({ bonus: { block: 0, might: 0, thorns: 0, energy: 0 }, reloadCut: 0, reloadRise: 0, durationCut: 0, durationRise: 0 });

function maxGains(a: Gains, b: Gains): Gains {
  const bonus = { ...a.bonus };
  for (const k of BONUS_KEYS) bonus[k] = Math.max(a.bonus[k], b.bonus[k]);
  return {
    bonus,
    reloadCut: Math.max(a.reloadCut, b.reloadCut),
    reloadRise: Math.max(a.reloadRise, b.reloadRise),
    durationCut: Math.max(a.durationCut, b.durationCut),
    durationRise: Math.max(a.durationRise, b.durationRise),
  };
}

/** The most one list of effects can grant (sums along the list; the best branch of each gamble). */
function effectGains(effects: readonly EventEffect[]): Gains {
  const g = zeroGains();
  const add = (x: Gains): void => {
    for (const k of BONUS_KEYS) g.bonus[k] += x.bonus[k];
    g.reloadCut += x.reloadCut;
    g.reloadRise += x.reloadRise;
    g.durationCut += x.durationCut;
    g.durationRise += x.durationRise;
  };
  for (const e of effects) {
    switch (e.op) {
      case 'startingBonus':
        for (const k of BONUS_KEYS) g.bonus[k] += e[k] ?? 0;
        break;
      case 'changeReload':
        if (e.amountMs < 0) g.reloadCut += -e.amountMs;
        else g.reloadRise += e.amountMs;
        break;
      case 'changeDuration':
        if (e.amountMs < 0) g.durationCut += -e.amountMs;
        else g.durationRise += e.amountMs;
        break;
      case 'chance':
        add(e.outcomes.map((o) => effectGains(o.effects)).reduce(maxGains, zeroGains()));
        break;
      case 'fight':
        add(effectGains(e.onWin ?? []));
        break;
      default:
        break;
    }
  }
  return g;
}

const boundsCache = new WeakMap<Content, RivalBounds>();

/** The legality bounds for snapshots under this content (see RivalBounds). Cached per content. */
export function rivalBounds(content: Content = defaultContent): RivalBounds {
  const hit = boundsCache.get(content);
  if (hit) return hit;
  const rules = content.rules;
  const r = rules.run;
  const visits = r.floors * (r.eventRows.to - r.eventRows.from + 1);
  let per = zeroGains();
  for (const ev of eventsOf(content)) for (const c of ev.choices) per = maxGains(per, effectGains(c.effects));
  const bonus = { block: 0, might: 0, thorns: 0, energy: 0 };
  for (const k of BONUS_KEYS) bonus[k] = Math.min(rules.statCap, visits * per.bonus[k]);
  const b: RivalBounds = {
    floors: r.floors,
    rows: { ...r.rivals.rows },
    deckSize: { ...r.rivals.deckSize },
    maxEventVisits: visits,
    bonus,
    reloadMs: { min: Math.max(rules.minReloadMs, rules.reloadMs - visits * per.reloadCut), max: rules.reloadMs + visits * per.reloadRise },
    durationDeltaMs: { min: -visits * per.durationCut, max: visits * per.durationRise },
  };
  boundsCache.set(content, b);
  return b;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const SNAPSHOT_KEYS = ['characterId', 'floor', 'row', 'deck', 'bonus', 'reloadMs', 'name'];

/**
 * A snapshot checked against the legality rule of DESIGN.md 6.1 and the bounds of rivalBounds.
 * Never throws and never trusts its input: it rejects unknown or missing fields, an unknown
 * character, a floor or row outside the rules, a deck outside 1..40 cards (rules.run.rivals.deckSize),
 * unknown cards, cards outside the character's pool and the neutral pool, malformed or
 * non-canonical instances, duration changes, bonuses or a reload out of bounds, and a name that is
 * not a string (or is longer than MAX_RAW_RIVAL_NAME_LENGTH). On success `value` is a fresh plain
 * object (canonical deck entries, sanitised name), safe to store.
 */
export function validateRivalSnapshot(raw: unknown, content: Content = defaultContent, path = 'rival'): ValidationResult<RivalSnapshot> {
  if (!isRec(raw)) return { ok: false, errors: [`${path}: expected an object`] };
  const errors: string[] = [];
  const b = rivalBounds(content);
  for (const k of Object.keys(raw)) if (!SNAPSHOT_KEYS.includes(k)) errors.push(`${path}: unknown field "${k}"`);
  for (const k of SNAPSHOT_KEYS) if (!Object.hasOwn(raw, k)) errors.push(`${path}.${k}: required`);
  if (errors.length) return { ok: false, errors };

  const characterId = raw.characterId;
  const charOk = typeof characterId === 'string' && RIVAL_CHARACTERS.includes(characterId as CharacterId) && content.characterById.has(characterId);
  if (!charOk) errors.push(`${path}.characterId: unknown character`);
  if (!isInt(raw.floor) || raw.floor < 1 || raw.floor > b.floors) errors.push(`${path}.floor: must be an integer 1..${b.floors}`);
  if (!isInt(raw.row) || raw.row < b.rows.from || raw.row > b.rows.to) errors.push(`${path}.row: must be an integer ${b.rows.from}..${b.rows.to}`);

  // Reload.
  const step = content.rules.durationStepMs;
  const reload = raw.reloadMs;
  if (!isInt(reload) || reload < b.reloadMs.min || reload > b.reloadMs.max) {
    errors.push(`${path}.reloadMs: must be an integer ${b.reloadMs.min}..${b.reloadMs.max}`);
  } else if ((reload - content.rules.reloadMs) % step !== 0 && reload !== content.rules.minReloadMs) {
    errors.push(`${path}.reloadMs: must be a whole number of ${step}ms steps`);
  }

  // Bonus: only positive fields, each within bounds.
  const bonus: StartingBonus = {};
  if (!isRec(raw.bonus)) errors.push(`${path}.bonus: expected an object`);
  else {
    for (const k of Object.keys(raw.bonus)) {
      if (!(BONUS_KEYS as readonly string[]).includes(k)) errors.push(`${path}.bonus: unknown field "${k}"`);
    }
    for (const k of BONUS_KEYS) {
      if (!Object.hasOwn(raw.bonus, k)) continue;
      const v = raw.bonus[k];
      if (!isInt(v) || v < 1) errors.push(`${path}.bonus.${k}: must be a positive integer (leave it out for none)`);
      else if (v > b.bonus[k]) errors.push(`${path}.bonus.${k}: ${v} is more than a run's events can grant (${b.bonus[k]})`);
      else bonus[k] = v;
    }
  }

  // Name.
  if (typeof raw.name !== 'string') errors.push(`${path}.name: must be text`);
  else if (raw.name.length > MAX_RAW_RIVAL_NAME_LENGTH) errors.push(`${path}.name: too long`);

  // Deck.
  const deck: DeckEntry[] = [];
  if (!Array.isArray(raw.deck)) errors.push(`${path}.deck: expected a list of cards`);
  else if (raw.deck.length < b.deckSize.min || raw.deck.length > b.deckSize.max) {
    errors.push(`${path}.deck: must hold ${b.deckSize.min} to ${b.deckSize.max} cards (it holds ${raw.deck.length})`);
  } else {
    raw.deck.forEach((e: unknown, i) => {
      const p = `${path}.deck[${i}]`;
      const errs = instanceErrors(e, p, content);
      if (errs.length) {
        errors.push(...errs);
        return;
      }
      const entry = e as DeckEntry;
      if (typeof entry !== 'string' && entry.upgraded === false) {
        errors.push(`${p}: write a card that is not upgraded without "upgraded"`);
        return;
      }
      const card = content.cardById.get(instanceCardId(entry))!;
      if (charOk && card.owner !== characterId && card.owner !== 'neutral') {
        errors.push(`${p}: "${card.id}" is not in ${content.characterById.get(characterId)!.name}'s pool or the neutral pool`);
        return;
      }
      const d = instanceDurationDeltaMs(entry);
      if (d < b.durationDeltaMs.min || d > b.durationDeltaMs.max) {
        errors.push(`${p}: a duration change of ${d}ms is more than a run's events can make (${b.durationDeltaMs.min}..${b.durationDeltaMs.max}ms)`);
        return;
      }
      const norm = normalizeInstance(entry, content);
      if (instanceKey(norm) !== instanceKey(entry) || (typeof norm === 'string') !== (typeof entry === 'string')) {
        errors.push(`${p}: not in canonical form (expected ${JSON.stringify(norm)})`);
        return;
      }
      deck.push(norm);
    });
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      characterId: characterId as CharacterId,
      floor: raw.floor as number,
      row: raw.row as number,
      deck,
      bonus,
      reloadMs: reload as number,
      name: sanitizeRivalName(raw.name),
    },
  };
}

/** Whether a value is a legal snapshot (validateRivalSnapshot). */
export function isLegalRivalSnapshot(raw: unknown, content: Content = defaultContent): boolean {
  return validateRivalSnapshot(raw, content).ok;
}

/**
 * A string equal for two snapshots exactly when they would fight the same: character, floor, row,
 * deck (instances in order), bonus and reload. The name is not part of it. For de-duplication.
 */
export function rivalKey(s: RivalSnapshot): string {
  const bonus = BONUS_KEYS.map((k) => s.bonus[k] ?? 0).join('/');
  return `${s.characterId}|${s.floor}|${s.row}|${s.reloadMs}|${bonus}|${s.deck.map(instanceKey).join(',')}`;
}

/**
 * A list of snapshots from storage (e.g. the rivals collected in a browser). Never throws: keeps
 * each legal snapshot (validated, sanitised, de-duplicated by rivalKey, first kept) and lists why
 * the others were dropped.
 */
export function validateRivalList(raw: unknown, content: Content = defaultContent): { rivals: RivalSnapshot[]; rejected: string[] } {
  if (!Array.isArray(raw)) return { rivals: [], rejected: raw === undefined || raw === null ? [] : ['expected a list of rivals'] };
  const rivals: RivalSnapshot[] = [];
  const rejected: string[] = [];
  const seen = new Set<string>();
  raw.slice(0, MAX_COLLECTED_RIVALS * 4).forEach((x: unknown, i) => {
    const r = validateRivalSnapshot(x, content, `rivals[${i}]`);
    if (!r.ok) rejected.push(r.errors[0]!);
    else if (!seen.has(rivalKey(r.value))) {
      seen.add(rivalKey(r.value));
      rivals.push(r.value);
    }
  });
  if (raw.length > MAX_COLLECTED_RIVALS * 4) rejected.push(`only the first ${MAX_COLLECTED_RIVALS * 4} entries were read`);
  return { rivals, rejected };
}

// ---------------------------------------------------------------------------
// Collected rivals
// ---------------------------------------------------------------------------

/** The most rivals a browser keeps collected (the oldest are dropped first). */
export const MAX_COLLECTED_RIVALS = 300;

export interface MergeResult {
  /** The new collected list: the existing rivals, then the new ones, oldest dropped past the cap. */
  rivals: RivalSnapshot[];
  /** Incoming snapshots added. */
  added: number;
  /** Incoming snapshots already collected (same rivalKey; the name does not count). */
  duplicates: number;
  /** Incoming snapshots that were not legal (never added). */
  invalid: number;
  /** Older rivals dropped to stay within the cap. */
  dropped: number;
}

/**
 * Merge newly decoded snapshots into a collected list: de-duplicated by rivalKey (an existing
 * entry wins, so a re-imported link adds nothing), and capped at `cap` by dropping the oldest.
 * Both lists are validated again (an illegal existing entry is dropped too). Pure.
 */
export function mergeCollectedRivals(
  existing: readonly unknown[],
  incoming: readonly unknown[],
  cap: number = MAX_COLLECTED_RIVALS,
  content: Content = defaultContent,
): MergeResult {
  const limit = Math.max(0, Math.floor(cap));
  const base = validateRivalList([...existing], content).rivals;
  const seen = new Set(base.map(rivalKey));
  let added = 0;
  let duplicates = 0;
  let invalid = 0;
  const out = [...base];
  for (const x of incoming) {
    const r = validateRivalSnapshot(x, content);
    if (!r.ok) invalid++;
    else if (seen.has(rivalKey(r.value))) duplicates++;
    else {
      seen.add(rivalKey(r.value));
      out.push(r.value);
      added++;
    }
  }
  const dropped = Math.max(0, out.length - limit);
  return { rivals: out.slice(dropped), added, duplicates, invalid, dropped };
}

// ---------------------------------------------------------------------------
// The bundled pool (content/rivals.json)
// ---------------------------------------------------------------------------

/**
 * Validate a rivals file ({ about?, rivals: [...] }) against content: every snapshot legal and
 * already in stored form (canonical deck, sanitised name), no duplicates. Never throws.
 */
export function validateRivalPool(raw: unknown, content: Content = defaultContent): ValidationResult<RivalSnapshot[]> {
  if (!isRec(raw)) return { ok: false, errors: ['rivals file: expected an object { about?, rivals }'] };
  const errors: string[] = [];
  for (const k of Object.keys(raw)) if (k !== 'about' && k !== 'rivals') errors.push(`rivals file: unknown field "${k}"`);
  if (raw.about !== undefined && typeof raw.about !== 'string') errors.push('rivals file: "about" must be text');
  if (!Array.isArray(raw.rivals)) return { ok: false, errors: [...errors, 'rivals: expected an array'] };
  const out: RivalSnapshot[] = [];
  const seen = new Set<string>();
  raw.rivals.forEach((x: unknown, i) => {
    const r = validateRivalSnapshot(x, content, `rivals[${i}]`);
    if (!r.ok) {
      errors.push(...r.errors);
      return;
    }
    if ((x as Rec).name !== r.value.name) errors.push(`rivals[${i}].name: not sanitised (expected ${JSON.stringify(r.value.name)})`);
    const key = rivalKey(r.value);
    if (seen.has(key)) errors.push(`rivals[${i}]: duplicate of an earlier snapshot`);
    seen.add(key);
    out.push(r.value);
  });
  return errors.length ? { ok: false, errors } : { ok: true, value: out };
}

/** validateRivalPool, throwing a ContentError listing every problem. */
export function loadRivalPool(raw: unknown, content: Content = defaultContent): RivalSnapshot[] {
  const r = validateRivalPool(raw, content);
  if (!r.ok) throw new ContentError(r.errors);
  return r.value;
}

/** The bundled rival pool (content/rivals.json), validated when the module loads. */
export const defaultRivals: readonly RivalSnapshot[] = loadRivalPool(rivalsJson);

// ---------------------------------------------------------------------------
// Recording: a run's shareable snapshots
// ---------------------------------------------------------------------------

/** Health of a rival at a Rival node (rules.run.rivals.health by the node's floor and row). */
export function rivalHealthFor(floor: number, row: number, content: Content = defaultContent): number {
  const r = content.rules.run.rivals;
  const hp = r.health[floor - 1]?.[row - r.rows.from];
  if (hp === undefined) throw new RunError('rivalHealthFor', `no rival health for floor ${floor}, row ${row}`);
  return hp;
}

/**
 * The snapshots a run can share (DESIGN.md 6.1): the player's deck, bonus and reload at the first
 * fight started in each row of rules.run.rivals.rows on each floor (one per floor and row), with
 * the given display name (sanitised). A recorded deck that is not legal (e.g. more than 40 cards)
 * is left out. In floor, then row order.
 */
export function shareableSnapshots(state: RunState, name: unknown, content: Content = defaultContent): RivalSnapshot[] {
  const rows = content.rules.run.rivals.rows;
  const seen = new Set<string>();
  const out: RivalSnapshot[] = [];
  for (const f of state.history) {
    if (f.row < rows.from || f.row > rows.to) continue;
    const at = `${f.floor}:${f.row}`;
    if (seen.has(at)) continue;
    seen.add(at);
    const r = validateRivalSnapshot(
      { characterId: state.characterId, floor: f.floor, row: f.row, deck: f.deck, bonus: f.bonus, reloadMs: f.reloadMs, name: sanitizeRivalName(name) },
      content,
    );
    if (r.ok) out.push(r.value);
  }
  return out.sort((a, b) => a.floor - b.floor || a.row - b.row);
}

// ---------------------------------------------------------------------------
// Giving a new run's Rival nodes their opponents
// ---------------------------------------------------------------------------

/** The Rival nodes of a run's floors, floor by floor, in map order (row, then lane). */
export function rivalNodesOf(seed: number, content: Content = defaultContent): MapNode[] {
  const out: MapNode[] = [];
  for (let f = 1; f <= content.rules.run.floors; f++) out.push(...generateMap(seed, content, f).nodes.filter((n) => n.type === 'rival'));
  return out;
}

/**
 * Each Rival node's opponent for a new run (DESIGN.md 6.1). Nodes are taken floor by floor, row by
 * row, left to right. A node gets an unused snapshot recorded on its floor: from the collected list
 * if it has any for that floor (collected rivals are preferred whatever their row), else from the
 * bundled pool; among those, one recorded at the nearest row, drawn by the seed and the node when
 * several are equally near. No snapshot is used twice (identical snapshots, by rivalKey, count as
 * one). A node left without one gets null: it fights one of its floor's elites. Snapshots that are
 * not legal are ignored. Pure: the same seed and lists give the same slots.
 */
export function planRivals(seed: number, pools: RivalPools = {}, content: Content = defaultContent): RivalSlot[] {
  const used = new Set<string>();
  const clean = (list: readonly unknown[] | undefined, source: RivalSource) =>
    validateRivalList(list ? [...list] : [], content).rivals.map((snapshot) => ({ snapshot, source, key: rivalKey(snapshot) }));
  const collected = clean(pools.collected, 'collected');
  const ckeys = new Set(collected.map((c) => c.key));
  const bundled = clean(pools.bundled, 'bundled').filter((c) => !ckeys.has(c.key));
  return rivalNodesOf(seed, content).map((node) => {
    const pick = (list: typeof collected) => {
      const cands = list.filter((c) => c.snapshot.floor === node.floor && !used.has(c.key));
      if (cands.length === 0) return null;
      const best = Math.min(...cands.map((c) => Math.abs(c.snapshot.row - node.row)));
      const nearest = cands.filter((c) => Math.abs(c.snapshot.row - node.row) === best);
      return nearest[nextInt(createRng(seed, RUN_STREAM.rival + nodeKey(node)), nearest.length)]!;
    };
    const chosen = pick(collected) ?? pick(bundled);
    if (chosen) used.add(chosen.key);
    return { floor: node.floor, nodeId: node.id, snapshot: chosen ? chosen.snapshot : null, source: chosen ? chosen.source : null };
  });
}

/**
 * Check stored slots (a save's) against the run's maps: exactly one per Rival node, in planRivals
 * order, each snapshot legal (already in stored form), on its node's floor, with a matching source,
 * and none used twice. Returns fresh slots; throws RunError otherwise.
 */
export function checkRivalSlots(seed: number, raw: unknown, content: Content = defaultContent): RivalSlot[] {
  const nodes = rivalNodesOf(seed, content);
  if (!Array.isArray(raw) || raw.length !== nodes.length) {
    throw new RunError('rivals', `expected one entry per Rival node (${nodes.length})`);
  }
  const used = new Set<string>();
  return nodes.map((node, i) => {
    const s: unknown = raw[i];
    const p = `rivals[${i}]`;
    if (!isRec(s)) throw new RunError('rivals', `${p} is not an object`);
    for (const k of Object.keys(s)) if (!['floor', 'nodeId', 'snapshot', 'source'].includes(k)) throw new RunError('rivals', `${p} has an unknown field "${k}"`);
    if (s.floor !== node.floor || s.nodeId !== node.id) throw new RunError('rivals', `${p} is not floor ${node.floor}'s node ${node.id}`);
    if (s.snapshot === null) {
      if (s.source !== null) throw new RunError('rivals', `${p} has a source but no snapshot`);
      return { floor: node.floor, nodeId: node.id, snapshot: null, source: null };
    }
    if (s.source !== 'collected' && s.source !== 'bundled') throw new RunError('rivals', `${p} has an invalid source`);
    const r = validateRivalSnapshot(s.snapshot, content, `${p}.snapshot`);
    if (!r.ok) throw new RunError('rivals', r.errors[0]!);
    if ((s.snapshot as Rec).name !== r.value.name) throw new RunError('rivals', `${p}.snapshot.name is not sanitised`);
    if (r.value.floor !== node.floor) throw new RunError('rivals', `${p}.snapshot was recorded on another floor`);
    const key = rivalKey(r.value);
    if (used.has(key)) throw new RunError('rivals', `${p}.snapshot is used twice`);
    used.add(key);
    return { floor: node.floor, nodeId: node.id, snapshot: r.value, source: s.source };
  });
}
