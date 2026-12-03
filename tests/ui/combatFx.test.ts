// The combat effects plan: event log -> effect cues (pure), and the Effects setting.
import { describe, expect, it } from 'vitest';
import {
  createRng,
  defaultContent,
  nextInt,
  simulateBattle,
  stateAt,
  type BattleEvent,
  type BattleResult,
  type Combatant,
  type Content,
  type DeckEntry,
  type SideId,
  type StartingBonus,
} from '../../src/sim';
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
  bannerText,
  chargedSlotAt,
  clockRate,
  flashAt,
  healthTrail,
  hitMagnitude,
  linkedSlotsAt,
  liveCues,
  numberSize,
  planEffects,
  type Cue,
  type CueKind,
  type FxMode,
  type FxPlan,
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
    // Each hit: 5 damage, 2 of it blocked, 3 to health (three different numbers).
    const extra: BattleEvent[] = Array.from({ length: 12 }, (_, h) => ({ ...hit, hitIndex: h, amount: 5, blocked: 2, healthDamage: 3 }) as BattleEvent);
    const events = r.events.filter((e) => !(e.kind === 'hit' && e.t === t));
    const at = events.findIndex((e) => e.t === t && e.kind === 'play') + 1;
    events.splice(at, 0, ...extra);
    const plan = planEffects({ ...r, events });
    const volley = kinds(plan.cues, 'strike').filter((c) => c.start >= t && c.start < t + 1000);
    expect(volley).toHaveLength(MAX_VOLLEY);
    const folded = 12 - MAX_VOLLEY + 1;
    // A strike shows the damage to health; its second amount is what Block absorbed.
    expect(volley.slice(0, -1).every((c) => c.amount === 3 && c.extra === 2)).toBe(true);
    expect(volley[MAX_VOLLEY - 1]!.amount).toBe(3 * folded);
    expect(volley[MAX_VOLLEY - 1]!.extra).toBe(2 * folded);
    expect(volley[MAX_VOLLEY - 1]!.label).toBe(`×${folded}`);
    expect(volley.reduce((s, c) => s + c.amount, 0)).toBe(12 * 3);
    expect(volley.reduce((s, c) => s + c.extra, 0)).toBe(12 * 2);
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

  it('rate-limits bright flashes over the whole screen: both rows, the knockout and Overtime together', () => {
    const r = fight(['quick-step', 'quick-step', 'quick-step', 'brace', 'jab'], ['quick-step', 'brace', 'flicker']);
    const plan = planEffects(r);
    const flashes = plan.cues.filter((c) => c.flash).map(flashAt).sort((x, y) => x - y);
    expect(flashes.length).toBeGreaterThan(3);
    for (let k = 1; k < flashes.length; k++) expect(flashes[k]! - flashes[k - 1]!).toBeGreaterThanOrEqual(FLASH_GAP_MS);
    // The knockout always keeps its flash.
    expect(kinds(plan.cues, 'knockout')[0]!.flash).toBe(true);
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

// ----- the knockout, the time limit, Primed, and properties over random fights -----

/** Fight two combatants with some rules changed. */
function fightWith(a: Combatant, b: Combatant, rules: Partial<Content['rules']> = {}, seed = 1): BattleResult {
  return simulateBattle({ seed, a, b }, { ...defaultContent, rules: { ...defaultContent.rules, ...rules } });
}
const side = (deck: DeckEntry[], health: number, extra: Partial<Combatant> = {}): Combatant => ({ deck, health, maxHealth: Math.max(60, health), ...extra });

/** The event that brought `loser` to 0 health (the last drop from above 0 to 0 or below). */
function killingEvent(r: BattleResult, loser: SideId): number {
  let hp = r.initial[loser].health;
  let killer = -1;
  r.events.forEach((e, k) => {
    if (e.side !== loser) return;
    if (hp > 0 && e.after.health <= 0) killer = k;
    hp = e.after.health;
  });
  return killer;
}

/** When the cue describing event k lands (a strike's or Thorns' impact; otherwise its start). */
function landingOf(plan: FxPlan, r: BattleResult, k: number): number {
  const e = r.events[k]!;
  if (e.kind === 'hit') {
    // The strike cue whose volley group holds this hit: the last strike from the same millisecond starting at or before it.
    const strikes = plan.cues.filter((c) => c.kind === 'strike' && c.side === e.side && c.eventIndex <= k && r.events[c.eventIndex]!.t === e.t);
    return strikes.sort((x, y) => y.eventIndex - x.eventIndex)[0]!.impact;
  }
  const want: Partial<Record<BattleEvent['kind'], CueKind>> = { thorns: 'thornsJab', poisonTick: 'poisonTick', overtime: 'overtimeTick', loseHealth: 'selfHarm' };
  const c = plan.cues.find((x) => x.kind === want[e.kind] && x.side === e.side && r.events[x.eventIndex]!.t === e.t)!;
  return c.impact;
}

describe('the knockout', () => {
  const cases: { name: string; kind: BattleEvent['kind']; r: () => BattleResult }[] = [
    { name: 'a strike', kind: 'hit', r: () => fight(['heavy-blow'], ['focus'], { bHealth: 10 }) },
    // A has 2 health and plays Jab; B plays Guard with 3 Thorns: the Thorns kill, after the Jab lands.
    { name: 'Thorns', kind: 'thorns', r: () => fightWith(side(['jab'], 2), side(['guard'], 60, { bonus: { thorns: 3 } })) },
    // The Poison pulse kills at 1s; the enemy's Jab at the same millisecond lands later.
    { name: 'a Poison tick', kind: 'poisonTick', r: () => fightWith(side(['focus'], 2), side(['envenom', 'jab'], 60)) },
    // Overtime kills at 2s; the enemy's Jab at the same millisecond lands later.
    { name: 'Overtime', kind: 'overtime', r: () => fightWith(side(['guard'], 1), side(['focus', 'focus', 'jab'], 60), { overtimeStartMs: 2000 }) },
    // A's own card takes the last 2 health; the enemy's Jab at the same millisecond lands later.
    { name: 'its own card', kind: 'loseHealth', r: () => fightWith(side(['black-draught'], 2), side(['jab'], 60)) },
  ];
  for (const c of cases) {
    it(`lands with the cue that brought the loser to 0: ${c.name}`, () => {
      const r = c.r();
      expect(r.endReason).toBe('knockout');
      const loser: SideId = r.winner === 'a' ? 'b' : 'a';
      const k = killingEvent(r, loser);
      expect(r.events[k]!.kind).toBe(c.kind);
      for (const mode of ['full', 'reduced'] as const) {
        const plan = planEffects(r, { mode });
        expect(plan.koImpact).toBe(landingOf(plan, r, k));
        expect(kinds(plan.cues, 'knockout').every((x) => x.start === plan.koImpact)).toBe(true);
      }
      if (c.kind !== 'hit') {
        // Not the strike's impact (the old timing) when the strike is not what killed.
        const plan = planEffects(r);
        const strikes = kinds(plan.cues, 'strike').filter((x) => r.events[x.eventIndex]!.t === r.endMs);
        if (c.kind !== 'thorns') expect(strikes.some((x) => x.impact > plan.koImpact!)).toBe(true);
        else expect(plan.koImpact!).toBeGreaterThan(Math.max(...strikes.map((x) => x.impact)));
      }
    });
  }
  it('lands with the later of the two blows when both sides fall', () => {
    // A's Jab kills B (a strike); B's Thorns kill A, landing after it.
    const r = fightWith(side(['jab'], 2), side(['focus'], 1, { bonus: { thorns: 3 } }));
    expect(r.events.filter((e) => e.kind === 'defeated')).toHaveLength(2);
    const plan = planEffects(r);
    const ka = landingOf(plan, r, killingEvent(r, 'a'));
    const kb = landingOf(plan, r, killingEvent(r, 'b'));
    expect(ka).toBeGreaterThan(kb);
    expect(plan.koImpact).toBe(ka);
    expect(kinds(plan.cues, 'knockout').map((x) => x.side).sort()).toEqual(['a', 'b']);
    // One full-screen flash for the finish.
    expect(kinds(plan.cues, 'knockout').filter((x) => x.flash)).toHaveLength(1);
  });
});

describe('a fight stopped by the time limit', () => {
  // Overtime never comes, so Guard and Jab against three Guards runs to the time limit.
  const timed = (aHealth: number, bHealth: number): BattleResult =>
    fightWith(side(['guard', 'jab'], aHealth), side(['guard', 'guard', 'guard'], bHealth), { overtimeStartMs: 10_000_000 });
  it('plays no knockout: no hit-stop, no slow-motion, no cracked row', () => {
    const r = timed(60, 50);
    expect(r.endReason).toBe('safetyStop');
    for (const mode of ['full', 'reduced'] as const) {
      const plan = planEffects(r, { mode });
      expect(plan.koImpact).toBeNull();
      expect(kinds(plan.cues, 'knockout')).toHaveLength(0);
      expect(plan.cues.some((c) => c.kind === 'shake' && c.start >= r.endMs)).toBe(false);
      for (const ft of [r.endMs, r.endMs + 50, r.endMs + 500]) expect(clockRate(plan, r.endMs, ft, mode)).toBe(1);
      expect(kinds(plan.cues, 'banner')).toHaveLength(1);
    }
  });
  it('says time ran out, and who was ahead or that it is level', () => {
    const ahead = timed(60, 50);
    expect(ahead.winner).toBe('a');
    expect(bannerText(ahead.winner, ahead.endReason)).toEqual({ word: 'Victory', sub: 'Time ran out, and you had more health', tone: 'win' });
    const behind = timed(50, 60);
    expect(behind.winner).toBe('b');
    expect(bannerText(behind.winner, behind.endReason).sub).toBe('Time ran out, and the enemy had more health');
    const level = timed(60, 60);
    expect(level.winner).toBe('draw');
    expect(bannerText(level.winner, level.endReason)).toEqual({ word: 'Draw', sub: 'Time ran out with health level', tone: 'draw' });
    // A knockout still says who is down.
    expect(bannerText('a', 'knockout').sub).toBe('The enemy is down');
    expect(bannerText('b', 'knockout').sub).toBe('You are down');
    expect(planEffects(ahead).endReason).toBe('safetyStop');
  });
});

describe('the Primed charge', () => {
  const vsIdle = (deck: DeckEntry[]): BattleResult => fightWith(side(deck, 60), side(['focus'], 200));
  /** The slot marked while the side is Primed (from the Primed event until the doubled play). */
  const marked = (r: BattleResult, plan: FxPlan, from: number): number | null => chargedSlotAt(plan, 'a', from + 1);
  const doubledPlay = (r: BattleResult, from: number) => {
    const k = r.events.findIndex((e, i) => i > from && e.kind === 'primed' && e.side === 'a' && !e.primed);
    return { k, play: r.schedule.a.plays.find((p) => p.startMs === r.events[k]!.t)! };
  };
  it('marks the Attack that used Primed, not a fizzled Attack before it', () => {
    // Heavy Blow fizzles on pass 1 (no energy), so Jab gets the double.
    const r = vsIdle(['prime', 'heavy-blow', 'jab']);
    expect(r.schedule.a.plays[1]!.fizzled).toBe(true);
    const plan = planEffects(r);
    const from = r.events.findIndex((e) => e.kind === 'primed' && e.side === 'a' && e.primed);
    const { k, play } = doubledPlay(r, from);
    expect(play.slot).toBe(2);
    expect(marked(r, plan, from)).toBe(2);
    // Marked through to the doubled play, then not.
    expect(chargedSlotAt(plan, 'a', k)).toBe(2);
    expect(chargedSlotAt(plan, 'a', k + 1)).toBeNull();
    expect(chargedSlotAt(plan, 'a', from)).toBeNull();
    expect(kinds(plan.cues, 'strike').find((c) => c.eventIndex > k - 3 && c.label === '×2')?.slot).toBe(2);
  });
  it('follows an Echo that primes again, across a reload, to the Attack on the next pass', () => {
    // Strike, Prime, Echo (repeats Prime), Guard; reload; Strike on pass 2 uses it.
    const r = vsIdle(['strike', 'prime', 'echo', 'guard']);
    expect(r.schedule.a.plays[2]!.echo?.cardId).toBe('prime');
    const plan = planEffects(r);
    const from = r.events.findIndex((e) => e.kind === 'primed' && e.side === 'a' && e.primed);
    const { k, play } = doubledPlay(r, from);
    expect([play.slot, play.pass]).toEqual([0, 2]);
    // Marked from the first Prime, through the Echo and the reload.
    const reload = r.events.findIndex((e) => e.kind === 'reload' && e.side === 'a');
    expect(reload).toBeGreaterThan(from);
    expect(reload).toBeLessThan(k);
    for (const n of [from + 1, reload, reload + 1, k]) expect(chargedSlotAt(plan, 'a', n)).toBe(0);
    expect(plan.primed.a[0]).toMatchObject({ from, until: k, slot: 0, pass: 2 });
  });
  it('does not mark a card through its own fizzle on an earlier pass', () => {
    // Flurry (slot 3) fizzles at 2s on pass 1 while Primed; it uses Primed on pass 2.
    const r = fightWith(side(['bladesong', 'prime', 'parry', 'flurry'], 38), side(['guard', 'bloodroot-tonic', 'fester', 'second-wind'], 33), {}, 175);
    const fizzle = r.events.findIndex((e) => e.kind === 'play' && e.side === 'a' && e.slot === 3 && e.pass === 1);
    expect(fizzle).toBeGreaterThan(0);
    expect((r.events[fizzle] as Extract<BattleEvent, { kind: 'play' }>).fizzled).toBe(true);
    expect(r.events[fizzle]!.t).toBe(2000);
    const plan = planEffects(r);
    const used = plan.primed.a[0]!;
    expect([used.slot, used.pass]).toEqual([3, 2]);
    expect(used.from).toBeLessThan(fizzle);
    // Primed, but its tile is not marked until that fizzle is behind it.
    for (let n = used.from + 1; n <= fizzle; n++) expect(chargedSlotAt(plan, 'a', n)).toBeNull();
    for (let n = fizzle + 1; n <= used.until; n++) expect(chargedSlotAt(plan, 'a', n)).toBe(3);
    expect(chargedSlotAt(plan, 'a', used.until + 1)).toBeNull();
  });

  it('marks nothing when Primed is never used before the fight ends', () => {
    // Prime with no Attack in the deck.
    const none = vsIdle(['prime', 'guard', 'echo']);
    const plan = planEffects(none);
    expect(plan.primed.a).toEqual([]);
    for (let n = 0; n <= none.events.length; n++) expect(chargedSlotAt(plan, 'a', n)).toBeNull();
    // Primed at 0 and the enemy falls to its own card at once.
    const early = fightWith(side(['prime', 'strike'], 60), side(['black-draught'], 2));
    expect(early.endMs).toBe(0);
    const p2 = planEffects(early);
    for (let n = 0; n <= early.events.length; n++) expect(chargedSlotAt(p2, 'a', n)).toBeNull();
  });
});

// Random fights from the real card pool, as in tests/sim/symmetry.test.ts.
function randomFights(count: number, seed: number): BattleResult[] {
  const ids = defaultContent.cards.map((c) => c.id);
  const rng = createRng(seed, 11);
  const deck = (): DeckEntry[] =>
    Array.from({ length: 3 + nextInt(rng, 6) }, () => {
      const cardId = ids[nextInt(rng, ids.length)]!;
      const roll = nextInt(rng, 4);
      if (roll === 0) return { cardId, upgraded: true };
      if (roll === 1) return { cardId, durationDeltaMs: 100 * (nextInt(rng, 7) - 3) };
      return cardId;
    });
  const bonus = (): StartingBonus => ({
    block: nextInt(rng, 3) === 0 ? nextInt(rng, 16) : 0,
    might: nextInt(rng, 4) === 0 ? nextInt(rng, 3) : 0,
    thorns: nextInt(rng, 3) === 0 ? nextInt(rng, 4) : 0,
    energy: nextInt(rng, 4) === 0 ? 1 : 0,
  });
  const out: BattleResult[] = [];
  for (let i = 0; i < count; i++) {
    const health = (): number => 10 + nextInt(rng, 70);
    const reloadMs = (): number => [1000, 2000, 3000][nextInt(rng, 3)]!;
    const ha = health();
    const hb = health();
    out.push(
      simulateBattle({
        seed: i,
        a: { deck: deck(), health: ha, maxHealth: Math.max(60, ha), bonus: bonus(), reloadMs: reloadMs() },
        b: { deck: deck(), health: hb, maxHealth: Math.max(60, hb), bonus: bonus(), reloadMs: reloadMs() },
      }),
    );
  }
  return out;
}

/** Real milliseconds from the start until effects time `ft`, at `speed` (the slow-motion and hit-stop stretch it). */
function realMs(plan: FxPlan, endMs: number, ft: number, speed: number, mode: FxMode): number {
  const marks = [0, endMs, plan.koImpact ?? Infinity, (plan.koImpact ?? Infinity) + HITSTOP_MS, ft].filter((m) => m <= ft).sort((x, y) => x - y);
  let real = 0;
  for (let k = 1; k < marks.length; k++) {
    const a = marks[k - 1]!;
    const b = marks[k]!;
    if (b > a) real += (b - a) / (clockRate(plan, endMs, (a + b) / 2, mode) * speed);
  }
  return real;
}

describe('over random fights from the real card pool', () => {
  const fights = randomFights(300, 20261203);

  it('reach knockouts of every kind and time limits (so the checks below mean something)', () => {
    const killers = new Set<string>();
    for (const r of fights) {
      if (r.endReason !== 'knockout') continue;
      for (const s of ['a', 'b'] as const) if (r.events.some((e) => e.kind === 'defeated' && e.side === s)) killers.add(r.events[killingEvent(r, s)]!.kind);
    }
    expect([...killers].sort()).toEqual(expect.arrayContaining(['hit', 'poisonTick', 'thorns']));
  });

  for (const mode of ['full', 'reduced'] as const) {
    it(`${mode}: the cues add up to what the simulation did, per side`, () => {
      for (const r of fights) {
        const plan = planEffects(r, { mode });
        for (const s of ['a', 'b'] as const) {
          const ev = r.events.filter((e) => e.side === s);
          const evSum = <K extends BattleEvent['kind']>(kind: K, f: (e: Extract<BattleEvent, { kind: K }>) => number): number =>
            ev.filter((e): e is Extract<BattleEvent, { kind: K }> => e.kind === kind).reduce((n, e) => n + f(e), 0);
          const cues = plan.cues.filter((c) => c.side === s);
          const cueSum = (kind: CueKind, f: (c: Cue) => number = (c) => c.amount, pick: (c: Cue) => boolean = () => true): number =>
            cues.filter((c) => c.kind === kind && pick(c)).reduce((n, c) => n + f(c), 0);
          const got = {
            strikeDamage: cueSum('strike'),
            strikeBlocked: cueSum('strike', (c) => c.extra),
            thornsDamage: cueSum('thornsJab'),
            thornsBlocked: cueSum('thornsJab', (c) => c.extra),
            blockGained: cueSum('shieldUp'),
            blockRemoved: cueSum('shieldBreak', (c) => c.amount, (c) => c.label === 'removed'),
            blockDecayed: cueSum('blockDecay'),
            healed: cueSum('heal'),
            healthLost: cueSum('selfHarm'),
            poisonApplied: cueSum('poisonSplash'),
            poisonTicked: cueSum('poisonTick'),
            energyGained: cueSum('energyGain'),
            energyDrained: cueSum('energyDrain'),
            might: cueSum('might'),
            thornsGained: cueSum('thorns'),
            overtime: cueSum('overtimeTick'),
            links: cueSum('link', () => 1),
            chainBreaks: cueSum('chainBreak', () => 1),
          };
          let chain = r.initial[s].chain;
          let breaks = 0;
          for (const e of ev) {
            if (e.kind !== 'chain') continue;
            if (e.chain === 0 && chain > 0 && e.reason !== 'reload') breaks++;
            chain = e.chain;
          }
          const want = {
            strikeDamage: evSum('hit', (e) => e.healthDamage),
            strikeBlocked: evSum('hit', (e) => e.blocked),
            thornsDamage: evSum('thorns', (e) => e.healthDamage),
            thornsBlocked: evSum('thorns', (e) => e.blocked),
            blockGained: evSum('gainBlock', (e) => e.amount),
            blockRemoved: evSum('blockRemoved', (e) => e.amount),
            blockDecayed: evSum('blockDecay', (e) => e.amount),
            healed: evSum('heal', (e) => e.amount),
            healthLost: evSum('loseHealth', (e) => e.amount),
            poisonApplied: evSum('poisoned', (e) => e.amount),
            poisonTicked: evSum('poisonTick', (e) => e.damage),
            energyGained: evSum('gainEnergy', (e) => e.amount),
            energyDrained: evSum('energyDrained', (e) => e.amount),
            might: evSum('gainMight', (e) => e.amount),
            thornsGained: evSum('gainThorns', (e) => e.amount),
            overtime: evSum('overtime', (e) => e.damage),
            links: evSum('chain', (e) => (e.reason === 'link' ? 1 : 0)),
            chainBreaks: breaks,
          };
          expect(got, `side ${s}`).toEqual(want);
          // The health trail ends at the simulated final health.
          const final = Math.max(0, stateAt(r, r.endMs)[s].health);
          expect(healthTrail(plan.drops[s], plan.finaleEnd, final)).toBe(final);
          const replayed = plan.drops[s].reduce((h, d) => h - (d.before - d.after), r.initial[s].health) + plan.gains[s].reduce((n, g) => n + g.after - g.before, 0);
          expect(replayed).toBe(stateAt(r, r.endMs)[s].health);
        }
      }
    });

    it(`${mode}: every cue names the right side and source card`, () => {
      const pulse = new Set<CueKind>(['blockDecay', 'poisonTick', 'overtimeTick']);
      const describes: Partial<Record<CueKind, BattleEvent['kind'][]>> = {
        fire: ['play'],
        fizzle: ['play'],
        cost: ['play'],
        badge: ['play'],
        strike: ['hit'],
        thornsJab: ['thorns'],
        shieldUp: ['gainBlock'],
        shieldBreak: ['blockRemoved', 'hit'],
        blockDecay: ['blockDecay'],
        heal: ['heal'],
        selfHarm: ['loseHealth'],
        poisonSplash: ['poisoned'],
        poisonTick: ['poisonTick'],
        energyGain: ['gainEnergy'],
        energyDrain: ['energyDrained'],
        might: ['gainMight'],
        thorns: ['gainThorns'],
        primed: ['primed'],
        link: ['chain'],
        chainBreak: ['chain'],
        shake: ['hit'],
        reloadSweep: ['reload'],
        rowReset: ['reload'],
        overtimeTick: ['overtime'],
      };
      for (const r of fights) {
        const plan = planEffects(r, { mode });
        for (const c of plan.cues) {
          const want = describes[c.kind];
          if (!want) continue; // the finale: overtimeStart, knockout, banner
          const e = r.events[c.eventIndex]!;
          if (c.kind === 'shake' && c.start === plan.koImpact && c.label === 'screen' && e.kind === 'defeated') continue; // the knockout's shake
          expect(want, c.kind).toContain(e.kind);
          expect(c.side, c.kind).toBe(e.side);
          if (pulse.has(c.kind)) {
            expect(c.slot, c.kind).toBeNull();
            continue;
          }
          if (e.kind === 'play') {
            expect(c.slot).toBe(e.slot);
            continue;
          }
          if (c.kind === 'shake' || c.kind === 'reloadSweep' || c.kind === 'rowReset' || (c.kind === 'shieldBreak' && c.label === 'broken')) continue;
          // The card whose play caused it: the source's play at that millisecond.
          const source: SideId = c.kind === 'thornsJab' ? (e as Extract<BattleEvent, { kind: 'thorns' }>).source : 'source' in e ? e.source : e.side;
          expect(c.from, c.kind).toBe(source === e.side ? null : source);
          if (c.kind === 'thornsJab') continue; // Thorns come from a status, not a card
          const play = r.schedule[source].plays.find((p) => p.startMs === e.t)!;
          expect(c.slot, c.kind).toBe(play.slot);
          if ('cardId' in e) expect([play.cardId, play.echo?.cardId, 'echo']).toContain(e.cardId);
        }
      }
    });

    it(`${mode}: the rows' continuing play stops at the end, and nothing is live once the effects clock stops`, () => {
      let clipped = 0;
      for (const r of fights) {
        const plan = planEffects(r, { mode });
        expect(liveCues(plan, plan.finaleEnd)).toEqual([]);
        for (const c of plan.cues) {
          const end = c.start + c.dur;
          expect(end).toBeLessThanOrEqual(plan.finaleEnd);
          // A row's reload never plays on after the end, nor starts at or after it.
          if (c.kind === 'reloadSweep' || c.kind === 'rowReset') {
            expect(c.start).toBeLessThan(r.endMs);
            expect(end).toBeLessThanOrEqual(r.endMs);
          }
          if (c.kind === 'reloadSweep' && c.start + c.dur === r.endMs) clipped++;
        }
      }
      if (mode === 'full') expect(clipped).toBeGreaterThan(0);
    });

    it(`${mode}: everything that happened before the end plays out in full, its number shown for its whole time`, () => {
      // How long each cue's number (or words) stays up after it lands, at the least.
      const shown: Partial<Record<CueKind, number>> = {
        strike: 650,
        thornsJab: 650,
        shieldUp: 760,
        shieldBreak: 700,
        heal: 900,
        selfHarm: 700,
        poisonSplash: 760,
        poisonTick: 760,
        energyGain: 560,
        energyDrain: 520,
        might: 900,
        thorns: 900,
        primed: 900,
        overtimeTick: 700,
        chainBreak: 800,
        link: 900,
      };
      let nearEnd = 0;
      for (const r of fights) {
        const plan = planEffects(r, { mode });
        for (const c of plan.cues) {
          const min = shown[c.kind];
          if (min === undefined || c.start >= r.endMs) continue;
          // Its number is drawn: there is something to show...
          if (c.kind === 'strike' || c.kind === 'thornsJab') {
            // A hit of 0 (e.g. Long Game before any reload) has no number to draw.
            if (c.amount + c.extra === 0) {
              const e = r.events[c.eventIndex]!;
              expect(e.kind === 'hit' || e.kind === 'thorns' ? e.amount : -1).toBe(0);
              continue;
            }
          }
          else if (!(c.kind === 'shieldBreak' && c.label === 'broken')) expect(c.amount, c.kind).toBeGreaterThan(0);
          // ...and it stays up from its landing for its full time, even when that runs into the finale.
          expect(c.start + c.dur - c.impact, `${c.kind} at ${c.start} (end ${r.endMs})`).toBeGreaterThanOrEqual(min);
          if (c.start + c.dur > r.endMs) nearEnd++;
        }
        // Played out cues still end before the effects clock stops.
        expect(plan.cues.every((c) => c.start + c.dur <= plan.finaleEnd)).toBe(true);
      }
      expect(nearEnd).toBeGreaterThan(50);
    });
  }

  for (const speed of [1, 2]) {
    it(`never more than three flashes in any second of real time at ${speed}×, on the whole screen`, () => {
      let most = 0;
      for (const r of fights) {
        const plan = planEffects(r);
        const times = plan.cues
          .filter((c) => c.flash)
          .map((c) => realMs(plan, r.endMs, flashAt(c), speed, 'full'))
          .sort((x, y) => x - y);
        for (let k = 0; k < times.length; k++) {
          const inWindow = times.filter((x) => x >= times[k]! && x <= times[k]! + 1000).length;
          most = Math.max(most, inWindow);
          expect(inWindow).toBeLessThanOrEqual(3);
        }
      }
      expect(most).toBeGreaterThan(1);
    });
  }
});
