// DESIGN.md section 3: statuses, conditions, keywords and effect wording.
import { describe, expect, it } from 'vitest';
import { after, evs, fight, hitsOn, IDLE, plays } from './helpers';

describe('Link and Chain', () => {
  it('Link (after X) is met when the previous card this pass was of type X and did not fizzle', () => {
    const r = fight(['jab', 'quick-jab', 'guard', 'riposte'], IDLE);
    const [, qj, , rip] = plays(r, 'a');
    expect(qj!.conditionMet).toBe(true);
    expect(hitsOn(r, 'b', qj!.startMs)).toEqual([7]); // 4 + 3 more, one hit
    expect(rip!.conditionMet).toBe(true);
    expect(hitsOn(r, 'b', rip!.startMs)).toEqual([11]); // instead
  });

  it('Link fails after a different type', () => {
    const r = fight(['guard', 'quick-jab'], IDLE);
    expect(plays(r, 'a')[1]!.conditionMet).toBe(false);
    expect(hitsOn(r, 'b', 1000)).toEqual([4]);
  });

  it('Link fails when the previous card fizzled', () => {
    const r = fight(['avalanche', 'quick-jab'], IDLE);
    expect(plays(r, 'a')[0]!.fizzled).toBe(true);
    expect(plays(r, 'a')[1]!.conditionMet).toBe(false);
  });

  it('Chain +1 each time a Link triggers; Crescendo deals 8 plus 3 per Chain', () => {
    // energy: 2 @0, 3→2 @1000, 2.5→1.5 @1500, 2.0→0 @2000
    const r = fight(['jab', 'quick-jab', 'quick-jab', 'crescendo'], IDLE);
    expect(evs(r, 'chain', 'a').slice(0, 2).map((e) => [e.t, e.chain, e.reason])).toEqual([
      [1000, 1, 'link'],
      [1500, 2, 'link'],
    ]);
    expect(hitsOn(r, 'b', 2000)).toEqual([14]);
  });

  it('Chain resets when a Link card fails its condition', () => {
    const r = fight(['jab', 'quick-jab', 'riposte'], IDLE);
    expect(after(r, 'a', 1000).chain).toBe(1);
    expect(evs(r, 'chain', 'a', 1500)[0]).toMatchObject({ chain: 0, reason: 'linkFailed' });
  });

  it('Chain resets when any card fizzles', () => {
    const r = fight(['jab', 'quick-jab', 'avalanche'], IDLE);
    expect(plays(r, 'a')[2]!.fizzled).toBe(true);
    expect(evs(r, 'chain', 'a', 1500)[0]).toMatchObject({ chain: 0, reason: 'fizzle' });
  });

  it('non-Link cards do not change Chain', () => {
    const r = fight(['jab', 'quick-jab', 'jab', 'bladesong'], IDLE);
    expect(after(r, 'a', 1500).chain).toBe(1);
    // Bladesong: gain 1 Might per Chain
    expect(evs(r, 'gainMight', 'a', 2500)[0]!.amount).toBe(1);
  });

  it('Flourish: Link (after Attack) gains 2 Might instead of 1', () => {
    const r = fight(['jab', 'flourish', 'flourish'], IDLE);
    expect(evs(r, 'gainMight', 'a').slice(0, 2).map((e) => e.amount)).toEqual([2, 1]);
  });

  it('Follow Through and Arc Lance: "also" lines add energy on top of the damage', () => {
    const r = fight(['jab', 'follow-through'], IDLE);
    expect(hitsOn(r, 'b', 1000)).toEqual([4]);
    expect(evs(r, 'gainEnergy', 'a', 1000)[0]!.amount).toBe(1000);
    const r2 = fight(['focus', 'focus', 'arc-lance'], IDLE);
    expect(hitsOn(r2, 'b', 2000)).toEqual([18]);
    expect(evs(r2, 'gainEnergy', 'a', 2000)[0]!.amount).toBe(2000);
  });
});

