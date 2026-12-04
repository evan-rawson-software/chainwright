// What a lesson does, without drawing it (DESIGN.md 9.1): its fights, judging its task from a
// forecast, and finding each coach step's moment in a fight's own event log. Pure.

import { forecastPass, simulateBattle, type BattleResult, type Content, type PassForecast, type SideId } from '../sim';
import type { CoachStep, CoachTarget, CoachTrigger, Lesson, LessonFight, LessonTask, ResolvedTarget } from './types';

/** Lesson fights are fixed: the same seed every time (no current card uses randomness). */
export const LESSON_SEED = 1;

/** The lesson's fight with the player's deck in this order. */
export function lessonBattle(lesson: Lesson, deck: readonly string[], content: Content): BattleResult {
  return simulateBattle(
    {
      seed: LESSON_SEED,
      a: { deck, health: lesson.health, maxHealth: lesson.health },
      b: { deck: lesson.opponent.deck, health: lesson.opponent.health, maxHealth: lesson.opponent.health },
    },
    content,
  );
}

/** When a fight of this lesson stops: its stop time or the fight's end, whichever comes first. */
export function lessonEndMs(lesson: Lesson, fight: LessonFight, result: BattleResult): number {
  const stop = fight === 'before' ? (lesson.beforeStopMs ?? lesson.stopMs) : lesson.stopMs;
  return Math.min(stop, result.endMs);
}

/** The fights a lesson shows, in order. */
export function lessonFights(lesson: Lesson): LessonFight[] {
  return lesson.task && lesson.fightBeforeTask ? ['before', 'main'] : ['main'];
}

// ---------------------------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------------------------

export interface TaskJudgement {
  /** The goal holds: the fight may start. */
  met: boolean;
  /** How much of the goal holds now (for "progress"): 0..total. */
  done: number;
  total: number;
  /** Deck slots that keep the goal from holding (cards that fizzle, or whose condition is not met). */
  failing: number[];
}

/** Judge a task's goal from the first-pass forecast of the player's current order. */
export function judgeTask(task: LessonTask, forecast: PassForecast): TaskJudgement {
  const goal = task.goal;
  if (goal.kind === 'noFizzle') {
    const failing = forecast.cards.filter((c) => c.fizzles).map((c) => c.slot);
    const total = forecast.cards.length;
    return { met: failing.length === 0, done: total - failing.length, total, failing };
  }
  const named = forecast.cards.filter((c) => goal.cards.includes(c.cardId));
  const failing = named.filter((c) => c.conditionMet !== true).map((c) => c.slot);
  return { met: named.length > 0 && failing.length === 0, done: named.length - failing.length, total: named.length, failing };
}

/** Judge the task for a deck order (forecast with no extras, as in a lesson). */
export function judgeOrder(task: LessonTask, deck: readonly string[], content: Content): TaskJudgement {
  return judgeTask(task, forecastPass(deck, content));
}

/** Every distinct order of a deck (a lesson deck is 3 to 5 cards: at most 120). */
export function allOrders(deck: readonly string[]): string[][] {
  if (deck.length <= 1) return [[...deck]];
  const seen = new Set<string>();
  const out: string[][] = [];
  deck.forEach((card, i) => {
    if (seen.has(card)) return;
    seen.add(card);
    const rest = [...deck.slice(0, i), ...deck.slice(i + 1)];
    for (const tail of allOrders(rest)) out.push([card, ...tail]);
  });
  return out;
}

/** The orders of the lesson's deck that satisfy its task (every order when it has none). */
export function satisfyingOrders(lesson: Lesson, content: Content): string[][] {
  const task = lesson.task;
  const orders = allOrders(lesson.deck);
  return task ? orders.filter((o) => judgeOrder(task, o, content).met) : orders;
}

// ---------------------------------------------------------------------------------------------
// Coach steps
// ---------------------------------------------------------------------------------------------

/** When a trigger happens in a fight (ms), or null when it does not happen by `endMs`. */
export function triggerTime(trigger: CoachTrigger, result: BattleResult, endMs: number, content: Content): number | null {
  const ev = result.events;
  let t: number | null = null;
  switch (trigger.on) {
    case 'start':
      t = 0;
      break;
    case 'end':
      t = endMs;
      break;
    case 'pulse':
      t = content.rules.pulseMs;
      break;
    case 'play':
    case 'condition': {
      const e = ev.find(
        (e) =>
          e.kind === 'play' &&
          e.side === trigger.side &&
          e.cardId === trigger.card &&
          (trigger.pass === undefined || e.pass === trigger.pass) &&
          (trigger.on === 'play' || e.conditionMet === true),
      );
      t = e ? e.t : null;
      break;
    }
    case 'fizzle': {
      const e = ev.find((e) => e.kind === 'play' && e.side === trigger.side && e.fizzled && (trigger.card === undefined || e.cardId === trigger.card));
      t = e ? e.t : null;
      break;
    }
    case 'reload': {
      const e = ev.find((e) => e.kind === 'reload' && e.side === trigger.side);
      t = e ? e.t : null;
      break;
    }
    case 'blockDecay': {
      const e = ev.find((e) => e.kind === 'blockDecay' && e.side === trigger.side && e.amount > 0);
      t = e ? e.t : null;
      break;
    }
    case 'blocked': {
      const e = ev.find((e) => e.kind === 'hit' && e.side === trigger.side && e.blocked > 0);
      t = e ? e.t : null;
      break;
    }
  }
  return t !== null && t <= endMs ? t : null;
}

/** A coach target with its card found in the decks of this fight; null when the card is not there. */
export function resolveTarget(target: CoachTarget, decks: Record<SideId, readonly string[]>): ResolvedTarget | null {
  if (target.kind !== 'card') return target;
  const slot = decks[target.side].indexOf(target.card);
  return slot < 0 ? null : { kind: 'card', side: target.side, slot, card: target.card };
}

/** One coach step of a fight, found in that fight. */
export interface Moment {
  /** Index into lesson.steps. */
  step: number;
  t: number;
  target: ResolvedTarget;
  text: string;
}

export interface LessonFightPlan {
  fight: LessonFight;
  deck: string[];
  result: BattleResult;
  /** When the shown fight stops (the stop time or the knockout). */
  endMs: number;
  /** The fight's steps that happen, in time order (ties keep the data's order). */
  moments: Moment[];
  /** Steps of this fight whose trigger does not happen before endMs, or whose target is missing. */
  missing: number[];
}

/** Everything one of a lesson's fights needs: the battle, where it stops, and each step's moment. */
export function planLessonFight(lesson: Lesson, fight: LessonFight, deck: readonly string[], content: Content): LessonFightPlan {
  const result = lessonBattle(lesson, deck, content);
  const endMs = lessonEndMs(lesson, fight, result);
  const decks = { a: [...deck], b: lesson.opponent.deck };
  const moments: Moment[] = [];
  const missing: number[] = [];
  lesson.steps.forEach((s: CoachStep, i) => {
    if (s.fight !== fight) return;
    const t = triggerTime(s.trigger, result, endMs, content);
    const target = resolveTarget(s.target, decks);
    if (t === null || target === null) missing.push(i);
    else moments.push({ step: i, t, target, text: s.text });
  });
  moments.sort((x, y) => x.t - y.t || x.step - y.step);
  return { fight, deck: [...deck], result, endMs, moments, missing };
}
