// Pure: the words and numbers of the rival screens (DESIGN.md 6.1, section 8 "Added in Stage 4"):
// the share panel, opening a run link, the collected rivals, the Rival nodes on a floor and a rival
// once it has been fought. Every rule (legality, the link, merging, names) is the run module's; this
// only puts its answers into sentences.

import {
  MAX_COLLECTED_RIVALS,
  MAX_RIVAL_NAME_LENGTH,
  RIVAL_NAME_FALLBACK,
  RunError,
  mergeCollectedRivals,
  rivalKey,
  runLinkPayload,
  sanitizeRivalName,
  shareableSnapshots,
  type FightOpponent,
  type MergeResult,
  type RivalSnapshot,
  type RivalView,
  type RunLinkResult,
  type RunState,
} from '../run';
import { getCharacter, reloadMsOf, type Content, type DeckEntry } from '../sim';
import { formatSeconds } from './format';
import type { StoredDrops } from './rivalStore';
import { shareUrl } from './runLinkUrl';
import { bonusWords, deckMakeup } from './runView';

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "a, b and c". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Rows in words: "row 4", "rows 4 and 6", "rows 4 to 8" (three or more in a run), "rows 4, 6 and 8". */
export function rowsWords(rows: readonly number[]): string {
  const r = [...new Set(rows)].sort((a, b) => a - b);
  if (r.length === 0) return 'no rows';
  if (r.length === 1) return `row ${r[0]}`;
  const contiguous = r.every((x, i) => i === 0 || x === r[i - 1]! + 1);
  if (contiguous && r.length >= 3) return `rows ${r[0]} to ${r[r.length - 1]}`;
  return `rows ${listWords(r.map(String))}`;
}

/** One floor of a set of decks: how many, from which rows, by which characters. */
export interface FloorGroup {
  floor: number;
  count: number;
  rows: number[];
  /** Character names with their counts, in the content's character order (only those present). */
  characters: { id: string; name: string; count: number }[];
  /** "Floor 1: 5 decks, rows 4 to 8, all Kessa" / "Floor 2: 7 decks, rows 4 to 8: Kessa 3, Orrin 4". */
  line: string;
}

/** Decks grouped by floor, then character: what a link carries, or what has been collected. */
export function groupByFloor(snapshots: readonly RivalSnapshot[], content: Content): FloorGroup[] {
  const floors = [...new Set(snapshots.map((s) => s.floor))].sort((a, b) => a - b);
  return floors.map((floor) => {
    const here = snapshots.filter((s) => s.floor === floor);
    const characters = content.characters
      .map((c) => ({ id: c.id, name: c.name, count: here.filter((s) => s.characterId === c.id).length }))
      .filter((c) => c.count > 0);
    const who =
      characters.length === 1
        ? here.length === 1
          ? characters[0]!.name
          : `all ${characters[0]!.name}`
        : characters.map((c) => `${c.name} ${c.count}`).join(', ');
    const rows = [...new Set(here.map((s) => s.row))].sort((a, b) => a - b);
    return {
      floor,
      count: here.length,
      rows,
      characters,
      line: `Floor ${floor}: ${plural(here.length, 'deck')}, ${rowsWords(rows)}${characters.length === 1 ? `, ${who}` : `: ${who}`}`,
    };
  });
}

// ---------------------------------------------------------------------------
// Sharing (the run summary's share panel)
// ---------------------------------------------------------------------------

export interface ShareView {
  /** The name as it is shown and sent (sanitizeRivalName). */
  name: string;
  /** A note when the name shown differs from what was typed, else null. */
  nameNote: string | null;
  /** How many decks the link carries (0: nothing to share). */
  count: number;
  /** One line per floor (groupByFloor). */
  floors: FloorGroup[];
  /** "7 decks: floor 1, rows 4 to 8; floor 2, rows 4 and 5." */
  carries: string;
  /** The full URL to share, or null when there is nothing to share. */
  url: string | null;
  /** Why there is nothing to share (null when there is). */
  empty: string | null;
}

/**
 * The share panel for a finished run, a name as typed, and the page's address (`href`): the
 * sanitised name, what the link carries, and the URL built around runLinkPayload.
 */
