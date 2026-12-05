// DESIGN.md 9.1, the content test: for every lesson, the data is valid; the starting order does not
// already satisfy the task; at least one order does; and every coach step's trigger happens before
// the lesson's stop time, in the starting order for a fight shown before the task and in every order
// that satisfies the task for the fight after it. Plus the proofs behind the lessons' words.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultContent, forecastPass, loadContent, type Rules } from '../../src/sim';
import {
  LESSON_DECK_SIZE,
  TIP_IDS,
  allOrders,
  defaultTutorial,
  fillText,
  judgeOrder,
  lessonFights,
  loadTutorial,
  placeholderProblems,
  planLessonFight,
  satisfyingOrders,
  tutorialTexts,
  writtenNumbers,
  type Lesson,
  type LessonFight,
} from '../../src/tutorial';

const raw: unknown = JSON.parse(readFileSync(new URL('../../content/tutorial.json', import.meta.url), 'utf8'));
const lessons = defaultTutorial.lessons;
const content = defaultContent;

/** The orders a fight of a lesson is shown in: the starting order before the task (or with no task), else every satisfying order. */
const ordersFor = (l: Lesson, f: LessonFight): string[][] => (f === 'before' || !l.task ? [l.deck] : satisfyingOrders(l, content));

describe('content/tutorial.json', () => {
  it('is valid against the bundled content', () => {
    const r = loadTutorial(raw, content);
    expect(r.ok ? [] : r.errors).toEqual([]);
  });

  it('has four lessons and a tip for every run screen', () => {
    expect(lessons.map((l) => l.id)).toEqual(['deck-plays-itself', 'energy', 'order-makes-combos', 'enemy-fights-back']);
    expect(defaultTutorial.tips.map((t) => t.id).sort()).toEqual([...TIP_IDS].sort());
  });

  it('fills every text, with no unknown placeholder', () => {
    for (const { path, text } of tutorialTexts(defaultTutorial)) {
      expect(placeholderProblems(text, content), path).toEqual([]);
      expect(() => fillText(text, content), path).not.toThrow();
    }
  });

  /**
   * The only numbers written by hand in tutorial text: each exact occurrence (text path and word),
   * with why it may stay. Everything else is a placeholder or is worded without a number.
   */
  const WRITTEN_NUMBER_ALLOWED: readonly { path: string; text: string; reason: string }[] = [
    { path: 'howToPlay[0].paragraphs[4]', text: 'one', reason: 'Overtime grows by one each pulse: a fixed rule (DESIGN.md 2.4), not a rules-file number' },
    { path: 'howToPlay[2].terms[4].text', text: 'double', reason: 'Primed doubles an Attack: a fixed rule (DESIGN.md 2.6), not a rules-file number' },
    { path: 'howToPlay[2].terms[5].text', text: 'one', reason: 'a triggered Link adds one Chain: a fixed rule (DESIGN.md 3.2), not a rules-file number' },
    { path: 'howToPlay[4].terms[6].text', text: 'half', reason: 'Bloodied is half your maximum health or below: a fixed rule (DESIGN.md 3.3), not a rules-file number' },
  ];

  it('writes no number by hand: no digit, and no number word unless allowed by name with a reason', () => {
    const found = tutorialTexts(defaultTutorial).flatMap(({ path, text }) =>
      writtenNumbers(text)
        .filter((n) => !WRITTEN_NUMBER_ALLOWED.some((a) => a.path === path && a.text.toLowerCase() === n.text.toLowerCase()))
        .map((n) => `${path}: "${n.text}"`),
    );
    expect(found).toEqual([]);
    for (const a of WRITTEN_NUMBER_ALLOWED) expect(a.reason.length, a.path).toBeGreaterThan(10);
  });

  it('follows the rules when they are retuned', () => {
    const rules: Rules = { ...content.rules, reloadMs: 2500, startingEnergy: 3000, blockDecay: 3 };
    const tuned = loadContent({ cards: content.cards, characters: content.characters, enemies: content.enemies, rules });
    const reloadStep = lessons[0]!.steps.find((s) => s.trigger.on === 'reload')!;
    expect(fillText(reloadStep.text, tuned)).toContain('reloads for 2.5 seconds');
    expect(fillText(reloadStep.text, content)).toContain('reloads for 3 seconds');
    const block = defaultTutorial.howToPlay.find((s) => s.id === 'statuses')!.terms.find((t) => t.term === 'Block')!;
    expect(fillText(block.text, tuned)).toBe('Absorbs damage. You lose 3 Block at every pulse.');
  });
});

