// Several tabs, one save: a tab never writes over a save that moved on since it last read or wrote it.
import { describe, expect, it } from 'vitest';
import { applyAction, createRun } from '../../src/run';
import { defaultContent } from '../../src/sim';
import { createRunStore, type KeyValueStore } from '../../src/ui/storage';
import { beforeWrite, confirmStillApplies, onStorageChange, seenAfterSave, type Seen } from '../../src/ui/sync';
import { advanceTo } from '../run/helpers';

describe('beforeWrite / onStorageChange', () => {
  it('writes (and ignores events) only while the stored save is the one this tab saw', () => {
    for (const seen of [null, 'A']) {
      expect(beforeWrite(seen, { ok: true, text: seen })).toBe('write');
      expect(onStorageChange(seen, { ok: true, text: seen })).toBe('ignore');
    }
    // Moved on, abandoned, or started where this tab had none.
    for (const [seen, now] of [['A', 'B'], ['A', null], [null, 'B']] as const) {
      expect(beforeWrite(seen, { ok: true, text: now })).toBe('resync');
      expect(onStorageChange(seen, { ok: true, text: now })).toBe('resync');
    }
  });

  it('with storage unreadable there is nothing to compare: play goes on in memory', () => {
    expect(beforeWrite('A', { ok: false })).toBe('write');
    expect(onStorageChange('A', { ok: false })).toBe('ignore');
  });

  it('seenAfterSave: the written text, none after a failed write that removed the old save, else unchanged', () => {
    expect(seenAfterSave('A', { ok: true, text: 'B' })).toBe('B');
    expect(seenAfterSave('A', { ok: false, removed: true })).toBeNull();
    expect(seenAfterSave('A', { ok: false, removed: false })).toBe('A');
  });
});

/** Two tabs over one storage, each following the app's rule with the real store. */
describe('two tabs over one save (the review’s reproduction)', () => {
  const data = new Map<string, string>();
  const shared: KeyValueStore = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
  const tab = () => {
    const store = createRunStore(() => shared, defaultContent);
    const loaded = store.load();
    let seen: Seen = loaded.kind === 'ok' ? loaded.text : null;
    let run = loaded.kind === 'ok' ? loaded.state : null;
    return {
      get run() {
        return run;
      },
      write(next: ReturnType<typeof createRun> | null): boolean {
        if (beforeWrite(seen, store.read()) === 'resync') {
          const l = store.load({ keepUnreadable: true });
          run = l.kind === 'ok' ? l.state : null;
          seen = l.kind === 'ok' ? l.text : null;
          return false;
        }
        run = next;
        if (next) seen = seenAfterSave(seen, store.save(next));
        else if (store.clear()) seen = null;
        return true;
      },
    };
  };

  it('a stale tab cannot re-roll a started fight, delete progress made elsewhere, or start over an abandoned run', () => {
    data.clear();
    const a = tab();
    a.write(advanceTo(createRun(5, 'kessa'), 'encounter'));
    const b = tab();
    const started = applyAction(b.run!, { type: 'startFight' });
    expect(b.write(started)).toBe(true);
    const saved = data.get('chainwright.run');
    // Tab A, still before the fight, reorders and starts: refused, and A now holds B's run.
    const reordered = applyAction(a.run!, { type: 'reorderDeck', deck: [...a.run!.deck].reverse() });
    expect(a.write(reordered)).toBe(false);
    expect(data.get('chainwright.run')).toBe(saved);
    expect(a.run).toEqual(started);
    // A is in sync again and may play on.
    expect(a.write(applyAction(a.run!, { type: 'finishFight' }))).toBe(true);
    // B is stale now: its abandon (or new run) is refused instead of deleting A's progress.
    expect(b.write(null)).toBe(false);
    expect(b.run).toEqual(a.run);
    expect(b.write(null)).toBe(true);
    expect(data.has('chainwright.run')).toBe(false);
    expect(a.write(createRun(6, 'orrin'))).toBe(false);
    expect(a.run).toBeNull();
  });
});

describe('confirmStillApplies', () => {
  it('a confirmed dialog acts only on the run it was opened for', () => {
    const atRest = advanceTo(createRun(31337, 'kessa'), 'rest', defaultContent, {
      path: (_s, o) => o.find((n) => n.type === 'rest') ?? o[0]!,
    });
    const moved = applyAction(atRest, { type: 'restHeal' });
    expect(confirmStillApplies(true, atRest, atRest)).toBe(true);
    expect(confirmStillApplies(false, atRest, atRest)).toBe(false);
    // Reloaded from another tab (a different state, even if deeply equal) or changed here.
    expect(confirmStillApplies(true, atRest, structuredClone(atRest))).toBe(false);
    expect(confirmStillApplies(true, atRest, moved)).toBe(false);
    expect(confirmStillApplies(true, atRest, null)).toBe(false);
    expect(confirmStillApplies<typeof atRest | null>(true, null, null)).toBe(true);
  });
});
