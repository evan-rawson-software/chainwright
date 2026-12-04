// Reading and validating content/tutorial.json against the game content (DESIGN.md 9.1: "reading
// and validating the data"). Nothing in the file is trusted: every field is checked, every card is
// looked up, and every text's placeholders must be fillable. Pure.

import type { Content, SideId } from '../sim';
import { placeholderProblems } from './text';
import {
  TIP_IDS,
  type CoachStep,
  type CoachTarget,
  type CoachTrigger,
  type HelpSection,
  type Lesson,
  type LessonTask,
  type TaskGoal,
  type Term,
  type Tip,
  type Tutorial,
} from './types';

export type TutorialLoad = { ok: true; value: Tutorial } | { ok: false; errors: string[] };

type Rec = Record<string, unknown>;
const isRec = (x: unknown): x is Rec => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);
const ID_RE = /^[a-z][a-z0-9-]*$/;
const SIDES: readonly SideId[] = ['a', 'b'];
/** DESIGN.md 9.1 lessons: decks of 3 to 5 cards, so every order can be checked. */
export const LESSON_DECK_SIZE = { min: 3, max: 5 } as const;

function checkKeys(o: Rec, allowed: readonly string[], p: string, errors: string[]): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) errors.push(`${p}: unknown field "${k}"`);
}