describe('Opener and Closer', () => {
  it('Opener is met only by the first card of the pass', () => {
    const r = fight(['lunge', 'lunge'], IDLE);
    const [l1, l2, l3] = plays(r, 'a');
    expect([l1!.conditionMet, l2!.conditionMet, l3!.conditionMet]).toEqual([true, false, true]);
    expect(hitsOn(r, 'b', 0)).toEqual([9]);
    expect(hitsOn(r, 'b', 800)).toEqual([5]);
  });

  it('Opening Gambit deals 10 as Opener', () => {
    const r = fight(['opening-gambit'], IDLE);
    expect(hitsOn(r, 'b', 0)).toEqual([10]);
  });

  it('Closer is met only by the last card of the deck', () => {
    const r = fight(['last-word', 'last-word'], IDLE);
    expect(plays(r, 'a').slice(0, 2).map((p) => p.conditionMet)).toEqual([false, true]);
    expect(hitsOn(r, 'b', 1000)).toEqual([10]);
    const r2 = fight(['focus', 'grand-finale'], IDLE);
    expect(hitsOn(r2, 'b', 1000)).toEqual([20]);
    const r3 = fight(['stand-fast'], IDLE);
    expect(evs(r3, 'gainBlock', 'a', 0)[0]!.amount).toBe(12);
  });

  it('a one-card deck is both Opener and Closer', () => {
    const r = fight(['lunge'], IDLE);
    expect(plays(r, 'a')[0]!.conditionMet).toBe(true);
    const r2 = fight(['last-word'], IDLE);
    expect(plays(r2, 'a')[0]!.conditionMet).toBe(true);
  });
});

describe('Other conditions', () => {
  it('If you have Block: Counterweight deals 14 instead of 8', () => {
    expect(hitsOn(fight(['counterweight'], IDLE), 'b', 0)).toEqual([8]);
    expect(hitsOn(fight(['brace', 'counterweight'], IDLE), 'b', 500)).toEqual([14]);
  });

  it('If the enemy is Poisoned: Lancet deals 7, Leech Vial heals 4', () => {
    expect(hitsOn(fight(['lancet'], IDLE), 'b', 0)).toEqual([4]);
    expect(hitsOn(fight(['envenom', 'lancet'], IDLE), 'b', 1000)).toEqual([7]);
    const r = fight(['envenom', 'leech-vial'], IDLE, { aHealth: 40 });
    expect(evs(r, 'heal', 'a', 1000)[0]!.amount).toBe(4);
    const r2 = fight(['leech-vial'], IDLE, { aHealth: 40 });
    expect(evs(r2, 'heal', 'a', 0)[0]!.amount).toBe(3);
  });

  it('If you have N or more energy is judged after paying (Bide)', () => {
    expect(evs(fight(['bide'], IDLE), 'gainBlock', 'a', 0)[0]!.amount).toBe(7); // 2-1 = 1
    // Charge Up +3 at 0 → 5; Bide at 1500: 6.5 - 1 = 5.5 ≥ 4
    expect(evs(fight(['charge-up', 'bide'], IDLE), 'gainBlock', 'a', 1500)[0]!.amount).toBe(12);
    // exactly 4 after paying: jab×3 then Bide at 3000 with 5
    expect(evs(fight(['jab', 'jab', 'jab', 'bide'], IDLE), 'gainBlock', 'a', 3000)[0]!.amount).toBe(12);
    // 3 after paying is not enough: jab×2 then Bide at 2000 with 4
    expect(evs(fight(['jab', 'jab', 'bide'], IDLE), 'gainBlock', 'a', 2000)[0]!.amount).toBe(7);
  });
});

