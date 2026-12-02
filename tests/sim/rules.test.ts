// DESIGN.md section 2: combat rules.
import { describe, expect, it } from 'vitest';
import { defaultContent, loadContent, stateAt } from '../../src/sim';
import { after, evs, fight, hitsOn, IDLE, plays } from './helpers';

describe('2.2 decks: trigger at start, durations, reload', () => {
  it('a card triggers the moment it starts: cost paid and effect resolved at its start time', () => {
    const r = fight(['strike'], IDLE);
    const p = plays(r, 'a')[0]!;
    expect(p).toMatchObject({ cardId: 'strike', startMs: 0, endMs: 1000, pass: 1, slot: 0, fizzled: false });
    expect(p.energySpent).toBe(1000);
    expect(evs(r, 'hit', 'b', 0)).toHaveLength(1);
    expect(after(r, 'b', 0).health).toBe(54);
  });

  it("the duration is the wait before that side's next card", () => {
    const r = fight(['strike', 'guard', 'jab'], IDLE);
    expect(plays(r, 'a').slice(0, 3).map((p) => p.startMs)).toEqual([0, 1000, 2000]);
  });

  it('after the last card the deck reloads for 3.0s, then starts again from the first card', () => {
    const r = fight(['strike', 'guard'], IDLE);
    expect(r.schedule.a.reloads[0]).toEqual({ pass: 1, startMs: 2000, endMs: 5000 });
    const p = plays(r, 'a')[2]!;
    expect(p).toMatchObject({ cardId: 'strike', pass: 2, slot: 0, startMs: 5000 });
    expect(r.schedule.a.passLengthMs).toBe(5000);
    expect(evs(r, 'reload', 'a')[0]).toMatchObject({ t: 2000, pass: 1, endMs: 5000 });
  });

  it('two decks of different lengths drift out of step', () => {
    const r = fight(['strike'], ['jab', 'jab']);
    expect(plays(r, 'a').slice(0, 3).map((p) => p.startMs)).toEqual([0, 4000, 8000]);
    expect(plays(r, 'b').slice(0, 4).map((p) => p.startMs)).toEqual([0, 1000, 5000, 6000]);
  });

  it('nothing pauses during a reload: enemy cards land, pulses happen, energy fills', () => {
    const r = fight(['envenom'], ['strike']); // a reloads 1000..4000
    // b's strike at 4000 is a new pass for b; a's poison on b ticks during a's reload
    expect(evs(r, 'poisonTick', 'b', 2000)).toHaveLength(1);
    expect(stateAt(r, 3000).a.energy).toBe(2000 - 1000 + 3000);
    expect(stateAt(r, 3000).a.position.phase).toBe('reload');
  });
});

describe('2.2 fresh start each pass', () => {
  it('Chain resets to 0 at the reload', () => {
    const r = fight(['jab', 'quick-jab'], IDLE);
    expect(after(r, 'a', 1000).chain).toBe(1);
    const reset = evs(r, 'chain', 'a').find((e) => e.reason === 'reload')!;
    expect(reset).toMatchObject({ t: 1500, chain: 0 });
  });

  it('the first card of a pass never satisfies a Link, even after a matching last card', () => {
    const r = fight(['quick-jab', 'strike'], IDLE);
    const qj = plays(r, 'a').filter((p) => p.cardId === 'quick-jab');
    expect(qj.length).toBeGreaterThanOrEqual(2);
    for (const p of qj) expect(p.conditionMet).toBe(false);
    expect(hitsOn(r, 'b', qj[1]!.startMs)).toEqual([4]);
  });

  it('an Echo as the first card of a pass does nothing (but still costs energy)', () => {
    const r = fight(['echo', 'strike'], IDLE);
    const echoes = plays(r, 'a').filter((p) => p.cardId === 'echo');
    for (const p of echoes) {
      expect(p.fizzled).toBe(false);
      expect(p.echo).toBeNull();
      expect(p.energySpent).toBe(1000);
      expect(hitsOn(r, 'b', p.startMs)).toEqual([]);
    }
  });

  it('Might, Block, energy and Primed carry over the reload', () => {
    const r = fight(['whetstone', 'prime'], IDLE);
    // pass 1: whetstone 0, prime 1000; reload 1500..4500; pass 2 whetstone at 4500
    const s = after(r, 'a', 4500);
    expect(s.might).toBe(2);
    expect(s.primed).toBe(true);
  });
});

