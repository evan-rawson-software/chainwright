// The tutorial module's pure parts: placeholders, judging a task, finding a step's moment, purity.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultContent, forecastPass, simulateBattle } from '../../src/sim';
import {
  allOrders,
  decimal,
  defaultTutorial,
  fillText,
  judgeTask,
  placeholderNames,
  resolveTarget,
  rulesPlaceholders,
  secondsWords,
  triggerTime,
  type LessonTask,
} from '../../src/tutorial';

const content = defaultContent;

describe('placeholders', () => {
  it('decimal and secondsWords use whole-number arithmetic', () => {
    expect(decimal(3000, 1000)).toBe('3');
    expect(decimal(2500, 1000)).toBe('2.5');
    expect(decimal(250, 1000)).toBe('0.25');
    expect(decimal(1, 1000)).toBe('0.001');
    expect(secondsWords(1000)).toBe('1 second');
    expect(secondsWords(800)).toBe('0.8 seconds');
    expect(secondsWords(40000)).toBe('40 seconds');
  });

  it('fills rules and card numbers from the content', () => {
    const p = rulesPlaceholders(content);
    expect(p.reload!.text).toBe('3 seconds');
    expect(p.startingEnergy!.text).toBe('2');
    expect(p.energyPerSecond!.text).toBe('1');
    expect(p.pulseInterval!.text).toBe('second');
    expect(p.openingPicks!.text).toBe('6 cards');
    expect(p.floors!.text).toBe('3 floors');
    // Brakka starts with more health than the others (DESIGN.md 4.7), so no single starting health
    // can be written into tutorial text any more: the placeholder is gone, and text using it fails.
    expect(p.startingHealth).toBeUndefined();
    expect(() => fillText('{startingHealth}', content)).toThrow(/unknown placeholder/);
    expect(fillText('{cost:heavy-blow} energy, {duration:heavy-blow}, {duration:follow-through}', content)).toBe('2 energy, 2 seconds, 0.8 seconds');
    expect(fillText('{cost:overload}', content)).toBe('all');
    expect(placeholderNames('a {b} c {cost:d}')).toEqual(['b', 'cost:d']);
  });
});

describe('judging a task from the forecast', () => {
  const noFizzle: LessonTask = { goal: { kind: 'noFizzle' }, text: 't', hint: 'h', answer: { order: [], text: 'a' } };
  const conds: LessonTask = { goal: { kind: 'conditionsMet', cards: ['opening-gambit', 'follow-through'] }, text: 't', hint: 'h', answer: { order: [], text: 'a' } };

  it('no card fizzles', () => {
    expect(judgeTask(noFizzle, forecastPass(['shove', 'strike', 'heavy-blow'], content))).toEqual({ met: false, done: 2, total: 3, failing: [2] });
    expect(judgeTask(noFizzle, forecastPass(['heavy-blow', 'shove', 'strike'], content))).toEqual({ met: true, done: 3, total: 3, failing: [] });
  });

  it("these cards' conditions are met (every copy; a fizzled card's condition is not met)", () => {
    expect(judgeTask(conds, forecastPass(['focus', 'follow-through', 'jab', 'opening-gambit'], content))).toEqual({ met: false, done: 0, total: 2, failing: [1, 3] });
    expect(judgeTask(conds, forecastPass(['opening-gambit', 'jab', 'focus', 'follow-through'], content))).toMatchObject({ met: false, done: 1, failing: [3] });
    expect(judgeTask(conds, forecastPass(['opening-gambit', 'follow-through', 'jab', 'focus'], content)).met).toBe(true);
    expect(judgeTask(conds, forecastPass(['opening-gambit', 'follow-through', 'opening-gambit', 'jab'], content))).toMatchObject({ met: false, failing: [2] });
    // A deck without the named cards never satisfies it.
    expect(judgeTask(conds, forecastPass(['jab'], content)).met).toBe(false);
  });

  it('allOrders lists every distinct order once', () => {
    expect(allOrders(['a', 'b', 'c'])).toHaveLength(6);
    expect(allOrders(['a', 'b', 'c', 'd', 'e'])).toHaveLength(120);
    expect(allOrders(['a', 'a', 'b'])).toEqual([
      ['a', 'a', 'b'],
      ['a', 'b', 'a'],
      ['b', 'a', 'a'],
    ]);
  });
});

