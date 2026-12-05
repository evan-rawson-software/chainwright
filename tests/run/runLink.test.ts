// Run links (DESIGN.md 6.1): the compact text codec for a run's shareable snapshots and the
// sharer's name. Round trips, the format's promises (URL-safe, versioned, capped) and hostile input.
import { describe, expect, it } from 'vitest';
import {
  MAX_LINK_LENGTH,
  MAX_LINK_SNAPSHOTS,
  RIVAL_NAME_FALLBACK,
  decodeRunLink,
  defaultRivals,
  encodeRunLink,
  mergeCollectedRivals,
  runLinkPayload,
  shareableSnapshots,
  type RivalSnapshot,
} from '../../src/run';
import { playRun, towardRival, WEAK } from './helpers';

/** One bundled snapshot per floor and row 4-8 for a character: what a full three-floor run shares. */
const fullRun = (c: 'kessa' | 'orrin' | 'nettle' = 'kessa'): RivalSnapshot[] =>
  [1, 2, 3].flatMap((floor) => [4, 5, 6, 7, 8].map((row) => defaultRivals.find((s) => s.characterId === c && s.floor === floor && s.row === row)!).filter(Boolean));

/** A link from raw body bytes (the format of src/run/runLink.ts) with a correct hash, for hand-made hostile links. */
function rawLink(body: number[], version = 1): string {
  let h = 0x811c9dc5;
  for (const b of body) h = Math.imul(h ^ b, 0x01000193);
  h >>>= 0;
  const bytes = [...body, (h >>> 24) & 255, (h >>> 16) & 255, (h >>> 8) & 255, h & 255];
  return `cw${version}.${Buffer.from(bytes).toString('base64url')}`;
}
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
/** Body bytes: a name, a dictionary of instance keys, and snapshots [character, floor, row, reload/100, mask, ...bonus, size, ...indices]. */
function body(name: number[], dict: string[], snaps: number[][]): number[] {
  return [name.length, ...name, dict.length, ...dict.flatMap((k) => [k.length, ...ascii(k)]), snaps.length, ...snaps.flat()];
}
/** Kessa, floor 1, row 5, 3.0s reload, no bonus, one card (dictionary entry 0). */
const KESSA_F1R5 = [0, 1, 5, 30, 0, 1, 0];