describe('Cost "all"', () => {
  it('spends every whole point (keeping the fraction) and scales with energy spent', () => {
    const r = fight(['quick-step', 'overload'], IDLE);
    const ov = plays(r, 'a')[1]!;
    expect(ov).toMatchObject({ startMs: 300, energyBefore: 2300, energySpent: 2000, fizzled: false });
    expect(hitsOn(r, 'b', 300)).toEqual([8]);
    expect(after(r, 'a', 300).energy).toBe(300);
  });

  it('needs at least 1 energy, otherwise it fizzles', () => {
    // parry ×3 drains to 0.5 by 1500
    const r = fight(['parry', 'parry', 'parry', 'overload'], IDLE);
    const ov = plays(r, 'a')[3]!;
    expect(ov).toMatchObject({ startMs: 1500, energyBefore: 500, fizzled: true, energySpent: 0 });
    expect(hitsOn(r, 'b', 1500)).toEqual([]);
  });

  it('Primed doubles Overload, and Might is added per hit', () => {
    const r = fight(['prime', 'overload'], IDLE);
    // 2→1 @0; @500 1.5 → spend 1 → 4 × 2
    expect(hitsOn(r, 'b', 500)).toEqual([8]);
    const r2 = fight(['whetstone', 'overload'], IDLE);
    // 2→1 @0; @1000 2 → spend 2 → 8 + 1 Might
    expect(hitsOn(r2, 'b', 1000)).toEqual([9]);
  });
});

describe('Echo', () => {
  it('repeats the previous card’s effect', () => {
    const r = fight(['strike', 'echo'], IDLE);
    expect(hitsOn(r, 'b', 1000)).toEqual([6]);
    expect(plays(r, 'a')[1]!.echo).toEqual({ cardId: 'strike', conditionMet: null });
  });

  it('amounts are computed fresh (Might gained since counts)', () => {
    const r = fight(['whetstone', 'echo', 'strike', 'echo'], IDLE, { aHealth: 60 });
    // whetstone @0 (+1), echo @1000 repeats it (+1) → Might 2; strike @1500 → 8; echo @2500 → 8
    expect(after(r, 'a', 1000).might).toBe(2);
    expect(hitsOn(r, 'b', 1500)).toEqual([8]);
    expect(hitsOn(r, 'b', 2500)).toEqual([8]);
  });

  it('copies whether the condition was met', () => {
    const r = fight(['lunge', 'echo'], IDLE);
    expect(hitsOn(r, 'b', 800)).toEqual([9]); // Opener result copied though Echo is not first
    expect(plays(r, 'a')[1]!.echo).toEqual({ cardId: 'lunge', conditionMet: true });
    const r2 = fight(['jab', 'quick-jab', 'echo'], IDLE);
    expect(hitsOn(r2, 'b', 1500)).toEqual([7]);
  });

  it('does not change Chain', () => {
    const r = fight(['jab', 'quick-jab', 'echo'], IDLE);
    expect(evs(r, 'chain', 'a', 1500)).toEqual([]);
    expect(after(r, 'a', 1500).chain).toBe(1);
  });

  it('two Echoes in a row repeat the same card twice', () => {
    const r = fight(['strike', 'echo', 'echo'], IDLE, { aHealth: 60 });
    // 2→1 @0; 2→1 @1000; 1.5→0.5 @1500
    expect(hitsOn(r, 'b', 1000)).toEqual([6]);
    expect(hitsOn(r, 'b', 1500)).toEqual([6]);
    expect(plays(r, 'a')[2]!.echo).toEqual({ cardId: 'strike', conditionMet: null });
  });

  it('after a fizzled card it does nothing, still costs energy, and is not a fizzle', () => {
    const r = fight(['avalanche', 'echo'], IDLE);
    const e = plays(r, 'a')[1]!;
    expect(e).toMatchObject({ fizzled: false, echo: null, energySpent: 1000 });
    expect(hitsOn(r, 'b', e.startMs)).toEqual([]);
  });

  it('an Echo after an Echo that did nothing also does nothing', () => {
    const r = fight(['avalanche', 'echo', 'echo'], IDLE);
    expect(plays(r, 'a')[2]!.echo).toBeNull();
  });

  it('can itself fizzle when its cost cannot be paid', () => {
    // parry ×3 leaves 0.5 energy at 1500
    const r = fight(['parry', 'parry', 'parry', 'echo'], IDLE);
    expect(plays(r, 'a')[3]).toMatchObject({ fizzled: true, startMs: 1500, echo: null });
    expect(evs(r, 'gainBlock', 'a', 1500)).toEqual([]);
  });

  it('a card after an Echo sees the Echo (a Skill) as the previous card', () => {
    const r = fight(['focus', 'echo', 'fester'], IDLE);
    expect(plays(r, 'a')[2]!.conditionMet).toBe(true);
  });

  it('repeats an Overload with the energy that Overload spent, without spending more', () => {
    const r = fight(['overload', 'echo'], IDLE);
    expect(hitsOn(r, 'b', 0)).toEqual([8]);
    expect(hitsOn(r, 'b', 1000)).toEqual([8]);
    expect(plays(r, 'a')[1]!.energySpent).toBe(1000);
  });

  it('repeats self, enemy and energy effects (Black Draught, Toxic Dart)', () => {
    const r = fight(['black-draught', 'echo'], IDLE);
    expect(after(r, 'a', 1000).health).toBe(56);
    expect(evs(r, 'gainEnergy', 'a', 1000)[0]!.amount).toBe(4000);
    const r2 = fight(['toxic-dart', 'echo'], IDLE);
    expect(after(r2, 'b', 500).poison).toBe(4);
  });
});