describe('2.3 energy', () => {
  it('each side starts with 2 energy', () => {
    const r = fight(['jab'], IDLE);
    expect(r.initial.a.energy).toBe(2000);
    expect(plays(r, 'a')[0]!.energyBefore).toBe(2000);
  });

  it('energy fills smoothly at 1 per second (1 unit per ms)', () => {
    const r = fight(['jab'], IDLE);
    expect(stateAt(r, 700).a.energy).toBe(2700);
    expect(stateAt(r, 1234).a.energy).toBe(3234);
    expect(plays(r, 'a')[1]!.energyBefore).toBe(6000); // second jab at 4000
  });

  it('there is no maximum', () => {
    const r = fight(['jab'], ['jab'], { aHealth: 200, aMax: 200, bHealth: 200, bMax: 200 });
    expect(stateAt(r, 39_000).a.energy).toBe(41_000);
  });

  it('a card whose cost cannot be paid fizzles: nothing happens, no energy spent, duration passes', () => {
    const r = fight(['heavy-blow', 'avalanche', 'jab'], IDLE);
    const [hb, av, jab] = plays(r, 'a');
    expect(hb!.fizzled).toBe(false);
    expect(av).toMatchObject({ fizzled: true, energySpent: 0, energyBefore: 2000, startMs: 2000, endMs: 5000 });
    expect(evs(r, 'hit', 'b', 2000)).toEqual([]);
    expect(after(r, 'a', 2000).energy).toBe(2000);
    expect(jab!.startMs).toBe(5000);
    expect(evs(r, 'play', 'a', 2000)[0]!.fizzled).toBe(true);
  });

  it('card effects can add energy, and remove the enemy energy but never below 0', () => {
    const r = fight(['focus', 'short-circuit'], ['heavy-blow']);
    expect(evs(r, 'gainEnergy', 'a', 0)[0]!.amount).toBe(1000);
    // b paid 2 at 0, has 1000 at 1000; drained 1
    expect(evs(r, 'energyDrained', 'b', 1000)[0]!.amount).toBe(1000);
    expect(after(r, 'b', 1000).energy).toBe(0);
    const r2 = fight(['short-circuit'], ['heavy-blow']);
    expect(evs(r2, 'energyDrained', 'b', 0)[0]!.amount).toBe(0); // b had 0 after paying
    expect(after(r2, 'b', 0).energy).toBe(0);
  });
});

