// Run links (DESIGN.md 6.1): a run's shareable snapshots and the sharer's display name in one
// compact, URL-safe text, and a strict decoder that never throws. Pure and synchronous, no
// dependencies (UTF-8 and base64url are done here, since the run module has no DOM or Node APIs).
//
// Format, version 1: "cw1." followed by unpadded base64url (A-Z a-z 0-9 - _) of these bytes:
//
//   u8 nameLength (bytes, 0..MAX_LINK_NAME_BYTES), the name in UTF-8
//   u8 dictionarySize (1..255), then each entry: u8 length (1..64), ASCII instance key
//       (instanceKey: "strike", "slam+", "prime~-200", "slam+~500")
//   u8 snapshotCount (1..MAX_LINK_SNAPSHOTS), then each snapshot:
//       u8 character (0 kessa, 1 orrin, 2 nettle, 3 vex, 4 brakka, 5 odalys: RIVAL_CHARACTERS), u8 floor, u8 row,
//       u8 reload in 100ms steps (reloadMs / 100),
//       u8 bonus mask (bit 0 block, 1 might, 2 thorns, 3 energy), then a varint per set bit, in that order,
//       u8 deck size, then one u8 dictionary index per card, in play order
//   u32 FNV-1a hash of everything above (big-endian), so a damaged or cut link is refused
//
// Card ids travel as text in the dictionary, so a link stays readable after cards are added to the
// game. Every decoded snapshot is checked by validateRivalSnapshot (with the link's name).

import { defaultContent, instanceKey, type CharacterId, type Content, type DeckEntry } from '../sim';
import { RunError } from './errors';
import { MAX_RIVAL_NAME_BYTES, RIVAL_CHARACTERS, rivalSnapshotProblems, sanitizeRivalName, shareableSnapshots, validateRivalSnapshot } from './rivals';
import type { RivalSnapshot, RunState } from './types';

/** The link format's version (the digits after "cw"). */
export const RUN_LINK_VERSION = 1;
export const RUN_LINK_PREFIX = 'cw';
/** The longest link payload read, in characters. A full three-floor run is far below it. */
export const MAX_LINK_LENGTH = 8000;
/** The most snapshots one link carries (a run shares at most one per floor and row: 4 floors x 5 rows). */
export const MAX_LINK_SNAPSHOTS = 20;
/** The longest name stored in a link, in UTF-8 bytes (a sanitised name's limit, MAX_RIVAL_NAME_BYTES). */
export const MAX_LINK_NAME_BYTES = MAX_RIVAL_NAME_BYTES;
const MAX_KEY_BYTES = 64;
const MAX_DICT = 255;
const BONUS_ORDER = ['block', 'might', 'thorns', 'energy'] as const;
const RELOAD_UNIT = 100;

// ---------------------------------------------------------------------------
// Bytes, UTF-8, base64url
// ---------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]));

function toBase64Url(bytes: readonly number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = i + 2 < bytes.length ? 4 : i + 1 < bytes.length ? 3 : 2;
    for (let k = 0; k < chars; k++) out += B64[(n >> (18 - 6 * k)) & 63];
  }
  return out;
}

/** null when the text is not canonical unpadded base64url. */
function fromBase64Url(text: string): number[] | null {
  if (text.length % 4 === 1) return null;
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 4) {
    const chunk = text.slice(i, i + 4);
    let n = 0;
    for (let k = 0; k < 4; k++) {
      const v = k < chunk.length ? B64_INDEX.get(chunk[k]!) : 0;
      if (v === undefined) return null;
      n = (n << 6) | v;
    }
    const bytes = chunk.length - 1;
    for (let k = 0; k < bytes; k++) out.push((n >> (16 - 8 * k)) & 255);
    // Unused low bits must be zero (one text per byte string).
    if (chunk.length === 2 && (n & 0xffff) !== 0) return null;
    if (chunk.length === 3 && (n & 0xff) !== 0) return null;
  }
  return out;
}