export function shareView(run: RunState, typedName: string, href: string, content: Content): ShareView {
  const name = sanitizeRivalName(typedName);
  const trimmed = typedName.replace(/\s+/g, ' ').trim();
  const nameNote =
    trimmed === ''
      ? `With no name, you are shown as "${RIVAL_NAME_FALLBACK}".`
      : name === RIVAL_NAME_FALLBACK && trimmed !== RIVAL_NAME_FALLBACK
        ? `Nothing visible is left of that name, so you are shown as "${RIVAL_NAME_FALLBACK}".`
        : name !== trimmed
        ? `Names are plain text of at most ${MAX_RIVAL_NAME_LENGTH} characters, without hidden or control characters.`
        : null;
  const snaps = shareableSnapshots(run, name, content);
  const floors = groupByFloor(snaps, content);
  const carries =
    snaps.length === 0 ? '' : `${plural(snaps.length, 'deck')}: ${floors.map((f) => `floor ${f.floor}, ${rowsWords(f.rows)}`).join('; ')}.`;
  let url: string | null = null;
  let empty: string | null = null;
  if (snaps.length === 0) {
    const rows = content.rules.run.rivals.rows;
    const fought = run.history.some((f) => f.row >= rows.from && f.row <= rows.to);
    empty = fought
      ? `This run has no decks to share: the decks it recorded cannot be shared (a shared deck holds ${content.rules.run.rivals.deckSize.min} to ${content.rules.run.rivals.deckSize.max} cards).`
      : `This run ended before row ${rows.from} of floor 1, so it has no decks to share. A run records a deck to share at its first fight in each of rows ${rows.from} to ${rows.to} on every floor.`;
  } else {
    try {
      const payload = runLinkPayload(run, name, content);
      if (payload) url = shareUrl(href, payload);
    } catch (e) {
      empty = `A link could not be made for this run (${e instanceof RunError ? e.message : String(e)}).`;
    }
  }
  return { name, nameNote, count: url ? snaps.length : 0, floors: url ? floors : [], carries: url ? carries : '', url, empty: url ? null : empty };
}

// ---------------------------------------------------------------------------
// Opening a run link
// ---------------------------------------------------------------------------

export type ImportView =
  | {
      kind: 'offer';
      /** Who it is from (sanitised by the run module; render as text only). */
      from: string;
      /** False when the sharer gave no name (the run module's "A rival"): say so rather than "from A rival". */
      named: boolean;
      count: number;
      floors: FloorGroup[];
      /** "It carries 7 decks recorded by Kessa." */
      lead: string;
      /** What adding them would do now, or null when the collected rivals cannot be read. */
      preview: string | null;
      /** Whether storage lets the rivals be added at all. */
      canAdd: boolean;
      snapshots: RivalSnapshot[];
      /** Each deck, as the rival lists show it, in the link's order (floor, then row). */
      entries: CollectedEntry[];
    }
  | { kind: 'refused'; reason: string };

/**
 * The run link screen for a decoded link (decodeRunLink) and the rivals collected now (null when
 * the browser's storage cannot be read).
 */
export function importView(result: RunLinkResult, collected: readonly RivalSnapshot[] | null, content: Content): ImportView {
  if (!result.ok) return { kind: 'refused', reason: result.reason };
  const snaps = result.snapshots;
  const floors = groupByFloor(snaps, content);
  const chars = [...new Set(snaps.map((s) => s.characterId))].map((id) => getCharacter(id, content).name);
  const lead = `It carries ${plural(snaps.length, 'deck')} recorded by ${listWords(chars)}, from ${plural(floors.length, 'floor')} of a run.`;
  let preview: string | null = null;
  if (collected) {
    const dry = mergeCollectedRivals(collected, snaps, MAX_COLLECTED_RIVALS, content);
    const parts: string[] = [];
    if (dry.added === 0) parts.push(`You already have ${snaps.length === 1 ? 'this deck' : `all ${snaps.length} of these decks`}, so adding would change nothing.`);
    else if (dry.duplicates > 0) parts.push(`You already have ${dry.duplicates} of them; ${dry.added} would be new.`);
    if (dry.dropped > 0) {
      parts.push(`You can keep at most ${MAX_COLLECTED_RIVALS} rivals, so ${dry.dropped === 1 ? 'the oldest one' : `the ${dry.dropped} oldest`} would be dropped.`);
    }
    preview = parts.length ? parts.join(' ') : null;
  }
  const entries = snaps.map((s) => rivalEntry(s, content));
  return { kind: 'offer', from: result.name, named: result.name !== RIVAL_NAME_FALLBACK, count: snaps.length, floors, lead, preview, canAdd: collected !== null, snapshots: snaps, entries };
}

