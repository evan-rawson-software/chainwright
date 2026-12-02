// Pure: what the event screen shows at each step. The event, its choices and their availability,
// the step it waits on, the cards it offers and every before/after card come from the run module
// (currentEvent, pendingCardChoice, pendingCardOffer); this turns them into a view model and words.

import {
  currentEvent,
  describeFilter,
  pendingCardChoice,
  pendingCardOffer,
  type EventChoiceView,
  type EventLogEntry,
  type EventStep,
  type RunState,
} from '../run';
import { getEnemy, resolveCard, type Content, type DeckEntry } from '../sim';
import { cardView, durationDeltaWords, type CardView } from './cardView';
import { formatSeconds } from './format';
import { eventPickRows, pickWords, type PickRow, type PickWords } from './pickerView';
import { bonusWords } from './runView';

/** What the event waits for, ready to render. */
export type EventStage =
  | { kind: 'choose'; choices: EventChoiceView[] }
  | {
      kind: 'pickCard';
      words: PickWords;
      /** Picks still to make for this effect (this one included). */
      remaining: number;
      /** "Only Attack cards can be chosen" style line, or null. */
      filterText: string | null;
      rows: PickRow[];
    }
  | { kind: 'takeCard'; offer: CardView[]; remaining: number }
  | { kind: 'fight'; title: string; text: string }
  | { kind: 'done' };

export interface EventScreen {
  name: string;
  /** The scene. */
  text: string;
  /** Whether a choice has been made. */
  chosen: boolean;
  /** The label of the choice made, or null. */
  choiceLabel: string | null;
  /** The outcome texts so far (the choice's, then each gamble's). */
  outcomes: string[];
  /** What happened so far, one sentence each, in order. */
  log: string[];
  stage: EventStage;
}

/** The event screen's model for the run's current event, or null outside an event. */
export function eventScreen(run: RunState, content: Content): EventScreen | null {
  const v = currentEvent(run, content);
  if (!v) return null;
  const chosen = v.chosen !== null;
  return {
    name: v.event.name,
    text: v.event.text,
    chosen,
    choiceLabel: chosen ? (v.event.choices[v.chosen!]?.label ?? null) : null,
    outcomes: v.outcomes,
    log: eventLogLines(v.log, content),
    stage: chosen ? stageOf(run, v.step, v.done, content) : { kind: 'choose', choices: v.choices },
  };
}

function stageOf(run: RunState, step: EventStep | null, done: boolean, content: Content): EventStage {
  if (done || !step) return { kind: 'done' };
  switch (step.kind) {
    case 'chooseCard': {
      const choice = pendingCardChoice(run, content)!;
      return {
        kind: 'pickCard',
        words: pickWords(choice.op, choice.amountMs),
        remaining: choice.remaining,
        filterText: choice.filter ? `Only ${describeFilter(choice.filter)} can be chosen.` : null,
        rows: eventPickRows(run.deck, choice, step.targets, content),
      };
    }
    case 'takeCard': {
      const offer = pendingCardOffer(run)!;
      return { kind: 'takeCard', offer: offer.offer.map((id) => cardView(id, content)), remaining: offer.remaining };
    }
    case 'fight':
      return { kind: 'fight', ...fightWords(step.effect) };
  }
}

/** The words for an event's fight before it starts (the enemy stays unknown until then). */
export function fightWords(effect: Extract<EventStep, { kind: 'fight' }>['effect']): { title: string; text: string } {
  const elite = effect.kind === 'elite';
  const parts = [
    elite
      ? 'A tougher enemy, drawn like an elite on this row, which may start with a bonus.'
      : 'An enemy drawn like a normal fight on this row.',
    'You find out who when the fight starts, and its result is fixed then.',
  ];
  const extra = effect.enemyBonus ? bonusWords(effect.enemyBonus) : '';
  if (extra) parts.push(`The event gives the enemy ${extra} at the start, on top of its own.`);
  parts.push(
    effect.standardRewards
      ? 'Win for the usual gold and a card reward.'
      : 'The fight itself pays no gold and offers no card.',
  );
  parts.push('Losing ends the run.');
  return { title: elite ? 'An elite fight' : 'A fight', text: parts.join(' ') };
}

const name = (e: DeckEntry, content: Content): string => resolveCard(e, content).name;

/** One sentence about one thing an event did, or null for an entry the outcome text already tells. */
export function eventLogLine(l: EventLogEntry, content: Content): string | null {
  switch (l.kind) {
    case 'health':
      // A heal at full health changes nothing (logged as 0); a loss is never 0 (healthAbove requirements).
      if (l.amount === 0) return 'Already at full health: no health gained.';
      return l.amount > 0 ? `Healed ${l.amount} health.` : `Lost ${-l.amount} health.`;
    case 'maxHealth':
      return l.amount >= 0 ? `Maximum health raised by ${l.amount}.` : `Maximum health lowered by ${-l.amount}.`;
    case 'gold':
      return l.amount >= 0 ? `Gained ${l.amount} gold.` : `Paid ${-l.amount} gold.`;
    case 'cardAdded':
      return `${name(l.entry, content)} added to your deck, at position ${l.slot + 1}.`;
    case 'cardRemoved':
      return `${name(l.entry, content)} removed from your deck.`;
    case 'cardUpgraded':
      return `${name(l.before, content)} upgraded to ${name(l.after, content)}.`;
    case 'cardDuplicated':
      return `${name(l.entry, content)} copied; the copy is at position ${l.slot + 1}.`;
    case 'cardTransformed':
      return `${name(l.before, content)} became ${name(l.after, content)}.`;
    case 'durationChanged': {
      const before = resolveCard(l.before, content);
      const after = resolveCard(l.after, content);
      const words = durationDeltaWords(after.durationMs - before.durationMs);
      return `${after.name} now plays in ${formatSeconds(after.durationMs)}${words ? ` (${words})` : ''}.`;
    }
    case 'startingBonus': {
      const words = bonusWords(l.bonus);
      return words ? `For the rest of the run you start every fight with ${words}.` : null;
    }
    case 'reload':
      return `Your reload now takes ${formatSeconds(l.after)} (it was ${formatSeconds(l.before)}).`;
    case 'chance':
      return null;
    case 'fight': {
      const enemy = getEnemy(l.enemyId, content).name;
      return l.won ? `You beat ${enemy}.` : `${enemy} beat you.`;
    }
  }
}

/** Every log entry that needs a sentence, in order. */
export function eventLogLines(log: readonly EventLogEntry[], content: Content): string[] {
  return log.map((l) => eventLogLine(l, content)).filter((s): s is string => s !== null);
}
