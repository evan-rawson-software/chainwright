// DESIGN.md 2.10: card instances (upgrades and duration changes), per-combatant reload, and the
// forecast with the player's real extras.
import { describe, expect, it } from 'vitest';
import {
  changeInstanceDuration,
  defaultContent,
  forecastPass,
  getCard,
  instanceCardId,
  instanceErrors,
  instanceKey,
  isUpgraded,
  normalizeInstance,
  passLengthMs,
  playedEntry,
  resolveCard,
  sameInstance,
  simulateBattle,
  stateAt,
  upgradeInstance,
  validateDeck,
  type BattleResult,
  type CardInstance,
  type Combatant,
  type CombatantExtras,
  type DeckEntry,
} from '../../src/sim';
import { evs, hitsOn, IDLE, plays } from './helpers';

const CAP = defaultContent.rules.statCap;

/** Player (a) with the given deck and extras against an enemy (b). */
function battle(a: readonly DeckEntry[], b: readonly DeckEntry[], extras: CombatantExtras = {}, bHealth = 500): BattleResult {
  const player: Combatant = { deck: a, health: 60, maxHealth: 60, ...extras };
  return simulateBattle({ seed: 1, a: player, b: { deck: b, health: bHealth, maxHealth: bHealth } });
}

describe('resolveCard', () => {
  it('a plain id and a trivial instance resolve to the base card', () => {
    const plain = resolveCard('quick-jab');
    expect(plain).toMatchObject({ ...withoutUpgrade(getCard('quick-jab')), upgraded: false, durationDeltaMs: 0, entry: 'quick-jab' });
    expect(plain).not.toHaveProperty('upgrade');
    expect(resolveCard({ cardId: 'quick-jab' })).toEqual(plain);
    expect(resolveCard({ cardId: 'quick-jab', upgraded: false, durationDeltaMs: 0 })).toEqual(plain);
  });

  it('an upgrade gives the plus name and the upgraded cost, duration, text and effect', () => {
    const jab = resolveCard({ cardId: 'quick-jab', upgraded: true });
    expect(jab).toMatchObject({
      id: 'quick-jab',
      name: 'Quick Jab+',
      cost: 1,
      durationMs: 500,
      text: 'Deal 5 damage. Link (after Attack): deal 4 more.',
      effect: [{ op: 'damage', amount: 5 }],
      conditional: { mode: 'also', effect: [{ op: 'damageBonus', amount: 4 }] },
      upgraded: true,
      entry: { cardId: 'quick-jab', upgraded: true },
    });
    expect(resolveCard({ cardId: 'avalanche', upgraded: true })).toMatchObject({ name: 'Avalanche+', cost: 2, durationMs: 3000 });
    expect(resolveCard({ cardId: 'miasma', upgraded: true })).toMatchObject({ cost: 2, durationMs: 2000, text: 'Apply 4 Poison.' });
    expect(resolveCard({ cardId: 'overload', upgraded: true })).toMatchObject({ cost: 'all', spendLimit: 8 });
  });

  it('a duration change applies to the base or the upgraded duration', () => {
    expect(resolveCard({ cardId: 'slam', durationDeltaMs: -300 })).toMatchObject({ name: 'Slam', durationMs: 1200, durationDeltaMs: -300 });
    expect(resolveCard({ cardId: 'slam', durationDeltaMs: 500 }).durationMs).toBe(2000);
    // Miasma+ is 2.0s; -0.3s makes it 1.7s.
    const both = resolveCard({ cardId: 'miasma', upgraded: true, durationDeltaMs: -300 });
    expect(both).toMatchObject({ name: 'Miasma+', durationMs: 1700, upgraded: true, durationDeltaMs: -300 });
    expect(both.entry).toEqual({ cardId: 'miasma', upgraded: true, durationDeltaMs: -300 });
  });

  it('the effective duration is never below 0.1s', () => {
    expect(resolveCard({ cardId: 'quick-step', durationDeltaMs: -500 }).durationMs).toBe(100);
    expect(resolveCard({ cardId: 'prime', upgraded: true, durationDeltaMs: -1000 }).durationMs).toBe(100);
  });

  it('throws on unknown ids and malformed instances', () => {
    expect(() => resolveCard('nope')).toThrow(/unknown card id "nope"/);
    expect(() => resolveCard({ cardId: 'nope' })).toThrow(/unknown card id "nope"/);
    const bad: unknown[] = [
      null,
      3,
      ['strike'],
      {},
      { cardId: 3 },
      { cardId: 'strike', upgraded: 'yes' },
      { cardId: 'strike', durationDeltaMs: 150 },
      { cardId: 'strike', durationDeltaMs: 100.5 },
      { cardId: 'strike', durationDeltaMs: '100' },
      { cardId: 'strike', plus: true },
    ];
    for (const b of bad) {
      expect(() => resolveCard(b as DeckEntry), JSON.stringify(b)).toThrow();
      expect(instanceErrors(b, 'deck[0]').length, JSON.stringify(b)).toBeGreaterThan(0);
    }
    expect(instanceErrors({ cardId: 'strike', plus: true }, 'deck[0]')).toEqual(['deck[0]: unknown field "plus"']);
    expect(instanceErrors({ cardId: 'strike', upgraded: true, durationDeltaMs: -200 }, 'x')).toEqual([]);
  });
});