/** Validate and return the tutorial. Every problem is listed. */
export function loadTutorial(raw: unknown, content: Content): TutorialLoad {
  const errors: string[] = [];
  const text = (x: unknown, p: string): string => {
    if (!isStr(x)) {
      errors.push(`${p}: must be a non-empty string`);
      return '';
    }
    for (const e of placeholderProblems(x, content)) errors.push(`${p}: ${e}`);
    return x;
  };
  const texts = (x: unknown, p: string, min = 1): string[] => {
    if (!Array.isArray(x) || x.length < min) {
      errors.push(`${p}: must be a list of at least ${min} string${min === 1 ? '' : 's'}`);
      return [];
    }
    return x.map((t, i) => text(t, `${p}[${i}]`));
  };
  /** A deck of neutral cards, unupgraded (plain ids). */
  const neutralDeck = (x: unknown, p: string, size: { min: number; max: number }): string[] => {
    if (!Array.isArray(x) || x.length < size.min || x.length > size.max) {
      errors.push(`${p}: must be a list of ${size.min} to ${size.max} card ids`);
      return [];
    }
    return x.map((id, i) => {
      const card = typeof id === 'string' ? content.cardById.get(id) : undefined;
      if (!card) errors.push(`${p}[${i}]: unknown card ${JSON.stringify(id)} (a plain card id: lesson cards are never upgraded)`);
      else if (card.owner !== 'neutral') errors.push(`${p}[${i}]: ${card.id} is not a neutral card`);
      return String(id);
    });
  };

  if (!isRec(raw)) return { ok: false, errors: ['tutorial: must be an object'] };
  checkKeys(raw, ['lessons', 'tips', 'offer', 'howToPlay'], 'tutorial', errors);

  // ----- lessons -----
  const lessons: Lesson[] = [];
  if (!Array.isArray(raw.lessons) || raw.lessons.length === 0) errors.push('lessons: must be a non-empty list');
  else {
    const ids = new Set<string>();
    raw.lessons.forEach((l, i) => {
      const p = `lessons[${i}]`;
      if (!isRec(l)) {
        errors.push(`${p}: must be an object`);
        return;
      }
      checkKeys(l, ['id', 'title', 'intro', 'deck', 'health', 'opponent', 'task', 'fightBeforeTask', 'beforeStopMs', 'stopMs', 'steps', 'outro'], p, errors);
      if (!isStr(l.id) || !ID_RE.test(l.id)) errors.push(`${p}.id: must be kebab-case`);
      else if (ids.has(l.id)) errors.push(`${p}.id: "${l.id}" is used twice`);
      else ids.add(l.id);
      const deck = neutralDeck(l.deck, `${p}.deck`, LESSON_DECK_SIZE);
      const health = l.health;
      if (!isInt(health) || health < 1) errors.push(`${p}.health: must be a whole number of at least 1`);
      const opp = isRec(l.opponent) ? l.opponent : null;
      if (!opp) errors.push(`${p}.opponent: must be an object`);
      else checkKeys(opp, ['name', 'role', 'health', 'deck'], `${p}.opponent`, errors);
      const oppDeck = opp ? neutralDeck(opp.deck, `${p}.opponent.deck`, { min: 1, max: 40 }) : [];
      if (opp && (!isInt(opp.health) || opp.health < 1)) errors.push(`${p}.opponent.health: must be a whole number of at least 1`);
      const task = l.task === null || l.task === undefined ? null : checkTask(l.task, `${p}.task`, deck, text, errors);
      const fightBeforeTask = l.fightBeforeTask === true;
      if (l.fightBeforeTask !== undefined && typeof l.fightBeforeTask !== 'boolean') errors.push(`${p}.fightBeforeTask: must be true or false`);
      if (fightBeforeTask && !task) errors.push(`${p}.fightBeforeTask: only a lesson with a task shows a fight before it`);
      const stopMs = l.stopMs;
      const maxStop = content.rules.safetyStopMs;
      if (!isInt(stopMs) || stopMs < 1 || stopMs > maxStop) errors.push(`${p}.stopMs: must be a whole number of ms from 1 to ${maxStop}`);
      const beforeStopMs = l.beforeStopMs === undefined || l.beforeStopMs === null ? null : l.beforeStopMs;
      if (beforeStopMs !== null && (!fightBeforeTask || !isInt(beforeStopMs) || beforeStopMs < 1 || beforeStopMs > maxStop)) {
        errors.push(`${p}.beforeStopMs: only with fightBeforeTask, a whole number of ms from 1 to ${maxStop}`);
      }
      if (fightBeforeTask && beforeStopMs === null) errors.push(`${p}.beforeStopMs: required with fightBeforeTask`);
      const decks = { a: deck, b: oppDeck };
      const steps: CoachStep[] = [];
      if (!Array.isArray(l.steps) || l.steps.length === 0) errors.push(`${p}.steps: must be a non-empty list`);
      else {
        l.steps.forEach((s, j) => {
          const step = checkStep(s, `${p}.steps[${j}]`, decks, fightBeforeTask, text, errors);
          if (step) steps.push(step);
        });
        for (const f of fightBeforeTask ? (['before', 'main'] as const) : (['main'] as const)) {
          if (!steps.some((s) => s.fight === f)) errors.push(`${p}.steps: the "${f}" fight has no steps`);
        }
      }
      lessons.push({
        id: String(l.id),
        title: text(l.title, `${p}.title`),
        intro: texts(l.intro, `${p}.intro`),
        deck,
        health: isInt(health) ? health : 1,
        opponent: {
          name: text(opp?.name, `${p}.opponent.name`),
          role: text(opp?.role, `${p}.opponent.role`),
          health: opp && isInt(opp.health) ? opp.health : 1,
          deck: oppDeck,
        },
        task,
        fightBeforeTask,
        beforeStopMs: isInt(beforeStopMs) ? beforeStopMs : null,
        stopMs: isInt(stopMs) ? stopMs : 1,
        steps,
        outro: texts(l.outro, `${p}.outro`),
      });
    });
  }

  // ----- tips -----
  const tips: Tip[] = [];
  if (!Array.isArray(raw.tips)) errors.push('tips: must be a list');
  else {
    raw.tips.forEach((t, i) => {
      const p = `tips[${i}]`;
      if (!isRec(t)) {
        errors.push(`${p}: must be an object`);
        return;
      }
      checkKeys(t, ['id', 'text'], p, errors);
      if (!(TIP_IDS as readonly unknown[]).includes(t.id)) errors.push(`${p}.id: must be one of ${TIP_IDS.join(', ')}`);
      else if (tips.some((x) => x.id === t.id)) errors.push(`${p}.id: "${String(t.id)}" is used twice`);
      tips.push({ id: t.id as Tip['id'], text: text(t.text, `${p}.text`) });
    });
    for (const id of TIP_IDS) if (!tips.some((t) => t.id === id)) errors.push(`tips: no tip for "${id}"`);
  }

  // ----- offer -----
  const offer = isRec(raw.offer) ? raw.offer : null;
  if (!offer) errors.push('offer: must be an object');
  else checkKeys(offer, ['title', 'text'], 'offer', errors);

  // ----- How to play -----
  const howToPlay: HelpSection[] = [];
  if (!Array.isArray(raw.howToPlay) || raw.howToPlay.length === 0) errors.push('howToPlay: must be a non-empty list');
  else {
    raw.howToPlay.forEach((s, i) => {
      const p = `howToPlay[${i}]`;
      if (!isRec(s)) {
        errors.push(`${p}: must be an object`);
        return;
      }
      checkKeys(s, ['id', 'title', 'paragraphs', 'terms'], p, errors);
      if (!isStr(s.id) || !ID_RE.test(s.id)) errors.push(`${p}.id: must be kebab-case`);
      const terms: Term[] = [];
      if (s.terms !== undefined && !Array.isArray(s.terms)) errors.push(`${p}.terms: must be a list`);
      else
        (s.terms ?? []).forEach((t: unknown, j: number) => {
          if (!isRec(t)) {
            errors.push(`${p}.terms[${j}]: must be an object`);
            return;
          }
          checkKeys(t, ['term', 'text'], `${p}.terms[${j}]`, errors);
          terms.push({ term: text(t.term, `${p}.terms[${j}].term`), text: text(t.text, `${p}.terms[${j}].text`) });
        });
      howToPlay.push({ id: String(s.id), title: text(s.title, `${p}.title`), paragraphs: texts(s.paragraphs ?? [], `${p}.paragraphs`, 0), terms });
    });
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: { lessons, tips, offer: { title: text(offer!.title, 'offer.title'), text: text(offer!.text, 'offer.text') }, howToPlay },
  };
}

