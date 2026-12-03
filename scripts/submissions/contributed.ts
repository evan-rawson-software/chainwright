// The contributed rivals file (content/rivals-contributed.json): merging accepted submissions into
// it, deterministically. Pure. `npm run rivals:generate` never reads or writes this file, and nothing
// here touches content/rivals.json.
//
// Rules (also in docs/SUBMISSIONS.md and src/run/README.md):
// - The file lists { issue, rival } entries, oldest first. New decks are appended in issue-number
//   order, then in each issue's floor and row order.
// - A deck identical (rivalKey: everything but the name) to one already contributed, to one in the
//   generated pool, or to one earlier in the same merge is not added.
// - At most BUNDLED_PER_SLOT entries per character, floor and row: past that the oldest go (the
//   newest are kept), so the file never grows without bound.
// - Every snapshot is validated again here, whatever was checked before; entries of the current
//   file that a content change made illegal are removed (and reported), not a reason to stop.

import {
  BUNDLED_PER_SLOT,
  generatedRivals,
  rivalKey,
  readContributedPool,
  rivalSlotKey,
  validateRivalSnapshot,
  type ContributedRival,
  type DroppedContribution,
  type RivalSnapshot,
} from '../../src/run';
import { defaultContent, type Content } from '../../src/sim';

/** One accepted submission: its issue number and its validated decks. */
export interface AcceptedSubmission {
  issue: number;
  snapshots: readonly RivalSnapshot[];
}

export type DuplicateOf = 'generated pool' | 'contributed pool' | 'this merge';

export interface ContributedMerge {
  /** The new file text (formatContributed). */
  text: string;
  /** The new entries, oldest first. */
  entries: ContributedRival[];
  /** Entries added by this merge (and still in the file). */
  added: ContributedRival[];
  /** Incoming decks not added because an identical deck is already there. */
  duplicates: { issue: number; rival: RivalSnapshot; of: DuplicateOf }[];
  /** Incoming decks refused by validation (should not happen: submissions are checked first). */
  invalid: { issue: number; reason: string }[];
  /** Incoming decks not kept because their slot already holds BUNDLED_PER_SLOT newer ones. */
  displaced: ContributedRival[];
  /** Entries already in the file removed to make room for newer ones (BUNDLED_PER_SLOT per slot). */
  madeRoom: ContributedRival[];
  /** Entries already in the file that are no longer legal (e.g. after a content change), removed. */
  removedIllegal: DroppedContribution[];
}

const DEFAULT_ABOUT =
  "Rival decks contributed by players through GitHub issues (DESIGN.md 6.1, docs/SUBMISSIONS.md), oldest first. Each entry is the issue number and one recorded deck, validated like content/rivals.json. Written by the 'Collect rival submissions' workflow and merged only by the project owner; `npm run rivals:generate` never touches it. To remove a deck, delete its entry.";

/** The file's text: one entry per line, keys in a fixed order, a final newline. */
export function formatContributed(entries: readonly ContributedRival[], about: string = DEFAULT_ABOUT): string {
  const line = (e: ContributedRival): string => {
    const r = e.rival;
    const rival = { characterId: r.characterId, floor: r.floor, row: r.row, deck: r.deck, bonus: r.bonus, reloadMs: r.reloadMs, name: r.name };
    return `    ${JSON.stringify({ issue: e.issue, rival })}`;
  };
  const list = entries.length ? `[\n${entries.map(line).join(',\n')}\n  ]` : '[]';
  return `{\n  "about": ${JSON.stringify(about)},\n  "rivals": ${list}\n}\n`;
}

/**
 * Merge accepted submissions into the contributed file's current text. Entries of the current file
 * that are no longer legal are removed and listed in `removedIllegal` (readContributedPool). Throws
 * only when the file is not JSON of the right shape, or an issue number is not a positive whole number.
 */
export function mergeContributions(
  currentText: string,
  accepted: readonly AcceptedSubmission[],
  generated: readonly RivalSnapshot[] = generatedRivals,
  content: Content = defaultContent,
): ContributedMerge {
  let raw: unknown;
  try {
    raw = JSON.parse(currentText);
  } catch {
    throw new Error('content/rivals-contributed.json is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { rivals?: unknown }).rivals)) {
    throw new Error('content/rivals-contributed.json is not an object { about?, rivals: [...] }');
  }
  // Tolerant: entries that are no longer legal are removed and reported, not a reason to stop.
  const current = readContributedPool(raw, content);
  const about = typeof (raw as { about?: unknown }).about === 'string' ? (raw as { about: string }).about : DEFAULT_ABOUT;

  for (const a of accepted) if (!Number.isSafeInteger(a.issue) || a.issue < 1) throw new Error('an issue number is not a positive whole number');
  const order = [...accepted].sort((x, y) => x.issue - y.issue);

  const generatedKeys = new Set(generated.map(rivalKey));
  const contributedKeys = new Set(current.entries.map((e) => rivalKey(e.rival)));
  const mergeKeys = new Set<string>();
  const existing = new Set<ContributedRival>(current.entries);
  const entries: ContributedRival[] = [...current.entries];
  const added: ContributedRival[] = [];
  const duplicates: ContributedMerge['duplicates'] = [];
  const invalid: ContributedMerge['invalid'] = [];
  const seenIssues = new Set<number>();
  for (const a of order) {
    if (seenIssues.has(a.issue)) continue;
    seenIssues.add(a.issue);
    const decks = [...a.snapshots].sort((x, y) => x.floor - y.floor || x.row - y.row);
    for (const s of decks) {
      const r = validateRivalSnapshot(s, content);
      if (!r.ok) {
        invalid.push({ issue: a.issue, reason: r.errors[0]! });
        continue;
      }
      const key = rivalKey(r.value);
      const of: DuplicateOf | null = contributedKeys.has(key) ? 'contributed pool' : generatedKeys.has(key) ? 'generated pool' : mergeKeys.has(key) ? 'this merge' : null;
      if (of) {
        duplicates.push({ issue: a.issue, rival: r.value, of });
        continue;
      }
      mergeKeys.add(key);
      const e = { issue: a.issue, rival: r.value };
      entries.push(e);
      added.push(e);
    }
  }

  // The per-slot cap: walk from the newest, keep BUNDLED_PER_SLOT per slot.
  const count = new Map<string, number>();
  const keep = new Set<ContributedRival>();
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!;
    const slot = rivalSlotKey(e.rival);
    const n = count.get(slot) ?? 0;
    if (n < BUNDLED_PER_SLOT) keep.add(e);
    count.set(slot, n + 1);
  }
  const kept = entries.filter((e) => keep.has(e));
  return {
    text: formatContributed(kept, about),
    entries: kept,
    added: added.filter((e) => keep.has(e)),
    duplicates,
    invalid,
    displaced: entries.filter((e) => !keep.has(e) && !existing.has(e)),
    madeRoom: entries.filter((e) => !keep.has(e) && existing.has(e)),
    removedIllegal: current.dropped,
  };
}
