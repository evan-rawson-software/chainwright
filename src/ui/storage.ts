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
  | { kind: 'ok'; state: RunState }
  /** The save could not be read (it has been removed when possible). */
  | { kind: 'corrupt'; error: string }
  /** Storage is not available at all. */
  | { kind: 'unavailable'; error: string };

export interface RunStore {
  load(): LoadResult;
  /** Whether the save worked. */
  save(state: RunState): boolean;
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

  return {
    load() {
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
      if (loaded.ok) return { kind: 'ok', state: loaded.state };
      remove(s);
      return { kind: 'corrupt', error: loaded.error };
    },
    save(state) {
      const s = storage();
      if (!s) return false;
      try {
        s.setItem(key, serializeRun(state));
        return true;
      } catch {
        return false;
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
