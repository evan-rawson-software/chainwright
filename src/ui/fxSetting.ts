// The combat screen's "Effects" setting (full / reduced / off). It defaults from the system's
// reduced-motion preference and is remembered in its own storage key, apart from the run's save.
// Every storage access is wrapped: storage can be missing, blocked or full.

import type { FxMode } from './combatFx';
import { browserStorage, type KeyValueStore } from './storage';

export const FX_KEY = 'chainwright.effects';
export const FX_MODES: readonly FxMode[] = ['full', 'reduced', 'off'];

const isMode = (x: unknown): x is FxMode => typeof x === 'string' && (FX_MODES as readonly string[]).includes(x);

/** The remembered setting, else 'reduced' when the system asks for reduced motion, else 'full'. */
export function loadFxMode(prefersReduced: boolean, getStorage: () => KeyValueStore | null = browserStorage): FxMode {
  try {
    const saved = getStorage()?.getItem(FX_KEY);
    if (isMode(saved)) return saved;
  } catch {
    // fall through to the default
  }
  return prefersReduced ? 'reduced' : 'full';
}

/** Remember the setting. False when it could not be stored (it still applies to this screen). */
export function saveFxMode(mode: FxMode, getStorage: () => KeyValueStore | null = browserStorage): boolean {
  try {
    const s = getStorage();
    if (!s) return false;
    s.setItem(FX_KEY, mode);
    return true;
  } catch {
    return false;
  }
}