describe('instance helpers', () => {
  it('upgradeInstance upgrades once, keeps the duration change, and rejects a second upgrade', () => {
    expect(upgradeInstance('strike')).toEqual({ cardId: 'strike', upgraded: true });
    expect(upgradeInstance({ cardId: 'slam', durationDeltaMs: -200 })).toEqual({ cardId: 'slam', upgraded: true, durationDeltaMs: -200 });
    expect(() => upgradeInstance({ cardId: 'strike', upgraded: true })).toThrow(/already upgraded/);
    expect(() => upgradeInstance(upgradeInstance('jab'))).toThrow(/already upgraded/);
    expect(() => upgradeInstance('nope')).toThrow(/unknown card id/);
  });

  it('changeInstanceDuration adds up, clamps at 0.1s and normalises', () => {
    expect(changeInstanceDuration('slam', -200)).toEqual({ cardId: 'slam', durationDeltaMs: -200 });
    expect(changeInstanceDuration({ cardId: 'slam', durationDeltaMs: -200 }, -300)).toEqual({ cardId: 'slam', durationDeltaMs: -500 });
    // Back to no change: the plain id again.
    expect(changeInstanceDuration({ cardId: 'slam', durationDeltaMs: -200 }, 200)).toBe('slam');
    // Slam is 1.5s: the change stops at -1.4s.
    expect(changeInstanceDuration('slam', -5000)).toEqual({ cardId: 'slam', durationDeltaMs: -1400 });
    // Clamped against the upgraded duration (Miasma+ 2.0s).
    expect(changeInstanceDuration({ cardId: 'miasma', upgraded: true }, -5000)).toEqual({
      cardId: 'miasma',
      upgraded: true,
      durationDeltaMs: -1900,
    });
    expect(changeInstanceDuration('quick-step', -100)).toEqual({ cardId: 'quick-step', durationDeltaMs: -100 });
    expect(changeInstanceDuration('quick-step', -300)).toEqual({ cardId: 'quick-step', durationDeltaMs: -200 });
    expect(resolveCard(changeInstanceDuration('quick-step', -300)).durationMs).toBe(100);
    expect(() => changeInstanceDuration('slam', 150)).toThrow(/multiple of 100/);
    expect(() => changeInstanceDuration('slam', 0.5)).toThrow(/multiple of 100/);
  });

  it('a duration change always moves the card by its stated amount from what is shown; nothing is owed', () => {
    const ms = (e: DeckEntry) => resolveCard(e).durationMs;
    // Prime (0.5s, Prime+ 0.3s): -0.3s gives 0.2s; upgraded, 0.1s (stored -0.2s, not -0.3s); then +0.5s is +0.5s.
    let prime = changeInstanceDuration('prime', -300);
    expect(ms(prime)).toBe(200);
    prime = upgradeInstance(prime);
    expect(prime).toEqual({ cardId: 'prime', upgraded: true, durationDeltaMs: -200 });
    expect(ms(prime)).toBe(100);
    expect(ms(changeInstanceDuration(prime, 500))).toBe(600);
    // Plague Bloom (1.0s, Plague Bloom+ 0.5s): shortened three times, upgraded, then +0.5s.
    let bloom: DeckEntry = 'plague-bloom';
    for (const want of [700, 400, 100]) {
      bloom = changeInstanceDuration(bloom, -300);
      expect(ms(bloom)).toBe(want);
    }
    bloom = upgradeInstance(bloom);
    expect(bloom).toEqual({ cardId: 'plague-bloom', upgraded: true, durationDeltaMs: -400 });
    expect(ms(bloom)).toBe(100);
    expect(ms(changeInstanceDuration(bloom, 500))).toBe(600);
    // The reverse order: upgrade first, then the changes.
    let primeUp: DeckEntry = upgradeInstance('prime');
    primeUp = changeInstanceDuration(primeUp, -300);
    expect(primeUp).toEqual({ cardId: 'prime', upgraded: true, durationDeltaMs: -200 });
    expect(ms(changeInstanceDuration(primeUp, 500))).toBe(600);
    let bloomUp: DeckEntry = upgradeInstance('plague-bloom');
    for (const want of [200, 100, 100]) {
      bloomUp = changeInstanceDuration(bloomUp, -300);
      expect(ms(bloomUp)).toBe(want);
    }
    expect(bloomUp).toEqual({ cardId: 'plague-bloom', upgraded: true, durationDeltaMs: -400 });
    expect(ms(changeInstanceDuration(bloomUp, 500))).toBe(600);
    // Repeated shortening past the minimum is never owed back either.
    expect(ms(changeInstanceDuration(changeInstanceDuration('quick-step', -500), 300))).toBe(400);
  });

  it('a stored change larger than what is in effect (hand-made data) resolves and normalises to the change in effect', () => {
    const stale: CardInstance = { cardId: 'prime', upgraded: true, durationDeltaMs: -300 };
    const r = resolveCard(stale);
    expect(r.durationMs).toBe(100);
    expect(r.durationDeltaMs).toBe(-200);
    expect(r.entry).toEqual({ cardId: 'prime', upgraded: true, durationDeltaMs: -200 });
    expect(normalizeInstance(stale)).toEqual(r.entry);
    expect(resolveCard(changeInstanceDuration(stale, 500)).durationMs).toBe(600);
    expect(passLengthMs([stale])).toBe(passLengthMs([r.entry]));
  });

  it('every sequence of changes and an upgrade moves each card by exactly the stated amounts, clamped at 0.1s', () => {
    const min = defaultContent.rules.minDurationMs;
    const steps = [-500, -300, -100, 100, 300, 500];
    let x = 12345;
    const rand = (n: number) => ((x = (x * 1103515245 + 12345) % 2147483648), x % n);
    for (const card of defaultContent.cardById.values()) {
      for (let trial = 0; trial < 20; trial++) {
        let e: DeckEntry = card.id;
        for (let i = 0; i < 6; i++) {
          const before = resolveCard(e).durationMs;
          if (!isUpgraded(e) && rand(4) === 0) {
            e = upgradeInstance(e);
            const shown = resolveCard(e);
            // The upgraded card keeps the change in effect, limited by the minimum.
            expect(shown.durationMs).toBe(Math.max(min, (card.upgrade?.durationMs ?? card.durationMs) + (before - card.durationMs)));
          } else {
            const d = steps[rand(steps.length)]!;
            e = changeInstanceDuration(e, d);
            expect(resolveCard(e).durationMs, `${instanceKey(e)} ${d}`).toBe(Math.max(min, before + d));
          }
          // The stored change is always the one in effect.
          expect(normalizeInstance(e)).toEqual(resolveCard(e).entry);
          expect(resolveCard(e).durationDeltaMs).toBe(typeof e === 'string' ? 0 : (e.durationDeltaMs ?? 0));
        }
      }
    }
  });

  it('normalise, compare, key and base id', () => {
    expect(normalizeInstance({ cardId: 'strike', upgraded: false, durationDeltaMs: 0 })).toBe('strike');
    expect(normalizeInstance('strike')).toBe('strike');
    expect(normalizeInstance({ cardId: 'strike', upgraded: true, durationDeltaMs: 0 })).toEqual({ cardId: 'strike', upgraded: true });
    expect(() => normalizeInstance({ cardId: 'strike', durationDeltaMs: 50 })).toThrow(/durationDeltaMs/);
    expect(sameInstance('strike', { cardId: 'strike', upgraded: false })).toBe(true);
    expect(sameInstance('strike', { cardId: 'strike', upgraded: true })).toBe(false);
    expect(sameInstance({ cardId: 'slam', durationDeltaMs: -100 }, { cardId: 'slam', durationDeltaMs: -200 })).toBe(false);
    expect(sameInstance({ cardId: 'slam', upgraded: true, durationDeltaMs: -100 }, { durationDeltaMs: -100, upgraded: true, cardId: 'slam' })).toBe(true);
    expect(['strike', { cardId: 'strike', upgraded: true }, { cardId: 'slam', durationDeltaMs: -200 }, { cardId: 'slam', upgraded: true, durationDeltaMs: 300 }].map((e) => instanceKey(e))).toEqual([
      'strike',
      'strike+',
      'slam~-200',
      'slam+~300',
    ]);
    expect(instanceCardId({ cardId: 'slam', upgraded: true })).toBe('slam');
    expect(instanceCardId('slam')).toBe('slam');
    expect(isUpgraded({ cardId: 'slam', upgraded: true })).toBe(true);
    expect(isUpgraded('slam')).toBe(false);
  });

  it('validateDeck accepts instances, checks ownership by base card, and returns resolved cards', () => {
    const v = validateDeck([{ cardId: 'quick-jab', upgraded: true }, 'strike'], 'kessa');
    expect(v.ok && v.value.map((c) => c.name)).toEqual(['Quick Jab+', 'Strike']);
    const wrong = validateDeck([{ cardId: 'envenom', upgraded: true }], 'kessa');
    expect(!wrong.ok && wrong.errors[0]).toMatch(/belongs to nettle/);
    const bad = validateDeck(['strike', { cardId: 'strike', upgraded: 1 } as unknown as CardInstance]);
    expect(!bad.ok && bad.errors[0]).toMatch(/deck\[1\].upgraded/);
  });
});