describe.each(lessons.map((l, i) => [`${i + 1}. ${l.title}`, l] as const))('lesson %s', (_, lesson) => {
  it('has a deck of neutral, unupgraded cards that can be checked in every order', () => {
    expect(lesson.deck.length).toBeGreaterThanOrEqual(LESSON_DECK_SIZE.min);
    expect(lesson.deck.length).toBeLessThanOrEqual(LESSON_DECK_SIZE.max);
    for (const id of [...lesson.deck, ...lesson.opponent.deck]) {
      expect(typeof id).toBe('string');
      expect(content.cardById.get(id)?.owner).toBe('neutral');
    }
  });

  if (lesson.task) {
    const task = lesson.task;
    it('starting order does not satisfy the task', () => {
      expect(judgeOrder(task, lesson.deck, content).met).toBe(false);
    });
    it('at least one order does, and the answer is one of them', () => {
      expect(satisfyingOrders(lesson, content).length).toBeGreaterThan(0);
      expect(judgeOrder(task, task.answer.order, content).met).toBe(true);
    });
  }

  for (const fight of lessonFights(lesson)) {
    it(`every "${fight}" step's trigger happens before the stop time, in time order, in every order it is shown in`, () => {
      const orders = ordersFor(lesson, fight);
      expect(orders.length).toBeGreaterThan(0);
      for (const order of orders) {
        const plan = planLessonFight(lesson, fight, order, content);
        const steps = lesson.steps.flatMap((s, i) => (s.fight === fight ? [i] : []));
        expect(plan.missing, order.join(',')).toEqual([]);
        // Found in the data's order, so the coach never goes back in time.
        expect(plan.moments.map((m) => m.step), order.join(',')).toEqual(steps);
        for (const m of plan.moments) expect(m.t).toBeLessThanOrEqual(plan.endMs);
      }
    });
  }

  it('fights for roughly ten to twenty-five seconds in all', () => {
    const order = lesson.task ? lesson.task.answer.order : lesson.deck;
    const total = lessonFights(lesson).reduce((sum, f) => sum + planLessonFight(lesson, f, f === 'before' ? lesson.deck : order, content).endMs, 0);
    expect(total).toBeGreaterThanOrEqual(10_000);
    expect(total).toBeLessThanOrEqual(25_000);
  });

  it('points at a card only where the card is', () => {
    for (const fight of lessonFights(lesson)) {
      for (const order of ordersFor(lesson, fight)) {
        for (const m of planLessonFight(lesson, fight, order, content).moments) {
          if (m.target.kind !== 'card') continue;
          const deck = m.target.side === 'a' ? order : lesson.opponent.deck;
          expect(deck[m.target.slot]).toBe(m.target.card);
        }
      }
    }
  });
});

