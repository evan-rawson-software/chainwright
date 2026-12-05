// DESIGN.md 3.4: the value sources added with the Stage 3 Part B cards — "for each Reload",
// "for each card before this one", "the next card's cost" and "your Thorns" — and the 2.8 cap and
// determinism with the new cards.
import { describe, expect, it } from 'vitest';
import {
  defaultContent,
  forecastPass,
  loadContent,
  simulateBattle,
  type BattleResult,
  type CardDef,
  type Combatant,
  type DeckEntry,
  type StartingBonus,
} from '../../src/sim';
import { after, evs, fight, hitsOn, IDLE, plays } from './helpers';

const CAP = defaultContent.rules.statCap;

/** Side a with a deck and optional starting bonus / reload, against an idle enemy. */
const solo = (deck: DeckEntry[], extras: { bonus?: StartingBonus; reloadMs?: number } = {}, b: string[] = IDLE): BattleResult =>
  simulateBattle({
    seed: 1,
    a: { deck, health: 60, maxHealth: 60, ...extras },
    b: { deck: b, health: 60, maxHealth: 60 },
  });

describe('for each Reload', () => {
  it('is 0 on the first pass and goes up by 1 at each reload (Patient Strike: 6, plus 2 for each Reload)', () => {
    // 1.2s card + 3.0s reload: plays at 0, 4200, 8400
    const r = fight(['patient-strike'], IDLE, { bHealth: 999 });
    expect(plays(r, 'a').slice(0, 3).map((p) => [p.startMs, p.pass])).toEqual([
      [0, 1],
      [4200, 2],
      [8400, 3],
    ]);
    expect([hitsOn(r, 'b', 0), hitsOn(r, 'b', 4200), hitsOn(r, 'b', 8400)]).toEqual([[6], [8], [10]]);
  });

  it('counts this side’s own reloads, on its own reload length', () => {
    const r = solo(['patient-strike'], { reloadMs: 1000 });
    // 1.2s card + 1.0s reload: the second play is at 2200 and has seen one reload
    expect(hitsOn(r, 'b', 2200)).toEqual([8]);
    // The enemy's reloads do not count: a one-card enemy deck reloads every 4s.
    const r2 = solo(['jab', 'jab', 'jab', 'jab', 'jab', 'patient-strike'], {}, ['focus']);
    expect(plays(r2, 'b').filter((p) => p.startMs <= 5000).length).toBeGreaterThan(1);
    expect(hitsOn(r2, 'b', 5000)).toEqual([6]);
  });

  it('adds to Block, Poison, Might, Thorns, energy and healing (Hold Ground, Slow Brew, Battle Trance, Briar Crown, Bloodroot Tonic, Field Dressing)', () => {
    const second = (deck: string[], kind: Parameters<typeof evs>[1], side: 'a' | 'b' = 'a') => {
      const r = fight(deck, IDLE, { aHealth: 40, bHealth: 999, bMax: 999 });
      const p = plays(r, 'a').find((x) => x.pass === 2)!;
      return (evs(r, kind, side, p.startMs)[0] as { amount: number }).amount;
    };
    expect(second(['hold-ground'], 'gainBlock')).toBe(8 + 2);
    expect(second(['slow-brew'], 'poisoned', 'b')).toBe(2 + 1);
    expect(second(['battle-trance'], 'gainMight')).toBe(2 + 1);
    expect(second(['briar-crown'], 'gainThorns')).toBe(2 + 2);
    expect(second(['bloodroot-tonic'], 'gainEnergy')).toBe((2 + 1) * 1000);
    expect(second(['field-dressing'], 'heal')).toBe(3 + 1);
  });

  it('Long Game deals nothing on the first pass, 4 per Reload after', () => {
    const r = fight(['long-game'], IDLE, { bHealth: 999, bMax: 999 });
    const ps = plays(r, 'a');
    expect(hitsOn(r, 'b', ps[0]!.startMs)).toEqual([0]);
    expect(hitsOn(r, 'b', ps[1]!.startMs)).toEqual([4]);
    expect(hitsOn(r, 'b', ps[2]!.startMs)).toEqual([8]);
  });

  it('an Echo reads the Reloads when it resolves', () => {
    const r = fight(['focus', 'patient-strike', 'echo'], IDLE, { bHealth: 999, bMax: 999 });
    const second = plays(r, 'a').filter((p) => p.pass === 2);
    expect(hitsOn(r, 'b', second[1]!.startMs)).toEqual([8]);
    expect(hitsOn(r, 'b', second[2]!.startMs)).toEqual([8]);
  });

  it('the forecast covers the first pass, where it is 0', () => {
    const f = forecastPass(['charge-up', 'long-infusion']);
    expect(f.cards[1]!.fizzles).toBe(false);
  });
});

