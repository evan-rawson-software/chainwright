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
    expect(store.read()).toEqual({ ok: true, text: null });
    expect(store.save(run)).toEqual({ ok: true, text: serializeRun(run) });
    expect(mem.getItem(RUN_STORAGE_KEY)).toBe(serializeRun(run));
    expect(store.read()).toEqual({ ok: true, text: serializeRun(run) });
    const loaded = store.load();
    expect(loaded).toEqual({ kind: 'ok', state: run, text: serializeRun(run) });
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
    ['a newer version', serializeRun(run).replace('"version":4', '"version":5')],
    ['an older version', JSON.stringify({ format: 'chainwright-run', version: 1, run })],
    ['an edited save', serializeRun(run).replace('"index":0', '"index":7')],
  ])('reports %s as corrupt and removes it', (_, text) => {
    const mem = new MemoryStore();
    mem.setItem(RUN_STORAGE_KEY, text);
    const loaded = createRunStore(() => mem, defaultContent).load();
    expect(loaded.kind).toBe('corrupt');
    if (loaded.kind === 'corrupt') expect(loaded.error.length).toBeGreaterThan(0);
    expect(loaded).toMatchObject({ text: null });
    expect(mem.getItem(RUN_STORAGE_KEY)).toBeNull();
  });

  it('keeps an unreadable save when asked (it may belong to another tab running a newer version)', () => {
    const mem = new MemoryStore();
    mem.setItem(RUN_STORAGE_KEY, 'from the future');
    const loaded = createRunStore(() => mem, defaultContent).load({ keepUnreadable: true });
    expect(loaded).toMatchObject({ kind: 'corrupt', text: 'from the future' });
    expect(mem.getItem(RUN_STORAGE_KEY)).toBe('from the future');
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
      expect(store.read()).toEqual({ ok: false });
      expect(store.save(run)).toEqual({ ok: false, removed: true });
      expect(store.clear()).toBe(true);
    }
    const all = createRunStore(() => throwing('all'), defaultContent);
    expect(all.load().kind).toBe('unavailable');
    expect(all.read()).toEqual({ ok: false });
    expect(all.save(run)).toEqual({ ok: false, removed: false });
    expect(all.clear()).toBe(false);
  });

  it('a failed write (e.g. storage full) removes the older save, so a reload cannot go back to it', () => {
    const mem = new MemoryStore();
    const store = createRunStore(() => mem, defaultContent);
    const before = advanceTo(run, 'encounter');
    store.save(before);
    mem.setItem = () => {
      throw new DOMException('quota', 'QuotaExceededError');
    };
    expect(store.save(applyAction(before, { type: 'startFight' }))).toEqual({ ok: false, removed: true });
    expect(mem.getItem(RUN_STORAGE_KEY)).toBeNull();
    expect(store.load()).toEqual({ kind: 'none' });
  });

  it('survives a failing write and a failing delete together, and a failing delete on load', () => {
    const both = throwing('set');
    both.removeItem = () => {
      throw new Error('denied');
    };
    expect(createRunStore(() => both, defaultContent).save(run)).toEqual({ ok: false, removed: false });
    const s = throwing('remove');
    s.setItem(RUN_STORAGE_KEY, 'garbage');
    expect(createRunStore(() => s, defaultContent).load()).toMatchObject({ kind: 'corrupt', text: 'garbage' });
  });
});
