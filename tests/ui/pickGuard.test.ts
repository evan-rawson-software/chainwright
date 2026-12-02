// The draft ignores picks briefly after a new offer appears (no double-click double picks).
import { describe, expect, it } from 'vitest';
import { createPickGuard, PICK_GUARD_MS } from '../../src/ui/pickGuard';

describe('pick guard', () => {
  it('accepts the first pick, then ignores picks for a short moment after new choices appear', () => {
    let now = 1000;
    const g = createPickGuard(() => now);
    expect(PICK_GUARD_MS).toBe(300);
    expect(g.ready()).toBe(true); // the first offer is never blocked
    g.arm(); // a pick was taken; the next offer appears
    now += 120; // second click of a double-click
    expect(g.ready()).toBe(false);
    now += 179;
    expect(g.ready()).toBe(false);
    now += 1;
    expect(g.ready()).toBe(true); // an ordinary, deliberate pick
    g.arm();
    now += 600;
    expect(g.ready()).toBe(true);
  });
});