/** What adding a link's decks did, in a sentence. */
export function mergeMessage(m: MergeResult, from: string, cleaned: StoredDrops | null = null): string {
  const parts: string[] = [];
  if (m.added > 0) parts.push(`Added ${plural(m.added, 'rival')} from ${from}.`);
  if (m.duplicates > 0) parts.push(m.added > 0 ? `${m.duplicates} you already had.` : `You already had ${m.duplicates === 1 ? 'this deck' : `all ${m.duplicates} of these decks`}, so nothing was added.`);
  if (m.invalid > 0) parts.push(`${plural(m.invalid, 'deck')} could not be used.`);
  if (m.dropped > 0) parts.push(`The ${m.dropped === 1 ? 'oldest rival was' : `${m.dropped} oldest rivals were`} dropped to stay within ${MAX_COLLECTED_RIVALS}.`);
  if (parts.length === 0) parts.push('Nothing was added.');
  if (m.added > 0) parts.push('New runs meet them at Rival nodes on the same floor.');
  const old = cleaned ? dropsWords(cleaned, 'removed') : null;
  if (old) parts.push(old);
  return parts.join(' ');
}

/**
 * Stored entries a read left out, in sentences: not valid in this version of the game, repeats of
 * another, past the cap (the oldest). `now`: "ignored" (as the list is read) or "removed" (a write
 * has just stored the list without them). Null when there were none.
 */
export function dropsWords(d: StoredDrops, now: 'ignored' | 'removed'): string | null {
  if (d.unreadable) {
    return now === 'ignored'
      ? 'The stored list of rivals could not be read, so it is ignored. Adding rivals replaces it.'
      : 'The stored list of rivals could not be read, so it was replaced.';
  }
  const verb = (n: number): string => (now === 'ignored' ? `${n === 1 ? 'is' : 'are'} ignored` : `${n === 1 ? 'was' : 'were'} removed`);
  const parts: string[] = [];
  if (d.invalid > 0) parts.push(`${plural(d.invalid, 'stored rival')} ${d.invalid === 1 ? 'is' : 'are'} not valid in this version of the game and ${verb(d.invalid)}.`);
  if (d.duplicates > 0) parts.push(`${plural(d.duplicates, 'stored rival')} ${d.duplicates === 1 ? 'repeats' : 'repeat'} another one and ${verb(d.duplicates)}.`);
  if (d.overCap > 0) {
    parts.push(
      `Only the newest ${MAX_COLLECTED_RIVALS} rivals are kept, so ${d.overCap === 1 ? 'the oldest one' : `the ${d.overCap} oldest`} ${now === 'ignored' ? (d.overCap === 1 ? 'is' : 'are') + ' ignored' : (d.overCap === 1 ? 'was' : 'were') + ' removed'}.`,
    );
  }
  return parts.length ? parts.join(' ') : null;
}

// ---------------------------------------------------------------------------
// Collected rivals
// ---------------------------------------------------------------------------

export interface CollectedEntry {
  /** rivalKey: how the entry is removed. */
  key: string;
  name: string;
  /** "Orrin, the Warden". */
  character: string;
  /** "Floor 2, row 5". */
  where: string;
  /** "14 cards, 2 upgraded". */
  deckLine: string;
  /** Starting bonus and reload, when they differ from a fresh run's, else null. */
  extras: string | null;
  /** Always both: "No starting bonus · reload 3.0s (the usual)" / "Starts with 1 Might · reload 2.5s (usually 3.0s)". */
  extrasFull: string;
  deck: DeckEntry[];
}

/** One recorded deck as the rival lists show it (collected rivals, a run link's decks). */
export function rivalEntry(s: RivalSnapshot, content: Content): CollectedEntry {
  const ch = getCharacter(s.characterId, content);
  const b = bonusWords(s.bonus);
  const usual = content.rules.reloadMs;
  const reload = formatSeconds(reloadMsOf({ reloadMs: s.reloadMs }, content));
  return {
    key: rivalKey(s),
    name: s.name,
    character: `${ch.name}, ${ch.title}`,
    where: `Floor ${s.floor}, row ${s.row}`,
    deckLine: deckMakeup(s.deck),
    extras: snapshotExtras(s, content),
    extrasFull: `${b ? `Starts with ${b}` : 'No starting bonus'} · reload ${reload} ${s.reloadMs === usual ? '(the usual)' : `(usually ${formatSeconds(usual)})`}`,
    deck: [...s.deck],
  };
}

