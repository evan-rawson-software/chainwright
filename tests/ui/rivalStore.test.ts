// The collected rivals in the browser: checked on every read, kept apart from the run, safe across
// tabs and against blocked or full storage.
import { describe, expect, it } from 'vitest';
import { createRun, defaultRivals, rivalKey, serializeRun, type RivalSnapshot } from '../../src/run';
import { defaultContent } from '../../src/sim';
import { createRivalStore, dropsOf, RIVALS_STORAGE_KEY, SHARE_NAME_STORAGE_KEY } from '../../src/ui/rivalStore';
import { createRunStore, RUN_STORAGE_KEY, type KeyValueStore } from '../../src/ui/storage';
import { beforeWrite } from '../../src/ui/sync';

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

const A = defaultRivals.slice(0, 3);
const B = defaultRivals.slice(3, 6);
const named = (list: readonly RivalSnapshot[], name: string) => list.map((s) => ({ ...s, name }));

describe('createRivalStore', () => {
  it('starts empty, adds, reports duplicates, removes by key and clears', () => {
    const mem = new MemoryStore();
    const store = createRivalStore(() => mem, defaultContent);
    expect(store.load()).toEqual({ ok: true, rivals: [], dropped: 0, duplicates: 0, overCap: 0, unreadable: false });
    const first = store.add(named(A, 'Tamsin'));
    expect(first.ok && first.value).toMatchObject({ added: 3, duplicates: 0, dropped: 0 });
    expect([...mem.data.keys()]).toEqual([RIVALS_STORAGE_KEY]);
    const again = store.add(named(A, 'Someone else'));
    expect(again.ok && again.value).toMatchObject({ added: 0, duplicates: 3 });
    const loaded = store.load();
    expect(loaded.ok && loaded.rivals.map((r) => r.name)).toEqual(['Tamsin', 'Tamsin', 'Tamsin']);
    expect(store.remove(rivalKey(A[1]!))).toMatchObject({ ok: true, value: true });
    expect(store.remove(rivalKey(A[1]!))).toMatchObject({ ok: true, value: false });
    const after = store.load();
    expect(after.ok && after.rivals.map(rivalKey)).toEqual([rivalKey(A[0]!), rivalKey(A[2]!)]);
    expect(store.clear()).toMatchObject({ ok: true, value: null });
    expect(mem.data.has(RIVALS_STORAGE_KEY)).toBe(false);
  });

  it('checks every stored entry on load: illegal ones are dropped, never used', () => {
    const mem = new MemoryStore();
    const bad = { ...A[0]!, deck: ['no-such-card'] };
    const tooStrong = { ...A[1]!, bonus: { might: 9999 } };
    mem.setItem(RIVALS_STORAGE_KEY, JSON.stringify([bad, A[2], tooStrong, 'junk', null]));
    const loaded = createRivalStore(() => mem, defaultContent).load();
    expect(loaded).toEqual({ ok: true, rivals: [A[2]], dropped: 4, duplicates: 0, overCap: 0, unreadable: false });
  });

  it('counts duplicates and entries past the cap apart from illegal ones, and keeps the newest', () => {
    const mem = new MemoryStore();
    mem.setItem(RIVALS_STORAGE_KEY, JSON.stringify([A[0], A[1], A[0], A[2], 'junk']));
    const loaded = createRivalStore(() => mem, defaultContent, undefined, undefined, 2).load();
    expect(loaded).toEqual({ ok: true, rivals: [A[1], A[2]], dropped: 1, duplicates: 1, overCap: 1, unreadable: false });
  });

  it('a write reports what the list read before it held that the written list drops', () => {
    const mem = new MemoryStore();
    mem.setItem(RIVALS_STORAGE_KEY, JSON.stringify([A[0], A[0], 'junk']));
    const store = createRivalStore(() => mem, defaultContent);
    const loaded = store.load();
    expect(loaded.ok && dropsOf(loaded)).toEqual({ invalid: 1, duplicates: 1, overCap: 0, unreadable: false });
    const r = store.add(B);
    expect(r.ok && r.cleaned).toEqual({ invalid: 1, duplicates: 1, overCap: 0, unreadable: false });
    const again = store.remove(rivalKey(B[0]!));
    expect(again.ok && again.cleaned).toEqual({ invalid: 0, duplicates: 0, overCap: 0, unreadable: false });
  });

  it('treats text that is not a list as unreadable (and empty), and replaces it on the next add', () => {
    const mem = new MemoryStore();
    mem.setItem(RIVALS_STORAGE_KEY, '{oops');
    const store = createRivalStore(() => mem, defaultContent);
    expect(store.load()).toEqual({ ok: true, rivals: [], dropped: 0, duplicates: 0, overCap: 0, unreadable: true });
    mem.setItem(RIVALS_STORAGE_KEY, JSON.stringify({ rivals: [] }));
    expect(store.load()).toMatchObject({ ok: true, unreadable: true });
    expect(store.add(A).ok).toBe(true);
    expect(store.load()).toMatchObject({ ok: true, rivals: A, unreadable: false });
  });

  it('keeps at most the cap, dropping the oldest', () => {
    const mem = new MemoryStore();
    const store = createRivalStore(() => mem, defaultContent, RIVALS_STORAGE_KEY, SHARE_NAME_STORAGE_KEY, 4);
    store.add(A);
    const r = store.add(B);
    expect(r.ok && r.value).toMatchObject({ added: 3, dropped: 2 });
    const loaded = store.load();
    expect(loaded.ok && loaded.rivals).toEqual([A[2], ...B]);
  });

  it('two tabs adding different rivals keep both additions', () => {
    const mem = new MemoryStore();
    const tab1 = createRivalStore(() => mem, defaultContent);
    const tab2 = createRivalStore(() => mem, defaultContent);
    // Each tab reads the list (as a screen would), then the other one adds before it does.
    expect(tab1.load()).toMatchObject({ rivals: [] });
    expect(tab2.load()).toMatchObject({ rivals: [] });
    tab1.add(A);
    tab2.add(B);
    tab1.remove(rivalKey(B[0]!));
    const loaded = tab2.load();
    expect(loaded.ok && loaded.rivals).toEqual([...A, B[1], B[2]]);
  });

  it('never touches the saved run, and the run guard ignores rival writes', () => {
    const mem = new MemoryStore();
    const runs = createRunStore(() => mem, defaultContent);
    const run = createRun(5, 'kessa', { bundled: defaultRivals });
    runs.save(run);
    const seen = serializeRun(run);
    const store = createRivalStore(() => mem, defaultContent);
    store.add(A);
    store.saveName('Tamsin');
    store.clear();
    expect(mem.getItem(RUN_STORAGE_KEY)).toBe(seen);
    expect(beforeWrite(seen, runs.read())).toBe('write');
  });

  it('reports blocked storage instead of throwing', () => {
    const boom = (): never => {
      throw new Error('SecurityError');
    };
    const blocked = createRivalStore(boom, defaultContent);
    expect(blocked.load()).toMatchObject({ ok: false });
    expect(blocked.add(A)).toMatchObject({ ok: false });
    expect(blocked.remove('x')).toMatchObject({ ok: false });
    expect(blocked.clear()).toMatchObject({ ok: false });
    expect(blocked.loadName()).toBe('');
    expect(blocked.saveName('x')).toBe(false);
    const unreadable = createRivalStore(() => ({ getItem: boom, setItem: boom, removeItem: boom }), defaultContent);
    expect(unreadable.load()).toMatchObject({ ok: false });
    expect(unreadable.add(A)).toMatchObject({ ok: false });
    expect(createRivalStore(() => null, defaultContent).load()).toMatchObject({ ok: false });
  });

  it('reports full storage on add and keeps what was stored', () => {
    const mem = new MemoryStore();
    const store = createRivalStore(() => mem, defaultContent);
    store.add(A);
    const before = mem.getItem(RIVALS_STORAGE_KEY);
    const full: KeyValueStore = {
      getItem: (k) => mem.getItem(k),
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: (k) => mem.removeItem(k),
    };
    const r = createRivalStore(() => full, defaultContent).add(B);
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.error).toMatch(/full or blocked/);
    expect(mem.getItem(RIVALS_STORAGE_KEY)).toBe(before);
  });

  it('remembers the share name under its own key', () => {
    const mem = new MemoryStore();
    const store = createRivalStore(() => mem, defaultContent);
    expect(store.loadName()).toBe('');
    expect(store.saveName('  Tamsin <b>  ')).toBe(true);
    expect(store.loadName()).toBe('  Tamsin <b>  ');
    expect(mem.getItem(SHARE_NAME_STORAGE_KEY)).toBe('  Tamsin <b>  ');
    store.saveName('x'.repeat(5000));
    expect(store.loadName()).toHaveLength(200);
    store.saveName('   ');
    expect(mem.data.has(SHARE_NAME_STORAGE_KEY)).toBe(false);
  });
});