describe('2.4 pulses', () => {
  it('Block decays by 2 each pulse, not below 0', () => {
    const r = fight(['guard'], IDLE);
    expect(after(r, 'a', 0).block).toBe(6);
    expect(after(r, 'a', 1000).block).toBe(4);
    expect(after(r, 'a', 2000).block).toBe(2);
    expect(after(r, 'a', 3000).block).toBe(0);
    expect(evs(r, 'blockDecay', 'a', 4000)).toEqual([]);
  });

  it('there is no pulse at time 0', () => {
    const r = fight(['guard'], IDLE);
    expect(evs(r, 'blockDecay', 'a', 0)).toEqual([]);
  });

  it('Poison deals its value ignoring Block, then halves rounding down', () => {
    const r = fight(['envenom'], ['guard'], { bHealth: 60 });
    // b: 4 poison and 6 block at 0
    const ticks = evs(r, 'poisonTick', 'b').slice(0, 3);
    expect(ticks.map((e) => [e.t, e.damage, e.after.poison])).toEqual([
      [1000, 4, 2],
      [2000, 2, 1],
      [3000, 1, 0],
    ]);
    expect(ticks[0]!.after.health).toBe(56);
    expect(ticks[0]!.after.block).toBe(4); // Block decayed first, and did not absorb Poison
  });

  it('pulse order: Block decay, then Poison, then Overtime', () => {
    const r = fight(['envenom'], ['guard']);
    const at1000 = r.events.filter((e) => e.t === 1000 && e.side === 'b').map((e) => e.kind);
    expect(at1000.indexOf('blockDecay')).toBeLessThan(at1000.indexOf('poisonTick'));
  });

  it('Overtime from 40.0s deals 1, 2, 3, … ignoring Block, to both sides', () => {
    const r = fight(IDLE, IDLE);
    expect(evs(r, 'overtime', 'a', 39_000)).toEqual([]);
    expect(evs(r, 'overtime', 'a', 40_000)[0]!.damage).toBe(1);
    expect(evs(r, 'overtime', 'b', 41_000)[0]!.damage).toBe(2);
    expect(evs(r, 'overtime', 'a', 42_000)[0]!.damage).toBe(3);
    // 1+2+…+11 = 66 >= 60 at 50s for both, equal health: draw
    expect(r.endMs).toBe(50_000);
    expect(r.winner).toBe('draw');
  });

  it('Overtime ignores Block', () => {
    const r = fight(['fortify'], IDLE); // Fortify every 5s keeps a's Block above 0
    const ot = evs(r, 'overtime', 'a', 40_000)[0]!;
    expect(ot.after.block).toBeGreaterThan(0);
    expect(ot.after.health).toBe(59);
  });
});

describe('2.5 same millisecond', () => {
  it('Block landing at the same millisecond as a hit absorbs it', () => {
    const r = fight(['strike'], ['guard']);
    const hit = evs(r, 'hit', 'b', 0)[0]!;
    expect(hit).toMatchObject({ amount: 6, blocked: 6, healthDamage: 0 });
    expect(hit.after.health).toBe(60);
  });

  it('an energy drain at the same millisecond does not cause a fizzle', () => {
    // b spends all 2 energy on Heavy Blow at 0 while a drains 1 at 0
    const r = fight(['short-circuit'], ['heavy-blow']);
    expect(plays(r, 'b')[0]!.fizzled).toBe(false);
    expect(hitsOn(r, 'a', 0)).toEqual([14]);
  });

  it('"energy after paying" is judged before a same-millisecond drain', () => {
    // a: jab x3 then Bide at 3000 with 5 energy → 4 after paying → met. b drains 1 at 3000.
    const r = fight(['jab', 'jab', 'jab', 'bide'], ['jab', 'jab', 'jab', 'short-circuit']);
    const bide = plays(r, 'a')[3]!;
    expect(bide.startMs).toBe(3000);
    expect(bide.conditionMet).toBe(true);
    expect(evs(r, 'gainBlock', 'a', 3000)[0]!.amount).toBe(12);
    expect(after(r, 'a', 3000).energy).toBe(3000);
  });

  it('conditions are judged before any card effect of the millisecond (Block removed the same ms)', () => {
    // a: 2 Block from Quick Step at 0; at 300 b Shoves it away while a plays Counterweight
    const r = fight(['quick-step', 'counterweight'], ['quick-step', 'shove']);
    const cw = plays(r, 'a')[1]!;
    expect(cw.startMs).toBe(300);
    expect(cw.conditionMet).toBe(true);
    expect(hitsOn(r, 'b', 300)).toEqual([12]);
  });

  it('hit amounts are computed after self and enemy non-damage effects (Shove before Shield Bash)', () => {
    // a: Guard (6) at 0, decays to 4 at 1000; Shield Bash (Link after Guard) at 1000 = all Block.
    // b: Shove at 1000 removes 3 of a's Block first, so the bash deals 1.
    const r = fight(['guard', 'shield-bash'], ['focus', 'shove']);
    expect(plays(r, 'a')[1]!.conditionMet).toBe(true);
    expect(hitsOn(r, 'b', 1000)).toEqual([1]);
  });

  it('both sides resolve with no priority', () => {
    const r = fight(['strike'], ['strike'], { aHealth: 5, bHealth: 5 });
    expect(evs(r, 'hit', 'a', 0)).toHaveLength(1);
    expect(evs(r, 'hit', 'b', 0)).toHaveLength(1);
  });
});