describe("finding a step's moment in a fight", () => {
  const result = simulateBattle({
    seed: 1,
    a: { deck: ['shove', 'strike', 'heavy-blow'], health: 60, maxHealth: 60 },
    b: { deck: ['guard', 'jab'], health: 80, maxHealth: 80 },
  });

  it('finds each kind of trigger', () => {
    const at = (tr: Parameters<typeof triggerTime>[0], end = result.endMs): number | null => triggerTime(tr, result, end, content);
    expect(at({ on: 'start' })).toBe(0);
    expect(at({ on: 'end' }, 9000)).toBe(9000);
    expect(at({ on: 'pulse' })).toBe(1000);
    expect(at({ on: 'play', side: 'a', card: 'strike' })).toBe(700);
    expect(at({ on: 'play', side: 'a', card: 'strike', pass: 2 })).toBe(7400);
    expect(at({ on: 'fizzle', side: 'a' })).toBe(1700);
    expect(at({ on: 'fizzle', side: 'a', card: 'strike' })).toBeNull();
    expect(at({ on: 'fizzle', side: 'b' })).toBeNull();
    expect(at({ on: 'reload', side: 'a' })).toBe(3700);
    expect(at({ on: 'reload', side: 'b' })).toBe(2000);
    // Shove strips the Guard's Block at 0, so the first decay comes on the Guard's second play.
    expect(at({ on: 'blockDecay', side: 'b' })).toBe(6000);
    // The enemy's Guard (6 Block at 0) takes the first hits.
    expect(at({ on: 'blocked', side: 'b' })).toBe(0);
    expect(at({ on: 'blocked', side: 'a' })).toBeNull();
    // After the stop time it does not happen.
    expect(at({ on: 'reload', side: 'a' }, 3000)).toBeNull();
    expect(at({ on: 'reload', side: 'a' }, 3700)).toBe(3700);
  });

  it('condition triggers need the condition met', () => {
    const r = simulateBattle({ seed: 1, a: { deck: ['jab', 'opening-gambit', 'follow-through'], health: 60, maxHealth: 60 }, b: { deck: ['focus'], health: 99, maxHealth: 99 } });
    expect(triggerTime({ on: 'condition', side: 'a', card: 'follow-through' }, r, r.endMs, content)).toBe(2000);
    expect(triggerTime({ on: 'condition', side: 'a', card: 'opening-gambit' }, r, r.endMs, content)).toBeNull();
    expect(triggerTime({ on: 'play', side: 'a', card: 'opening-gambit' }, r, r.endMs, content)).toBe(1000);
  });

  it('resolves a card target to its slot in the deck as ordered', () => {
    expect(resolveTarget({ kind: 'card', side: 'a', card: 'jab' }, { a: ['strike', 'jab'], b: [] })).toEqual({ kind: 'card', side: 'a', slot: 1, card: 'jab' });
    expect(resolveTarget({ kind: 'card', side: 'b', card: 'jab' }, { a: ['jab'], b: ['focus'] })).toBeNull();
    expect(resolveTarget({ kind: 'log' }, { a: [], b: [] })).toEqual({ kind: 'log' });
  });

  it('the bundled lessons are loaded', () => {
    expect(defaultTutorial.lessons).toHaveLength(4);
  });
});

describe('tutorial module purity', () => {
  const dir = new URL('../../src/tutorial/', import.meta.url);
  const sources = readdirSync(dir)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => ({ f, code: readFileSync(new URL(f, dir), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '') }));
  it('has source files', () => expect(sources.length).toBeGreaterThan(3));
  it.each(sources.map((s) => [s.f, s.code]))('%s uses no randomness, clock, storage, DOM or UI', (_, code) => {
    expect(code).not.toMatch(/Math\.random/);
    expect(code).not.toMatch(/\bDate\b/);
    expect(code).not.toMatch(/\bperformance\b/);
    expect(code).not.toMatch(/\bset(Timeout|Interval)\b/);
    expect(code).not.toMatch(/\bconsole\./);
    expect(code).not.toMatch(/localStorage|sessionStorage|indexedDB|\bwindow\b|\bdocument\b/);
    expect(code).not.toMatch(/from '\.\.\/(ui|run)/);
  });
});
