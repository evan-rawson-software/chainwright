// The combat effects plan: event log -> effect cues (pure), and the Effects setting.
import { describe, expect, it } from 'vitest';
import type { BattleEvent, BattleResult } from '../../src/sim';
import {
  EVENT_HANDLING,
  FINALE_MS,
  FLASH_GAP_MS,
  HITSTOP_MS,
  MAX_VOLLEY,
  SLOWMO_RATE,
  TRAVEL_MS,
  VOLLEY_GAP_MS,
  advanceClock,
  healthTrail,
  hitMagnitude,
  linkedSlotsAt,
  liveCues,
  nextAttackSlot,
  numberSize,
  planEffects,
  type Cue,
  type CueKind,
} from '../../src/ui/combatFx';
import { FX_KEY, loadFxMode, saveFxMode } from '../../src/ui/fxSetting';
import type { KeyValueStore } from '../../src/ui/storage';
import { fight } from '../sim/helpers';

const kinds = (cues: Cue[], kind: CueKind): Cue[] => cues.filter((c) => c.kind === kind);

/** Fights that between them emit every event kind the simulation has. */
const FIGHTS: BattleResult[] = [
  fight(['prime', 'heavy-blow', 'guard'], ['spiked-plate', 'shield-wall', 'thousand-cuts']),
  fight(['quick-jab', 'quick-jab', 'quick-jab', 'flurry', 'feint'], ['bramble-guard', 'guard', 'slam'], { seed: 3 }),
  fight(['toxic-dart', 'smoke-veil', 'envenom', 'fester', 'leech-vial', 'black-draught'], ['short-circuit', 'shove', 'whetstone', 'guard']),
  fight(['guard', 'brace', 'shield-wall'], ['guard', 'brace', 'shield-wall'], { aHealth: 30, bHealth: 30 }),
  fight(['prime', 'strike', 'twin-strike'], ['jab'], { bHealth: 20 }),
  fight(['lunge', 'last-word', 'stand-fast'], ['charge-up', 'overload'], { seed: 9 }),
  fight(['guard', 'guard'], ['shove']),
];