describe('fights with instances', () => {
  const DECK: DeckEntry[] = [
    { cardId: 'strike', upgraded: true },
    { cardId: 'quick-jab', upgraded: true, durationDeltaMs: -200 },
    { cardId: 'guard', durationDeltaMs: 500 },
  ];

  it('plays the upgraded amounts on the changed schedule, with the right widths', () => {
    const r = battle(DECK, IDLE);
    const p = plays(r, 'a');
    expect(p.slice(0, 3).map((x) => [x.cardId, x.startMs, x.endMs - x.startMs, x.fizzled])).toEqual([
      ['strike', 0, 1000, false],
      ['quick-jab', 1000, 300, false],
      ['guard', 1300, 1500, false],
    ]);
    expect(hitsOn(r, 'b', 0)).toEqual([8]); // Strike+
    expect(hitsOn(r, 'b', 1000)).toEqual([9]); // Quick Jab+ 5, Link (after Attack) +4
    expect(evs(r, 'gainBlock', 'a', 1300)[0]!.amount).toBe(6); // Guard unchanged, only slower
    expect(r.schedule.a.passLengthMs).toBe(2800 + 3000);
    expect(r.schedule.a.reloads[0]).toEqual({ pass: 1, startMs: 2800, endMs: 5800 });
    expect(p[3]!.startMs).toBe(5800);
    expect(passLengthMs(DECK)).toBe(5800);
  });

  it('play records and events carry the instance, so the resolver gives name, text and width', () => {
    const r = battle(DECK, IDLE);
    const p = plays(r, 'a');
    expect(p[0]!.instance).toEqual({ cardId: 'strike', upgraded: true });
    expect(p[1]!.instance).toEqual({ cardId: 'quick-jab', upgraded: true, durationDeltaMs: -200 });
    expect(p.slice(0, 3).map((x) => resolveCard(playedEntry(x)))).toMatchObject([
      { name: 'Strike+', text: 'Deal 8 damage.', durationMs: 1000 },
      { name: 'Quick Jab+', durationMs: 300 },
      { name: 'Guard', text: 'Gain 6 Block.', durationMs: 1500 },
    ]);
    const play = evs(r, 'play', 'a', 1000)[0]!;
    expect(play.instance).toEqual(p[1]!.instance);
    expect(evs(r, 'hit', 'b', 1000)[0]!.instance).toEqual(p[1]!.instance);
    expect(evs(r, 'gainBlock', 'a', 1300)[0]!.instance).toEqual({ cardId: 'guard', durationDeltaMs: 500 });
    // A plain card has no instance field at all.
    expect(plays(r, 'b')[0]).not.toHaveProperty('instance');
    expect(r.input.a.deck).toEqual(DECK);
  });

  it('Echo repeats the upgraded effect and names the upgraded card', () => {
    const r = battle([{ cardId: 'strike', upgraded: true }, 'echo'], IDLE);
    expect(hitsOn(r, 'b', 1000)).toEqual([8]);
    expect(plays(r, 'a')[1]!.echo).toEqual({ cardId: 'strike', conditionMet: null, instance: { cardId: 'strike', upgraded: true } });
    expect(resolveCard(playedEntry(plays(r, 'a')[1]!.echo!)).name).toBe('Strike+');
    // An upgraded Echo is faster.
    const fast = battle(['strike', { cardId: 'echo', upgraded: true }], IDLE);
    expect(plays(fast, 'a')[1]!.endMs - plays(fast, 'a')[1]!.startMs).toBe(300);
  });

  it('upgraded cost and conditional lines change what fizzles and what triggers', () => {
    // Avalanche costs 3 (fizzles at 2 energy); Avalanche+ costs 2.
    expect(plays(battle(['avalanche'], IDLE), 'a')[0]!.fizzled).toBe(true);
    const r = battle([{ cardId: 'avalanche', upgraded: true }], IDLE);
    expect(plays(r, 'a')[0]).toMatchObject({ fizzled: false, energySpent: 2000 });
    expect(hitsOn(r, 'b', 0)).toEqual([22]);
    // Bide+: 3 or more energy (after paying) is enough. 2 + 2 bonus = 4, pays 1 -> 3.
    const bide = battle([{ cardId: 'bide', upgraded: true }], IDLE, { bonus: { energy: 2 } });
    expect(evs(bide, 'gainBlock', 'a', 0)[0]!.amount).toBe(14);
    expect(evs(battle(['bide'], IDLE, { bonus: { energy: 2 } }), 'gainBlock', 'a', 0)[0]!.amount).toBe(7);
  });

  it('a plain id and a trivial instance give deeply equal results', () => {
    const plain = battle(['lunge', 'quick-jab', 'flourish', 'echo', 'overload'], ['toxic-dart', 'fester']);
    const trivial = battle(
      [{ cardId: 'lunge' }, { cardId: 'quick-jab', upgraded: false }, { cardId: 'flourish', durationDeltaMs: 0 }, 'echo', { cardId: 'overload', upgraded: false, durationDeltaMs: 0 }],
      ['toxic-dart', { cardId: 'fester' }],
    );
    expect(trivial).toEqual(plain);
    expect(JSON.stringify(trivial)).toBe(JSON.stringify(plain));
    expect(forecastPass([{ cardId: 'lunge' }, 'bide'])).toEqual(forecastPass(['lunge', 'bide']));
  });

  it('the 9,999 cap still holds with upgraded cards', () => {
    const up = (cardId: string): CardInstance => ({ cardId, upgraded: true });
    const runaway: DeckEntry[] = [
      up('charge-up'),
      ...Array<CardInstance>(20).fill(up('echo')),
      up('shield-wall'),
      up('bulwark'),
      ...Array<CardInstance>(70).fill(up('echo')),
      up('shield-bash'),
    ];
    const r = battle(runaway, IDLE, {}, 60);
    const blocks = r.events.filter((e) => e.side === 'a').map((e) => e.after.block);
    expect(Math.max(...blocks)).toBe(CAP);
    for (const e of r.events) {
      expect(e.after.energy).toBeLessThanOrEqual(CAP * 1000);
      if (e.kind === 'hit') expect(Number.isSafeInteger(e.amount) && e.amount <= 0x7fffffff).toBe(true);
    }
    expect(r).toMatchObject({ winner: 'a', endReason: 'knockout' });
  });

  it('rejects malformed instances in a battle', () => {
    expect(() => battle([{ cardId: 'strike', durationDeltaMs: 50 }], IDLE)).toThrow(/a.deck\[0\].durationDeltaMs/);
    expect(() => battle([{ cardId: 'nope' }], IDLE)).toThrow(/unknown card/);
  });
});