describe('for each card before this one', () => {
  it('counts the cards ahead of it in the deck (Tempo Cut: 3, plus 1 for each card before this one)', () => {
    const r = fight(['tempo-cut', 'jab', 'jab', 'tempo-cut'], IDLE);
    expect(hitsOn(r, 'b', 0)).toEqual([3]);
    expect(hitsOn(r, 'b', 2500)).toEqual([6]);
  });

  it('counts a fizzled card too', () => {
    const r = fight(['avalanche', 'tempo-cut'], IDLE);
    expect(plays(r, 'a')[0]!.fizzled).toBe(true);
    expect(hitsOn(r, 'b', 3000)).toEqual([4]);
  });

  it('is the same on every pass', () => {
    const r = fight(['jab', 'tempo-cut'], IDLE);
    const tempo = plays(r, 'a').filter((p) => p.cardId === 'tempo-cut').slice(0, 2);
    expect(tempo.map((p) => hitsOn(r, 'b', p.startMs))).toEqual([[4], [4]]);
  });

  it('an Echo counts from its own position', () => {
    const r = fight(['tempo-cut', 'echo'], IDLE);
    expect(hitsOn(r, 'b', 0)).toEqual([3]);
    expect(hitsOn(r, 'b', 500)).toEqual([4]);
  });

  it('drives Block, Poison, energy and multiples (Rear Guard, Cumulative Dose, Procession, Last Bastion, Unbroken Line)', () => {
    const deck = ['jab', 'jab', 'jab', 'jab', 'rear-guard'];
    expect(evs(fight(deck, IDLE), 'gainBlock', 'a', 4000)[0]!.amount).toBe(3 + 4);
    // 1, plus 1 for each 2 cards before: floor(4 / 2) = 2 at slot 4, floor(3 / 2) = 1 at slot 3
    expect(evs(fight(['jab', 'jab', 'jab', 'jab', 'cumulative-dose'], IDLE), 'poisoned', 'b', 4000)[0]!.amount).toBe(1 + 2);
    expect(evs(fight(['jab', 'jab', 'jab', 'cumulative-dose'], IDLE), 'poisoned', 'b', 3000)[0]!.amount).toBe(1 + 1);
    // floor(5 / 2) = 2, plus 1
    expect(evs(fight(['jab', 'jab', 'jab', 'jab', 'jab', 'procession'], IDLE), 'gainEnergy', 'a', 5000)[0]!.amount).toBe(3000);
    expect(evs(fight(['jab', 'jab', 'jab', 'last-bastion'], IDLE), 'gainBlock', 'a', 3000)[0]!.amount).toBe(9);
    expect(hitsOn(fight(['jab', 'jab', 'jab', 'jab', 'unbroken-line'], IDLE), 'b', 4000)).toEqual([12]);
    expect(hitsOn(fight(['unbroken-line'], IDLE), 'b', 0)).toEqual([0]);
  });
});

describe('the next card’s cost', () => {
  it('Wind-Up gains energy equal to the next card’s cost, so the next card can be paid', () => {
    const r = fight(['wind-up', 'avalanche'], IDLE);
    expect(evs(r, 'gainEnergy', 'a', 0)[0]!.amount).toBe(3000);
    expect(plays(r, 'a')[1]).toMatchObject({ startMs: 800, fizzled: false });
    // The forecast sees it too.
    expect(forecastPass(['wind-up', 'avalanche']).fizzleCount).toBe(0);
    expect(forecastPass(['avalanche', 'wind-up']).fizzleCount).toBe(1);
  });

  it('is 0 for the last card of the deck (it does not look past the reload)', () => {
    const r = fight(['avalanche', 'wind-up'], IDLE);
    expect(evs(r, 'gainEnergy', 'a', 3000)[0]!.amount).toBe(0);
  });

  it('is 0 when the next card costs "all"', () => {
    const r = fight(['wind-up', 'overload'], IDLE);
    expect(evs(r, 'gainEnergy', 'a', 0)[0]!.amount).toBe(0);
  });

  it('reads the next card’s effective cost (an upgraded Avalanche costs 2)', () => {
    const r = fight(['wind-up', { cardId: 'avalanche', upgraded: true }] as unknown as string[], IDLE);
    expect(evs(r, 'gainEnergy', 'a', 0)[0]!.amount).toBe(2000);
  });

  it('an Echo reads the card after itself', () => {
    // Wind-Up before Jab (0); Echo at 800 sits before Avalanche (3)
    const r = fight(['wind-up', 'echo', 'avalanche'], IDLE);
    expect(evs(r, 'gainEnergy', 'a', 0)[0]!.amount).toBe(1000);
    expect(evs(r, 'gainEnergy', 'a', 800)[0]!.amount).toBe(3000);
  });

  it('scales Block and Poison (Set Feet, Coiled Stance, Tincture)', () => {
    expect(evs(fight(['set-feet', 'hammer-swing'], IDLE), 'gainBlock', 'a', 0)[0]!.amount).toBe(10);
    expect(evs(fight(['coiled-stance', 'hammer-swing'], IDLE), 'gainBlock', 'a', 0)[0]!.amount).toBe(2 + 4);
    expect(evs(fight(['tincture', 'miasma'], IDLE), 'poisoned', 'b', 0)[0]!.amount).toBe(1 + 2);
    expect(evs(fight(['tincture'], IDLE), 'poisoned', 'b', 0)[0]!.amount).toBe(1);
  });
});