describe('2.6 damage', () => {
  it('each hit is the stated amount plus Might', () => {
    const r = fight(['whetstone', 'twin-strike'], IDLE);
    expect(hitsOn(r, 'b', 1000)).toEqual([4, 4]);
  });

  it('Primed doubles every hit of the next Attack (after Might) and is removed', () => {
    const r = fight(['whetstone', 'prime', 'twin-strike'], IDLE, { aHealth: 60 });
    expect(hitsOn(r, 'b', 1500)).toEqual([8, 8]);
    expect(after(r, 'a', 1500).primed).toBe(false);
  });

  it('Primed is not used up by a fizzled Attack', () => {
    const r = fight(['prime', 'heavy-blow', 'strike'], IDLE);
    expect(plays(r, 'a')[1]!.fizzled).toBe(true);
    expect(after(r, 'a', 500).primed).toBe(true);
    expect(hitsOn(r, 'b', 2500)).toEqual([12]);
  });

  it('Primed is not used up by a non-Attack and does not stack', () => {
    const r = fight(['prime', 'guard', 'prime', 'strike', 'strike'], IDLE, { aHealth: 60 });
    // energy: 2→1 @0, 1.5→0.5 @500, 1.5→0.5 @1500, 1.0→0 @2000, 1.0→0 @3000
    expect(hitsOn(r, 'b', 2000)).toEqual([12]);
    expect(hitsOn(r, 'b', 3000)).toEqual([6]);
  });

  it('Block absorbs damage before health', () => {
    const r = fight(['heavy-blow'], ['guard']);
    expect(evs(r, 'hit', 'b', 0)[0]).toMatchObject({ amount: 14, blocked: 6, healthDamage: 8 });
  });

  it('Thorns: each hit that lands costs the attacker the defender’s Thorns (gained the same ms counts)', () => {
    const r = fight(['spiked-plate'], ['twin-strike']);
    const th = evs(r, 'thorns', 'b', 0);
    expect(th.map((e) => e.amount)).toEqual([2, 2]);
    expect(after(r, 'b', 0).health).toBe(56);
  });

  it('Thorns damage is absorbed by Block and is not affected by Might', () => {
    const r1 = fight(['spiked-plate'], ['guard', 'twin-strike']);
    // b has 4 Block at 1000 after decay; two thorns of 2 are fully absorbed
    expect(evs(r1, 'thorns', 'b', 1000).map((e) => e.blocked)).toEqual([2, 2]);
    expect(after(r1, 'b', 1000).health).toBe(60);
    const r2 = fight(['spiked-plate'], ['whetstone', 'twin-strike']);
    expect(evs(r2, 'thorns', 'b', 1000).map((e) => e.amount)).toEqual([2, 2]);
  });

  it('Thorns damage does not trigger Thorns', () => {
    const r = fight(['spiked-plate', 'strike'], ['spiked-plate', 'slam']);
    // both strike at 1500, both have 2 Thorns: exactly one thorns event per side
    expect(evs(r, 'thorns', 'a', 1500)).toHaveLength(1);
    expect(evs(r, 'thorns', 'b', 1500)).toHaveLength(1);
  });

  it('a 0-damage hit does not land, so it does not trigger Thorns', () => {
    const r = fight(['shield-bash'], ['spiked-plate']);
    expect(hitsOn(r, 'b', 0)).toEqual([0]);
    expect(evs(r, 'thorns', 'a')).toEqual([]);
  });

  it('"lose health" ignores Block', () => {
    const r = fight(['guard', 'reckless-swing'], IDLE);
    const lose = evs(r, 'loseHealth', 'a', 1000)[0]!;
    expect(lose.after).toMatchObject({ health: 58, block: 4 });
  });
});