describe('reload per combatant', () => {
  it('a shorter reload moves the reload window and the next pass, and the schedule length', () => {
    const r = battle(['strike', 'guard'], IDLE, { reloadMs: 1500 });
    expect(r.schedule.a.reloads[0]).toEqual({ pass: 1, startMs: 2000, endMs: 3500 });
    expect(plays(r, 'a')[2]).toMatchObject({ pass: 2, slot: 0, startMs: 3500 });
    expect(r.schedule.a.passLengthMs).toBe(3500);
    expect(evs(r, 'reload', 'a')[0]!.endMs).toBe(3500);
    // The enemy keeps the rules reload.
    expect(r.schedule.b.reloads[0]).toEqual({ pass: 1, startMs: 1000, endMs: 4000 });
    expect(r.input.a.reloadMs).toBe(1500);
    expect(r.input.b).not.toHaveProperty('reloadMs');
  });

  it('stateAt follows the side’s own reload', () => {
    const r = battle(['strike', 'guard'], IDLE, { reloadMs: 1500 });
    expect(stateAt(r, 2500).a.position).toMatchObject({ pass: 1, phase: 'reload', phaseElapsedMs: 500, phaseLengthMs: 1500, passElapsedMs: 2500 });
    expect(stateAt(r, 3500).a.position).toMatchObject({ pass: 2, phase: 'card', slot: 0, passStartMs: 3500, passElapsedMs: 0 });
    expect(stateAt(r, 2500).b.position).toMatchObject({ pass: 1, phase: 'reload', phaseLengthMs: 3000 });
  });

  it('a longer reload works too, and passLengthMs and forecastPass honour it', () => {
    const r = battle(['strike'], IDLE, { reloadMs: 4200 });
    expect(r.schedule.a.reloads[0]).toEqual({ pass: 1, startMs: 1000, endMs: 5200 });
    expect(passLengthMs(['strike'], { reloadMs: 4200 })).toBe(5200);
    expect(passLengthMs(['strike'], { reloadMs: 4200 }, defaultContent)).toBe(5200);
    expect(passLengthMs(['strike'], defaultContent)).toBe(4000);
    const f = forecastPass(['strike', 'guard'], { reloadMs: 1500 });
    expect([f.reloadStartMs, f.passLengthMs]).toEqual([2000, 3500]);
    expect(f.energyCurve[f.energyCurve.length - 1]!.t).toBe(3500);
  });

  it('rejects a reload below 1.0s or not an integer', () => {
    expect(() => battle(IDLE, IDLE, { reloadMs: 999 })).toThrow(/a.reloadMs: must be an integer of at least 1000/);
    expect(() => battle(IDLE, IDLE, { reloadMs: 1500.5 })).toThrow(/a.reloadMs/);
    expect(battle(IDLE, IDLE, { reloadMs: 1000 }).schedule.a.passLengthMs).toBe(2000);
    expect(() => forecastPass(IDLE, { reloadMs: 500 })).toThrow(/reloadMs/);
    expect(() => passLengthMs(IDLE, { reloadMs: 500 })).toThrow(/reloadMs/);
    expect(() => forecastPass(IDLE, { bonus: { block: -1 } })).toThrow(/bonus.block/);
  });
});

