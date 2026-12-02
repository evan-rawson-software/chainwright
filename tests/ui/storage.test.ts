// The browser save: every storage failure falls back cleanly instead of throwing.
import { describe, expect, it } from 'vitest';
import { applyAction, createRun, serializeRun } from '../../src/run';
import { defaultContent } from '../../src/sim';
import { createRunStore, RUN_STORAGE_KEY, type KeyValueStore } from '../../src/ui/storage';
import { advanceTo, WEAK } from '../run/helpers';

class MemoryStore implements KeyValueStore {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.has(k) ? this.data.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

const throwing = (what: 'get' | 'set' | 'remove' | 'all'): KeyValueStore => {
  const m = new MemoryStore();
  const boom = () => {
    throw new Error('SecurityError: denied');
  };
  return {
    getItem: what === 'get' || what === 'all' ? boom : (k) => m.getItem(k),
    setItem: what === 'set' || what === 'all' ? boom : (k, v) => m.setItem(k, v),
    removeItem: what === 'remove' || what === 'all' ? boom : (k) => m.removeItem(k),
  };
};

const run = advanceTo(createRun(42, 'orrin'), 'map');

describe('createRunStore', () => {
  it('saves and loads a run exactly', () => {
    const mem = new MemoryStore();
    const store = createRunStore(() => mem, defaultContent);
    expect(store.load()).toEqual({ kind: 'none' });
    expect(store.save(run)).toBe(true);
    expect(mem.getItem(RUN_STORAGE_KEY)).toBe(serializeRun(run));
    const loaded = store.load();
    expect(loaded.kind).toBe('ok');
    if (loaded.kind === 'ok') expect(loaded.state).toEqual(run);
    expect(store.clear()).toBe(true);
    expect(store.load()).toEqual({ kind: 'none' });
  });

  it('uses its own key', () => {
    const mem = new MemoryStore();
    createRunStore(() => mem, defaultContent, 'other').save(run);
    expect([...mem.data.keys()]).toEqual(['other']);
    expect(createRunStore(() => mem, defaultContent).load()).toEqual({ kind: 'none' });
  });

  it.each([
    ['not JSON', '{oops'],
    ['another format', JSON.stringify({ format: 'something', version: 1, run: {} })],
    ['a newer version', serializeRun(run).replace('"version":1', '"version":2')],
    ['an edited state', serializeRun({ ...run, health: 59 }).replace('"health":59', '"health":61')],
  ])('reports %s as corrupt and removes it', (_, text) => {
    const mem = new MemoryStore();
    mem.setItem(RUN_STORAGE_KEY, text);
    const loaded = createRunStore(() => mem, defaultContent).load();
    expect(loaded.kind).toBe('corrupt');
    if (loaded.kind === 'corrupt') expect(loaded.error.length).toBeGreaterThan(0);
    expect(mem.getItem(RUN_STORAGE_KEY)).toBeNull();
  });

  it('rejects a save made with other content', () => {
    const weakRun = applyAction(advanceTo(createRun(42, 'orrin', WEAK), 'encounter', WEAK), { type: 'startFight' }, WEAK);
    const mem = new MemoryStore();
    createRunStore(() => mem, WEAK).save(weakRun);
    expect(createRunStore(() => mem, WEAK).load().kind).toBe('ok');
    expect(createRunStore(() => mem, defaultContent).load().kind).toBe('corrupt');
  });

  it('treats missing or throwing storage as unavailable, never throwing', () => {
    for (const get of [() => null, () => undefined, () => { throw new Error('no storage'); }]) {
      const store = createRunStore(get, defaultContent);
      expect(store.load().kind).toBe('unavailable');
      expect(store.save(run)).toBe(false);
      expect(store.clear()).toBe(true);
    }
    const all = createRunStore(() => throwing('all'), defaultContent);
    expect(all.load().kind).toBe('unavailable');
    expect(all.save(run)).toBe(false);
    expect(all.clear()).toBe(false);
  });

  it('survives a failing write (e.g. storage full) and a failing delete', () => {
    expect(createRunStore(() => throwing('set'), defaultContent).save(run)).toBe(false);
    const s = throwing('remove');
    s.setItem(RUN_STORAGE_KEY, 'garbage');
    expect(createRunStore(() => s, defaultContent).load().kind).toBe('corrupt');
  });
});