describe('run links: round trips', () => {
  it('a full three-floor run: every snapshot comes back, with the link’s name', () => {
    for (const c of ['kessa', 'orrin', 'nettle'] as const) {
      const snaps = fullRun(c);
      expect(snaps.length).toBeGreaterThanOrEqual(14);
      const link = encodeRunLink(snaps, 'Tamsin Reed');
      expect(link).toMatch(/^cw1\.[A-Za-z0-9_-]+$/);
      expect(link.length).toBeLessThan(2000); // typically about 1,100 characters
      const back = decodeRunLink(link);
      expect(back).toEqual({ ok: true, name: 'Tamsin Reed', snapshots: snaps.map((s) => ({ ...s, name: 'Tamsin Reed' })) });
      // Deterministic.
      expect(encodeRunLink(snaps, 'Tamsin Reed')).toBe(link);
    }
  });

  it('a played run: runLinkPayload carries exactly its shareable snapshots', () => {
    for (let seed = 0; seed < 6; seed++) {
      const { state } = playRun(seed, (['kessa', 'orrin', 'nettle'] as const)[seed % 3]!, WEAK, { path: towardRival });
      const link = runLinkPayload(state, 'Ada')!;
      expect(decodeRunLink(link)).toEqual({ ok: true, name: 'Ada', snapshots: shareableSnapshots(state, 'Ada') });
      // Imported into an empty collection: every deck added; again: all duplicates.
      const dec = decodeRunLink(link);
      if (!dec.ok) throw new Error(dec.reason);
      const once = mergeCollectedRivals([], dec.snapshots);
      expect(once.added).toBe(dec.snapshots.length);
      expect(mergeCollectedRivals(once.rivals, dec.snapshots)).toMatchObject({ added: 0, duplicates: dec.snapshots.length });
    }
  });

  it('upgrades, duration changes, bonuses and a shorter reload survive', () => {
    const s: RivalSnapshot = {
      characterId: 'orrin',
      floor: 3,
      row: 7,
      deck: ['shield-wall', { cardId: 'shield-wall', upgraded: true }, { cardId: 'slam', durationDeltaMs: -300 }, { cardId: 'slam', upgraded: true, durationDeltaMs: 500 }],
      bonus: { thorns: 2, energy: 1 },
      reloadMs: 2500,
      name: 'x',
    };
    expect(decodeRunLink(encodeRunLink([s], 'Edda'))).toEqual({ ok: true, name: 'Edda', snapshots: [{ ...s, name: 'Edda' }] });
  });

  it('names: sanitised on the way in and out; non-ASCII kept; empty becomes "A rival"', () => {
    const one = [fullRun()[0]!];
    const name = (n: string) => {
      const r = decodeRunLink(encodeRunLink(one, n));
      return r.ok ? r.name : r.reason;
    };
    expect(name('Ünïcødé 😀 名前')).toBe('Ünïcødé 😀 名前');
    expect(name('\u0000\u001b bad‮ name\n')).toBe('bad name');
    expect(name('')).toBe(RIVAL_NAME_FALLBACK);
    expect(name('x'.repeat(100))).toBe('x'.repeat(20));
    // A hand-made link with control characters in the name is cleaned too.
    const r = decodeRunLink(rawLink(body([7, ...ascii('Bo'), 0, 10, ...ascii('b')], ['strike'], [KESSA_F1R5])));
    expect(r).toMatchObject({ ok: true, name: 'Bo b' });
  });

  it('nothing to share: runLinkPayload is null and encoding refuses', () => {
    const early = { ...playRun(1, 'kessa', WEAK).state, history: [] };
    expect(runLinkPayload(early, 'x')).toBeNull();
    expect(() => encodeRunLink([], 'x')).toThrow(/no decks/);
    const s = fullRun()[0]!;
    expect(() => encodeRunLink([s, s], 'x')).toThrow(/one deck per floor and row/);
    expect(() => encodeRunLink([{ ...s, deck: ['nope'] }], 'x')).toThrow(/not a card this game knows/);
    expect(() => encodeRunLink(Array(MAX_LINK_SNAPSHOTS + 1).fill(s), 'x')).toThrow(/at most 20/);
  });
});