describe('your Thorns', () => {
  it('Barbed Retort deals 5 plus twice your Thorns', () => {
    // Spiked Plate +2 Thorns at 0; Barbed Retort at 1500
    expect(hitsOn(fight(['spiked-plate', 'barbed-retort'], IDLE), 'b', 1500)).toEqual([5 + 4]);
    expect(hitsOn(fight(['barbed-retort'], IDLE), 'b', 0)).toEqual([5]);
  });

  it('reads Thorns from a starting bonus, and Might still adds per hit', () => {
    const r = solo(['briar-maul'], { bonus: { thorns: 3, might: 1 } });
    expect(hitsOn(r, 'b', 0)).toEqual([10 + 9 + 1]);
  });

  it('Briarwall turns Thorns into Block', () => {
    const r = solo(['briarwall'], { bonus: { thorns: 2 } });
    expect(evs(r, 'gainBlock', 'a', 0)[0]!.amount).toBe(4 + 6);
  });

  it('Thorns gained earlier in the same millisecond count (self effects resolve before damage)', () => {
    // Both sides start at 0: the enemy's Spiked Plate cannot help side a, side a's own Thorns are 0.
    const r = fight(['barbed-retort'], ['spiked-plate']);
    expect(hitsOn(r, 'b', 0)).toEqual([5]);
  });
});