describe('planEffects', () => {
  it('decides every event kind the simulation emits: a cue, or deliberately ignored', () => {
    const seen = new Set<string>();
    for (const r of FIGHTS) for (const e of r.events) seen.add(e.kind);
    // The fights above reach every kind (so the check below is meaningful).
    expect([...seen].sort()).toEqual(Object.keys(EVENT_HANDLING).sort());
    const expected: Partial<Record<BattleEvent['kind'], CueKind[]>> = {
      play: ['fire', 'fizzle'],
      hit: ['strike'],
      thorns: ['thornsJab'],
      gainBlock: ['shieldUp'],
      blockRemoved: ['shieldBreak'],
      blockDecay: ['blockDecay'],
      heal: ['heal'],
      loseHealth: ['selfHarm'],
      poisoned: ['poisonSplash'],
      poisonTick: ['poisonTick'],
      gainEnergy: ['energyGain'],
      energyDrained: ['energyDrain'],
      gainMight: ['might'],
      gainThorns: ['thorns'],
      primed: ['primed', 'strike'],
      chain: ['link', 'chainBreak'],
      reload: ['reloadSweep', 'rowReset'],
      overtime: ['overtimeStart', 'overtimeTick'],
      defeated: ['knockout'],
    };
    for (const kind of Object.keys(EVENT_HANDLING) as BattleEvent['kind'][]) {
      if (EVENT_HANDLING[kind] !== 'cue') continue;
      // An event that changed something (a gain or removal of 0 is deliberately not drawn).
      const r = FIGHTS.find((f) => f.events.some((e) => e.kind === kind && (!('amount' in e) || e.amount > 0)))!;
      const plan = planEffects(r);
      const want = expected[kind]!;
      expect(plan.cues.some((c) => want.includes(c.kind)), kind).toBe(true);
    }
  });

  it('marks a fizzle as a dud, distinct from a card that fired', () => {
    const r = FIGHTS[0]!; // Heavy Blow fizzles at 0.5s
    const plan = planEffects(r);
    const fz = kinds(plan.cues, 'fizzle').find((c) => c.side === 'a')!;
    expect(fz.start).toBe(500);
    expect(fz.slot).toBe(1);
    expect(kinds(plan.cues, 'fire').some((c) => c.side === 'a' && c.start === 500)).toBe(false);
  });

  it('lands a multi-hit card as a volley with staggered impacts', () => {
    const r = fight(['thousand-cuts'], ['focus'], { bHealth: 60 });
    const plan = planEffects(r);
    const first = kinds(plan.cues, 'strike').filter((c) => c.start < 1500);
    expect(first).toHaveLength(6);
    expect(first.map((c) => c.impact)).toEqual([0, 1, 2, 3, 4, 5].map((h) => TRAVEL_MS + h * VOLLEY_GAP_MS));
    expect(first.every((c) => c.from === 'a' && c.side === 'b' && c.tone === 'attack' && c.slot === 0)).toBe(true);
  });

  it('caps a volley, folding the extra hits into the last one', () => {
    const r = fight(['twin-strike'], ['focus']);
    const hit = r.events.find((e) => e.kind === 'hit')!;
    const t = hit.t;
    const extra: BattleEvent[] = Array.from({ length: 12 }, (_, h) => ({ ...hit, hitIndex: h, amount: 2, blocked: 0, healthDamage: 2 }) as BattleEvent);
    const events = r.events.filter((e) => !(e.kind === 'hit' && e.t === t));
    const at = events.findIndex((e) => e.t === t && e.kind === 'play') + 1;
    events.splice(at, 0, ...extra);
    const plan = planEffects({ ...r, events });
    const volley = kinds(plan.cues, 'strike').filter((c) => c.start >= t && c.start < t + 1000);
    expect(volley).toHaveLength(MAX_VOLLEY);
    expect(volley[MAX_VOLLEY - 1]!.amount).toBe(2 * (12 - MAX_VOLLEY + 1));
    expect(volley[MAX_VOLLEY - 1]!.label).toBe(`×${12 - MAX_VOLLEY + 1}`);
  });

  it('coalesces same-millisecond events of one kind on one side into one cue', () => {
    const r = fight(['guard', 'focus'], ['focus']);
    const gain = r.events.find((e) => e.kind === 'gainBlock')!;
    const events = [...r.events];
    const at = events.indexOf(gain);
    events.splice(at + 1, 0, { ...gain }, { ...gain });
    const plan = planEffects({ ...r, events });
    const shields = kinds(plan.cues, 'shieldUp').filter((c) => c.start === gain.t && c.side === gain.side);
    expect(shields).toHaveLength(1);
    expect(shields[0]!.amount).toBe(3 * (gain as Extract<BattleEvent, { kind: 'gainBlock' }>).amount);
  });

  it('keeps both sides apart at the same millisecond (a pulse hurting both)', () => {
    const r = fight(['envenom', 'guard'], ['envenom', 'guard']);
    const plan = planEffects(r);
    const ticks = kinds(plan.cues, 'poisonTick');
    const at = ticks[0]!.start;
    expect(ticks.filter((c) => c.start === at).map((c) => c.side).sort()).toEqual(['a', 'b']);
  });

  it('scales a hit with its share of the target maximum health', () => {
    expect(hitMagnitude(0, 60)).toBe(0);
    expect(hitMagnitude(3, 60)).toBeLessThan(hitMagnitude(12, 60));
    expect(hitMagnitude(12, 60)).toBeLessThan(hitMagnitude(12, 30));
    expect(hitMagnitude(60, 60)).toBe(1);
    expect(numberSize(3, 60)).toBeLessThan(numberSize(20, 60));
    expect(numberSize(200, 60)).toBe(44);
    // Small hits do not shake; big ones shake the panel; very big ones the screen.
    const small = planEffects(fight(['jab'], ['focus'], { bHealth: 60 }));
    expect(kinds(small.cues, 'shake').filter((c) => c.label !== 'screen' || c.start < small.koImpact! - 1)).toHaveLength(0);
    const big = planEffects(fight(['prime', 'heavy-blow'], ['focus'], { bHealth: 100, bMax: 100 }));
    const shakes = kinds(big.cues, 'shake');
    expect(shakes.some((c) => c.side === 'b' && c.label === 'screen')).toBe(true);
    // Primed doubles the hit: marked as charged.
    expect(kinds(big.cues, 'strike').some((c) => c.label === '×2')).toBe(true);
  });

  it('rate-limits bright flashes to fewer than three a second, even at 2×', () => {
    const r = fight(['quick-step', 'quick-step', 'quick-step', 'brace', 'jab'], ['quick-step', 'brace', 'flicker']);
    const plan = planEffects(r);
    for (const side of ['a', 'b'] as const) {
      const flashes = plan.cues.filter((c) => c.flash && c.side === side && c.kind !== 'knockout' && c.kind !== 'overtimeStart').map((c) => c.start);
      for (let k = 1; k < flashes.length; k++) expect(flashes[k]! - flashes[k - 1]!).toBeGreaterThanOrEqual(FLASH_GAP_MS);
    }
    expect(FLASH_GAP_MS / 2).toBeGreaterThan(1000 / 3);
  });

  it('turns Links into a chain on the row and breaks it when the Chain resets', () => {
    const r = fight(['jab', 'quick-jab', 'quick-jab', 'quick-jab'], ['focus'], { bHealth: 200, bMax: 200 });
    const plan = planEffects(r);
    const links = kinds(plan.cues, 'link').filter((c) => c.side === 'a');
    expect(links.slice(0, 3).map((c) => [c.slot, c.extra])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    expect(links[2]!.mag).toBeGreaterThan(links[0]!.mag);
    const third = r.events.findIndex((e) => e.kind === 'chain' && e.side === 'a' && e.chain === 3);
    expect(linkedSlotsAt(plan, 'a', third + 1).map((l) => l.slot)).toEqual([1, 2, 3]);
    // After the reload the row's chain is gone (a quiet reset, not a break).
    const reset = plan.chainResets.a[0]!;
    expect(linkedSlotsAt(plan, 'a', reset + 1)).toEqual([]);
    expect(kinds(plan.cues, 'chainBreak')).toHaveLength(0);
    // A fizzle mid-chain snaps it.
    const broken = planEffects(fight(['quick-jab', 'quick-jab', 'quick-jab', 'quick-jab', 'avalanche'], ['focus'], { bHealth: 200, bMax: 200 }));
    const snap = kinds(broken.cues, 'chainBreak').find((c) => c.side === 'a');
    expect(snap?.extra).toBeGreaterThan(0);
  });

  it('gives the knockout a finale and a banner after the last impact', () => {
    const r = fight(['heavy-blow'], ['focus'], { bHealth: 10 });
    expect(r.endReason).toBe('knockout');
    const plan = planEffects(r);
    expect(plan.koImpact).toBe(r.endMs + TRAVEL_MS);
    const ko = kinds(plan.cues, 'knockout');
    expect(ko.map((c) => c.side)).toEqual(['b']);
    const banner = kinds(plan.cues, 'banner')[0]!;
    expect(banner.label).toBe('a');
    expect(banner.start).toBeGreaterThan(plan.koImpact!);
    expect(plan.finaleEnd).toBe(banner.start + banner.dur);
    expect(plan.finaleEnd - r.endMs).toBeLessThanOrEqual(FINALE_MS);
  });

  it('reduced: no shakes, no flashes, nothing travels; off: no cues', () => {
    const r = fight(['prime', 'heavy-blow', 'twin-strike'], ['spiked-plate', 'guard'], { bHealth: 40 });
    const calm = planEffects(r, { mode: 'reduced' });
    expect(kinds(calm.cues, 'shake')).toHaveLength(0);
    expect(calm.cues.some((c) => c.flash)).toBe(false);
    expect(kinds(calm.cues, 'strike').every((c) => c.impact === c.start)).toBe(true);
    expect(calm.cues.length).toBeGreaterThan(0);
    const off = planEffects(r, { mode: 'off' });
    expect(off.cues).toHaveLength(0);
    // The static displays (health trail, chain) still have their data.
    expect(off.drops.b.length).toBeGreaterThan(0);
  });

  it('finds the cues live at a time from the sorted list', () => {
    const r = FIGHTS[1]!;
    const plan = planEffects(r);
    for (const t of [0, 500, 1234, 3000, r.endMs, r.endMs + 400]) {
      const brute = plan.cues.filter((c) => c.start <= t && t < c.start + c.dur);
      expect(liveCues(plan, t)).toEqual(brute);
    }
  });
});

describe('the effects clock', () => {
  const r = fight(['jab'], ['focus'], { bHealth: 10 });
  const plan = planEffects(r);
  it('runs twice as fast at 2×, so every effect takes half the time', () => {
    expect(advanceClock(plan, r.endMs, 100, 200, 1, 'full')).toBe(300);
    expect(advanceClock(plan, r.endMs, 100, 200, 2, 'full')).toBe(500);
    expect(advanceClock(plan, r.endMs, 100, 0, 2, 'full')).toBe(100); // paused: no time passes
  });
  it('slows the finishing blow, holds the impact, then plays the finale and stops', () => {
    const atEnd = advanceClock(plan, r.endMs, r.endMs, 100, 1, 'full');
    expect(atEnd).toBeCloseTo(r.endMs + 100 * SLOWMO_RATE);
    const real = (TRAVEL_MS / SLOWMO_RATE + HITSTOP_MS / 0.2) / 2; // at 2×
    expect(advanceClock(plan, r.endMs, r.endMs, real, 2, 'full')).toBeCloseTo(plan.koImpact! + HITSTOP_MS);
    expect(advanceClock(plan, r.endMs, r.endMs, 60000, 1, 'full')).toBe(plan.finaleEnd);
    // No slow-motion in reduced; off stops at the end.
    expect(advanceClock(plan, r.endMs, r.endMs, 100, 1, 'reduced')).toBe(r.endMs + 100);
    expect(advanceClock(plan, r.endMs, r.endMs - 50, 100, 1, 'off')).toBe(r.endMs);
  });
});

describe('static displays', () => {
  it('trails lost health, holding then catching up', () => {
    const drops = [{ t: 1000, before: 50, after: 30 }];
    expect(healthTrail(drops, 999, 50)).toBe(50);
    expect(healthTrail(drops, 1000, 30)).toBe(50);
    expect(healthTrail(drops, 1300, 30)).toBe(50);
    const mid = healthTrail(drops, 1550, 30);
    expect(mid).toBeGreaterThan(30);
    expect(mid).toBeLessThan(50);
    expect(healthTrail(drops, 3000, 30)).toBe(30);
    // Reduced motion: the segment holds, then goes, without sliding.
    expect(healthTrail(drops, 1550, 30, true)).toBe(50);
    expect(healthTrail(drops, 3000, 30, true)).toBe(30);
  });
  it('finds the next Attack for the Primed charge, wrapping to the next pass', () => {
    expect(nextAttackSlot(['skill', 'guard', 'attack', 'skill'], 0)).toBe(2);
    expect(nextAttackSlot(['attack', 'guard', 'skill'], 1)).toBe(0);
    expect(nextAttackSlot(['guard', 'skill'], 0)).toBeNull();
  });
});

describe('the Effects setting', () => {
  const mem = (): KeyValueStore & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
  };
  it('defaults from the system preference and remembers a choice under its own key', () => {
    const s = mem();
    expect(loadFxMode(false, () => s)).toBe('full');
    expect(loadFxMode(true, () => s)).toBe('reduced');
    expect(saveFxMode('off', () => s)).toBe(true);
    expect(s.data.get(FX_KEY)).toBe('off');
    expect(loadFxMode(false, () => s)).toBe('off');
    s.data.set(FX_KEY, 'loud');
    expect(loadFxMode(false, () => s)).toBe('full');
  });
  it('survives storage that is missing or throws', () => {
    const bad: KeyValueStore = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => undefined,
    };
    expect(loadFxMode(true, () => bad)).toBe('reduced');
    expect(saveFxMode('full', () => bad)).toBe(false);
    expect(loadFxMode(false, () => null)).toBe('full');
    expect(
      loadFxMode(false, () => {
        throw new Error('no');
      }),
    ).toBe('full');
  });
});