describe('forecastPass with the player’s real situation', () => {
  /** Pass-1 plays of a fight against a passive enemy, in forecast form. */
  const fromBattle = (deck: DeckEntry[], extras: CombatantExtras) => {
    const r = battle(deck, IDLE, extras, 1_000_000);
    const p1 = plays(r, 'a').filter((p) => p.pass === 1);
    const next = plays(r, 'a').find((p) => p.pass === 2)!;
    return {
      cards: p1.map((p) => ({
        slot: p.slot,
        cardId: p.cardId,
        startMs: p.startMs,
        endMs: p.endMs,
        energyAvailable: p.energyBefore,
        fizzles: p.fizzled,
        conditionMet: p.conditionMet,
        echo: p.echo,
        ...(p.instance ? { instance: p.instance } : {}),
      })),
      passLengthMs: r.schedule.a.passLengthMs,
      energyAtNextPass: next.energyBefore,
    };
  };
  const fromForecast = (deck: DeckEntry[], extras: CombatantExtras) => {
    const f = forecastPass(deck, extras);
    return {
      cards: f.cards.map(({ energyAfter: _e, effects: _x, ...c }) => c),
      passLengthMs: f.passLengthMs,
      energyAtNextPass: f.energyAtNextPass,
    };
  };

  const CASES: [string, DeckEntry[], CombatantExtras][] = [
    ['energy bonus pays for an expensive opener', ['avalanche', 'strike', 'bide'], { bonus: { energy: 2 } }],
    ['Block bonus meets "If you have Block"', ['counterweight', 'shield-bash', 'bide'], { bonus: { block: 6 }, reloadMs: 2000 }],
    ['all extras with upgraded and changed cards', [
      'lunge',
      { cardId: 'quick-jab', upgraded: true },
      { cardId: 'flourish', durationDeltaMs: -300 },
      { cardId: 'overload', upgraded: true },
      'echo',
      { cardId: 'bide', upgraded: true, durationDeltaMs: 400 },
    ], { bonus: { energy: 5, block: 3, might: 2, thorns: 1 }, reloadMs: 1200 }],
    ['poison and a slow reload', ['toxic-dart', { cardId: 'lancet', upgraded: true }, 'catalyst', 'leech-vial'], { reloadMs: 4500 }],
  ];

  it.each(CASES)('%s: forecast agrees with simulateBattle against a passive enemy', (_, deck, extras) => {
    expect(fromForecast(deck, extras)).toEqual(fromBattle(deck, extras));
  });

  it('the energy curve starts from the bonus energy', () => {
    const f = forecastPass(['avalanche'], { bonus: { energy: 2 } });
    expect(f.energyCurve[0]).toEqual({ t: 0, energy: 4000 });
    expect(f.cards[0]).toMatchObject({ energyAvailable: 4000, energyAfter: 1000, fizzles: false });
    expect(forecastPass(['avalanche']).cards[0]!.fizzles).toBe(true);
  });

  it('keeps the old call forms', () => {
    expect(forecastPass(['strike'], defaultContent)).toEqual(forecastPass(['strike']));
    expect(forecastPass(['strike'], {})).toEqual(forecastPass(['strike']));
    expect(forecastPass(['strike'], {}, defaultContent)).toEqual(forecastPass(['strike']));
  });

  it('forecast cards carry the instance', () => {
    const f = forecastPass([{ cardId: 'slam', upgraded: true, durationDeltaMs: -500 }, 'jab']);
    expect(f.cards[0]).toMatchObject({ cardId: 'slam', instance: { cardId: 'slam', upgraded: true, durationDeltaMs: -500 }, startMs: 0, endMs: 1000 });
    expect(f.cards[1]).not.toHaveProperty('instance');
  });
});

function withoutUpgrade<T extends { upgrade?: unknown }>(c: T): Omit<T, 'upgrade'> {
  const { upgrade: _u, ...rest } = c;
  return rest;
}