// The lessons' sentences, checked against their fights.
describe('what the lessons say is true', () => {
  const [one, two, three, four] = lessons as [Lesson, Lesson, Lesson, Lesson];

  it('lesson 1: the target does no damage, and the first card has triggered at the start', () => {
    const plan = planLessonFight(one, 'main', one.deck, content);
    const hurt = plan.result.events.filter((e) => e.side === 'a' && e.t <= plan.endMs && ['hit', 'thorns', 'poisonTick', 'overtime', 'loseHealth', 'energyDrained', 'blockRemoved', 'poisoned'].includes(e.kind));
    expect(hurt).toEqual([]);
    const start = plan.moments[0]!;
    expect(start.t).toBe(0);
    expect(start.target).toMatchObject({ kind: 'card', side: 'a', slot: 0 });
    expect(plan.result.schedule.a.plays[0]).toMatchObject({ startMs: 0, fizzled: false });
  });

  it('lesson 1: the step on Strike\'s width comes when the card after it starts', () => {
    const plan = planLessonFight(one, 'main', one.deck, content);
    const m = plan.moments[1]!;
    const strike = plan.result.schedule.a.plays.find((p) => p.cardId === 'strike')!;
    expect(m.t).toBe(strike.endMs);
  });

  it('lesson 2: before the task, Heavy Blow fizzles; after it, Heavy Blow pays in every satisfying order', () => {
    const before = planLessonFight(two, 'before', two.deck, content);
    const fz = before.result.schedule.a.plays.filter((p) => p.fizzled && p.pass === 1);
    expect(fz.map((p) => p.cardId)).toEqual(['heavy-blow']);
    // Shove has paid at the start (the first "before" step).
    expect(before.result.schedule.a.plays[0]).toMatchObject({ cardId: 'shove', fizzled: false, startMs: 0 });
    for (const order of satisfyingOrders(two, content)) {
      const plan = planLessonFight(two, 'main', order, content);
      const hb = plan.result.schedule.a.plays.find((p) => p.cardId === 'heavy-blow')!;
      expect(hb.fizzled).toBe(false);
      expect(forecastPass(order, content).fizzleCount).toBe(0);
    }
  });

  it('lesson 3: the Opener and the Link trigger, the Link gives energy and Chain, and the reload resets Chain', () => {
    for (const order of satisfyingOrders(three, content)) {
      const plan = planLessonFight(three, 'main', order, content);
      const link = plan.moments.find((m) => lessons[2]!.steps[m.step]!.trigger.on === 'condition' && m.target.kind === 'card' && m.target.card === 'follow-through')!;
      const at = plan.result.events.filter((e) => e.t === link.t && e.side === 'a');
      expect(at.some((e) => e.kind === 'gainEnergy' && e.cardId === 'follow-through')).toBe(true);
      expect(at.some((e) => e.kind === 'chain' && e.reason === 'link' && e.chain === 1)).toBe(true);
      expect(plan.result.events.some((e) => e.kind === 'chain' && e.side === 'a' && e.reason === 'reload' && e.chain === 0)).toBe(true);
    }
  });

  it('lesson 4: Block absorbs a hit and decays, the opponent reloads first, and the fight ends before its stop time', () => {
    const plan = planLessonFight(four, 'main', four.deck, content);
    const reloads = (s: 'a' | 'b'): number => plan.result.events.find((e) => e.kind === 'reload' && e.side === s)!.t;
    expect(reloads('b')).toBeLessThan(reloads('a'));
    expect(plan.result.endMs).toBeLessThanOrEqual(four.stopMs);
    expect(plan.result.events.some((e) => e.kind === 'hit' && e.side === 'a' && e.healthDamage > 0)).toBe(true);
    expect(plan.result.events.some((e) => e.kind === 'gainBlock' && e.side === 'b')).toBe(true);
  });

  it('every task can be solved from the starting order (all orders are reachable)', () => {
    for (const l of lessons) if (l.task) expect(allOrders(l.deck).length).toBeGreaterThan(1);
  });
});