export interface CollectedView {
  count: number;
  /** "12 rivals collected" / "No rivals collected". */
  headline: string;
  floors: FloorGroup[];
  /** Newest first. */
  entries: CollectedEntry[];
  /** A note about stored entries that were ignored, or null. */
  ignored: string | null;
}

/** Starting bonus and a non-default reload, in words ("Starts with 2 Might · reload 2.5s"), or null. */
export function snapshotExtras(s: Pick<RivalSnapshot, 'bonus' | 'reloadMs'>, content: Content): string | null {
  const parts: string[] = [];
  const b = bonusWords(s.bonus);
  if (b) parts.push(`Starts with ${b}`);
  if (s.reloadMs !== content.rules.reloadMs) parts.push(`reload ${formatSeconds(reloadMsOf({ reloadMs: s.reloadMs }, content))}`);
  return parts.length ? parts.join(' · ') : null;
}

const NO_DROPS: StoredDrops = { invalid: 0, duplicates: 0, overCap: 0, unreadable: false };

/** The collected rivals screen and the title's count. `drops`: stored entries the read left out. */
export function collectedView(rivals: readonly RivalSnapshot[], content: Content, drops: StoredDrops = NO_DROPS): CollectedView {
  const entries = [...rivals].reverse().map((s) => rivalEntry(s, content));
  const ignored = dropsWords(drops, 'ignored');
  return {
    count: rivals.length,
    headline: rivals.length === 0 ? 'No rivals collected' : `${plural(rivals.length, 'rival')} collected`,
    floors: groupByFloor(rivals, content),
    entries,
    ignored,
  };
}

// ---------------------------------------------------------------------------
// The map and the fight
// ---------------------------------------------------------------------------

/**
 * How many Rival nodes this floor has. Only the number: DESIGN.md 6.1 keeps which Rival nodes hold
 * a stand-in elite (and whether any do) hidden until the fight starts. Null when the floor has none.
 */
export function rivalNodesNote(counts: { nodes: number }): string | null {
  const { nodes } = counts;
  if (nodes === 0) return null;
  return nodes === 1 ? 'This floor has 1 Rival node.' : `This floor has ${nodes} Rival nodes.`;
}

/**
 * What a Rival node is, for the map strip and the step before its fight. The same words for every
 * Rival node, whether it holds a recorded deck or a stand-in elite (DESIGN.md 6.1: the map and the
 * pre-fight step do not say which).
 */
export const RIVAL_NODE_DESCRIPTION =
  "Another player's deck, recorded at this depth of their run, with their bonuses and reload; where no such deck is available, one of this floor's elites instead. You find out who when the fight starts. The reward is an elite's either way.";

/** How the combat screen labels the other side: "Enemy", or "Rival · Orrin, the Warden". */
export function opponentRole(o: Pick<FightOpponent, 'rival'>): string {
  return o.rival ? `Rival · ${o.rival.characterName}, ${o.rival.characterTitle}` : 'Enemy';
}

export interface RivalFightView {
  name: string;
  /** "Orrin, the Warden". */
  character: string;
  /** "Recorded on floor 2, row 5 of their run." */
  recorded: string;
  /** Where the deck came from, in a sentence. */
  source: string;
  /** Starting bonus and reload, or null. */
  extras: string | null;
  /** "14 cards, 2 upgraded, 1 with a changed duration". */
  deckLine: string;
}

/** A rival once fought (currentRival / rivalOfFight). */
export function rivalFightView(r: RivalView, content: Content): RivalFightView {
  return {
    name: r.name,
    character: `${r.characterName}, ${r.characterTitle}`,
    recorded: `Their deck was recorded on floor ${r.recordedFloor}, row ${r.recordedRow} of their run.`,
    source:
      r.source === 'collected'
        ? 'One of the rivals you collected from a run link.'
        : "One of the game's bundled rivals.",
    extras: snapshotExtras(r, content),
    deckLine: deckMakeup(r.deck),
  };
}
