// The rivals collected in this browser from run links (DESIGN.md 6.1), and the display name last
// used for sharing. Stored under their own keys, separate from the saved run and the effects
// setting. Every access is wrapped (storage can be missing, blocked or full), and the stored list is
// checked with the run module on every read: nothing stored is trusted.
//
// Several tabs may add rivals at once. No tab keeps its own copy: every change reads the list
// stored now, changes that, and writes it straight back (one synchronous step), so two tabs adding
// different rivals keep both additions, and a removal names its rival by rivalKey rather than by a
// position that another tab may have moved. These keys are never compared by the run's stale-tab
// guard (sync.ts), which only looks at the run's own key.

import { MAX_COLLECTED_RIVALS, mergeCollectedRivals, rivalKey, validateRivalList, type MergeResult, type RivalSnapshot } from '../run';
import type { Content } from '../sim';
import type { KeyValueStore } from './storage';

export const RIVALS_STORAGE_KEY = 'chainwright.rivals';
export const SHARE_NAME_STORAGE_KEY = 'chainwright.shareName';

export type RivalsLoad =
  /**
   * `dropped`: stored entries that are not legal now (ignored, never used). `duplicates`: legal
   * entries repeating an earlier one. `overCap`: legal entries past the cap (the oldest; only the
   * newest MAX_COLLECTED_RIVALS are used). `unreadable`: the stored text is not a list at all.
   */
  | { ok: true; rivals: RivalSnapshot[]; dropped: number; duplicates: number; overCap: number; unreadable: boolean }
  | { ok: false; error: string };

/** Stored entries a read leaves out (never used): see RivalsLoad. A write stores the list without them. */
export interface StoredDrops {
  invalid: number;
  duplicates: number;
  overCap: number;
  unreadable: boolean;
}

/** A write's result; `cleaned`: what the list read before the change held that the written list no longer does. */
export type RivalsWrite<T> = { ok: true; value: T; cleaned: StoredDrops } | { ok: false; error: string };

export interface RivalStore {
  /** The collected rivals stored now, checked (illegal entries dropped). */
  load(): RivalsLoad;
  /** Merge decoded snapshots into the stored list (mergeCollectedRivals) and write it. */
  add(snapshots: readonly RivalSnapshot[]): RivalsWrite<MergeResult>;
  /** Remove the rival with this rivalKey from the stored list; the value is whether it was there. */
  remove(key: string): RivalsWrite<boolean>;
  /** Remove every collected rival. */
  clear(): RivalsWrite<null>;
  /** The display name last used for sharing ("" when none). */
  loadName(): string;
  /** Remember the display name (best effort; false when it could not be stored). */
  saveName(name: string): boolean;
  /** The storage key of the list, to recognise its storage events. */
  readonly key: string;
}

const BLOCKED = 'This browser is not letting the game store collected rivals.';
const FULL = "This browser's storage for the game is full or blocked, so the rivals could not be stored.";

/**
 * A rival store over a key-value storage. `getStorage` is called on every access (and may throw or
 * return null when storage is unavailable).
 */
export function createRivalStore(
  getStorage: () => KeyValueStore | null | undefined,
  content: Content,
  key: string = RIVALS_STORAGE_KEY,
  nameKey: string = SHARE_NAME_STORAGE_KEY,
  cap: number = MAX_COLLECTED_RIVALS,
): RivalStore {
  const storage = (): KeyValueStore | null => {
    try {
      return getStorage() ?? null;
    } catch {
      return null;
    }
  };

  /** The stored list's text: null when none, undefined when storage cannot be read. */
  const readText = (s: KeyValueStore): string | null | undefined => {
    try {
      return s.getItem(key);
    } catch {
      return undefined;
    }
  };

  const parse = (text: string | null): { list: unknown[]; unreadable: boolean } => {
    if (text === null) return { list: [], unreadable: false };
    try {
      const v: unknown = JSON.parse(text);
      return Array.isArray(v) ? { list: v, unreadable: false } : { list: [], unreadable: true };
    } catch {
      return { list: [], unreadable: true };
    }
  };

  const load = (): RivalsLoad => {
    const s = storage();
    if (!s) return { ok: false, error: BLOCKED };
    const text = readText(s);
    if (text === undefined) return { ok: false, error: BLOCKED };
    const { list, unreadable } = parse(text);
    const checked = validateRivalList(list, content, cap);
    return { ok: true, rivals: checked.rivals, dropped: checked.invalid, duplicates: checked.duplicates, overCap: checked.overCap, unreadable };
  };

  /** Read the stored list, change it, write it back: one synchronous step. */
  const update = <T>(change: (now: RivalSnapshot[]) => { next: RivalSnapshot[] | null; value: T }): RivalsWrite<T> => {
    const now = load();
    const s = storage();
    if (!now.ok || !s) return { ok: false, error: now.ok ? BLOCKED : now.error };
    const { next, value } = change(now.rivals);
    const cleaned: StoredDrops = { invalid: now.dropped, duplicates: now.duplicates, overCap: now.overCap, unreadable: now.unreadable };
    try {
      if (next === null || next.length === 0) s.removeItem(key);
      else s.setItem(key, JSON.stringify(next));
      return { ok: true, value, cleaned };
    } catch {
      return { ok: false, error: FULL };
    }
  };

  return {
    key,
    load,
    add(snapshots) {
      return update((now) => {
        const merged = mergeCollectedRivals(now, snapshots, cap, content);
        return { next: merged.rivals, value: merged };
      });
    },
    remove(k) {
      return update((now) => {
        const next = now.filter((r) => rivalKey(r) !== k);
        return { next, value: next.length !== now.length };
      });
    },
    clear() {
      return update(() => ({ next: null, value: null }));
    },
    loadName() {
      const s = storage();
      if (!s) return '';
      try {
        const v = s.getItem(nameKey);
        return typeof v === 'string' ? v.slice(0, 200) : '';
      } catch {
        return '';
      }
    },
    saveName(name) {
      const s = storage();
      if (!s) return false;
      try {
        // What is remembered is what was typed (so it can be edited), but never more than a name's worth.
        if (name.trim() === '') s.removeItem(nameKey);
        else s.setItem(nameKey, name.slice(0, 200));
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** The entries a read left out, from a successful load. */
export function dropsOf(load: Extract<RivalsLoad, { ok: true }>): StoredDrops {
  return { invalid: load.dropped, duplicates: load.duplicates, overCap: load.overCap, unreadable: load.unreadable };
}