function utf8Encode(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

/** Strict UTF-8 (no overlong forms, no surrogates); null when invalid. */
function utf8Decode(bytes: readonly number[]): string | null {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i]!;
    let need: number;
    let c: number;
    let min: number;
    if (b < 0x80) [need, c, min] = [0, b, 0];
    else if (b >= 0xc2 && b < 0xe0) [need, c, min] = [1, b & 31, 0x80];
    else if (b >= 0xe0 && b < 0xf0) [need, c, min] = [2, b & 15, 0x800];
    else if (b >= 0xf0 && b < 0xf5) [need, c, min] = [3, b & 7, 0x10000];
    else return null;
    for (let k = 1; k <= need; k++) {
      const x = bytes[i + k];
      if (x === undefined || (x & 0xc0) !== 0x80) return null;
      c = (c << 6) | (x & 63);
    }
    if (c < min || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) return null;
    out += String.fromCodePoint(c);
    i += need + 1;
  }
  return out;
}

function fnv1a(bytes: readonly number[]): number {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193);
  return h >>> 0;
}

function pushVarint(out: number[], n: number): void {
  let v = n;
  while (v >= 128) {
    out.push((v & 127) | 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
}

class Reader {
  private i = 0;
  constructor(private readonly bytes: readonly number[]) {}
  u8(): number {
    const b = this.bytes[this.i];
    if (b === undefined) throw new Refused(CUT);
    this.i++;
    return b;
  }
  /** A varint of at most 3 bytes (values below 2^21). */
  varint(): number {
    let v = 0;
    for (let k = 0; k < 3; k++) {
      const b = this.u8();
      v += (b & 127) * 128 ** k;
      if (b < 128) {
        if (k > 0 && b === 0) throw new Refused(DAMAGED);
        return v;
      }
    }
    throw new Refused(DAMAGED);
  }
  take(n: number): number[] {
    if (this.i + n > this.bytes.length) throw new Refused(CUT);
    const out = this.bytes.slice(this.i, this.i + n);
    this.i += n;
    return out;
  }
  get done(): boolean {
    return this.i === this.bytes.length;
  }
}

class Refused extends Error {}

const CUT = 'This link is incomplete. Check that you copied all of it.';
const DAMAGED = 'This link is damaged. Check that you copied it exactly.';
const DAMAGED_OR_CUT = 'This link is damaged or incomplete. Check that you copied all of it, exactly.';

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

/**
 * A run link payload for a set of snapshots and a display name (sanitised; the snapshots' own names
 * are not carried: every snapshot in a link has the link's name). The snapshots must be legal
 * (validateRivalSnapshot), at most MAX_LINK_SNAPSHOTS, with at most one per floor and row, and at
 * least one. Throws RunError otherwise. The result uses URL-safe characters only.
 */
export function encodeRunLink(snapshots: readonly RivalSnapshot[], name: unknown, content: Content = defaultContent): string {
  if (snapshots.length === 0) throw new RunError('encodeRunLink', 'there are no decks to share');
  if (snapshots.length > MAX_LINK_SNAPSHOTS) throw new RunError('encodeRunLink', `at most ${MAX_LINK_SNAPSHOTS} decks fit in a link`);
  const clean = snapshots.map((s, i) => {
    const r = validateRivalSnapshot(s, content, `snapshots[${i}]`);
    if (!r.ok) throw new RunError('encodeRunLink', r.errors[0]!);
    return r.value;
  });
  const at = new Set(clean.map((s) => `${s.floor}:${s.row}`));
  if (at.size !== clean.length) throw new RunError('encodeRunLink', 'a link carries at most one deck per floor and row');

  const nameBytes = utf8Encode(sanitizeRivalName(name));
  const dict: string[] = [];
  const index = new Map<string, number>();
  for (const s of clean) {
    for (const e of s.deck) {
      const k = instanceKey(e);
      if (!index.has(k)) {
        index.set(k, dict.length);
        dict.push(k);
      }
    }
  }
  if (dict.length > MAX_DICT) throw new RunError('encodeRunLink', `the decks hold more than ${MAX_DICT} different cards`);

  const out: number[] = [nameBytes.length, ...nameBytes, dict.length];
  for (const k of dict) out.push(k.length, ...[...k].map((c) => c.charCodeAt(0)));
  out.push(clean.length);
  for (const s of clean) {
    if (s.reloadMs % RELOAD_UNIT !== 0 || s.reloadMs / RELOAD_UNIT > 255) throw new RunError('encodeRunLink', `a reload of ${s.reloadMs}ms cannot be written in a link`);
    out.push(RIVAL_CHARACTERS.indexOf(s.characterId), s.floor, s.row, s.reloadMs / RELOAD_UNIT);
    let mask = 0;
    BONUS_ORDER.forEach((k, bit) => {
      if (s.bonus[k]) mask |= 1 << bit;
    });
    out.push(mask);
    for (const k of BONUS_ORDER) if (s.bonus[k]) pushVarint(out, s.bonus[k]!);
    out.push(s.deck.length, ...s.deck.map((e) => index.get(instanceKey(e))!));
  }
  const h = fnv1a(out);
  out.push((h >>> 24) & 255, (h >>> 16) & 255, (h >>> 8) & 255, h & 255);
  const text = `${RUN_LINK_PREFIX}${RUN_LINK_VERSION}.${toBase64Url(out)}`;
  if (text.length > MAX_LINK_LENGTH) throw new RunError('encodeRunLink', 'the link would be too long');
  return text;
}

/**
 * The run link payload for a run's shareable snapshots (shareableSnapshots) under a display name,
 * or null when the run has none to share (it ended before row 4 of floor 1).
 */
export function runLinkPayload(state: RunState, name: unknown, content: Content = defaultContent): string | null {
  const snaps = shareableSnapshots(state, name, content);
  return snaps.length ? encodeRunLink(snaps, name, content) : null;
}

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

/** What a run link carries: who it is from and their decks, or why it was refused. */
export type RunLinkResult =
  | { ok: true; name: string; snapshots: RivalSnapshot[] }
  | { ok: false; reason: string };

const KEY_RE = /^([a-z0-9]+(?:-[a-z0-9]+)*)(\+?)(?:~(-?[1-9][0-9]{0,5}))?$/;

function entryOfKey(key: string): DeckEntry | null {
  const m = KEY_RE.exec(key);
  if (!m) return null;
  const [, cardId, plus, delta] = m;
  if (!plus && delta === undefined) return cardId!;
  const e: { cardId: string; upgraded?: true; durationDeltaMs?: number } = { cardId: cardId! };
  if (plus) e.upgraded = true;
  if (delta !== undefined) e.durationDeltaMs = Number(delta);
  return e;
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
/** "the first deck", "the 21st deck" (never needed: a link carries at most 20). */
const ORDINAL = (n: number): string => `${ORDINALS[n - 1] ?? `number ${n}`} deck`;

/**
 * Read a run link payload (the text after "#" or in a query value; surrounding white space is
 * ignored). Never throws. Returns the sanitised name and the validated snapshots, or a plain reason
 * for refusing: not a Chainwright link, another version, too long, damaged or cut short, too many
 * or no decks, two decks for one floor and row, or a deck that is not legal.
 */
export function decodeRunLink(payload: unknown, content: Content = defaultContent): RunLinkResult {
  try {
    if (typeof payload !== 'string') return { ok: false, reason: 'This is not a run link.' };
    if (payload.length > MAX_LINK_LENGTH + 64) return { ok: false, reason: 'This link is too long to be a Chainwright run link.' };
    const text = payload.trim();
    if (text.length > MAX_LINK_LENGTH) return { ok: false, reason: 'This link is too long to be a Chainwright run link.' };
    const m = /^cw([0-9]{1,6})\.([A-Za-z0-9_-]*)$/.exec(text);
    if (!m) return { ok: false, reason: 'This is not a Chainwright run link.' };
    const version = Number(m[1]);
    if (version !== RUN_LINK_VERSION) {
      return {
        ok: false,
        reason:
          version > RUN_LINK_VERSION
            ? 'This link was made by a newer version of the game, so this version cannot read it.'
            : 'This link was made by an older version of the game that this version no longer reads.',
      };
    }
    const bytes = fromBase64Url(m[2]!);
    if (!bytes || bytes.length < 5) return { ok: false, reason: DAMAGED_OR_CUT };
    const body = bytes.slice(0, -4);
    const tail = bytes.slice(-4);
    const h = fnv1a(body);
    if (tail[0] !== ((h >>> 24) & 255) || tail[1] !== ((h >>> 16) & 255) || tail[2] !== ((h >>> 8) & 255) || tail[3] !== (h & 255)) {
      return { ok: false, reason: DAMAGED_OR_CUT };
    }

    const r = new Reader(body);
    const nameLen = r.u8();
    if (nameLen > MAX_LINK_NAME_BYTES) throw new Refused('The name in this link is too long.');
    const rawName = utf8Decode(r.take(nameLen));
    if (rawName === null) throw new Refused('The name in this link is damaged. Check that you copied the link exactly.');
    const name = sanitizeRivalName(rawName);

    const dictSize = r.u8();
    if (dictSize === 0) throw new Refused('This link does not carry any decks.');
    const dict: DeckEntry[] = [];
    for (let i = 0; i < dictSize; i++) {
      const len = r.u8();
      if (len === 0 || len > MAX_KEY_BYTES) throw new Refused(DAMAGED);
      const key = r
        .take(len)
        .map((b) => String.fromCharCode(b))
        .join('');
      const entry = entryOfKey(key);
      if (entry === null) throw new Refused(DAMAGED);
      const card = typeof entry === 'string' ? entry : entry.cardId;
      if (!content.cardById.has(card)) throw new Refused(`This link has a card this version of the game does not know (${card}). It may come from a newer version.`);
      dict.push(entry);
    }

    const count = r.u8();
    if (count === 0) throw new Refused('This link does not carry any decks.');
    if (count > MAX_LINK_SNAPSHOTS) throw new Refused(`This link carries ${count} decks, but a link can carry at most ${MAX_LINK_SNAPSHOTS}.`);
    const snapshots: RivalSnapshot[] = [];
    const at = new Set<string>();
    for (let n = 1; n <= count; n++) {
      const ch = r.u8();
      const characterId: CharacterId | undefined = RIVAL_CHARACTERS[ch];
      if (characterId === undefined) throw new Refused(`The ${ORDINAL(n)} in this link belongs to a character this game does not have.`);
      const floor = r.u8();
      const row = r.u8();
      const reloadMs = r.u8() * RELOAD_UNIT;
      const mask = r.u8();
      if (mask > 15) throw new Refused(DAMAGED);
      const bonus: Record<string, number> = {};
      BONUS_ORDER.forEach((k, bit) => {
        if (mask & (1 << bit)) bonus[k] = r.varint();
      });
      for (const k of BONUS_ORDER) if (bonus[k] === 0) throw new Refused(DAMAGED);
      const size = r.u8();
      const deck: DeckEntry[] = [];
      for (let i = 0; i < size; i++) {
        const e = dict[r.u8()];
        if (e === undefined) throw new Refused(DAMAGED);
        deck.push(typeof e === 'string' ? e : { ...e });
      }
      const v = rivalSnapshotProblems({ characterId, floor, row, deck, bonus, reloadMs, name }, content);
      if (!v.value) throw new Refused(`The ${ORDINAL(n)} in this link cannot be used: ${v.problems[0]!}.`);
      const where = `${v.value.floor}:${v.value.row}`;
      if (at.has(where)) throw new Refused(`This link carries two decks from the same point of a run (floor ${v.value.floor}, row ${v.value.row}), which no run can share.`);
      at.add(where);
      snapshots.push(v.value);
    }
    if (!r.done) throw new Refused(DAMAGED);
    return { ok: true, name, snapshots };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, reason: e.message };
    return { ok: false, reason: 'This link could not be read.' };
  }
}