function checkTask(x: unknown, p: string, deck: string[], text: (x: unknown, p: string) => string, errors: string[]): LessonTask | null {
  if (!isRec(x)) {
    errors.push(`${p}: must be an object or null`);
    return null;
  }
  checkKeys(x, ['goal', 'text', 'hint', 'answer'], p, errors);
  let goal: TaskGoal | null = null;
  const g = x.goal;
  if (isRec(g) && g.kind === 'noFizzle') {
    checkKeys(g, ['kind'], `${p}.goal`, errors);
    goal = { kind: 'noFizzle' };
  } else if (isRec(g) && g.kind === 'conditionsMet') {
    checkKeys(g, ['kind', 'cards'], `${p}.goal`, errors);
    if (!Array.isArray(g.cards) || g.cards.length === 0) errors.push(`${p}.goal.cards: must be a non-empty list`);
    else {
      const cards = g.cards.map(String);
      cards.forEach((c, i) => {
        if (!deck.includes(c)) errors.push(`${p}.goal.cards[${i}]: ${c} is not in the lesson's deck`);
      });
      goal = { kind: 'conditionsMet', cards };
    }
  } else errors.push(`${p}.goal: must be { "kind": "noFizzle" } or { "kind": "conditionsMet", "cards": [...] }`);
  const a = isRec(x.answer) ? x.answer : null;
  let order: string[] = [];
  if (!a) errors.push(`${p}.answer: must be an object`);
  else {
    checkKeys(a, ['order', 'text'], `${p}.answer`, errors);
    order = Array.isArray(a.order) ? a.order.map(String) : [];
    const sorted = (xs: string[]): string => [...xs].sort().join(',');
    if (sorted(order) !== sorted(deck)) errors.push(`${p}.answer.order: must be the lesson's deck in another order`);
  }
  const t = text(x.text, `${p}.text`);
  const hint = text(x.hint, `${p}.hint`);
  const answerText = text(a?.text, `${p}.answer.text`);
  return goal ? { goal, text: t, hint, answer: { order, text: answerText } } : null;
}

function checkStep(
  x: unknown,
  p: string,
  decks: Record<SideId, string[]>,
  fightBeforeTask: boolean,
  text: (x: unknown, p: string) => string,
  errors: string[],
): CoachStep | null {
  if (!isRec(x)) {
    errors.push(`${p}: must be an object`);
    return null;
  }
  checkKeys(x, ['fight', 'trigger', 'target', 'text'], p, errors);
  const fight = x.fight ?? 'main';
  if (fight !== 'before' && fight !== 'main') errors.push(`${p}.fight: must be "before" or "main"`);
  else if (fight === 'before' && !fightBeforeTask) errors.push(`${p}.fight: "before" needs a lesson with fightBeforeTask`);
  const trigger = checkTrigger(x.trigger, `${p}.trigger`, decks, errors);
  const target = checkTarget(x.target, `${p}.target`, decks, errors);
  const t = text(x.text, `${p}.text`);
  if (!trigger || !target || (fight !== 'before' && fight !== 'main')) return null;
  return { fight, trigger, target, text: t };
}

const side = (x: unknown, p: string, errors: string[]): SideId => {
  if (!SIDES.includes(x as SideId)) errors.push(`${p}: must be "a" (the player) or "b" (the opponent)`);
  return x as SideId;
};

function inDeck(card: unknown, s: SideId, p: string, decks: Record<SideId, string[]>, errors: string[]): string {
  if (typeof card !== 'string' || !(decks[s] ?? []).includes(card)) errors.push(`${p}: ${JSON.stringify(card)} is not in side ${s}'s deck`);
  return String(card);
}

