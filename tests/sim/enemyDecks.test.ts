// Every enemy deck visibly executes its plan: nothing fizzles on the first pass, no card fizzles
// on every pass, and every Link, Opener and Closer card sits where its condition is met.
//
// forecastPass takes a deck only (no starting bonus), so the first-pass check runs without the
// bonus; a bonus only adds Block, Might, Thorns or energy, so a deck that passes without it passes
// with it too. The every-pass checks simulate the enemy, with its bonus, against an opponent that
// only plays Focus (it never attacks, poisons, drains or removes Block), for three passes.
import { describe, expect, it } from 'vitest';
import {
  defaultContent,
  enemyCombatant,
  forecastPass,
  instanceKey,
  loadContent,
  resolveCard,
  simulateBattle,
  type EnemyDef,
} from '../../src/sim';
import { hitsOn } from './helpers';

const POSITIONAL = new Set(['link', 'opener', 'closer']);
const PASSES = 3;

describe('enemy decks (content)', () => {
  for (const enemy of defaultContent.enemies) {
    describe(enemy.name, () => {
      it('first pass (forecastPass): no fizzles, and every Link, Opener and Closer triggers', () => {
        const f = forecastPass(enemy.deck);
        for (const c of f.cards) {
          expect(c.fizzles, `${c.cardId} in slot ${c.slot} fizzles`).toBe(false);
          const kind = resolveCard(enemy.deck[c.slot]!).conditional?.condition.kind;
          if (kind && POSITIONAL.has(kind)) expect(c.conditionMet, `${c.cardId} (${kind}) in slot ${c.slot}`).toBe(true);
        }
      });

      it(`with its starting bonus, over ${PASSES} passes: Link, Opener and Closer always trigger, and no card fizzles every pass`, () => {
        const r = simulateBattle({
          seed: 1,
          a: { deck: ['focus'], health: 9999, maxHealth: 9999 },
          b: { deck: enemy.deck, health: 9999, maxHealth: 9999, ...(enemy.bonus ? { bonus: enemy.bonus } : {}) },
        });
        const plays = r.schedule.b.plays.filter((p) => p.pass <= PASSES);
        expect(Math.max(...plays.map((p) => p.pass))).toBe(PASSES);
        enemy.deck.forEach((entry, slot) => {
          const cardId = instanceKey(entry);
          const mine = plays.filter((p) => p.slot === slot);
          expect(mine.every((p) => p.fizzled), `${cardId} in slot ${slot} fizzles every pass`).toBe(false);
          const kind = resolveCard(entry).conditional?.condition.kind;
          if (kind && POSITIONAL.has(kind)) {
            for (const p of mine) expect(p.conditionMet, `${cardId} (${kind}) in slot ${slot}, pass ${p.pass}`).toBe(true);
          }
        });
      });
    });
  }
});

