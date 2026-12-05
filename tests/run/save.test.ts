// Saving: an action log (seed, character, actions) replayed through applyAction on load. Round trip
// at every phase, rejection of corrupt, hand-edited or unreachable saves, never throwing.
import { describe, expect, it } from 'vitest';
import { createRng, defaultContent, nextInt, type Rng } from '../../src/sim';
import {
  applyAction,
  createRun,
  currentBattle,
  currentDraftOffer,
  currentFight,
  currentRival,
  defaultRivals,
  getNode,
  currentEvent,
  pendingCardChoice,
  shopView,
  upgradeableSlots,
  deserializeRun,
  MAX_SAVE_ACTIONS,
  MAX_SAVE_LENGTH,
  moveCard,
  REORDER_PHASES,
  RUN_SAVE_FORMAT,
  RUN_SAVE_VERSION,
  selectableNodes,
  serializeRun,
  type RunAction,
  type RunPhase,
  type RivalSnapshot,
  type RunState,
} from '../../src/run';
import { advanceTo, nextAction, playRun, restFirst, STRONG, towardRival, WEAK } from './helpers';

const roundTrip = (s: RunState, content = defaultContent): RunState => {
  const r = deserializeRun(serializeRun(s), content);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};

/** A random legal action (reorders included), or null when the run is over. */
function randomAction(s: RunState, rng: Rng): RunAction | null {
  if (s.phase === 'over') return null;
  if (REORDER_PHASES.includes(s.phase) && s.deck.length > 1 && nextInt(rng, 3) === 0) {
    return { type: 'reorderDeck', deck: moveCard(s.deck, nextInt(rng, s.deck.length), nextInt(rng, s.deck.length)) };
  }
  switch (s.phase) {
    case 'draft':
      return { type: 'draftPick', index: nextInt(rng, currentDraftOffer(s)!.length) };
    case 'map': {
      const o = selectableNodes(s);
      return { type: 'chooseNode', nodeId: o[nextInt(rng, o.length)]! };
    }
    case 'encounter':
      return { type: 'startFight' };
    case 'fight':
      return { type: 'finishFight' };
    case 'reward':
      return nextInt(rng, 4) === 0 ? { type: 'skipReward' } : { type: 'takeReward', index: nextInt(rng, s.reward!.offer.length) };
    case 'rest': {
      const up = upgradeableSlots(s);
      return up.length > 0 && nextInt(rng, 2) === 0 ? { type: 'restUpgrade', index: up[nextInt(rng, up.length)]! } : { type: 'restHeal' };
    }
    case 'shop': {
      const v = shopView(s)!;
      const buyable = v.items.filter((i) => i.canBuy);
      const r = nextInt(rng, 4);
      if (r === 0 && buyable.length > 0) return { type: 'buyCard', index: buyable[nextInt(rng, buyable.length)]!.index };
      if (r === 1 && v.removal.canBuy) return { type: 'buyRemoval', index: nextInt(rng, s.deck.length) };
      const up = upgradeableSlots(s);
      if (r === 2 && v.upgrade.canBuy) return { type: 'buyUpgrade', index: up[nextInt(rng, up.length)]! };
      return { type: 'leaveShop' };
    }
    case 'event': {
      const ev = currentEvent(s)!;
      if (ev.chosen === null) {
        const ok = ev.choices.filter((c) => c.available);
        return { type: 'chooseEventOption', index: ok[nextInt(rng, ok.length)]!.index };
      }
      if (ev.done) return { type: 'leaveEvent' };
      const step = ev.step!;
      if (step.kind === 'fight') return { type: 'startFight' };
      if (step.kind === 'takeCard') return { type: 'takeEventCard', index: nextInt(rng, step.offer.length) };
      const el = pendingCardChoice(s)!.eligible;
      return { type: 'pickEventCard', index: el[nextInt(rng, el.length)]! };
    }
    case 'floorCleared':
      return { type: 'nextFloor' };
  }
}

type Save = { format: unknown; version: unknown; seed: unknown; characterId: unknown; rivals: unknown; actions: any[]; check: unknown } & Record<string, unknown>;

