// Saving the run in the browser. Every storage access is wrapped: storage can be missing, blocked
// (private modes, sandboxed frames), full, or hold something this version cannot read. None of that
// may crash the game; the caller gets a result and shows a brief notice instead.

import { deserializeRun, serializeRun, type RunState } from '../run';
import type { Content } from '../sim';

/** The part of the Web Storage API the store uses (localStorage, or a fake in tests). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const RUN_STORAGE_KEY = 'chainwright.run';

export type LoadResult =
  | { kind: 'none' }
  | { kind: 'ok'; state: RunState; text: string }
  /** The save could not be read (removed when possible; `text` is what is still stored). */
  | { kind: 'corrupt'; error: string; text: string | null }
  /** Storage is not available at all. */
  | { kind: 'unavailable'; error: string };

/** The save text stored now (null: none), or ok: false when storage cannot be read. */
export type StoredText = { ok: true; text: string | null } | { ok: false };

export type SaveResult =
  | { ok: true; text: string }
  /**
   * The write failed (storage full, blocked or missing). `removed`: the older save was deleted (or
   * there was none), so a reload cannot go back to it.
   */
  | { ok: false; removed: boolean };

export interface RunStore {
  /** Read and check the save. A save that cannot be read is removed unless `keepUnreadable`. */
  load(opts?: { keepUnreadable?: boolean }): LoadResult;
  /** The raw save text stored now, to compare with what this tab last saw. */
  read(): StoredText;
  /** Write the run. On failure, removes the older save so it cannot come back on a reload. */
  save(state: RunState): SaveResult;
  /** Delete the save. Whether that worked (true when there was nothing to delete). */
  clear(): boolean;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * A run store over a key-value storage. `getStorage` is called on every access (and may throw or
 * return null when storage is unavailable).
 */
export function createRunStore(
  getStorage: () => KeyValueStore | null | undefined,
  content: Content,
  key: string = RUN_STORAGE_KEY,
): RunStore {
  const storage = (): KeyValueStore | null => {
    try {
      return getStorage() ?? null;
    } catch {
      return null;
    }
  };
  const remove = (s: KeyValueStore): boolean => {
    try {
      s.removeItem(key);
      return true;
    } catch {
      return false;
    }
  };

  const read = (s: KeyValueStore): StoredText => {
    try {
      return { ok: true, text: s.getItem(key) };
    } catch {
      return { ok: false };
    }
  };

  return {
    load(opts = {}) {
      const s = storage();
      if (!s) return { kind: 'unavailable', error: 'This browser is not letting the game save.' };
      let text: string | null;
      try {
        text = s.getItem(key);
      } catch (e) {
        return { kind: 'unavailable', error: `This browser is not letting the game read its save (${message(e)}).` };
      }
      if (text === null) return { kind: 'none' };
      let loaded: ReturnType<typeof deserializeRun>;
      try {
        loaded = deserializeRun(text, content);
      } catch (e) {
        // deserializeRun never throws; stay safe if that ever changes.
        loaded = { ok: false, error: `Saved run is corrupt (${message(e)}).` };
      }
      if (loaded.ok) return { kind: 'ok', state: loaded.state, text };
      const removed = !opts.keepUnreadable && remove(s);
      return { kind: 'corrupt', error: loaded.error, text: removed ? null : text };
    },
    read() {
      const s = storage();
      return s ? read(s) : { ok: false };
    },
    save(state) {
      const s = storage();
      if (!s) return { ok: false, removed: true };
      const text = serializeRun(state);
      try {
        s.setItem(key, text);
        return { ok: true, text };
      } catch {
        // Leaving the older save would let a reload go back to it (e.g. to before a fight started).
        return { ok: false, removed: remove(s) };
      }
    },
    clear() {
      const s = storage();
      return s ? remove(s) : true;
    },
  };
}

/** The page's localStorage, or null when it cannot be reached. */
export function browserStorage(): KeyValueStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