function checkTrigger(x: unknown, p: string, decks: Record<SideId, string[]>, errors: string[]): CoachTrigger | null {
  if (!isRec(x)) {
    errors.push(`${p}: must be an object`);
    return null;
  }
  const before = errors.length;
  const pass = (): number | undefined => {
    if (x.pass === undefined) return undefined;
    if (!isInt(x.pass) || x.pass < 1) errors.push(`${p}.pass: must be a whole number of at least 1`);
    return x.pass as number;
  };
  let out: CoachTrigger | null = null;
  switch (x.on) {
    case 'start':
    case 'pulse':
    case 'end':
      checkKeys(x, ['on'], p, errors);
      out = { on: x.on };
      break;
    case 'play':
    case 'condition': {
      checkKeys(x, ['on', 'side', 'card', 'pass'], p, errors);
      const s = side(x.side, `${p}.side`, errors);
      const card = inDeck(x.card, s, `${p}.card`, decks, errors);
      const ps = pass();
      out = { on: x.on, side: s, card, ...(ps !== undefined ? { pass: ps } : {}) };
      break;
    }
    case 'fizzle': {
      checkKeys(x, ['on', 'side', 'card'], p, errors);
      const s = side(x.side, `${p}.side`, errors);
      out = { on: 'fizzle', side: s, ...(x.card !== undefined ? { card: inDeck(x.card, s, `${p}.card`, decks, errors) } : {}) };
      break;
    }
    case 'reload':
    case 'blockDecay':
    case 'blocked':
      checkKeys(x, ['on', 'side'], p, errors);
      out = { on: x.on, side: side(x.side, `${p}.side`, errors) };
      break;
    default:
      errors.push(`${p}.on: must be one of start, play, fizzle, reload, condition, pulse, blockDecay, blocked, end`);
  }
  return errors.length === before ? out : null;
}

function checkTarget(x: unknown, p: string, decks: Record<SideId, string[]>, errors: string[]): CoachTarget | null {
  if (!isRec(x)) {
    errors.push(`${p}: must be an object`);
    return null;
  }
  const before = errors.length;
  let out: CoachTarget | null = null;
  switch (x.kind) {
    case 'card': {
      checkKeys(x, ['kind', 'side', 'card'], p, errors);
      const s = side(x.side, `${p}.side`, errors);
      out = { kind: 'card', side: s, card: inDeck(x.card, s, `${p}.card`, decks, errors) };
      break;
    }
    case 'energy':
    case 'health':
    case 'block':
    case 'reload':
      checkKeys(x, ['kind', 'side'], p, errors);
      out = { kind: x.kind, side: side(x.side, `${p}.side`, errors) };
      break;
    case 'controls':
    case 'log':
      checkKeys(x, ['kind'], p, errors);
      out = { kind: x.kind };
      break;
    default:
      errors.push(`${p}.kind: must be one of card, energy, health, block, reload, controls, log`);
  }
  return errors.length === before ? out : null;
}

/** Every text in the tutorial with where it is ("lessons[0].steps[2].text"), for checks and tests. */
export function tutorialTexts(t: Tutorial): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const add = (path: string, text: string): void => {
    out.push({ path, text });
  };
  t.lessons.forEach((l, i) => {
    const p = `lessons[${i}]`;
    add(`${p}.title`, l.title);
    l.intro.forEach((x, j) => add(`${p}.intro[${j}]`, x));
    add(`${p}.opponent.name`, l.opponent.name);
    add(`${p}.opponent.role`, l.opponent.role);
    if (l.task) {
      add(`${p}.task.text`, l.task.text);
      add(`${p}.task.hint`, l.task.hint);
      add(`${p}.task.answer.text`, l.task.answer.text);
    }
    l.steps.forEach((s, j) => add(`${p}.steps[${j}].text`, s.text));
    l.outro.forEach((x, j) => add(`${p}.outro[${j}]`, x));
  });
  t.tips.forEach((x, i) => add(`tips[${i}] (${x.id})`, x.text));
  add('offer.title', t.offer.title);
  add('offer.text', t.offer.text);
  t.howToPlay.forEach((s, i) => {
    add(`howToPlay[${i}].title`, s.title);
    s.paragraphs.forEach((x, j) => add(`howToPlay[${i}].paragraphs[${j}]`, x));
    s.terms.forEach((x, j) => {
      add(`howToPlay[${i}].terms[${j}].term`, x.term);
      add(`howToPlay[${i}].terms[${j}].text`, x.text);
    });
  });
  return out;
}