describe('Effect wording (3.4)', () => {
  it('"half your Block" rounds down', () => {
    // Brace 3 @0, Quick Step +2 @500 = 5, Focus @800, decay @1000 → 3,
    // Shield Bash @1800 after a Skill (Link fails) → floor(3 / 2) = 1
    const r = fight(['brace', 'quick-step', 'focus', 'shield-bash'], IDLE);
    expect(plays(r, 'a')[3]!.conditionMet).toBe(false);
    expect(hitsOn(r, 'b', 1800)).toEqual([1]);
  });

  it('"Double your Block" adds the current Block', () => {
    const r = fight(['shield-wall', 'bulwark'], IDLE);
    // 8 @0, decays to 6 @1000; Bulwark @1200 (cost 2: 2-1+1.2 = 2.2) → 12
    expect(evs(r, 'gainBlock', 'a', 1200)[0]!.amount).toBe(6);
    expect(after(r, 'a', 1200).block).toBe(12);
  });

  it('"Double the enemy\'s Poison" adds the current Poison', () => {
    const r = fight(['charge-up', 'miasma', 'plague-bloom'], IDLE);
    // Miasma @1500 → 4; pulses 2000 (4→3), 3000 (3→2), 4000 (2→1); Plague Bloom @4500 → +1
    const pb = evs(r, 'poisoned', 'b', 4500)[0]!;
    expect(pb.amount).toBe(1);
    expect(pb.after.poison).toBe(2);
  });

  it('Catalyst deals four times the enemy’s Poison (plus Might)', () => {
    const r = fight(['miasma', 'catalyst'], IDLE);
    // 4 poison @0, ticks at 1000, 2000, 3000 → 1; Catalyst @3000 (after the pulse) → 4
    expect(hitsOn(r, 'b', 3000)).toEqual([4]);
  });

  it('healing cannot exceed maximum health', () => {
    const r = fight(['second-wind'], IDLE, { aHealth: 58, aMax: 60 });
    expect(evs(r, 'heal', 'a', 0)[0]!.amount).toBe(2);
    expect(after(r, 'a', 0).health).toBe(60);
  });

  it('"Lose N health" can defeat you', () => {
    const r = fight(['black-draught'], IDLE, { aHealth: 2 });
    expect(r.winner).toBe('b');
    expect(r.endMs).toBe(0);
  });

  it('Thorns accumulate (Spiked Plate twice)', () => {
    const r = fight(['spiked-plate', 'spiked-plate'], IDLE);
    expect(after(r, 'a', 1500).thorns).toBe(4);
  });

  it('Shove removes up to 3 of the enemy Block before its own hit', () => {
    const r = fight(['shove'], ['guard']);
    expect(evs(r, 'blockRemoved', 'b', 0)[0]!.amount).toBe(3);
    expect(evs(r, 'hit', 'b', 0)[0]).toMatchObject({ amount: 3, blocked: 3, healthDamage: 0 });
  });
});
