// DESIGN.md 6.1 "A recorded deck": a snapshot is legal only if a run could have had it by its floor
// and row (src/run/legality.ts). Real runs' snapshots are always legal; decks no run could build are not.
import { describe, expect, it } from 'vitest';
import { createRng, defaultContent, nextInt, type Rng } from '../../src/sim';
import {
  applyAction,
  createRun,
  currentDraftOffer,
  currentEvent,
  defaultRivals,
  depthLimits,
  moveCard,
  pendingCardChoice,
  REORDER_PHASES,
  selectableNodes,
  shopView,
  upgradeableSlots,
  validateRivalSnapshot,
  getEvent,
  type RivalSnapshot,
  type RunAction,
  type RunState,
} from '../../src/run';
import { CHARACTERS, playBotRun, runSeed } from '../../scripts/lib/bots';
import { WEAK } from './helpers';

/** Every fight's recorded deck at rows 4-8 (the first per floor and row), as a raw snapshot. */
function recorded(s: RunState): Record<string, unknown>[] {
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const f of s.history) {
    if (f.row < 4 || f.row > 8 || seen.has(`${f.floor}:${f.row}`) || f.deck.length > 40) continue;
    seen.add(`${f.floor}:${f.row}`);
    out.push({ characterId: s.characterId, floor: f.floor, row: f.row, deck: f.deck, bonus: f.bonus, reloadMs: f.reloadMs, name: 'x' });
  }
  return out;
}

/** A random legal action (or the greedy one first, when asked). */
function randomAction(s: RunState, rng: Rng, greedy = false): RunAction | null {
  if (greedy) { const g = greedyAction(s, rng); if (g) return g; }
  if (s.phase === 'over') return null;
  if (REORDER_PHASES.includes(s.phase) && s.deck.length > 1 && nextInt(rng, 5) === 0) return { type: 'reorderDeck', deck: moveCard(s.deck, nextInt(rng, s.deck.length), nextInt(rng, s.deck.length)) };
  switch (s.phase) {
    case 'draft': return { type: 'draftPick', index: nextInt(rng, currentDraftOffer(s)!.length) };
    case 'map': { const o = selectableNodes(s); return { type: 'chooseNode', nodeId: o[nextInt(rng, o.length)]! }; }
    case 'encounter': return { type: 'startFight' };
    case 'fight': return { type: 'finishFight' };
    case 'reward': return nextInt(rng, 6) === 0 ? { type: 'skipReward' } : { type: 'takeReward', index: nextInt(rng, s.reward!.offer.length) };
    case 'rest': { const up = upgradeableSlots(s); return up.length > 0 && nextInt(rng, 3) > 0 ? { type: 'restUpgrade', index: up[nextInt(rng, up.length)]! } : { type: 'restHeal' }; }
    case 'shop': { const v = shopView(s)!; const buyable = v.items.filter((i) => i.canBuy); const r = nextInt(rng, 5);
      if (r <= 1 && buyable.length > 0) return { type: 'buyCard', index: buyable[nextInt(rng, buyable.length)]!.index };
      const up = upgradeableSlots(s); if (r === 2 && v.upgrade.canBuy) return { type: 'buyUpgrade', index: up[nextInt(rng, up.length)]! };
      if (r === 3 && v.removal.canBuy) return { type: 'buyRemoval', index: nextInt(rng, s.deck.length) };
      return { type: 'leaveShop' }; }
    case 'event': { const ev = currentEvent(s)!; if (ev.chosen === null) { const ok = ev.choices.filter((c) => c.available); return { type: 'chooseEventOption', index: ok[nextInt(rng, ok.length)]!.index }; }
      if (ev.done) return { type: 'leaveEvent' }; const step = ev.step!; if (step.kind === 'fight') return { type: 'startFight' };
      if (step.kind === 'takeCard') return { type: 'takeEventCard', index: nextInt(rng, step.offer.length) };
      const el = pendingCardChoice(s)!.eligible; return { type: 'pickEventCard', index: el[nextInt(rng, el.length)]! }; }
    case 'floorCleared': return { type: 'nextFloor' };
  }
}
/** Seeks events, shops and rest sites; takes every bonus, card, upgrade and duration change offered; buys everything. */
function greedyAction(s: RunState, rng: Rng): RunAction | null {
  if (s.phase === 'map') { const o = selectableNodes(s).map((id) => s.map.nodes.find((n) => n.id === id)!); const pick = o.find((n) => n.type === 'event') ?? o.find((n) => n.type === 'shop') ?? o.find((n) => n.type === 'rest'); return pick ? { type: 'chooseNode', nodeId: pick.id } : null; }
  if (s.phase === 'shop') { const v = shopView(s)!; const b = v.items.find((i) => i.canBuy); if (b) return { type: 'buyCard', index: b.index }; const up = upgradeableSlots(s); if (v.upgrade.canBuy) return { type: 'buyUpgrade', index: up[nextInt(rng, up.length)]! }; return { type: 'leaveShop' }; }
  if (s.phase === 'event') { const ev = currentEvent(s)!; if (ev.chosen === null) { const ok = ev.choices.filter((c) => c.available); const pref = ok.find((c) => /startingBonus|changeReload|changeDuration|duplicateCard|upgradeCard|addRandomCard|addCard/.test(JSON.stringify(ev.event.choices[c.index]!.effects))); return pref ? { type: 'chooseEventOption', index: pref.index } : null; } }
  if (s.phase === 'rest') { const up = upgradeableSlots(s); return up.length ? { type: 'restUpgrade', index: up[0]! } : { type: 'restHeal' }; }
  return null;
}