describe('run links: refusing bad input, never throwing', () => {
  const link = encodeRunLink(fullRun(), 'Tamsin Reed');

  it('every truncation is refused with a reason', () => {
    for (let n = 0; n < link.length; n++) {
      const r = decodeRunLink(link.slice(0, n));
      expect(r.ok, `length ${n}`).toBe(false);
      if (!r.ok) expect(r.reason.length).toBeGreaterThan(5);
    }
  });

  it('every single-character change is refused (the hash catches damage)', () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    for (let i = 4; i < link.length; i++) {
      const c = alphabet[(alphabet.indexOf(link[i]!) + 1 + (i % 60)) % 64]!;
      const r = decodeRunLink(link.slice(0, i) + c + link.slice(i + 1));
      expect(r.ok, `position ${i}`).toBe(false);
    }
  });

  it.each([
    ['not text', 42, /not a run link/],
    ['empty', '', /not a Chainwright run link/],
    ['another site’s text', 'https://example.com/#hello', /not a Chainwright run link/],
    ['characters outside base64url', 'cw1.abc+/=', /not a Chainwright run link/],
    ['spaces inside', 'cw1.ab cd', /not a Chainwright run link/],
    ['a newer version', 'cw2.AAAA', /^This link was made by a newer version of the game, so this version cannot read it\.$/],
    ['an older version', 'cw0.AAAA', /^This link was made by an older version of the game that this version no longer reads\.$/],
    ['an oversized link', `cw1.${'A'.repeat(MAX_LINK_LENGTH)}`, /too long/],
    ['a gigantic input', 'x'.repeat(5_000_000), /too long/],
    ['non-canonical base64 bits', 'cw1.AB', /^This link is damaged or incomplete\. Check that you copied all of it, exactly\.$/],
    ['a bad hash', 'cw1.AAAAAAAAAAA', /damaged or incomplete/],
  ])('%s', (_, input, reason) => {
    const r = decodeRunLink(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(reason);
  });

  it('surrounding white space is ignored', () => {
    expect(decodeRunLink(`  ${link}\n`).ok).toBe(true);
  });

  it('well-formed links with illegal or impossible contents are refused with a reason', () => {
    const cases: [number[], RegExp][] = [
      // Orrin's card in Kessa's deck.
      [body(ascii('x'), ['shield-wall'], [KESSA_F1R5]), /^The first deck in this link cannot be used: card 1, Shield Wall, is not one of Kessa's cards or a neutral card\.$/],
      // A card the game does not know.
      [body(ascii('x'), ['not-a-card'], [KESSA_F1R5]), /^This link has a card this version of the game does not know \(not-a-card\)\. It may come from a newer version\.$/],
      // Floor 9, row 2.
      [body(ascii('x'), ['strike'], [[0, 9, 5, 30, 0, 1, 0]]), /^The first deck in this link cannot be used: its floor is not a floor from 1 to 3\.$/],
      [body(ascii('x'), ['strike'], [[0, 1, 2, 30, 0, 1, 0]]), /^The first deck in this link cannot be used: its row is not a row from 4 to 8\.$/],
      // A reload of 0.5s, and of 9.9s.
      [body(ascii('x'), ['strike'], [[0, 1, 5, 5, 0, 1, 0]]), /^The first deck in this link cannot be used: its reload is not between 1\.0s and 3\.0s\.$/],
      [body(ascii('x'), ['strike'], [[0, 1, 5, 99, 0, 1, 0]]), /its reload is not between/],
      // Block 1 (no event grants Block), Might 500.
      [body(ascii('x'), ['strike'], [[0, 1, 5, 30, 1, 1, 1, 0]]), /^The first deck in this link cannot be used: it starts with Block 1, but no event Kessa can meet by floor 1, row 5 grants Block\.$/],
      [body(ascii('x'), ['strike'], [[0, 1, 5, 30, 2, 0xf4, 0x03, 1, 0]]), /it starts with Might 500, more than Kessa's events could grant by floor 1, row 5\.$/],
      // An empty deck, 41 cards.
      [body(ascii('x'), ['strike'], [[0, 1, 5, 30, 0, 0]]), /^The first deck in this link cannot be used: its deck has 0 cards; a deck must have 1 to 40\.$/],
      [body(ascii('x'), ['strike'], [[0, 1, 5, 30, 0, 41, ...Array(41).fill(0)]]), /its deck has 41 cards/],
      // A duration change no run can make; a non-canonical over-reduction.
      [body(ascii('x'), ['slam~20000'], [KESSA_F1R5]), /^The first deck in this link cannot be used: Slam has a duration change of \+20\.0s, which Kessa's events could not make by floor 1, row 5\.$/],
      [body(ascii('x'), ['quick-jab~-5000'], [KESSA_F1R5]), /^The first deck in this link cannot be used: card 1, Quick Jab, is not written in its standard form\.$/],
      // An unknown character; a dictionary index out of range; a bad bonus mask; trailing bytes.
      // (Bytes 0 to 5 are the six characters, in their fixed order; 6 is the first unknown one.)
      [body(ascii('x'), ['strike'], [[6, 1, 5, 30, 0, 1, 0]]), /^The first deck in this link belongs to a character this game does not have\.$/],
      [body(ascii('x'), ['strike'], [[0, 1, 5, 30, 0, 1, 7]]), /^This link is damaged\. Check that you copied it exactly\.$/],
      [body(ascii('x'), ['strike'], [[0, 1, 5, 30, 16, 1, 0]]), /damaged/],
      [[...body(ascii('x'), ['strike'], [KESSA_F1R5]), 0], /damaged/],
      // Two decks for one floor and row; no decks; no cards.
      [body(ascii('x'), ['strike'], [KESSA_F1R5, KESSA_F1R5]), /^This link carries two decks from the same point of a run \(floor 1, row 5\), which no run can share\.$/],
      [body(ascii('x'), ['strike'], []), /^This link does not carry any decks\.$/],
      [[1, ...ascii('x'), 0, 0], /does not carry any decks/],
      // Too many decks.
      [body(ascii('x'), ['strike'], Array.from({ length: 21 }, (_, i) => [0, 1 + (i % 3), 4 + (i % 5), 30, 0, 1, 0])), /^This link carries 21 decks, but a link can carry at most 20\.$/],
      // A dictionary key that is not an instance key (prototype-pollution attempt), an empty one.
      [body(ascii('x'), ['__proto__'], [KESSA_F1R5]), /damaged/],
      [body(ascii('x'), ['constructor'], [KESSA_F1R5]), /does not know/],
      [body(ascii('x'), [''], [KESSA_F1R5]), /damaged/],
      // A name longer than 80 bytes; a name that is not UTF-8; an overlong encoding.
      [body(Array(201).fill(65), ['strike'], [KESSA_F1R5]), /^The name in this link is too long\.$/],
      [body([0xff, 0xfe], ['strike'], [KESSA_F1R5]), /^The name in this link is damaged\. Check that you copied the link exactly\.$/],
      [body([0xc0, 0x80], ['strike'], [KESSA_F1R5]), /name in this link is damaged/],
      [body([0xed, 0xa0, 0x80], ['strike'], [KESSA_F1R5]), /name in this link is damaged/],
      // Cut short inside a snapshot (with a valid hash).
      [[1, ...ascii('x'), 1, 6, ...ascii('strike'), 1, 0, 1, 5], /^This link is incomplete\. Check that you copied all of it\.$/],
    ];
    const reasons: string[] = [];
    cases.forEach(([b, reason], i) => {
      const r = decodeRunLink(rawLink(b));
      expect(r.ok, `case ${i}`).toBe(false);
      if (!r.ok) expect(r.reason, `case ${i}`).toMatch(reason);
      if (!r.ok) reasons.push(r.reason);
    });
    // Every reason is a plain sentence: no paths, field names, brackets or code.
    for (const text of reasons) {
      expect(text).toMatch(/^[A-Z].*\.$/);
      expect(text).not.toMatch(/\[|\]|\{|\}|reloadMs|characterId|durationDeltaMs|bonus\.|deck \d|rival:|undefined|NaN/);
    }
    // A hand-made legal link is accepted (the cases above fail for their own reason).
    expect(decodeRunLink(rawLink(body(ascii('x'), ['strike'], [KESSA_F1R5])))).toMatchObject({ ok: true, name: 'x' });
  });

  it('a link named "__proto__" is just a name; Object.prototype is untouched', () => {
    const r = decodeRunLink(encodeRunLink([fullRun()[0]!], '__proto__'));
    expect(r).toMatchObject({ ok: true, name: '__proto__' });
    expect(({} as Record<string, unknown>).name).toBeUndefined();
    if (r.ok) expect(Object.getPrototypeOf(r.snapshots[0])).toBe(Object.prototype);
  });

  it('random garbage never throws', () => {
    let x = 12345;
    const next = () => (x = (Math.imul(x, 1103515245) + 12345) >>> 0);
    const chars = 'cw1.ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    for (let i = 0; i < 500; i++) {
      const len = next() % 300;
      let s = 'cw1.';
      for (let k = 0; k < len; k++) s += chars[next() % chars.length];
      expect(() => decodeRunLink(s)).not.toThrow();
      expect(decodeRunLink(s).ok).toBe(false);
    }
  });
});