describe('serializeRun / deserializeRun', () => {
  it('writes versioned plain JSON: format, version, seed, character, actions and a state check', () => {
    let s = createRun(3, 'kessa');
    s = applyAction(s, { type: 'draftPick', index: 2 });
    const json = JSON.parse(serializeRun(s));
    expect(json).toEqual({
      format: RUN_SAVE_FORMAT,
      version: RUN_SAVE_VERSION,
      seed: 3,
      characterId: 'kessa',
      rivals: s.rivals,
      actions: [{ type: 'draftPick', index: 2 }],
      check: expect.stringMatching(/^[0-9a-f]{8}$/),
    });
    expect(RUN_SAVE_VERSION).toBe(5);
    // Without rivals every Rival node holds an elite: one slot per Rival node, none with a snapshot.
    expect(json.rivals.length).toBeGreaterThanOrEqual(3);
    expect(json.rivals.every((r: { snapshot: unknown }) => r.snapshot === null)).toBe(true);
  });

  it('round-trips a state at every step of a whole run, in every phase, and play continues identically', () => {
    for (const [content, seed] of [[WEAK, 5], [STRONG, 6], [defaultContent, 7]] as const) {
      const phases = new Set<RunPhase>();
      let s = createRun(seed, 'orrin', content);
      for (let i = 0; i < 200 && s.phase !== 'over'; i++) {
        phases.add(s.phase);
        const loaded = roundTrip(s, content);
        expect(loaded).toEqual(s);
        const a = nextAction(s, { path: restFirst, rest: (st) => (upgradeableSlots(st).length > 0 ? upgradeableSlots(st)[0]! : 'heal') }, content);
        const next = applyAction(s, a, content);
        expect(applyAction(loaded, a, content)).toEqual(next);
        s = next;
      }
      phases.add(s.phase);
      expect(roundTrip(s, content)).toEqual(s);
      if (content === WEAK) for (const p of ['draft', 'map', 'encounter', 'fight', 'reward', 'rest', 'over'] as const) expect(phases).toContain(p);
    }
  });

  it('replay equals the original deeply at every step of random runs (reorders, rewards, rests, paths)', () => {
    for (let seed = 0; seed < 12; seed++) {
      const content = [WEAK, defaultContent, STRONG][seed % 3]!;
      const character = (['kessa', 'orrin', 'nettle'] as const)[seed % 3]!;
      const rng = createRng(seed, 99);
      let s = createRun(seed * 7919, character, content);
      for (let a = randomAction(s, rng), guard = 0; a; a = randomAction(s, rng), guard++) {
        expect(guard).toBeLessThan(1000);
        s = applyAction(s, a, content);
        expect(roundTrip(s, content)).toEqual(s);
      }
      expect(s.phase).toBe('over');
    }
    // Twelve whole runs, saved and reloaded at every step: several seconds on a slow machine.
  }, 60_000);

  it('a save made after reordering during the draft loads and play continues (finding 3)', () => {
    let s = createRun(21, 'nettle');
    s = applyAction(s, { type: 'draftPick', index: 0 });
    s = applyAction(s, { type: 'draftPick', index: 1 });
    s = applyAction(s, { type: 'draftPick', index: 2 });
    s = applyAction(s, { type: 'reorderDeck', deck: moveCard(s.deck, 2, 0) });
    expect(s.phase).toBe('draft');
    const loaded = roundTrip(s);
    expect(loaded).toEqual(s);
    const finish = (st: RunState) => advanceTo(applyAction(st, { type: 'draftPick', index: 1 }), 'encounter');
    const a = finish(loaded);
    expect(a).toEqual(finish(s));
    expect(roundTrip(applyAction(a, { type: 'startFight' }))).toEqual(applyAction(a, { type: 'startFight' }));
  });

  it('a loaded fight replays the same battle', () => {
    const s = advanceTo(createRun(9, 'nettle'), 'fight');
    const loaded = roundTrip(s);
    expect(currentBattle(loaded)).toEqual(currentBattle(s));
  });

  it('keeps saves small (the battle log is not stored) and loads a whole run quickly', () => {
    const { state } = playRun(10, 'kessa', WEAK, { path: restFirst });
    const text = serializeRun(state);
    expect(text.length).toBeLessThan(20_000);
    const full = playRun(12, 'orrin', defaultContent, { path: restFirst });
    const t0 = performance.now();
    expect(deserializeRun(serializeRun(full.state)).ok).toBe(true);
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  describe('rejects corrupt, hand-edited or unreachable data with a clear message, never throwing', () => {
    const fight = advanceTo(createRun(11, 'kessa', WEAK), 'fight', WEAK);
    const reward = advanceTo(fight, 'reward', WEAK);
    const later = advanceTo(applyAction(reward, { type: 'skipReward' }, WEAK), 'reward', WEAK);
    const over = playRun(11, 'kessa', STRONG).state;

    const corrupt = (s: RunState, mutate: (save: Save) => void, msg: RegExp, content = WEAK): void => {
      const save = JSON.parse(serializeRun(s)) as Save;
      mutate(save);
      const r = deserializeRun(JSON.stringify(save), content);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(msg);
    };

    it('not JSON, not a save, wrong or old version', () => {
      for (const text of ['', '{', 'null', '42', '"run"', '[]']) expect(deserializeRun(text).ok).toBe(false);
      expect(deserializeRun('{')).toMatchObject({ error: /not valid JSON/ });
      expect(deserializeRun(undefined as unknown as string)).toMatchObject({ ok: false });
      corrupt(fight, (x) => (x.format = 'other-game'), /Not a Chainwright run save/);
      corrupt(fight, (x) => (x.version = 2), /version 2; this game reads version 5/);
      corrupt(fight, (x) => delete (x as Partial<Save>).version, /version undefined/);
      // A version-1 save (the whole state) is rejected as an old version.
      const v1 = JSON.stringify({ format: RUN_SAVE_FORMAT, version: 1, run: { ...fight, actions: undefined } });
      expect(deserializeRun(v1, WEAK)).toMatchObject({ ok: false, error: /version 1; this game reads version 5/ });
    });

    it('bad top-level fields', () => {
      corrupt(fight, (x) => (x.seed = -4), /invalid seed/);
      corrupt(fight, (x) => (x.seed = 2 ** 32), /invalid seed/);
      corrupt(fight, (x) => (x.seed = '11'), /invalid seed/);
      corrupt(fight, (x) => (x.characterId = 'bob'), /unknown character/);
      corrupt(fight, (x) => (x.characterId = 'constructor'), /unknown character/);
      corrupt(fight, (x) => (x.actions = 'draftPick' as never), /no action list/);
      corrupt(fight, (x) => (x.gold = 5), /unknown field "gold"/);
      corrupt(fight, (x) => (x.check = '00000000'), /does not match this version/);
      corrupt(fight, (x) => delete (x as Partial<Save>).check, /does not match this version/);
    });

    it('the reviewer’s probes: edited health, impossible decks and huge decks cannot be expressed or are illegal', () => {
      // Old-style state fields are not part of the save.
      corrupt(fight, (x) => (x.health = 60), /unknown field "health"/);
      corrupt(fight, (x) => (x.deck = ['echo', 'echo']), /unknown field "deck"/);
      corrupt(fight, (x) => (x.run = fight), /unknown field "run"/);
      // A deck of rares, or of foreign or unknown cards, via a reorder.
      const map = advanceTo(createRun(11, 'kessa', WEAK), 'map', WEAK);
      const rares = defaultContent.cards.filter((c) => c.rarity === 'rare' && c.owner === 'kessa').map((c) => c.id);
      corrupt(map, (x) => x.actions.push({ type: 'reorderDeck', deck: map.deck.map((_, i) => rares[i % rares.length]) }), /action 7 is not allowed.*same cards/);
      corrupt(map, (x) => x.actions.push({ type: 'reorderDeck', deck: [...map.deck.slice(1), 'envenom'] }), /same cards/);
      // 100,000 copies of a card.
      corrupt(map, (x) => x.actions.push({ type: 'reorderDeck', deck: Array(100_000).fill('quick-jab') }), /too large/);
      corrupt(map, (x) => x.actions.push({ type: 'reorderDeck', deck: Array(500).fill(map.deck[0]) }), /same cards/);
      // A pick that was never offered, a reward that was not offered, healing outside a rest site.
      corrupt(createRun(1, 'kessa', WEAK), (x) => x.actions.push({ type: 'draftPick', index: 3 }), /index must be an integer in 0..2/);
      corrupt(reward, (x) => x.actions.push({ type: 'takeReward', index: 5 }), /not allowed/);
      corrupt(map, (x) => x.actions.push({ type: 'restHeal' }), /only allowed in the "rest" phase/);
      // Too many actions.
      corrupt(map, (x) => x.actions.push(...Array(MAX_SAVE_ACTIONS).fill({ type: 'skipReward' })), /too many actions/);
      expect(deserializeRun(' '.repeat(MAX_SAVE_LENGTH + 1))).toMatchObject({ ok: false, error: /too large/ });
    });

    it('a fight cannot be re-rolled, skipped or continued after a loss', () => {
      corrupt(fight, (x) => x.actions.splice(-1, 0, { type: 'startFight' }), /not allowed/); // fight twice
      corrupt(later, (x) => x.actions.splice(x.actions.findIndex((a) => a.type === 'startFight'), 1), /not allowed/);
      corrupt(later, (x) => x.actions.splice(x.actions.findIndex((a) => a.type === 'finishFight'), 1), /not allowed/);
      corrupt(over, (x) => x.actions.push({ type: 'chooseNode', nodeId: 'r2l0' }), /not allowed/, STRONG);
      corrupt(over, (x) => x.actions.push({ type: 'skipReward' }), /not allowed/, STRONG);
      corrupt(later, (x) => (x.actions.find((a) => a.type === 'chooseNode').nodeId = 'r9l0'), /not selectable/);
    });

    it('malformed actions and hostile objects', () => {
      corrupt(fight, (x) => (x.actions[0] = 7), /action 1 is not an object/);
      corrupt(fight, (x) => (x.actions[0] = null), /action 1 is not an object/);
      corrupt(fight, (x) => (x.actions[0] = [{ type: 'draftPick', index: 0 }]), /action 1 is not an object/);
      corrupt(fight, (x) => (x.actions[0] = { type: 'cheat' }), /unknown type/);
      corrupt(fight, (x) => (x.actions[0] = { type: 'toString' }), /unknown type/);
      corrupt(fight, (x) => (x.actions[0] = { type: 'draftPick', index: '0' }), /invalid "index"/);
      corrupt(fight, (x) => (x.actions[0] = { type: 'draftPick', index: 0.5 }), /invalid "index"/);
      corrupt(fight, (x) => (x.actions[0] = { type: 'draftPick' }), /invalid "index"/);
      corrupt(fight, (x) => (x.actions[0] = { type: 'draftPick', index: 0, gold: 1 }), /unknown field "gold"/);
      corrupt(fight, (x) => x.actions.push({ type: 'reorderDeck', deck: [1, 2] }), /invalid "deck"/);
      corrupt(fight, (x) => x.actions.push({ type: 'chooseNode', nodeId: 3 }), /invalid "nodeId"/);
      for (const text of [
        serializeRun(fight).replace('{"format"', '{"__proto__":{"polluted":1},"format"'),
        serializeRun(fight).replace('{"type":"draftPick"', '{"__proto__":{"index":1},"type":"draftPick"'),
        serializeRun(fight).replace('{"type":"startFight"', '{"constructor":{"prototype":{"polluted":1}},"type":"startFight"'),
      ]) {
        expect(deserializeRun(text, WEAK)).toMatchObject({ ok: false, error: /unknown field "(__proto__|constructor)"/ });
      }
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });

    it('never throws on mangled or truncated text, or on random values in any place', () => {
      const text = serializeRun(later);
      const rng = createRng(1234);
      for (let i = 0; i < 300; i++) {
        const at = nextInt(rng, text.length);
        const mangled = text.slice(0, at) + String.fromCharCode(32 + nextInt(rng, 90)) + text.slice(at + 1 + nextInt(rng, 3));
        expect(() => deserializeRun(mangled, WEAK)).not.toThrow();
        expect(deserializeRun(text.slice(0, at), WEAK).ok).toBe(false);
      }
      const values = [null, true, -1, 0, 1, 2.5, 1e308, '', 'x', [], [null], {}, { type: 'startFight' }];
      const save = JSON.parse(text) as Save;
      for (let i = 0; i < 400; i++) {
        const copy = JSON.parse(text) as Save;
        const v = values[nextInt(rng, values.length)];
        const ai = nextInt(rng, save.actions.length);
        const target = nextInt(rng, 3);
        if (target === 0) (copy as Record<string, unknown>)[Object.keys(save)[nextInt(rng, 6)]!] = v;
        else if (target === 1) copy.actions[ai] = v;
        else copy.actions[ai][Object.keys(save.actions[ai])[0] === 'type' && nextInt(rng, 2) ? 'type' : Object.keys(save.actions[ai]).at(-1)!] = v;
        expect(() => deserializeRun(JSON.stringify(copy), WEAK)).not.toThrow();
      }
    });
  });
});

describe('saving a run with rivals (DESIGN.md 6.1; save version 5)', () => {
  const pools = { collected: [] as RivalSnapshot[], bundled: defaultRivals };
  /** A collected snapshot for floor 1 (preferred over the bundled pool). */
  const friend: RivalSnapshot = { characterId: 'orrin', floor: 1, row: 6, deck: ['shield-wall', 'strike', 'guard'], bonus: { thorns: 2 }, reloadMs: 2500, name: 'Friend' };

  it('round-trips before, during and after a rival fight; the rivals travel with the save', () => {
    const content = WEAK;
    let s = createRun(21, 'kessa', { collected: [friend], bundled: defaultRivals }, content);
    expect(s.rivals.some((r) => r.source === 'collected')).toBe(true);
    const seen = new Set<string>();
    for (let guard = 0; s.phase !== 'over' && guard < 3000; guard++) {
      const atRival = s.path.length > 0 && getNode(s, s.path[s.path.length - 1]!).type === 'rival';
      if (atRival) seen.add(`${s.phase}:${currentFight(s)?.nodeType ?? '-'}`);
      const loaded = roundTrip(s, content);
      expect(loaded).toEqual(s);
      if (atRival && (s.phase === 'fight' || s.phase === 'reward')) {
        expect(currentRival(loaded, content)).toEqual(currentRival(s, content));
        expect(currentBattle(loaded, content)).toEqual(currentBattle(s, content));
      }
      s = applyAction(s, nextAction(s, { path: towardRival }, content), content);
    }
    expect(roundTrip(s, content)).toEqual(s);
    // Before (encounter), during (fight) and after (reward) a rival fight.
    expect([...seen]).toEqual(expect.arrayContaining(['encounter:-', 'fight:rival', 'reward:rival']));
    // The save carries the chosen snapshots, not the lists: changing the lists later changes nothing.
    const save = JSON.parse(serializeRun(s)) as Save;
    expect(save.rivals).toEqual(s.rivals);
  });

  it('a save of a run with no rivals and one with the bundled pool load to their own runs', () => {
    const plain = advanceTo(createRun(30, 'nettle'), 'map');
    const pooled = advanceTo(createRun(30, 'nettle', pools), 'map');
    expect(roundTrip(plain)).toEqual(plain);
    expect(roundTrip(pooled)).toEqual(pooled);
    expect(plain.rivals.map((r) => r.nodeId)).toEqual(pooled.rivals.map((r) => r.nodeId));
  });

  it('rejects edited or impossible rivals with a clear message', () => {
    const s = advanceTo(createRun(21, 'kessa', { collected: [friend], bundled: defaultRivals }, WEAK), 'map', WEAK);
    const bad = (mutate: (save: Save) => void, msg: RegExp): void => {
      const save = JSON.parse(serializeRun(s)) as Save;
      mutate(save);
      const r = deserializeRun(JSON.stringify(save), WEAK);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(msg);
    };
    type Slot = { floor: number; nodeId: string; snapshot: Record<string, unknown> | null; source: unknown };
    const slots = (x: Save) => x.rivals as Slot[];
    const withDeck = (x: Save) => slots(x).find((r) => r.snapshot)!;
    bad((x) => delete x.rivals, /invalid rivals/);
    bad((x) => (x.rivals = 'none'), /invalid rivals/);
    bad((x) => slots(x).pop(), /one entry per Rival node/);
    bad((x) => slots(x).push(slots(x)[0]!), /one entry per Rival node/);
    bad((x) => (slots(x)[0]!.nodeId = 'r1l0'), /is not floor/);
    bad((x) => (withDeck(x).snapshot!.deck = ['quick-jab', 'shield-wall', 'fester']), /is not one of .* cards or a neutral card/);
    bad((x) => (withDeck(x).snapshot!.bonus = { block: 50 }), /Block 50/);
    bad((x) => (withDeck(x).snapshot!.reloadMs = 500), /its reload is not between/);
    bad((x) => (withDeck(x).snapshot!.name = ' padded '), /not sanitised/);
    bad((x) => (withDeck(x).snapshot!.extra = 1), /unknown field "extra"/);
    bad((x) => (withDeck(x).source = 'stolen'), /invalid source/);
    bad((x) => (withDeck(x).source = null), /invalid source/);
    bad((x) => (withDeck(x).snapshot = null), /source but no snapshot/);
    // Relabelling where a snapshot came from is caught by the state check.
    bad((x) => (withDeck(x).source = withDeck(x).source === 'bundled' ? 'collected' : 'bundled'), /content changed/);
    bad((x) => (withDeck(x).snapshot!.floor = 3), /another floor|invalid rivals/);
    bad((x) => {
      const ds = slots(x).filter((r) => r.snapshot && r.floor === 1);
      if (ds.length >= 2) ds[1]!.snapshot = ds[0]!.snapshot;
      else withDeck(x).snapshot!.row = 99;
    }, /used twice|row/);
    // A JSON "__proto__" key is an own, unknown field, not a prototype.
    const text = serializeRun(s).replace('"rivals":[{', '"rivals":[{"__proto__":{"x":1},');
    const r = deserializeRun(text, WEAK);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/unknown field "__proto__"/) });
    // Changing which snapshot a node holds (both legal) is caught by the state check.
    bad((x) => {
      const d = withDeck(x).snapshot!;
      d.deck = [...(d.deck as unknown[]), 'strike'];
    }, /content changed|1 to 40|invalid rivals/);
  });
});
