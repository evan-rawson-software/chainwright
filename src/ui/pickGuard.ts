// Ignore input for a short moment after new choices appear, so the second click of a
// double-click (or a key repeat) cannot land on a choice the player has not seen yet.

/** How long new choices ignore picks. Short enough not to feel laggy. */
export const PICK_GUARD_MS = 300;

export interface PickGuard {
  /** Call when new choices appear. */
  arm(): void;
  /** Whether a pick now should be accepted. */
  ready(): boolean;
}

export function createPickGuard(now: () => number, ms: number = PICK_GUARD_MS): PickGuard {
  let shownAt = -Infinity;
  return {
    arm: () => {
      shownAt = now();
    },
    ready: () => now() - shownAt >= ms,
  };
}
