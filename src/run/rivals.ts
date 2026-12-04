// Rivals (DESIGN.md 6.1): recorded decks ("snapshots"), their legality, the bundled pool
// (content/rivals.json), the snapshots a run can share, and how a new run's Rival nodes are given
// their opponents. Pure and deterministic like the rest of the run module.

import contributedJson from '../../content/rivals-contributed.json';
import rivalsJson from '../../content/rivals.json';
import {
  ContentError,
  createRng,
  defaultContent,
  instanceCardId,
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
import { depthProblem, maxReloadRise } from './legality';
import { generateMap } from './map';
import { nodeKey, RUN_STREAM } from './streams';
import type { MapNode, RivalPools, RivalSlot, RivalSnapshot, RivalSource, RunState } from './types';

// ---------------------------------------------------------------------------
// Display names
// ---------------------------------------------------------------------------

/** The longest display name shown, in characters as a reader sees them (a letter with its accents, a whole emoji). */
export const MAX_RIVAL_NAME_LENGTH = 20;
/** The name shown when none is given (or nothing visible is left after sanitising). */
export const RIVAL_NAME_FALLBACK = 'A rival';
/** Raw names longer than this (UTF-16 units) are refused outright by validateRivalSnapshot. */
export const MAX_RAW_RIVAL_NAME_LENGTH = 200;
/** A sanitised name is at most this many bytes of UTF-8 (whole characters are dropped from the end to fit). */
export const MAX_RIVAL_NAME_BYTES = 200;
/** Combining marks kept on one character (accents); more are dropped, so marks cannot pile up. */
export const MAX_MARKS_PER_CHARACTER = 2;
/** Emoji joined into one by zero-width joiners, at most (a family of four is 4). */
const MAX_JOINED = 7;

const SPACE_RE = /[\s\p{Zl}\p{Zp}]/u;
// Control, surrogate, private-use and unassigned code points.
const DROP_RE = /[\p{Cc}\p{Cs}\p{Co}\p{Cn}]/u;
// Format characters (bidi controls, zero-width spaces, soft hyphens, tags …); the zero-width joiner is handled apart.
const FORMAT_RE = /\p{Cf}/u;
// Letters and marks that draw nothing: Hangul fillers, the braille blank, the combining grapheme
// joiner, invisible Khmer vowels, Mongolian variation selectors, the supplementary variation selectors.
const INVISIBLE_RE = /[ᅟᅠㅤﾠ⠀͏឴឵᠋-᠏\u{E0100}-\u{E01EF}]/u;
const MARK_RE = /\p{M}/u;
const VS_RE = /[︎️]/u;
const PICTO_RE = /\p{Extended_Pictographic}/u;
const SKIN_RE = /[\u{1F3FB}-\u{1F3FF}]/u;
const RI_RE = /[\u{1F1E6}-\u{1F1FF}]/u;
const HANGUL_LEAD_RE = /[ᄀ-ᅞꥠ-ꥼ가-힣]/u;
const HANGUL_TAIL_RE = /[ᅡ-ᇿힰ-ퟻ]/u;
const ZWJ = '‍';

interface Cluster {
  text: string;
  space: boolean;
  marks: number;
  vs: boolean;
  skin: boolean;
  /** The last thing in it is an emoji (a zero-width joiner may follow it). */
  joinable: boolean;
  joins: number;
  ri: number;
  hangul: boolean;
}

const utf8Length = (text: string): number => {
  let n = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
};

/**
 * A display name as plain text (DESIGN.md 6.1). White space (line breaks included) becomes single
 * spaces, trimmed. Removed: control and format characters (bidi overrides, zero-width spaces …),
 * letters and marks that draw nothing (Hangul fillers, the braille blank, U+034F …), combining marks
 * with nothing to sit on, and marks past MAX_MARKS_PER_CHARACTER on one character. A zero-width
 * joiner is kept only between two emoji (so a family emoji stays one emoji). At most
 * MAX_RIVAL_NAME_LENGTH characters as a reader sees them (never half of one) and
 * MAX_RIVAL_NAME_BYTES bytes. "A rival" when nothing visible is left or the input is not text.
 * Never throws. Right-to-left and other scripts are kept as they are.
 */
export function sanitizeRivalName(raw: unknown): string {
  if (typeof raw !== 'string') return RIVAL_NAME_FALLBACK;
  const cps = Array.from(raw.slice(0, MAX_RAW_RIVAL_NAME_LENGTH * 4));
  const out: Cluster[] = [];
  const fresh = (text: string, extra: Partial<Cluster> = {}): Cluster => ({
    text,
    space: false,
    marks: 0,
    vs: false,
    skin: false,
    joinable: PICTO_RE.test(text),
    joins: 0,
    ri: RI_RE.test(text) ? 1 : 0,
    hangul: HANGUL_LEAD_RE.test(text),
    ...extra,
  });
  for (let i = 0; i < cps.length; i++) {
    const ch = cps[i]!;
    const cur = out[out.length - 1];
    const live = cur && !cur.space ? cur : null;
    if (SPACE_RE.test(ch)) {
      if (cur && !cur.space) out.push(fresh(' ', { space: true, joinable: false }));
      continue;
    }
    if (DROP_RE.test(ch) || INVISIBLE_RE.test(ch)) continue;
    if (ch === ZWJ) {
      const next = cps[i + 1];
      if (live && live.joinable && live.joins < MAX_JOINED - 1 && next !== undefined && PICTO_RE.test(next)) {
        live.text += ZWJ + next;
        live.joins++;
        live.vs = false;
        live.skin = false;
        live.joinable = true;
        i++;
      }
      continue;
    }
    if (FORMAT_RE.test(ch)) continue;
    if (VS_RE.test(ch)) {
      if (live && !live.vs) {
        live.text += ch;
        live.vs = true;
      }
      continue;
    }
    if (SKIN_RE.test(ch) && live && live.joinable && !live.skin) {
      live.text += ch;
      live.skin = true;
      continue;
    }
    if (MARK_RE.test(ch)) {
      if (live && live.marks < MAX_MARKS_PER_CHARACTER) {
        live.text += ch;
        live.marks++;
      }
      continue;
    }
    if (HANGUL_TAIL_RE.test(ch)) {
      if (live && live.hangul) live.text += ch;
      continue;
    }
    if (RI_RE.test(ch) && live && live.ri === 1) {
      live.text += ch;
      live.ri = 2;
      continue;
    }
    out.push(fresh(ch));
  }
  const kept: Cluster[] = [];
  let bytes = 0;
  for (const c of out) {
    if (kept.length >= MAX_RIVAL_NAME_LENGTH) break;
    const n = utf8Length(c.text);
    if (bytes + n > MAX_RIVAL_NAME_BYTES) break;
    kept.push(c);
    bytes += n;
  }
  while (kept.length && kept[kept.length - 1]!.space) kept.pop();
  if (!kept.some((c) => !c.space)) return RIVAL_NAME_FALLBACK;
  return kept.map((c) => c.text).join('');
}

// ---------------------------------------------------------------------------
// Legality (DESIGN.md 6.1); the depth check lives in legality.ts
// ---------------------------------------------------------------------------

const BONUS_KEYS = ['block', 'might', 'thorns', 'energy'] as const;
const BONUS_WORD = { block: 'Block', might: 'Might', thorns: 'Thorns', energy: 'extra energy' } as const;
/**
 * The characters a recorded deck may belong to, in the fixed order run links encode them by
 * (runLink.ts: the index is the byte). New characters are only ever appended (DESIGN.md 4.9), so
 * every existing link and collected or contributed rival reads the same.
 */
export const RIVAL_CHARACTERS: readonly CharacterId[] = ['kessa', 'orrin', 'nettle', 'vex', 'brakka', 'odalys'];

/**
 * The limits that do not depend on depth: floors 1..rules.run.floors, rows in
 * rules.run.rivals.rows, rules.run.rivals.deckSize cards, a reload from rules.minReloadMs to
 * rules.reloadMs. Everything else is checked against the snapshot's own floor and row (depthLimits
 * gives each part's limit there).
 */
export interface RivalBounds {
  floors: number;
  rows: RowRange;
  deckSize: IntRange;
  /** The most copies of one card (by card id) a snapshot holds. */
  maxCopies: number;
  reloadMs: { min: number; max: number };
}

/** The depth-independent limits (see RivalBounds). */
export function rivalBounds(content: Content = defaultContent): RivalBounds {
  const r = content.rules;
  const rise = maxReloadRise(content);
  const visits = r.run.floors * (r.run.eventRows.to - r.run.eventRows.from + 1);
  return {
    floors: r.run.floors,
    rows: { ...r.run.rivals.rows },
    deckSize: { ...r.run.rivals.deckSize },
    maxCopies: r.run.rivals.maxCopies,
    // An event that lengthens the reload (none in the bundled content) lifts the top; the depth check limits it.
    reloadMs: { min: r.minReloadMs, max: r.reloadMs + visits * rise },
  };
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const SNAPSHOT_KEYS = ['characterId', 'floor', 'row', 'deck', 'bonus', 'reloadMs', 'name'];

const seconds = (ms: number): string => `${Math.floor(ms / 1000)}.${Math.floor((ms % 1000) / 100)}s`;

/**
 * Every reason a value is not a legal snapshot, each a plain sentence about "it" (for a player:
 * "card 3, Parry, is not one of Orrin's cards or a neutral card"), or the snapshot as a fresh plain
 * object. Shape first (fields, types, cards, pools, canonical instances), then, when the shape is
 * right, whether a run could have had it by its floor and row (legality.ts).
 */
export function rivalSnapshotProblems(raw: unknown, content: Content = defaultContent): { problems: string[]; value: RivalSnapshot | null } {
  if (!isRec(raw)) return { problems: ['it is not a recorded deck'], value: null };
  const problems: string[] = [];
  const b = rivalBounds(content);
  for (const k of Object.keys(raw)) if (!SNAPSHOT_KEYS.includes(k)) problems.push(`it has an unknown field "${k.slice(0, 40)}"`);
  for (const k of SNAPSHOT_KEYS) if (!Object.hasOwn(raw, k)) problems.push(`it has no ${k === 'characterId' ? 'character' : k === 'reloadMs' ? 'reload' : k}`);
  if (problems.length) return { problems, value: null };

  const characterId = raw.characterId;
  const charOk = typeof characterId === 'string' && RIVAL_CHARACTERS.includes(characterId as CharacterId) && content.characterById.has(characterId);
  const who = charOk ? content.characterById.get(characterId)!.name : '';
  if (!charOk) problems.push(`its character is not one of ${RIVAL_CHARACTERS.map((c) => content.characterById.get(c)?.name ?? c).join(', ')}`);
  if (!isInt(raw.floor) || raw.floor < 1 || raw.floor > b.floors) problems.push(`its floor is not a floor from 1 to ${b.floors}`);
  if (!isInt(raw.row) || raw.row < b.rows.from || raw.row > b.rows.to) problems.push(`its row is not a row from ${b.rows.from} to ${b.rows.to}`);

  const step = content.rules.durationStepMs;
  const reload = raw.reloadMs;
  if (!isInt(reload) || reload < b.reloadMs.min || reload > b.reloadMs.max) {
    problems.push(`its reload is not between ${seconds(b.reloadMs.min)} and ${seconds(b.reloadMs.max)}`);
  } else if ((reload - content.rules.reloadMs) % step !== 0 && reload !== content.rules.minReloadMs) {
    problems.push(`its reload is not a whole number of ${step}ms steps`);
  }

  const bonus: StartingBonus = {};
  if (!isRec(raw.bonus)) problems.push('its starting bonus cannot be read');
  else {
    for (const k of Object.keys(raw.bonus)) {
      if (!(BONUS_KEYS as readonly string[]).includes(k)) problems.push(`its starting bonus has an unknown kind "${k.slice(0, 40)}"`);
    }
    for (const k of BONUS_KEYS) {
      if (!Object.hasOwn(raw.bonus, k)) continue;
      const v = raw.bonus[k];
      if (!isInt(v) || v < 1) problems.push(`its starting ${BONUS_WORD[k]} is not a whole number above 0`);
      else if (v > content.rules.statCap) problems.push(`its starting ${BONUS_WORD[k]} is ${v}, more than the most any stat can be (${content.rules.statCap})`);
      else bonus[k] = v;
    }
  }

  if (typeof raw.name !== 'string') problems.push('its name is not text');
  else if (raw.name.length > MAX_RAW_RIVAL_NAME_LENGTH) problems.push('its name is far too long');

  const deck: DeckEntry[] = [];
  if (!Array.isArray(raw.deck)) problems.push('its deck is not a list of cards');
  else if (raw.deck.length < b.deckSize.min || raw.deck.length > b.deckSize.max) {
    problems.push(`its deck has ${raw.deck.length} card${raw.deck.length === 1 ? '' : 's'}; a deck must have ${b.deckSize.min} to ${b.deckSize.max}`);
  } else {
    raw.deck.forEach((e: unknown, i) => {
      const n = `card ${i + 1}`;
      if (instanceErrors(e, n, content).length) {
        const id = typeof e === 'string' ? e : isRec(e) && typeof e.cardId === 'string' ? e.cardId : null;
        problems.push(id !== null && !content.cardById.has(id) ? `${n} is not a card this game knows ("${id.slice(0, 40)}")` : `${n} is not written correctly`);
        return;
      }
      const entry = e as DeckEntry;
      const card = content.cardById.get(instanceCardId(entry))!;
      if (charOk && card.owner !== characterId && card.owner !== 'neutral') {
        problems.push(`${n}, ${card.name}, is not one of ${who}'s cards or a neutral card`);
        return;
      }
      const norm = normalizeInstance(entry, content);
      const nonCanonical =
        (typeof entry !== 'string' && entry.upgraded === false) ||
        instanceKey(norm) !== instanceKey(entry) ||
        (typeof norm === 'string') !== (typeof entry === 'string');
      if (nonCanonical) {
        problems.push(`${n}, ${card.name}, is not written in its standard form`);
        return;
      }
      deck.push(norm);
    });
    // At most rules.run.rivals.maxCopies copies of any one card, upgraded or not, whatever its duration.
    if (deck.length === raw.deck.length) {
      const copies = new Map<string, number>();
      for (const e of deck) copies.set(instanceCardId(e), (copies.get(instanceCardId(e)) ?? 0) + 1);
      for (const [id, n] of copies) {
        if (n > b.maxCopies) problems.push(`it has ${n} copies of ${content.cardById.get(id)!.name}; a deck may have at most ${b.maxCopies} copies of one card`);
      }
    }
  }
  if (problems.length) return { problems, value: null };
  const value: RivalSnapshot = {
    characterId: characterId as CharacterId,
    floor: raw.floor as number,
    row: raw.row as number,
    deck,
    bonus,
    reloadMs: reload as number,
    name: sanitizeRivalName(raw.name),
  };
  const depth = depthProblem(value, content);
  return depth ? { problems: [depth], value: null } : { problems: [], value };
}

/**
 * A snapshot checked against the legality rule of DESIGN.md 6.1. Never throws and never trusts its
 * input: it rejects unknown or missing fields, an unknown character, a floor or row outside the
 * rules, a deck outside 1..40 cards (rules.run.rivals.deckSize), unknown cards, cards outside the
 * character's pool and the neutral pool, malformed or non-canonical instances, a name that is not a
 * string (or is longer than MAX_RAW_RIVAL_NAME_LENGTH), and anything a run could not have had by the
 * snapshot's floor and row (legality.ts: bonuses, reload and duration changes explained together
 * by events that character could have met; no more cards or upgraded cards than the nodes before
 * could supply). Errors are "<path>: <plain sentence>". On success `value` is a fresh plain object
 * (canonical deck entries, sanitised name), safe to store.
 */
export function validateRivalSnapshot(raw: unknown, content: Content = defaultContent, path = 'rival'): ValidationResult<RivalSnapshot> {
  const r = rivalSnapshotProblems(raw, content);
  return r.value ? { ok: true, value: r.value } : { ok: false, errors: r.problems.map((p) => `${path}: ${p}`) };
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

// ---------------------------------------------------------------------------
// Collected rivals
// ---------------------------------------------------------------------------

/** The most rivals a browser keeps collected (the oldest are dropped first). */
export const MAX_COLLECTED_RIVALS = 300;

/** What validateRivalList kept from a stored list, and what it dropped and why. */
export interface RivalListResult {
  /** The legal, distinct rivals kept, oldest first (at most `cap`: the newest are kept). */
  rivals: RivalSnapshot[];
  /** Entries that are not legal (not used). */
  invalid: number;
  /** Legal entries already in the list earlier (same rivalKey; the earlier copy is kept). */
  duplicates: number;
  /** Legal, distinct entries dropped because the list was over the cap (the oldest). */
  overCap: number;
  /** Why each invalid entry was refused, in order (at most 20 reasons). */
  rejected: string[];
}

/**
 * A list of snapshots from storage (e.g. the rivals collected in a browser), oldest first. Never
 * throws. Keeps each legal snapshot (validated, sanitised), drops duplicates by rivalKey (the
 * earlier copy wins) and, past `cap`, the oldest; reports how many were dropped for each reason.
 * Not a list: nothing kept, one invalid entry. Entries past ten times the cap are not read (counted
 * as over the cap).
 */
export function validateRivalList(raw: unknown, content: Content = defaultContent, cap: number = MAX_COLLECTED_RIVALS): RivalListResult {
  const limit = Math.max(0, Math.floor(cap));
  if (raw === undefined || raw === null) return { rivals: [], invalid: 0, duplicates: 0, overCap: 0, rejected: [] };
  if (!Array.isArray(raw)) return { rivals: [], invalid: 1, duplicates: 0, overCap: 0, rejected: ['expected a list of rivals'] };
  const readMax = limit * 10 + 10;
  // Read from the newest end so that a huge list costs no more than its newest part.
  const start = Math.max(0, raw.length - readMax);
  const rivals: RivalSnapshot[] = [];
  const rejected: string[] = [];
  const seen = new Set<string>();
  let invalid = 0;
  let duplicates = 0;
  for (let i = start; i < raw.length; i++) {
    const r = validateRivalSnapshot(raw[i], content, `rivals[${i}]`);
    if (!r.ok) {
      invalid++;
      if (rejected.length < 20) rejected.push(r.errors[0]!);
    } else if (seen.has(rivalKey(r.value))) duplicates++;
    else {
      seen.add(rivalKey(r.value));
      rivals.push(r.value);
    }
  }
  const overCap = start + Math.max(0, rivals.length - limit);
  return { rivals: rivals.slice(Math.max(0, rivals.length - limit)), invalid, duplicates, overCap, rejected };
}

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
 * The existing list is read with validateRivalList (illegal entries, duplicates and entries past
 * the cap dropped first). Pure.
 */
export function mergeCollectedRivals(
  existing: readonly unknown[],
  incoming: readonly unknown[],
  cap: number = MAX_COLLECTED_RIVALS,
  content: Content = defaultContent,
): MergeResult {
  const limit = Math.max(0, Math.floor(cap));
  const base = validateRivalList([...existing], content, limit).rivals;
  const seen = new Set(base.map(rivalKey));
  let added = 0;
  let duplicates = 0;
  let invalid = 0;
  const out = [...base];
  for (const x of incoming.slice(0, limit * 10 + 10)) {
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
    if ((x as Rec).name !== r.value.name) errors.push(`rivals[${i}]: its name is not sanitised (expected ${JSON.stringify(r.value.name)})`);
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

/** The generated part of the bundled pool (content/rivals.json, written by `npm run rivals:generate`), validated when the module loads. */
export const generatedRivals: readonly RivalSnapshot[] = loadRivalPool(rivalsJson);

// ---------------------------------------------------------------------------
// Contributed rivals (content/rivals-contributed.json, DESIGN.md 6.1 Part B)
// ---------------------------------------------------------------------------

/**
 * The most bundled snapshots one slot (a floor, a row and a character) holds: the generated pool
 * keeps up to this many per slot, and contributed snapshots take their places first.
 */
export const BUNDLED_PER_SLOT = 3;

/** A snapshot a player submitted through GitHub, with the number of the issue it came from. */
export interface ContributedRival {
  /** The GitHub issue number of the submission (a positive whole number). */
  issue: number;
  rival: RivalSnapshot;
}

/** The slot a snapshot fills in the bundled pool: its character, floor and row. */
export function rivalSlotKey(s: Pick<RivalSnapshot, 'characterId' | 'floor' | 'row'>): string {
  return `${s.characterId}|${s.floor}|${s.row}`;
}

/**
 * Validate a contributed rivals file ({ about?, rivals: [{ issue, rival }] }, oldest first) with the
 * same strict snapshot validation as the generated pool: every snapshot legal and in stored form,
 * no duplicates, a positive whole issue number on each, and at most BUNDLED_PER_SLOT per slot.
 * Never throws.
 */
export function validateContributedPool(raw: unknown, content: Content = defaultContent): ValidationResult<ContributedRival[]> {
  if (!isRec(raw)) return { ok: false, errors: ['contributed rivals file: expected an object { about?, rivals }'] };
  const errors: string[] = [];
  for (const k of Object.keys(raw)) if (k !== 'about' && k !== 'rivals') errors.push(`contributed rivals file: unknown field "${k.slice(0, 40)}"`);
  if (raw.about !== undefined && typeof raw.about !== 'string') errors.push('contributed rivals file: "about" must be text');
  if (!Array.isArray(raw.rivals)) return { ok: false, errors: [...errors, 'contributed rivals: expected an array'] };
  const out: ContributedRival[] = [];
  const seen = new Set<string>();
  const perSlot = new Map<string, number>();
  raw.rivals.forEach((x: unknown, i) => {
    const p = `contributed[${i}]`;
    if (!isRec(x)) {
      errors.push(`${p}: expected an object { issue, rival }`);
      return;
    }
    const unknown = Object.keys(x).filter((k) => k !== 'issue' && k !== 'rival');
    if (unknown.length) errors.push(`${p}: unknown field "${unknown[0]!.slice(0, 40)}"`);
    if (!isInt(x.issue) || x.issue < 1) errors.push(`${p}.issue: expected a positive whole number`);
    const r = validateRivalSnapshot(x.rival, content, `${p}.rival`);
    if (!r.ok) {
      errors.push(...r.errors);
      return;
    }
    if ((x.rival as Rec).name !== r.value.name) errors.push(`${p}.rival: its name is not sanitised (expected ${JSON.stringify(r.value.name)})`);
    const key = rivalKey(r.value);
    if (seen.has(key)) errors.push(`${p}: duplicate of an earlier snapshot`);
    seen.add(key);
    const slot = rivalSlotKey(r.value);
    const n = (perSlot.get(slot) ?? 0) + 1;
    perSlot.set(slot, n);
    if (n > BUNDLED_PER_SLOT) errors.push(`${p}: more than ${BUNDLED_PER_SLOT} contributed snapshots for one character, floor and row`);
    if (isInt(x.issue) && x.issue >= 1) out.push({ issue: x.issue, rival: r.value });
  });
  return errors.length ? { ok: false, errors } : { ok: true, value: out };
}

/** A contributed entry readContributedPool left out, and why. */
export interface DroppedContribution {
  /** Its index in the file's list (-1 when the file itself could not be read). */
  index: number;
  /** Its issue number, when it has a valid one. */
  issue: number | null;
  /** Its display name (sanitised), when it has one. */
  name: string | null;
  /** The first reason, a plain "<path>: <sentence>". */
  reason: string;
}

/**
 * The contributed file read tolerantly, for the game: like validateContributedPool, but an entry that
 * is not legal (e.g. after a content change removed one of its cards), has no valid issue number,
 * repeats an earlier deck, or is past BUNDLED_PER_SLOT in its slot (the oldest go) is left out and
 * reported instead of failing the whole pool. Never throws. The strict check stays in the tests
 * (tests/submissions/contributed.test.ts), so a deploy is still blocked until the entry is removed.
 */
export function readContributedPool(raw: unknown, content: Content = defaultContent): { entries: ContributedRival[]; dropped: DroppedContribution[] } {
  if (!isRec(raw) || !Array.isArray(raw.rivals)) {
    return { entries: [], dropped: [{ index: -1, issue: null, name: null, reason: 'contributed rivals file: expected an object { about?, rivals: [...] }' }] };
  }
  const dropped: DroppedContribution[] = [];
  const legal: { index: number; entry: ContributedRival }[] = [];
  const seen = new Set<string>();
  raw.rivals.forEach((x: unknown, i) => {
    const p = `contributed[${i}]`;
    const rival = isRec(x) ? x.rival : undefined;
    const name = isRec(rival) && typeof rival.name === 'string' ? sanitizeRivalName(rival.name) : null;
    const issue = isRec(x) && isInt(x.issue) && x.issue >= 1 ? x.issue : null;
    const drop = (reason: string) => dropped.push({ index: i, issue, name, reason });
    if (!isRec(x)) return drop(`${p}: expected an object { issue, rival }`);
    const unknown = Object.keys(x).filter((k) => k !== 'issue' && k !== 'rival');
    if (unknown.length) return drop(`${p}: unknown field "${unknown[0]!.slice(0, 40)}"`);
    if (issue === null) return drop(`${p}.issue: expected a positive whole number`);
    const r = validateRivalSnapshot(rival, content, `${p}.rival`);
    if (!r.ok) return drop(r.errors[0]!);
    const key = rivalKey(r.value);
    if (seen.has(key)) return drop(`${p}: duplicate of an earlier snapshot`);
    seen.add(key);
    legal.push({ index: i, entry: { issue, rival: r.value } });
  });
  // The per-slot cap, the newest kept (as the merge and combineRivalPools do).
  const count = new Map<string, number>();
  const over = new Set<number>();
  for (let k = legal.length - 1; k >= 0; k--) {
    const slot = rivalSlotKey(legal[k]!.entry.rival);
    const n = (count.get(slot) ?? 0) + 1;
    count.set(slot, n);
    if (n > BUNDLED_PER_SLOT) over.add(k);
  }
  legal.forEach((l, k) => {
    if (over.has(k)) dropped.push({ index: l.index, issue: l.entry.issue, name: l.entry.rival.name, reason: `contributed[${l.index}]: more than ${BUNDLED_PER_SLOT} contributed snapshots for one character, floor and row` });
  });
  dropped.sort((a, b) => a.index - b.index);
  return { entries: legal.filter((_, k) => !over.has(k)).map((l) => l.entry), dropped };
}

/** validateContributedPool, throwing a ContentError listing every problem. */
export function loadContributedPool(raw: unknown, content: Content = defaultContent): ContributedRival[] {
  const r = validateContributedPool(raw, content);
  if (!r.ok) throw new ContentError(r.errors);
  return r.value;
}

/**
 * The bundled pool a run meets: the generated and the contributed snapshots, sharing each slot
 * (character, floor and row) of at most `perSlot` snapshots. Contributed snapshots fill a slot first
 * (the newest, i.e. the last in their list, when there are more), and the generated ones fill what
 * is left, in file order; a generated snapshot identical to a contributed one (same rivalKey) counts
 * once. So a contribution is met as often as the generated deck it displaces, and the pool never
 * grows past `perSlot` per slot whatever is contributed. The result lists the generated snapshots
 * kept, then the contributed ones kept, each in its list's order. Pure and deterministic.
 */
export function combineRivalPools(
  generated: readonly RivalSnapshot[],
  contributed: readonly RivalSnapshot[],
  perSlot: number = BUNDLED_PER_SLOT,
): RivalSnapshot[] {
  const limit = Math.max(0, Math.floor(perSlot));
  const taken = new Map<string, number>();
  const keys = new Set<string>();
  // The newest contributed first: walk from the end, then restore the list's order.
  const keptContributed: RivalSnapshot[] = [];
  for (let i = contributed.length - 1; i >= 0; i--) {
    const s = contributed[i]!;
    const slot = rivalSlotKey(s);
    const key = rivalKey(s);
    if (keys.has(key) || (taken.get(slot) ?? 0) >= limit) continue;
    keys.add(key);
    taken.set(slot, (taken.get(slot) ?? 0) + 1);
    keptContributed.push(s);
  }
  keptContributed.reverse();
  const keptGenerated: RivalSnapshot[] = [];
  for (const s of generated) {
    const slot = rivalSlotKey(s);
    const key = rivalKey(s);
    if (keys.has(key) || (taken.get(slot) ?? 0) >= limit) continue;
    keys.add(key);
    taken.set(slot, (taken.get(slot) ?? 0) + 1);
    keptGenerated.push(s);
  }
  return [...keptGenerated, ...keptContributed];
}

/**
 * The contributed snapshots (content/rivals-contributed.json), read when the module loads with
 * readContributedPool: an entry a content change made illegal is left out (see
 * contributedRivalsDropped) and the game still loads. The tests fail on any such entry.
 */
const contributedRead = readContributedPool(contributedJson);
export const contributedRivals: readonly ContributedRival[] = contributedRead.entries;
/** Entries of content/rivals-contributed.json left out when the module loaded (empty when the file is clean). */
export const contributedRivalsDropped: readonly DroppedContribution[] = contributedRead.dropped;

/** The bundled rival pool a run meets: the generated and contributed pools combined (combineRivalPools). */
export const defaultRivals: readonly RivalSnapshot[] = combineRivalPools(
  generatedRivals,
  contributedRivals.map((c) => c.rival),
);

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
  // The collected list is capped like a stored one (the newest MAX_COLLECTED_RIVALS); the bundled pool is not.
  const clean = (list: readonly unknown[] | undefined, source: RivalSource) =>
    validateRivalList(list ? [...list] : [], content, source === 'collected' ? MAX_COLLECTED_RIVALS : 1_000_000).rivals.map((snapshot) => ({ snapshot, source, key: rivalKey(snapshot) }));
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