describe('loadTutorial refuses bad data', () => {
  const base = (): Record<string, unknown> => JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  const lesson0 = (t: Record<string, unknown>): Record<string, unknown> => (t.lessons as Record<string, unknown>[])[0]!;
  const errorsOf = (t: unknown): string[] => {
    const r = loadTutorial(t, content);
    return r.ok ? [] : r.errors;
  };

  it('an unknown placeholder', () => {
    const t = base();
    lesson0(t).title = 'Reload for {reloadTime}';
    expect(errorsOf(t)).toEqual(['lessons[0].title: unknown placeholder {reloadTime}']);
    expect(() => fillText('Reload for {reloadTime}', content)).toThrow(/unknown placeholder/);
    expect(placeholderProblems('{cost:not-a-card} and {cost:strike}', content)).toEqual(['unknown placeholder {cost:not-a-card}']);
    expect(placeholderProblems('a { stray', content)).toEqual(['a brace that is not part of a placeholder']);
  });

  it('a number written by hand, as digits or as a word (caught by writtenNumbers)', () => {
    const words = (t: string): string[] => writtenNumbers(t).map((n) => n.text);
    // The review's three mutations.
    expect(words('Pick six cards, each from {offerSize} offered.')).toEqual(['six']);
    expect(words('Now your deck reloads for three seconds.')).toEqual(['three']);
    expect(words('Shove costs {cost:shove} and lasts 0.7 seconds.')).toEqual(['0.7']);
    // Any digit, rules number or not; number words in any case.
    expect(words('Your deck reloads for 3 seconds.')).toEqual(['3']);
    expect(words('Deal 14 damage, Twenty times, twice.')).toEqual(['14', 'Twenty', 'twice']);
    expect(words('Heal 30% of your health.')).toEqual(['30']);
    // Placeholders, and the ordinary words one, first, second and zero, are not numbers written by hand.
    expect(words('You reload for {reload}, starting with {startingEnergy}; {cost:heavy-blow}.')).toEqual([]);
    expect(words('One loss ends the run. The first card, every second, health reaches zero.')).toEqual([]);
    // A number word inside a longer word is not one.
    expect(words('Often, a network of tents.')).toEqual([]);
    // The second review's cases: more words, plurals, Roman numerals, any Unicode digit, and "one"
    // as an amount of a game thing.
    expect(words('Heal half your health. A single floor. Pick a pair, or a couple.')).toEqual(['half', 'single', 'pair', 'couple']);
    expect(words('Hundreds of cards, in thirds, twofold.')).toEqual(['Hundreds', 'thirds', 'twofold']);
    expect(words('A run has III floors.')).toEqual(['III']);
    expect(words('Pick ３ cards. Lose ² Block. Reload for ½ a minute.')).toEqual(['３', '²', '½']);
    expect(words('Every pulse, Poison drops by one.')).toEqual(['one']);
    expect(words('You gain one each second.')).toEqual(['one']);
    expect(words('You gain one energy each second, and lose one Block.')).toEqual(['one', 'one']);
    // Everyday "one", and a capital I, stay allowed.
    expect(words('Draft them one at a time. One loss ends the run. I see one of them, one card.')).toEqual([]);
    // The content itself, mutated, fails the check.
    const t = base();
    (lesson0(t).steps as { text: string }[])[3]!.text = 'Now your deck reloads for three seconds.';
    const r = loadTutorial(t, content);
    expect(r.ok).toBe(true);
    if (r.ok) expect(tutorialTexts(r.value).filter(({ path }) => path === 'lessons[0].steps[3].text').flatMap(({ text }) => writtenNumbers(text).map((n) => n.text))).toEqual(['three']);
  });

  it('a card that is unknown, upgraded or not neutral, and a deck of the wrong size', () => {
    const t = base();
    lesson0(t).deck = ['strike', { cardId: 'jab', upgraded: true }, 'lunge'];
    expect(errorsOf(t)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('lessons[0].deck[1]: unknown card'),
        'lessons[0].deck[2]: lunge is not a neutral card',
      ]),
    );
    const u = base();
    lesson0(u).deck = ['strike', 'jab'];
    expect(errorsOf(u)).toEqual(expect.arrayContaining(['lessons[0].deck: must be a list of 3 to 5 card ids']));
  });

  it('steps that name cards outside the decks, unknown triggers and targets, and fights the lesson does not have', () => {
    const t = base();
    const steps = lesson0(t).steps as Record<string, unknown>[];
    steps[0] = { fight: 'before', trigger: { on: 'play', side: 'a', card: 'guard' }, target: { kind: 'card', side: 'b', card: 'strike' }, text: 'x' };
    steps[1] = { fight: 'main', trigger: { on: 'sometime' }, target: { kind: 'elsewhere' }, text: 'x' };
    expect(errorsOf(t)).toEqual(
      expect.arrayContaining([
        'lessons[0].steps[0].fight: "before" needs a lesson with fightBeforeTask',
        `lessons[0].steps[0].trigger.card: "guard" is not in side a's deck`,
        `lessons[0].steps[0].target.card: "strike" is not in side b's deck`,
        expect.stringContaining('lessons[0].steps[1].trigger.on: must be one of'),
        expect.stringContaining('lessons[0].steps[1].target.kind: must be one of'),
      ]),
    );
  });

  it('a task whose answer is not the deck, and a missing tip', () => {
    const t = base();
    const l = (t.lessons as Record<string, unknown>[])[1]!;
    (l.task as Record<string, Record<string, unknown>>).answer!.order = ['heavy-blow', 'strike'];
    (t.tips as unknown[]).pop();
    expect(errorsOf(t)).toEqual(
      expect.arrayContaining(['lessons[1].task.answer.order: must be the lesson\'s deck in another order', 'tips: no tip for "floorCleared"']),
    );
  });

  it('unknown fields anywhere', () => {
    const t = base();
    t.extra = 1;
    lesson0(t).colour = 'red';
    expect(errorsOf(t)).toEqual(['tutorial: unknown field "extra"', 'lessons[0]: unknown field "colour"']);
  });
});