describe('real runs: every recorded deck is legal (property)', () => {
  it('random and greedy runs to the end, on easy and real content, events, shops and upgrades taken freely', () => {
    const bad: string[] = [];
    let checked = 0;
    for (let seed = 0; seed < 400; seed++) {
      const content = seed % 4 === 3 ? defaultContent : WEAK;
      const rng = createRng(seed, 5);
      const greedy = seed % 2 === 0;
      let s = createRun(seed * 31 + 7, CHARACTERS[seed % CHARACTERS.length]!, content);
      for (let a = randomAction(s, rng, greedy); a; a = randomAction(s, rng, greedy)) s = applyAction(s, a, content);
      for (const raw of recorded(s)) {
        checked++;
        const r = validateRivalSnapshot(raw);
        if (!r.ok) bad.push(`seed ${seed}: ${r.errors[0]}`);
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
    expect(checked).toBeGreaterThan(2000);
  }, 120_000);

  it('the sensible bot’s runs and the bundled pool', () => {
    for (const c of CHARACTERS) {
      for (let i = 0; i < 4; i++) {
        const sum = playBotRun(runSeed(77, i), c, 'sensible', defaultContent, {});
        for (const s of sum.snapshots) expect(validateRivalSnapshot(s).ok).toBe(true);
      }
    }
    for (const s of defaultRivals) expect(validateRivalSnapshot(s)).toMatchObject({ ok: true });
  }, 120_000);
});

const base = (over: Partial<RivalSnapshot>): RivalSnapshot => ({
  characterId: 'kessa',
  floor: 1,
  row: 8,
  deck: ['quick-jab', 'strike', 'lunge', 'parry'],
  bonus: {},
  reloadMs: 3000,
  name: 'x',
  ...over,
});
/** n cards from Kessa's and the neutral pool, cycling, so no card repeats more than the copy limit allows. */
const varied = (n: number): string[] => {
  const ids = defaultContent.cards.filter((c) => c.owner === 'kessa' || c.owner === 'neutral').map((c) => c.id);
  return Array.from({ length: n }, (_, i) => ids[i % ids.length]!);
};
const reason = (s: unknown): string => {
  const r = validateRivalSnapshot(s);
  return r.ok ? 'LEGAL' : r.errors.join(' | ');
};

describe('decks no run could build are refused, with a reason', () => {
  it('the reviewer’s probe: 40 cut Jabs and every bonus at once, on every floor and row', () => {
    for (let f = 1; f <= 3; f++) {
      for (let r = 4; r <= 8; r++) {
        const s = { characterId: 'kessa', floor: f, row: r, deck: Array(40).fill({ cardId: 'jab', durationDeltaMs: -900 }), bonus: { might: 21, thorns: 42, energy: 21 }, reloadMs: 1000, name: 'Nice deck' };
        expect(reason(s)).not.toBe('LEGAL');
        // Even with a deck size the depth allows.
        expect(reason({ ...s, deck: varied(depthLimits('kessa', f, r).maxCards) })).toMatch(/Thorns|extra energy|Might/);
      }
    }
    expect(reason({ ...base({}), floor: 1, row: 4, deck: varied(40) })).toMatch(/it has 40 cards, but a run can have at most 13 by floor 1, row 4/);
  });

  it('a bonus one above what the depth allows', () => {
    expect(reason(base({ bonus: { energy: 1 } }))).toBe('LEGAL');
    expect(reason(base({ bonus: { energy: 2 } }))).toMatch(/it starts with extra energy 2, more than Kessa's events could grant by floor 1, row 8/);
    expect(reason(base({ floor: 3, row: 8, bonus: { might: 2 } }))).toBe('LEGAL');
    expect(reason(base({ floor: 3, row: 8, bonus: { might: 3 } }))).toMatch(/Might 3, more than/);
    expect(reason(base({ characterId: 'orrin', deck: ['shield-wall'], floor: 3, row: 8, bonus: { thorns: 16 } }))).toBe('LEGAL');
    expect(reason(base({ characterId: 'orrin', deck: ['shield-wall'], floor: 3, row: 8, bonus: { thorns: 18 } }))).toMatch(/Thorns 18, more than Orrin's/);
    expect(reason(base({ characterId: 'orrin', deck: ['shield-wall'], bonus: { thorns: 3 } }))).toMatch(/Thorns 3/); // Thorns come 2 at a time
  });

  it('two (or three) parts each allowed alone but not together', () => {
    // Floor 1, row 4: two event nodes before it.
    const f1r4 = { floor: 1, row: 4 };
    expect(reason(base({ ...f1r4, bonus: { might: 1, energy: 1 } }))).toBe('LEGAL');
    expect(reason(base({ ...f1r4, reloadMs: 2500 }))).toBe('LEGAL');
    expect(reason(base({ ...f1r4, bonus: { might: 1, energy: 1 }, reloadMs: 2500 }))).toMatch(
      /its starting bonus, reload and duration changes together need more events than Kessa could meet by floor 1, row 4/,
    );
    const orrin = { characterId: 'orrin' as const, deck: ['shield-wall'], floor: 3, row: 8 };
    expect(reason(base({ ...orrin, bonus: { thorns: 16 } }))).toBe('LEGAL');
    expect(reason(base({ ...orrin, bonus: { energy: 2 } }))).toBe('LEGAL');
    expect(reason(base({ ...orrin, bonus: { thorns: 16, energy: 2 } }))).toMatch(/together need more events/);
  });

  it('a legal bonus on the wrong character', () => {
    expect(reason(base({ bonus: { thorns: 2 } }))).toMatch(/it starts with Thorns 2, but no event Kessa can meet by floor 1, row 8 grants Thorns/);
    expect(reason(base({ characterId: 'nettle', deck: ['toxic-dart'], bonus: { might: 1 } }))).toMatch(/no event Nettle can meet .* grants Might/);
    expect(reason(base({ bonus: { block: 1 } }))).toMatch(/grants Block/);
  });

  it('a floor-1, row-4 snapshot carrying floor-3 riches', () => {
    const rich = defaultRivals.filter((s) => s.floor === 3).sort((a, b) => b.deck.length - a.deck.length)[0]!;
    expect(reason(rich)).toBe('LEGAL');
    expect(reason({ ...rich, floor: 1, row: 4 })).toMatch(/by floor 1, row 4/);
    expect(reason(base({ floor: 1, row: 4, reloadMs: 2000 }))).toMatch(/reload of 2.0s is not one Kessa's events could give by floor 1, row 4/);
  });

  it('too many upgraded cards, and too many cards, for the depth', () => {
    const up = (n: number) => Array.from({ length: n }, () => ({ cardId: 'strike', upgraded: true as const }));
    expect(reason(base({ floor: 1, row: 4, deck: [...up(2), 'jab'] }))).toBe('LEGAL');
    expect(reason(base({ floor: 1, row: 4, deck: [...up(3), 'jab'] }))).toMatch(/3 of its cards are upgraded, but a run can have at most 2 upgraded cards by floor 1, row 4/);
    expect(reason(base({ floor: 1, row: 4, deck: varied(14) }))).toMatch(/it has 14 cards, but a run can have at most 13/);
  });

  it('duration changes: reachable amounts only, no more changed cards than events, a copy carries its original’s change', () => {
    const cut = (id: string, d = -300) => ({ cardId: id, durationDeltaMs: d });
    expect(reason(base({ deck: [cut('strike'), 'jab'] }))).toBe('LEGAL');
    expect(reason(base({ deck: [cut('strike', -200), 'jab'] }))).toMatch(/Strike has a duration change of -0.2s, which Kessa's events could not make/);
    expect(reason(base({ deck: [cut('strike', -600), 'jab'] }))).toMatch(/-0.6s/); // one cut on floor 1 (events do not repeat yet)
    // Quick Jab (0.5s): a single 0.3s cut, or a clamp at 0.1s, never more.
    expect(reason(base({ deck: [cut('quick-jab', -300)] }))).toBe('LEGAL');
    expect(reason(base({ deck: [cut('quick-jab', -400)] }))).toMatch(/Quick Jab has a duration change/);
    // Two different cards cut on floor 1: two Grinding Wheels, but an event is met once before every eligible one is seen.
    expect(reason(base({ deck: [cut('strike'), cut('jab')] }))).toMatch(/2 of its cards have changed durations, more than Kessa's events could change by floor 1, row 8/);
    // The same card twice: one cut and a duplicate (Twin Moulds).
    expect(reason(base({ deck: [cut('strike'), cut('strike')] }))).toBe('LEGAL');
    expect(reason(base({ floor: 1, row: 4, deck: [cut('strike'), cut('strike')] }))).toBe('LEGAL'); // rows 2 and 3: the wheel, then the moulds
    expect(reason(base({ floor: 1, row: 4, deck: [cut('strike'), cut('strike'), cut('strike')] }))).toMatch(/3 of its cards have changed durations/);
  });
});

describe('what the Stage 7 class events give is legal for their own character only (DESIGN.md 4.10)', () => {
  const cutOf = (id: string): number => {
    const c = getEvent(id).choices.find((x) => x.effects.some((e) => e.op === 'changeDuration'))!;
    return (c.effects.find((e) => e.op === 'changeDuration') as { amountMs: number }).amountMs;
  };
  it('Vex: a second extra energy (the Dead Substation beside the Ember Kiln) and the Lightning Rod’s cut', () => {
    const vex = { characterId: 'vex' as const, deck: ['spark', 'siphon', 'capacitor'] };
    expect(reason(base({ ...vex, bonus: { energy: 2 } }))).toBe('LEGAL');
    expect(reason(base({ bonus: { energy: 2 } }))).toMatch(/more than Kessa's events could grant/);
    expect(reason(base({ ...vex, bonus: { energy: 3 } }))).toMatch(/more than Vex's events could grant/);
    const cut = cutOf('vex-lightning-rod');
    expect(cut).not.toBe(cutOf('grinding-wheel'));
    expect(reason(base({ ...vex, deck: [{ cardId: 'capacitor', durationDeltaMs: cut }, 'spark'] }))).toBe('LEGAL');
    expect(reason(base({ deck: [{ cardId: 'strike', durationDeltaMs: cut }, 'jab'] }))).toMatch(/Kessa's events could not make/);
  });
  it('Brakka: Might from the Blood Altar, which Nettle and Orrin cannot have', () => {
    const brakka = { characterId: 'brakka' as const, deck: ['cleave', 'hack', 'gash'] };
    expect(reason(base({ ...brakka, bonus: { might: 1 } }))).toBe('LEGAL');
    expect(reason(base({ ...brakka, floor: 1, row: 4, bonus: { might: 1 } }))).toBe('LEGAL');
    expect(reason(base({ characterId: 'orrin', deck: ['shield-wall'], bonus: { might: 1 } }))).toMatch(/no event Orrin can meet .* grants Might/);
    expect(reason(base({ ...brakka, bonus: { might: 2 } }))).toMatch(/more than Brakka's events could grant/);
  });
  it('Odalys: a reload cut twice (the War Table beside the Overwound Spring), two cut cards and a drilled copy', () => {
    const odalys = { characterId: 'odalys' as const, deck: ['opening-volley', 'drill', 'probe'] };
    const r = defaultContent.rules.reloadMs;
    expect(reason(base({ ...odalys, floor: 1, row: 4, reloadMs: r - 1000 }))).toBe('LEGAL');
    expect(reason(base({ floor: 1, row: 4, reloadMs: r - 1000 }))).toMatch(/is not one Kessa's events could give/);
    const cut = cutOf('odalys-drill-yard');
    const deck = [{ cardId: 'opening-volley', durationDeltaMs: cut }, { cardId: 'drill', durationDeltaMs: cutOf('grinding-wheel') }, 'probe'];
    expect(reason(base({ ...odalys, deck }))).toBe('LEGAL');
    expect(reason(base({ deck: [{ cardId: 'strike', durationDeltaMs: -300 }, { cardId: 'jab', durationDeltaMs: -300 }] }))).toMatch(/more than Kessa's events could change/);
  });
});

describe('at most 6 copies of one card (rules.run.rivals.maxCopies)', () => {
  const copies = (n: number, entry: RivalSnapshot['deck'][number] = 'strike') => base({ floor: 3, row: 8, deck: [...Array(n).fill(entry), 'parry'] });
  it('accepts 6 copies and refuses 7, counting upgraded and duration-changed copies of the card alike', () => {
    expect(defaultContent.rules.run.rivals.maxCopies).toBe(6);
    expect(reason(copies(6))).toBe('LEGAL');
    expect(reason(copies(7))).toBe('rival: it has 7 copies of Strike; a deck may have at most 6 copies of one card');
    const mixed = base({ floor: 3, row: 8, deck: ['strike', 'strike', 'strike', 'strike', 'strike', { cardId: 'strike', upgraded: true }, { cardId: 'strike', durationDeltaMs: 500 }] });
    expect(reason(mixed)).toBe('rival: it has 7 copies of Strike; a deck may have at most 6 copies of one card');
  });
  it('the whole bundled pool keeps to it', () => {
    for (const s of defaultRivals) {
      const n = new Map<string, number>();
      for (const e of s.deck) n.set(typeof e === 'string' ? e : e.cardId, (n.get(typeof e === 'string' ? e : e.cardId) ?? 0) + 1);
      expect(Math.max(...n.values())).toBeLessThanOrEqual(6);
      expect(validateRivalSnapshot(s).ok).toBe(true);
    }
  });
});

describe('depth limits (each part alone)', () => {
  it('grow with depth, follow the character and never exceed the caps', () => {
    const a = depthLimits('kessa', 1, 4);
    expect(a).toMatchObject({ eventVisits: 2, maxCards: 13, maxUpgraded: 2, maxBonus: { block: 0, might: 1, thorns: 0, energy: 1 }, minReloadMs: 2500, durationDeltaMs: { min: -300, max: 500 } });
    const z = depthLimits('orrin', 3, 8);
    expect(z).toMatchObject({ eventVisits: 20, maxCards: 40, maxBonus: { block: 0, might: 0, thorns: 16, energy: 2 }, minReloadMs: 2000 });
    for (const c of CHARACTERS) {
      let prev = depthLimits(c, 1, 4);
      for (const [f, r] of [[1, 8], [2, 4], [2, 8], [3, 4], [3, 8]] as const) {
        const l = depthLimits(c, f, r);
        expect(l.eventVisits).toBeGreaterThanOrEqual(prev.eventVisits);
        expect(l.maxCards).toBeGreaterThanOrEqual(prev.maxCards);
        expect(l.maxCards).toBeLessThanOrEqual(40);
        expect(l.maxUpgraded).toBeLessThanOrEqual(l.maxCards);
        prev = l;
      }
    }
  });
});