describe('2.8 cap and determinism with the new cards', () => {
  it('Thorns-scaled Block stops at the cap, even repeated by Echo', () => {
    const r = solo(['briarwall', 'echo', 'echo'], { bonus: { thorns: CAP, energy: 10 } });
    const blocks = r.events.filter((e) => e.side === 'a').map((e) => e.after.block);
    expect(Math.max(...blocks)).toBe(CAP);
    expect(blocks.every((b) => b <= CAP)).toBe(true);
    // The first Echo (1.5s) only refills the 2 Block lost to decay at 1.0s.
    expect(evs(r, 'gainBlock', 'a', 1500)[0]!.amount).toBe(2);
    expect(after(r, 'a', 1500).block).toBe(CAP);
  });

  it('Reloads-scaled Might and Thorns stop at the cap', () => {
    const r = solo(['battle-trance', 'echo'], { bonus: { might: CAP - 1, energy: 10 } });
    expect(Math.max(...r.events.filter((e) => e.side === 'a').map((e) => e.after.might))).toBe(CAP);
    const r2 = solo(['briar-crown', 'echo'], { bonus: { thorns: CAP - 1, energy: 10 } });
    expect(Math.max(...r2.events.filter((e) => e.side === 'a').map((e) => e.after.thorns))).toBe(CAP);
  });

  it('half-the-Poison stacking (Concentrate) with Echo stops at the cap', () => {
    const bigDose: CardDef = {
      id: 'big-dose',
      name: 'Big Dose',
      owner: 'neutral',
      rarity: 'common',
      type: 'skill',
      cost: 0,
      durationMs: 100,
      text: 'Apply 6000 Poison.',
      effect: [{ op: 'poison', amount: 6000 }],
      upgrade: { text: 'Apply 6001 Poison.', effect: [{ op: 'poison', amount: 6001 }] },
    };
    const content = loadContent({
      cards: [...defaultContent.cards, bigDose],
      characters: defaultContent.characters,
      enemies: defaultContent.enemies,
      rules: defaultContent.rules,
    });
    const r = simulateBattle(
      {
        seed: 1,
        a: { deck: ['big-dose', 'concentrate', 'echo', 'echo'], health: 60, maxHealth: 60, bonus: { energy: 10 } },
        b: { deck: IDLE, health: 9999, maxHealth: 9999 },
      },
      content,
    );
    const poison = r.events.filter((e) => e.side === 'b').map((e) => e.after.poison);
    expect(Math.max(...poison)).toBe(CAP);
    expect(poison.every((p) => p <= CAP)).toBe(true);
  });

  it('energy from Procession and Wind-Up stops at the cap', () => {
    const r = solo(['jab', 'jab', 'jab', 'jab', 'procession', 'wind-up', 'avalanche'], { bonus: { energy: CAP } });
    const energy = r.events.filter((e) => e.side === 'a').map((e) => e.after.energy);
    expect(Math.max(...energy)).toBe(CAP * 1000);
  });

  // Every new card, in decks that use their orderings, against varied enemies.
  const NEW_DECKS: string[][] = [
    ['flicker', 'feint', 'long-thrust', 'measured-step', 'measured-cut', 'tempo-cut', 'unbroken-line'],
    ['killing-intent', 'overhand-cut', 'disengage', 'crossguard', 'coiled-stance', 'masterstroke', 'battle-trance', 'echo'],
    ['thornhide', 'bramble-guard', 'bristle', 'spined-bulwark', 'briarwall', 'shield-bash', 'barbed-retort', 'briar-maul'],
    ['set-feet', 'long-siege', 'hold-ground', 'shoulder-check', 'briar-crown', 'last-bastion', 'rampart'],
    ['tincture', 'long-infusion', 'concentrate', 'slow-brew', 'echo', 'final-dose'],
    ['needle-spray', 'thornapple-dart', 'creeping-rot', 'seeping-wound', 'distill', 'cumulative-dose', 'miasmic-veil', 'bitter-smoke', 'bloodroot-tonic'],
    ['grand-overture', 'avalanche', 'wind-up', 'overload', 'patient-strike', 'rear-guard', 'hunker', 'counterblow', 'long-march', 'field-dressing', 'procession', 'long-game', 'catch-breath', 'parting-shot'],
  ];

  it('uses every new card', () => {
    const used = new Set(NEW_DECKS.flat());
    expect(defaultContent.cards.slice(54, 108).filter((c) => !used.has(c.id)).map((c) => c.id)).toEqual([]);
  });

  it.each(NEW_DECKS.map((d, i) => [i, d] as const))('deck %i: same inputs give the same result, integers only', (_, deck) => {
    for (const enemy of defaultContent.enemies.filter((e) => e.kind !== 'normal')) {
      const input = (): { seed: number; a: Combatant; b: Combatant } => ({
        seed: 99,
        a: { deck: [...deck], health: 60, maxHealth: 60 },
        b: { deck: [...enemy.deck], health: enemy.health, maxHealth: enemy.health, ...(enemy.bonus ? { bonus: enemy.bonus } : {}) },
      });
      const r1 = simulateBattle(input());
      const r2 = simulateBattle(input());
      expect(JSON.stringify(r2)).toBe(JSON.stringify(r1));
      for (const e of r1.events) {
        for (const v of Object.values(e.after)) if (typeof v === 'number') expect(Number.isSafeInteger(v) && Math.abs(v) <= 0x7fffffff).toBe(true);
        if ('amount' in e) expect(Number.isInteger(e.amount)).toBe(true);
      }
      expect(after(r1, 'a', r1.endMs).block).toBeLessThanOrEqual(CAP);
    }
  });
});

// The Part B Poison cards as retuned for Poison dropping by 1 each pulse (DESIGN.md 4.3, 4.5).
describe('retuned Poison cards', () => {
  it('Miasmic Veil applies 1 Poison for each 4 Block after its own Block', () => {
    expect(evs(fight(['miasmic-veil'], IDLE), 'poisoned', 'b', 0)[0]!.amount).toBe(2); // 8 Block
    expect(evs(solo(['miasmic-veil'], { bonus: { block: 4 } }), 'poisoned', 'b', 0)[0]!.amount).toBe(3); // 12 Block
    expect(evs(solo([{ cardId: 'miasmic-veil', upgraded: true }], { bonus: { block: 1 } }), 'poisoned', 'b', 0)[0]!.amount).toBe(3); // 12 Block
  });

  it('Creeping Rot and Creeping Rot+ add their Link Poison after an Attack', () => {
    // The base and the Link line each apply their Poison.
    const total = (x: BattleResult, t: number) => evs(x, 'poisoned', 'b', t).reduce((n, e) => n + (e as { amount: number }).amount, 0);
    const r = fight(['jab', 'creeping-rot'], IDLE);
    expect(total(r, 1000)).toBe(1 + 1);
    const u = fight(['jab', { cardId: 'creeping-rot', upgraded: true }] as unknown as string[], IDLE);
    expect(hitsOn(u, 'b', 1000)).toEqual([5]);
    expect(total(u, 1000)).toBe(1 + 2);
    expect(total(fight(['creeping-rot'], IDLE), 0)).toBe(1);
  });

  it('Long Infusion applies 3, plus 2 for each Reload', () => {
    const r = fight(['long-infusion'], IDLE, { bHealth: 999, bMax: 999 });
    const at = plays(r, 'a').slice(0, 2).map((p) => evs(r, 'poisoned', 'b', p.startMs)[0]!.amount);
    expect(at).toEqual([3, 5]);
  });
});