// The floors of the run (DESIGN.md 5.2, Part B): each enemy's plan names only cards its deck
// plays, floors 2 and 3 have their own rosters built from the whole card pool (upgraded cards and
// the value sources of the larger pool included), and every elite and boss has a starting bonus.
describe('enemy rosters by floor', () => {
  const floorOf = (e: EnemyDef) => e.floor ?? 1;
  const names = [...defaultContent.cards].map((c) => c.name).sort((x, y) => y.length - x.length);

  /** Card names quoted in a plan line, longest first so that "Rear Guard" is not also "Guard". */
  const namedIn = (plan: string): string[] => {
    const taken: boolean[] = Array.from({ length: plan.length }, () => false);
    const found: string[] = [];
    for (const name of names) {
      const re = new RegExp(`\\b${name.replace(/[-]/g, '\\-')}\\b`, 'g');
      for (const m of plan.matchAll(re)) {
        const at = m.index!;
        if (taken.slice(at, at + name.length).some(Boolean)) continue;
        for (let i = at; i < at + name.length; i++) taken[i] = true;
        found.push(name);
      }
    }
    return found;
  };

  for (const enemy of defaultContent.enemies) {
    it(`${enemy.name}: every card its plan names is in its deck, and it plays at least four cards`, () => {
      const inDeck = new Set(enemy.deck.map((e) => resolveCard(e).name.replace(/\+$/, '')));
      const named = namedIn(enemy.plan);
      expect(named.length, enemy.plan).toBeGreaterThan(0);
      for (const n of named) expect(inDeck, `${enemy.id}: plan names ${n}`).toContain(n);
      expect(enemy.deck.length).toBeGreaterThanOrEqual(4);
    });
  }

  // A cheap check on what a plan says the named cards do to you: "your energy with A and B" names
  // only cards that drain energy, "your Block with A" only cards that remove Block.
  const nameAlt = names.map((n) => n.replace(/[-]/g, '\\-')).join('|');
  const claim = new RegExp(`your (energy|Block)[^,;:.]*?\\bwith ((?:${nameAlt})(?:(?:, | and )(?:${nameAlt}))*)\\b`, 'g');
  const planClaimErrors = (plan: string): string[] => {
    const errors: string[] = [];
    for (const m of plan.matchAll(claim)) {
      const op = m[1] === 'energy' ? 'drainEnergy' : 'removeBlock';
      for (const n of namedIn(m[2]!)) {
        const card = defaultContent.cards.find((c) => c.name === n)!;
        const ops = [...card.effect, ...(card.conditional?.effect ?? [])].map((o) => o.op as string);
        if (!ops.includes(op)) errors.push(`${n} does not ${op}`);
      }
    }
    return errors;
  };

  it('a plan that takes your energy or your Block "with" named cards names cards that do that', () => {
    for (const enemy of defaultContent.enemies) expect(planClaimErrors(enemy.plan), enemy.id).toEqual([]);
    // The old Cinder Magistrate line credited Shove with taking your energy.
    expect(planClaimErrors('Fines you your energy with Short Circuit and Shove so your dear cards fizzle.')).toEqual([
      'Shove does not drainEnergy',
    ]);
  });

  it('floors 2 and 3 each have 2 normal enemies per tier, 3 elites and 2 bosses of their own', () => {
    for (const f of [2, 3]) {
      const on = defaultContent.enemies.filter((e) => floorOf(e) === f);
      for (const t of ['early', 'middle', 'late']) expect(on.filter((e) => e.kind === 'normal' && e.tier === t), `floor ${f} ${t}`).toHaveLength(2);
      expect(on.filter((e) => e.kind === 'elite'), `floor ${f}`).toHaveLength(3);
      expect(on.filter((e) => e.kind === 'boss'), `floor ${f}`).toHaveLength(2);
    }
    const ids = defaultContent.enemies.map((e) => e.id);
    const named = defaultContent.enemies.map((e) => e.name);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(named).size).toBe(named.length);
  });

  it('every elite and boss has a starting bonus', () => {
    for (const e of defaultContent.enemies.filter((x) => x.kind !== 'normal')) expect(e.bonus, e.id).toBeDefined();
  });

  it('floors 2 and 3 use upgraded cards, and the larger pool’s value sources (Reload, cards before, next card’s cost, Thorns)', () => {
    const refsOf = (entry: (typeof defaultContent.enemies)[number]['deck'][number]): string[] =>
      JSON.stringify(resolveCard(entry)).match(/"ref":"\w+"/g)?.map((x) => x.slice(7, -1)) ?? [];
    for (const f of [2, 3]) {
      const decks = defaultContent.enemies.filter((e) => floorOf(e) === f).flatMap((e) => e.deck);
      expect(decks.filter((d) => typeof d !== 'string' && d.upgraded).length, `floor ${f}`).toBeGreaterThanOrEqual(5);
    }
    const later = defaultContent.enemies.filter((e) => floorOf(e) >= 2).flatMap((e) => e.deck.flatMap(refsOf));
    for (const ref of ['reloads', 'cardsBefore', 'nextCost', 'thorns']) expect(later, ref).toContain(ref);
  });

  it('each later floor is tougher than the one before: more health on average for each kind of enemy', () => {
    const avgHealth = (f: number, kind: string) => {
      const es = defaultContent.enemies.filter((e) => floorOf(e) === f && e.kind === kind);
      return es.reduce((t, e) => t + e.health, 0) / es.length;
    };
    for (const kind of ['normal', 'elite', 'boss']) {
      expect(avgHealth(2, kind), kind).toBeGreaterThan(avgHealth(1, kind));
      expect(avgHealth(3, kind), kind).toBeGreaterThan(avgHealth(2, kind));
    }
  });
});

// DESIGN.md 5.1: from Part B an enemy's deck may contain upgraded cards (card instances).
describe('enemy decks with card instances', () => {
  const raw = () => JSON.parse(JSON.stringify({ ...defaultContent, cardById: undefined, characterById: undefined, enemyById: undefined }));
  const withDeck = (deck: unknown): EnemyDef => {
    const r = raw();
    r.enemies[0].deck = deck;
    return loadContent(r).enemies[0]!;
  };

  it('content accepts plain ids and instances side by side', () => {
    const e = withDeck(['jab', { cardId: 'strike', upgraded: true }, { cardId: 'guard' }]);
    expect(e.deck).toEqual(['jab', { cardId: 'strike', upgraded: true }, { cardId: 'guard' }]);
  });

  it('content rejects a malformed instance', () => {
    expect(() => withDeck([{ cardId: 'nope', upgraded: true }])).toThrow(/unknown card id "nope"/);
    expect(() => withDeck([{ upgraded: true }])).toThrow(/cardId: required/);
    expect(() => withDeck([{ cardId: 'jab', upgraded: 'yes' }])).toThrow(/upgraded: must be true or false/);
    expect(() => withDeck([{ cardId: 'jab', durationDeltaMs: 50 }])).toThrow(/durationDeltaMs/);
    expect(() => withDeck([{ cardId: 'jab', shiny: true }])).toThrow(/shiny/);
    expect(() => withDeck([7])).toThrow(/expected a card id/);
  });

  it('enemyCombatant copies instances, and the fight plays the upgraded card', () => {
    const e = withDeck([{ cardId: 'strike', upgraded: true }]);
    const b = enemyCombatant(e);
    expect(b.deck).toEqual([{ cardId: 'strike', upgraded: true }]);
    expect(b.deck[0]).not.toBe(e.deck[0]);
    const r = simulateBattle({ seed: 1, a: { deck: ['focus'], health: 99, maxHealth: 99 }, b });
    expect(hitsOn(r, 'a', 0)).toEqual([8]); // Strike+ deals 8
    expect(r.schedule.b.plays[0]!.instance).toEqual({ cardId: 'strike', upgraded: true });
  });
});
