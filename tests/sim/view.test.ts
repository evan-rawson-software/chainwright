// stateAt (combat replay) and forecastPass (deck ordering).
import { describe, expect, it } from 'vitest';
import { forecastPass, stateAt } from '../../src/sim';
import { after, fight, IDLE, plays } from './helpers';

describe('stateAt', () => {
  const r = fight(['strike', 'guard'], ['jab']);

  it('shows the state after everything at that millisecond', () => {
    const v = stateAt(r, 0);
    expect(v.t).toBe(0);
    expect(v.a.energy).toBe(1000);
    expect(v.b.health).toBe(54);
    expect(v.a.health).toBe(57);
    expect(v.a.playsTriggered).toBe(1);
    expect(v.eventCount).toBe(r.events.filter((e) => e.t === 0).length);
    expect(v.a.position).toEqual({
      pass: 1,
      passStartMs: 0,
      passElapsedMs: 0,
      phase: 'card',
      slot: 0,
      playIndex: 0,
      phaseElapsedMs: 0,
      phaseLengthMs: 1000,
    });
  });

  it('interpolates energy smoothly between events', () => {
    expect(stateAt(r, 1).a.energy).toBe(1001);
    expect(stateAt(r, 999).a.energy).toBe(1999);
    expect(stateAt(r, 1000).a.energy).toBe(1000); // Guard paid at 1000
    expect(stateAt(r, 1750).a.energy).toBe(1750);
  });

  it('tracks the position within the pass, including the reload', () => {
    const v = stateAt(r, 1250).a.position;
    expect(v).toMatchObject({ phase: 'card', slot: 1, playIndex: 1, phaseElapsedMs: 250, passElapsedMs: 1250 });
    const rl = stateAt(r, 2500).a.position;
    expect(rl).toMatchObject({ phase: 'reload', slot: 1, phaseElapsedMs: 500, phaseLengthMs: 3000, passElapsedMs: 2500 });
    const p2 = stateAt(r, 5200).a.position;
    expect(p2).toMatchObject({ pass: 2, passStartMs: 5000, phase: 'card', slot: 0, phaseElapsedMs: 200 });
    expect(stateAt(r, 5200).a.playsTriggered).toBe(3);
  });

  it('agrees with the event log at every event time', () => {
    for (const e of r.events) {
      const v = stateAt(r, e.t);
      for (const side of ['a', 'b'] as const) {
        const { energy, ...rest } = after(r, side, e.t);
        const { energy: vEnergy, maxHealth, defeated, position, playsTriggered, ...vRest } = v[side];
        void maxHealth, void defeated, void position, void playsTriggered;
        expect(vRest).toEqual(rest);
        expect(vEnergy).toBeGreaterThanOrEqual(0);
        if (r.events.some((x) => x.t === e.t && x.side === side)) expect(vEnergy).toBe(energy);
      }
    }
  });

  it('clamps time and reports the winner and defeat only at the end', () => {
    expect(stateAt(r, -50).t).toBe(0);
    const end = stateAt(r, 10_000_000);
    expect(end.t).toBe(r.endMs);
    expect(end.winner).toBe(r.winner);
    expect(end.eventCount).toBe(r.events.length);
    const loser = r.winner === 'a' ? 'b' : 'a';
    expect(end[loser].defeated).toBe(true);
    expect(stateAt(r, r.endMs - 1).winner).toBeNull();
    expect(stateAt(r, r.endMs - 1)[loser].defeated).toBe(false);
  });
});

describe('forecastPass', () => {
  it('reports energy, fizzles and conditions per card, and the pass length', () => {
    const f = forecastPass(['lunge', 'quick-jab', 'flourish', 'overload', 'bide']);
    expect(f.passLengthMs).toBe(800 + 500 + 600 + 1000 + 2000 + 3000);
    expect(f.reloadStartMs).toBe(4900);
    expect(f.cards.map((c) => [c.cardId, c.startMs, c.energyAvailable, c.fizzles, c.conditionMet])).toEqual([
      ['lunge', 0, 2000, false, true],
      ['quick-jab', 800, 1800, false, true],
      ['flourish', 1300, 1300, false, true],
      ['overload', 1900, 900, true, null],
      ['bide', 2900, 1900, false, false],
    ]);
    expect(f.fizzleCount).toBe(1);
    expect(f.energyAtNextPass).toBe(900 + 3000 + 2000);
  });

  it('gives the energy curve as points across the reload', () => {
    const f = forecastPass(['charge-up', 'heavy-blow']);
    expect(f.energyCurve).toEqual([
      { t: 0, energy: 2000 },
      { t: 0, energy: 5000 }, // Charge Up +3
      { t: 1500, energy: 6500 },
      { t: 1500, energy: 4500 }, // Heavy Blow -2
      { t: 3500, energy: 6500 }, // reload starts
      { t: 6500, energy: 9500 }, // start of pass 2
    ]);
    for (let i = 1; i < f.energyCurve.length; i++) {
      expect(f.energyCurve[i]!.t).toBeGreaterThanOrEqual(f.energyCurve[i - 1]!.t);
    }
  });

  it('shows Links that will not trigger', () => {
    const f = forecastPass(['guard', 'quick-jab', 'quick-jab']);
    expect(f.cards.map((c) => c.conditionMet)).toEqual([null, false, true]);
  });

  it('simulates own Block and own Poison on the enemy, but no enemy interference', () => {
    expect(forecastPass(['envenom', 'lancet']).cards[1]!.conditionMet).toBe(true);
    expect(forecastPass(['brace', 'counterweight']).cards[1]!.conditionMet).toBe(true);
    expect(forecastPass(['guard', 'focus', 'focus', 'focus', 'counterweight']).cards[4]!.conditionMet).toBe(false);
    expect(forecastPass(['strike', 'echo']).cards[1]!.echo).toEqual({ cardId: 'strike', conditionMet: null });
  });

  it('matches the first pass of a real battle against a passive enemy', () => {
    const decks = [
      ['lunge', 'quick-jab', 'flourish', 'overload', 'bide'],
      ['black-draught', 'avalanche', 'echo', 'bulwark'],
      ['toxic-dart', 'fester', 'plague-bloom', 'catalyst', 'leech-vial'],
      ['parry', 'parry', 'parry', 'overload', 'stand-fast'],
    ];
    for (const deck of decks) {
      const f = forecastPass(deck);
      const real = plays(fight(deck, IDLE, { aHealth: 60, bHealth: 60 }), 'a').filter((p) => p.pass === 1);
      expect(f.cards.map((c) => [c.energyAvailable, c.fizzles, c.conditionMet])).toEqual(
        real.map((p) => [p.energyBefore, p.fizzled, p.conditionMet]),
      );
    }
  });

  it('rejects an invalid deck', () => {
    expect(() => forecastPass([])).toThrow();
    expect(() => forecastPass(['nope'])).toThrow();
  });
});
