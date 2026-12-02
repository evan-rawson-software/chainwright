// Keeping several tabs of the game honest about one save. Each tab remembers the save text it last
// read or wrote ("seen"). Before it writes, and whenever storage changes elsewhere, it compares that
// with what is stored now: if the save has moved on (another tab played, abandoned, finished or
// replaced the run), the tab must not write over it; it reloads the stored run instead. Pure.

import type { SaveResult, StoredText } from './storage';

/** The save text this tab last read or wrote; null when it knows of none stored. */
export type Seen = string | null;

/**
 * Before a write (an action, a new run, an abandon): 'write' when the stored save is the one this
 * tab last saw, 'resync' when it moved on. When storage cannot be read there is nothing to compare
 * (the game is only in memory), so the write goes ahead.
 */
export function beforeWrite(seen: Seen, now: StoredText): 'write' | 'resync' {
  if (!now.ok) return 'write';
  return now.text === seen ? 'write' : 'resync';
}

/** On a storage event or a page restored from the back-forward cache: whether to reload. */
export function onStorageChange(seen: Seen, now: StoredText): 'ignore' | 'resync' {
  if (!now.ok) return 'ignore';
  return now.text === seen ? 'ignore' : 'resync';
}

/**
 * What this tab has seen after a write. A failed write that removed the older save leaves none; one
 * that could not remove it leaves what was there (which beforeWrite just matched with `seen`).
 */
export function seenAfterSave(seen: Seen, result: SaveResult): Seen {
  if (result.ok) return result.text;
  return result.removed ? null : seen;
}

/**
 * Whether a confirmed dialog may act: only if the run shown now is the one it was opened for (the
 * same state object; any action or reload from another tab replaces it).
 */
export function confirmStillApplies<T>(confirmed: boolean, openedFor: T, now: T): boolean {
  return confirmed && openedFor === now;
}