describe('2.7 winning', () => {
  it('a side at 0 health or less at the end of a millisecond is defeated', () => {
    const r = fight(['strike'], IDLE, { bHealth: 6 });
    expect(r).toMatchObject({ winner: 'a', endMs: 0, endReason: 'knockout' });
    expect(evs(r, 'defeated', 'b')).toHaveLength(1);
  });

  it('deaths are checked only at the end of the millisecond (healing the same ms saves you)', () => {
    // b at 4 health takes 6 from a's Strike at 1000 but heals 4 (Second Wind) the same ms → 2 left
    const r = fight(['jab', 'strike'], ['jab', 'second-wind'], { bHealth: 7, bMax: 60 });
    // b: 7 - 3 (jab at 0) = 4; at 1000 heal 4 → 8, hit 6 → 2
    expect(after(r, 'b', 1000).health).toBe(2);
    expect(evs(r, 'defeated')).not.toContainEqual(expect.objectContaining({ t: 1000 }));
  });

  it('double knockout: the side with less overkill wins', () => {
    const r = fight(['strike'], ['heavy-blow'], { aHealth: 5, bHealth: 3 });
    // a → 5-14 = -9, b → 3-6 = -3
    expect(r.winner).toBe('b');
    expect(evs(r, 'defeated')).toHaveLength(2);
  });

  it('double knockout with exactly equal health is a draw', () => {
    const r = fight(['strike'], ['strike'], { aHealth: 5, bHealth: 5 });
    expect(r.winner).toBe('draw');
    expect(r.endMs).toBe(0);
  });

  it('safety stop at 120.0s: higher health wins, equal is a draw', () => {
    const content = loadContent({
      cards: defaultContent.cards,
      characters: defaultContent.characters,
      enemies: defaultContent.enemies,
      rules: { ...defaultContent.rules, overtimeStartMs: 1_000_000 },
    });
    const even = fight(['strike'], ['guard'], { content });
    expect(even).toMatchObject({ winner: 'draw', endMs: 120_000, endReason: 'safetyStop' });
    const uneven = fight(['strike'], ['quick-step'], { content, aHealth: 300, bHealth: 300 });
    expect(uneven).toMatchObject({ winner: 'a', endMs: 120_000, endReason: 'safetyStop' });
    expect(Math.max(...uneven.events.map((e) => e.t))).toBeLessThanOrEqual(120_000);
  });
});

describe('2.8 determinism', () => {
  it('the same input gives a deeply equal result', () => {
    const a = ['lunge', 'quick-jab', 'flourish', 'crescendo', 'echo', 'overload'];
    const b = ['toxic-dart', 'fester', 'catalyst', 'smoke-veil', 'plague-bloom'];
    const r1 = fight(a, b);
    const r2 = fight([...a], [...b]);
    expect(r2).toEqual(r1);
    expect(JSON.stringify(r2)).toBe(JSON.stringify(r1));
  });

  it('all times and quantities in the log are integers', () => {
    const r = fight(['lunge', 'quick-jab', 'flourish', 'crescendo', 'echo', 'overload'], ['miasma', 'catalyst']);
    const walk = (v: unknown): void => {
      if (typeof v === 'number') expect(Number.isInteger(v)).toBe(true);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(r);
  });

  it('rejects invalid input', () => {
    expect(() => fight([], IDLE)).toThrow();
    expect(() => fight(['no-such-card'], IDLE)).toThrow(/unknown card/);
    expect(() => fight(IDLE, IDLE, { aHealth: 0 })).toThrow();
    expect(() => fight(IDLE, IDLE, { aHealth: 70, aMax: 60 })).toThrow();
    expect(() => fight(IDLE, IDLE, { seed: -1 })).toThrow();
  });
});
