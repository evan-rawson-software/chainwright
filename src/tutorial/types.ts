// The data of DESIGN.md section 9 (content/tutorial.json): Training lessons, first-time tips and the
// How to play page. Plain data only. Text may hold placeholders ({reload}, {cost:strike}, …) that
// are filled from the game content (text.ts), so tuning can never make a sentence false.

import type { SideId } from '../sim';

/** A moment in a lesson fight's own event log (DESIGN.md 9.1, "coach step"). */
export type CoachTrigger =
  /** Time 0, after the cards that start at 0 have triggered. */
  | { on: 'start' }
  /** The first play (paid or fizzled) of `card` on `side`, in pass `pass` when given. */
  | { on: 'play'; side: SideId; card: string; pass?: number }
  /** The first fizzle on `side` (of `card`, when given). */
  | { on: 'fizzle'; side: SideId; card?: string }
  /** `side`'s first reload starting. */
  | { on: 'reload'; side: SideId }
  /** The first play of `card` on `side` whose conditional line was met (in pass `pass` when given). */
  | { on: 'condition'; side: SideId; card: string; pass?: number }
  /** The first pulse (rules.pulseMs). */
  | { on: 'pulse' }
  /** The first time `side` loses Block at a pulse. */
  | { on: 'blockDecay'; side: SideId }
  /** The first hit on `side` that `side`'s Block absorbed some of. */
  | { on: 'blocked'; side: SideId }
  /** The end of the lesson's fight: its stop time or the knockout, whichever comes first. */
  | { on: 'end' };

export type CoachTriggerKind = CoachTrigger['on'];

/** The part of the screen a coach step points at. */
export type CoachTarget =
  /** The first slot holding `card` in `side`'s deck as it is in this fight. */
  | { kind: 'card'; side: SideId; card: string }
  | { kind: 'energy' | 'health' | 'block'; side: SideId }
  /** `side`'s reload segment. */
  | { kind: 'reload'; side: SideId }
  /** The playback controls (pause, speed, skip). */
  | { kind: 'controls' }
  /** The running list of what just happened. */
  | { kind: 'log' };

/** A coach target with its card resolved to a slot. */
export type ResolvedTarget =
  | { kind: 'card'; side: SideId; slot: number; card: string }
  | { kind: 'energy' | 'health' | 'block'; side: SideId }
  | { kind: 'reload'; side: SideId }
  | { kind: 'controls' }
  | { kind: 'log' };

/**
 * Which fight a step belongs to: "before" is the fight shown before the task (only in a lesson with
 * `fightBeforeTask`), "main" the fight after the task, or the lesson's only fight.
 */
export type LessonFight = 'before' | 'main';

export interface CoachStep {
  fight: LessonFight;
  trigger: CoachTrigger;
  target: CoachTarget;
  text: string;
}

/** A task's goal, judged from the first-pass forecast of the player's current order. */
export type TaskGoal =
  /** No card fizzles on the first pass. */
  | { kind: 'noFizzle' }
  /** Every copy of each of these cards has its conditional line met on the first pass. */
  | { kind: 'conditionsMet'; cards: string[] };

export interface LessonTask {
  goal: TaskGoal;
  /** What to do, naming the goal. */
  text: string;
  /** Offered after a while without progress. */
  hint: string;
  /** Offered after the hint: an order that satisfies the goal, and why. */
  answer: { order: string[]; text: string };
}

export interface LessonOpponent {
  name: string;
  /** A word for the opponent's status line, as "Elite" or "Boss" in a run. */
  role: string;
  health: number;
  deck: string[];
}

export interface Lesson {
  id: string;
  title: string;
  /** One or two sentences before the lesson starts. */
  intro: string[];
  /** The player's deck in its starting order: neutral card ids, unupgraded. */
  deck: string[];
  /** The player's health in the lesson's fights (also the maximum). */
  health: number;
  /** Defined in the lesson, never part of a run. */
  opponent: LessonOpponent;
  task: LessonTask | null;
  /** Show the fight once in the starting order before the task (only with a task). */
  fightBeforeTask: boolean;
  /** When the fight before the task stops (ms), unless it ends sooner. Only with fightBeforeTask. */
  beforeStopMs: number | null;
  /** When the main fight stops (ms), unless it ends sooner. */
  stopMs: number;
  steps: CoachStep[];
  /** Shown when the lesson is finished. */
  outro: string[];
}

/** The run screens that have a first-time tip (DESIGN.md 9.2). */
export const TIP_IDS = [
  'draft',
  'arrange',
  'map',
  'encounter',
  'fight',
  'rivalFight',
  // With the fight recap (there is no after-fight screen): on the screen after a fight, when that
  // screen's own tip is not showing (src/ui/screens/fightRecap.ts, tipWithRecap).
  'afterFight',
  'reward',
  'rest',
  'shop',
  'event',
  'floorCleared',
] as const;
export type TipId = (typeof TIP_IDS)[number];

export interface Tip {
  id: TipId;
  text: string;
}

/** One entry of a How to play section: a term and what it means. */
export interface Term {
  term: string;
  text: string;
}

export interface HelpSection {
  id: string;
  title: string;
  paragraphs: string[];
  terms: Term[];
}

/** The Training offer on character select (DESIGN.md 9.1, "The offer"). */
export interface TrainingOffer {
  title: string;
  text: string;
}

export interface Tutorial {
  lessons: Lesson[];
  tips: Tip[];
  offer: TrainingOffer;
  howToPlay: HelpSection[];
}
