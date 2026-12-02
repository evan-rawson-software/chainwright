// The event engine: draws an event for a node, applies a choice's effects in order (pausing for the
// player's card choices and for the event's fight), and answers what the screens ask about it.
// Every effect and requirement is data from content/events.json (see events.ts).

import {
  changeInstanceDuration,
  createRng,
  defaultContent,
  instanceKey,
  isUpgraded,
  nextInt,
  pickWeighted,
  resolveCard,
  upgradeInstance,
  type Content,
  type DeckEntry,
  type ResolvedCard,
} from '../sim';
import { RunError } from './errors';
import { CARD_OPS, choiceStatus, eventsOf, getEvent, matchesFilter, requirementsProblem, type ChoiceStatus } from './events';
import { addBonus } from './fights';
import { findNode } from './map';
import { drawCard, drawDistinctCards } from './seeded';
import { nodeKey, RUN_STREAM } from './streams';
import type {
  CardFilter,
  CardOp,
  EventDef,
  EventEffect,
  EventLogEntry,
  EventState,
  EventStep,
  MapNode,
  RunState,
} from './types';

// ---------------------------------------------------------------------------
// Drawing the event
// ---------------------------------------------------------------------------

/**
 * The event an event node presents (DESIGN.md 5.2): drawn by the seed and the node from the events
 * whose own requirements hold now and which the run has not seen. If every such event has been
 * seen, it draws from those whose requirements hold (repeats are better than an empty node; the
 * content always has an event with no requirements).
 */
export function chooseEvent(state: RunState, node: MapNode, content: Content = defaultContent): EventDef {
  const all = eventsOf(content);
  const eligible = all.filter((e) => requirementsProblem(state, e.requires, content) === null);
  const unseen = eligible.filter((e) => !state.seenEvents.includes(e.id));
  const pool = unseen.length > 0 ? unseen : eligible.length > 0 ? eligible : all.filter((e) => !e.requires?.length);
  if (pool.length === 0) throw new RunError('chooseEvent', 'no event can be drawn');
  return pool[nextInt(createRng(state.seed, RUN_STREAM.event + nodeKey(node)), pool.length)]!;
}

/** Enter an event node: draw its event and wait for the player's choice. */
export function enterEvent(state: RunState, node: MapNode, content: Content): RunState {
  const def = chooseEvent(state, node, content);
  const event: EventState = {
    nodeId: node.id,
    eventId: def.id,
    choice: null,
    outcomes: [],
    step: null,
    queue: [],
    lastTargets: [],
    rng: createRng(state.seed, RUN_STREAM.eventRandom + nodeKey(node)),
    chances: 0,
    log: [],
    done: false,
  };
  return { ...state, event, seenEvents: [...state.seenEvents, def.id], phase: 'event' };
}

// ---------------------------------------------------------------------------
// Card-targeting effects
// ---------------------------------------------------------------------------

/**
 * Deck slots a card-targeting effect may target now: the cards matching its filter; for an upgrade,
 * only cards not yet upgraded; for a removal, none when the deck has only one card (it can never go
 * below 1). `exclude` lists slots this effect already targeted.
 */
export function eligibleSlots(
  deck: readonly DeckEntry[],
  op: CardOp,
  filter: CardFilter | null | undefined,
  exclude: readonly number[] = [],
  content: Content = defaultContent,
): number[] {
  if (op === 'removeCard' && deck.length <= 1) return [];
  const out: number[] = [];
  deck.forEach((entry, slot) => {
    if (exclude.includes(slot)) return;
    if (op === 'upgradeCard' && isUpgraded(entry)) return;
    if (!matchesFilter(entry, filter, content)) return;
    out.push(slot);
  });
  return out;
}

/**
 * Slots in an order that does not depend on how the deck is arranged: by instance key, then (for
 * identical instances, which are interchangeable) by position. A random target is picked over this
 * order, so reordering the deck cannot steer which cards a random effect hits.
 */
function canonicalOrder(deck: readonly DeckEntry[], slots: readonly number[]): number[] {
  const key = (slot: number) => instanceKey(deck[slot]!);
  return [...slots].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka < kb ? -1 : ka > kb ? 1 : a - b;
  });
}

interface Applied {
  state: RunState;
  /** The slot the card now occupies (null when removed). */
  target: number | null;
  /** Map an older slot (other than the target) to its slot after the change, or null if gone. */
  shift: (slot: number) => number | null;
}

/** Apply a card op to one slot. Pure: returns the new state (deck, log). */
function applyCardOp(state: RunState, op: CardOp, slot: number, amountMs: number | null, content: Content): Applied {
  const ev = state.event!;
  const deck = [...state.deck];
  const entry = deck[slot]!;
  const log = (e: EventLogEntry): EventState => ({ ...state.event!, log: [...ev.log, e] });
  const same = (s: number) => s;
  switch (op) {
    case 'removeCard':
      deck.splice(slot, 1);
      return {
        state: { ...state, deck, event: log({ kind: 'cardRemoved', entry, slot }) },
        target: null,
        shift: (s) => (s === slot ? null : s > slot ? s - 1 : s),
      };
    case 'upgradeCard': {
      const after = upgradeInstance(entry, content);
      deck[slot] = after;
      return { state: { ...state, deck, event: log({ kind: 'cardUpgraded', before: entry, after, slot }) }, target: slot, shift: same };
    }
    case 'duplicateCard': {
      const copy = typeof entry === 'string' ? entry : { ...entry };
      deck.splice(slot + 1, 0, copy);
      return {
        state: { ...state, deck, event: log({ kind: 'cardDuplicated', entry, slot: slot + 1 }) },
        target: slot,
        shift: (s) => (s > slot ? s + 1 : s),
      };
    }
    case 'transformCard': {
      const rng = { ...ev.rng };
      const id = typeof entry === 'string' ? entry : entry.cardId;
      const after = drawCard(rng, state.characterId, {}, new Set([id]), content) ?? id;
      deck[slot] = after;
      const event = { ...log({ kind: 'cardTransformed', before: entry, after, slot }), rng };
      return { state: { ...state, deck, event }, target: slot, shift: same };
    }
    case 'changeDuration': {
      const after = changeInstanceDuration(entry, amountMs ?? 0, content);
      deck[slot] = after;
      return { state: { ...state, deck, event: log({ kind: 'durationChanged', before: entry, after, slot }) }, target: slot, shift: same };
    }
  }
}

/** Apply a card op to a slot, carrying a list of other tracked slots through the change. */
function applyTracked(
  state: RunState,
  op: CardOp,
  slot: number,
  amountMs: number | null,
  tracked: number[],
  content: Content,
): { state: RunState; tracked: number[] } {
  const r = applyCardOp(state, op, slot, amountMs, content);
  const moved = tracked.map(r.shift).filter((s): s is number => s !== null);
  return { state: r.state, tracked: r.target === null ? moved : [...moved, r.target] };
}

// ---------------------------------------------------------------------------
// Applying effects
// ---------------------------------------------------------------------------

function withEvent(state: RunState, patch: Partial<EventState>): RunState {
  return { ...state, event: { ...state.event!, ...patch } };
}

function logged(state: RunState, entry: EventLogEntry): RunState {
  return withEvent(state, { log: [...state.event!.log, entry] });
}

/** Apply one effect (no player input needed, or set the step that waits for it). */
function applyEffect(state: RunState, e: EventEffect, content: Content): RunState {
  const rules = content.rules;
  switch (e.op) {
    case 'heal': {
      const health = Math.min(state.maxHealth, state.health + e.amount);
      return logged({ ...state, health }, { kind: 'health', amount: health - state.health });
    }
    case 'loseHealth': {
      // An event never ends a run (DESIGN.md 5.2): choices that could are disabled, and this is the backstop.
      const health = Math.max(1, state.health - e.amount);
      return logged({ ...state, health }, { kind: 'health', amount: health - state.health });
    }
    case 'changeMaxHealth': {
      const maxHealth = Math.max(1, state.maxHealth + e.amount);
      const change = maxHealth - state.maxHealth;
      const health = change > 0 ? state.health + change : Math.min(state.health, maxHealth);
      let s = logged({ ...state, maxHealth, health }, { kind: 'maxHealth', amount: change });
      if (health !== state.health) s = logged(s, { kind: 'health', amount: health - state.health });
      return s;
    }
    case 'gainGold':
      return logged({ ...state, gold: state.gold + e.amount }, { kind: 'gold', amount: e.amount });
    case 'loseGold': {
      const gold = Math.max(0, state.gold - e.amount);
      return logged({ ...state, gold }, { kind: 'gold', amount: gold - state.gold });
    }
    case 'addCard':
      return logged({ ...state, deck: [...state.deck, e.card] }, { kind: 'cardAdded', entry: e.card, slot: state.deck.length });
    case 'addRandomCard': {
      const count = e.count ?? 1;
      const choiceOf = e.choiceOf ?? 1;
      const rng = { ...state.event!.rng };
      if (choiceOf > 1) {
        const offer = drawDistinctCards(rng, state.characterId, e, choiceOf, content);
        return withEvent(state, { rng, step: { kind: 'takeCard', offer, remaining: count, effect: e } });
      }
      let s = withEvent(state, { rng });
      for (let i = 0; i < count; i++) {
        const id = drawCard(rng, state.characterId, e, new Set(), content);
        if (id === null) break;
        s = logged({ ...s, deck: [...s.deck, id] }, { kind: 'cardAdded', entry: id, slot: s.deck.length });
      }
      return withEvent(s, { rng });
    }
    case 'removeCard':
    case 'upgradeCard':
    case 'duplicateCard':
    case 'transformCard':
    case 'changeDuration': {
      const count = e.op === 'removeCard' || e.op === 'upgradeCard' ? (e.count ?? 1) : 1;
      const amountMs = e.op === 'changeDuration' ? e.amountMs : null;
      const filter = e.filter ?? null;
      if (e.mode === 'choose') {
        if (eligibleSlots(state.deck, e.op, filter, [], content).length === 0) return withEvent(state, { lastTargets: [] });
        return withEvent(state, { step: { kind: 'chooseCard', op: e.op, remaining: count, filter, amountMs, targets: [] } });
      }
      if (e.mode === 'same') {
        // The previous card-targeting effect's cards that this effect may still target, in order.
        let s = state;
        let pending = eligibleSlots(s.deck, e.op, filter, [], content).filter((x) => state.event!.lastTargets.includes(x));
        let done: number[] = [];
        while (pending.length > 0) {
          const [slot, ...rest] = pending;
          const r = applyCardOp(s, e.op, slot!, amountMs, content);
          s = r.state;
          // shift is null only for the removed slot itself, which is in neither list.
          done = done.map((x) => r.shift(x)!);
          if (r.target !== null) done.push(r.target);
          pending = rest.map((x) => r.shift(x)!);
        }
        return withEvent(s, { lastTargets: done });
      }
      // random
      let s = state;
      let targets: number[] = [];
      for (let i = 0; i < count; i++) {
        const slots = canonicalOrder(s.deck, eligibleSlots(s.deck, e.op, filter, targets, content));
        if (slots.length === 0) break;
        const rng = { ...s.event!.rng };
        const slot = slots[nextInt(rng, slots.length)]!;
        s = withEvent(s, { rng });
        const r = applyTracked(s, e.op, slot, amountMs, targets, content);
        s = r.state;
        targets = r.tracked;
      }
      return withEvent(s, { lastTargets: targets });
    }
    case 'fight':
      return withEvent(state, { step: { kind: 'fight', effect: e } });
    case 'chance': {
      const ev = state.event!;
      const node = findNode(state.map, ev.nodeId)!;
      const rng = createRng(state.seed, RUN_STREAM.eventChance + nodeKey(node) * 8 + ev.chances);
      const index = pickWeighted(rng, e.outcomes.map((o) => o.weight));
      const o = e.outcomes[index]!;
      return withEvent(state, {
        chances: ev.chances + 1,
        outcomes: [...ev.outcomes, o.outcome],
        queue: [...o.effects, ...ev.queue],
        log: [...ev.log, { kind: 'chance', index, outcome: o.outcome }],
      });
    }
    case 'startingBonus': {
      const { op: _op, ...given } = e;
      return logged({ ...state, bonus: addBonus(state.bonus, given, content) }, { kind: 'startingBonus', bonus: addBonus(given, null, content) });
    }
    case 'changeReload': {
      const reloadMs = Math.max(rules.minReloadMs, state.reloadMs + e.amountMs);
      return logged({ ...state, reloadMs }, { kind: 'reload', before: state.reloadMs, after: reloadMs });
    }
  }
}

/** Apply queued effects until one waits for the player (a step) or none remain (done). */
export function continueEvent(state: RunState, content: Content): RunState {
  let s: RunState = { ...state, phase: 'event' };
  while (!s.event!.step && s.event!.queue.length > 0) {
    const [effect, ...rest] = s.event!.queue;
    s = withEvent(s, { queue: rest });
    s = applyEffect(s, effect!, content);
  }
  if (!s.event!.step && s.event!.queue.length === 0) s = withEvent(s, { done: true });
  return s;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function needEvent(state: RunState, action: string): EventState {
  if (state.phase !== 'event' || !state.event) {
    throw new RunError(action, `only allowed in the "event" phase (the run is in "${state.phase}")`);
  }
  return state.event;
}

function needIndex(action: string, index: unknown, length: number, what: string): number {
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= length) {
    throw new RunError(action, length === 0 ? `there is no ${what} to choose` : `${what} must be an integer in 0..${length - 1}`);
  }
  return index;
}

/** chooseEventOption: take an available choice and apply its effects in order. */
export function chooseEventOption(state: RunState, index: unknown, content: Content): RunState {
  const ev = needEvent(state, 'chooseEventOption');
  if (ev.choice !== null) throw new RunError('chooseEventOption', 'a choice has already been made');
  const def = getEvent(ev.eventId, content);
  const i = needIndex('chooseEventOption', index, def.choices.length, 'index');
  const choice = def.choices[i]!;
  const status = choiceStatus(state, choice, content);
  if (!status.available) throw new RunError('chooseEventOption', `choice ${i} is not available (${status.reason})`);
  const s = withEvent(state, { choice: i, outcomes: [choice.outcome], queue: [...choice.effects], lastTargets: [] });
  return continueEvent(s, content);
}

/** pickEventCard: answer a chooseCard step with a deck slot. */
export function pickEventCard(state: RunState, index: unknown, content: Content): RunState {
  const ev = needEvent(state, 'pickEventCard');
  const step = ev.step;
  if (step?.kind !== 'chooseCard') throw new RunError('pickEventCard', 'the event is not waiting for a card choice');
  const slots = eligibleSlots(state.deck, step.op, step.filter, step.targets, content);
  if (typeof index !== 'number' || !slots.includes(index)) {
    throw new RunError('pickEventCard', `slot ${String(index)} cannot be chosen (eligible: ${slots.join(', ') || 'none'})`);
  }
  const r = applyTracked(state, step.op, index, step.amountMs, step.targets, content);
  let s = r.state;
  const remaining = step.remaining - 1;
  const more = remaining > 0 && eligibleSlots(s.deck, step.op, step.filter, r.tracked, content).length > 0;
  s = more
    ? withEvent(s, { step: { ...step, remaining, targets: r.tracked } })
    : withEvent(s, { step: null, lastTargets: r.tracked });
  return continueEvent(s, content);
}

/** takeEventCard: answer a takeCard step with an offer index. */
export function takeEventCard(state: RunState, index: unknown, content: Content): RunState {
  const ev = needEvent(state, 'takeEventCard');
  const step = ev.step;
  if (step?.kind !== 'takeCard') throw new RunError('takeEventCard', 'the event is not offering cards');
  const i = needIndex('takeEventCard', index, step.offer.length, 'index');
  const id = step.offer[i]!;
  let s = logged({ ...state, deck: [...state.deck, id] }, { kind: 'cardAdded', entry: id, slot: state.deck.length });
  if (step.remaining > 1) {
    const rng = { ...s.event!.rng };
    const offer = drawDistinctCards(rng, state.characterId, step.effect, step.effect.choiceOf ?? 1, content);
    s = withEvent(s, { rng, step: { ...step, offer, remaining: step.remaining - 1 } });
  } else {
    s = withEvent(s, { step: null });
  }
  return continueEvent(s, content);
}

/** leaveEvent: back to the map once every effect has resolved. */
export function leaveEvent(state: RunState): RunState {
  const ev = needEvent(state, 'leaveEvent');
  if (!ev.done) {
    throw new RunError('leaveEvent', ev.choice === null ? 'make a choice first' : 'the event is waiting for you (answer its step first)');
  }
  return { ...state, event: null, phase: 'map' };
}

/**
 * Carry the event's tracked slots ("same" targets) through a reorder: each tracked card moves to a
 * slot holding the same instance in the new order (identical instances are interchangeable).
 */
export function remapEventTargets(state: RunState, newDeck: readonly DeckEntry[], key: (e: DeckEntry) => string): EventState | null {
  const ev = state.event;
  if (!ev) return null;
  const used = new Set<number>();
  const remap = (slots: number[]): number[] =>
    slots.map((s) => {
      const k = key(state.deck[s]!);
      const to = newDeck.findIndex((e, i) => !used.has(i) && key(e) === k);
      used.add(to);
      return to;
    });
  const lastTargets = remap(ev.lastTargets);
  const step: EventStep | null = ev.step?.kind === 'chooseCard' ? { ...ev.step, targets: remap(ev.step.targets) } : ev.step;
  return { ...ev, lastTargets, step };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export interface EventChoiceView extends ChoiceStatus {
  index: number;
  label: string;
  summary: string;
}

export interface EventView {
  event: EventDef;
  /** Every choice with whether it can be taken now and why not. */
  choices: EventChoiceView[];
  /** The choice made, or null. */
  chosen: number | null;
  /** The outcome texts so far (the choice's, then each chance branch's). */
  outcomes: string[];
  /** What the event waits for now, or null. */
  step: EventStep | null;
  /** What the event did so far. */
  log: EventLogEntry[];
  done: boolean;
}

/** The current event with its choices' availability, or null outside an event. */
export function currentEvent(state: RunState, content: Content = defaultContent): EventView | null {
  const ev = state.event;
  if (!ev) return null;
  const def = getEvent(ev.eventId, content);
  return {
    event: def,
    choices: def.choices.map((c, index) => ({ index, label: c.label, summary: c.summary, ...choiceStatus(state, c, content) })),
    chosen: ev.choice,
    outcomes: [...ev.outcomes],
    step: ev.step,
    log: [...ev.log],
    done: ev.done,
  };
}

export interface CardChoiceView {
  op: CardOp;
  /** Picks still to make for this effect. */
  remaining: number;
  /** Deck slots that can be picked now. */
  eligible: number[];
  /** The effect's filter (describeFilter for words), or null. */
  filter: CardFilter | null;
  /** changeDuration: the change in ms. */
  amountMs: number | null;
  /**
   * For each eligible slot, the card before and after the change (upgrade or duration change);
   * after is null for a removal, a duplicate (the same card twice) or a transform (random).
   */
  previews: { slot: number; before: ResolvedCard; after: ResolvedCard | null }[];
}

/** The pending card choice of an event (a chooseCard step), or null. */
export function pendingCardChoice(state: RunState, content: Content = defaultContent): CardChoiceView | null {
  const step = state.phase === 'event' ? state.event?.step : null;
  if (step?.kind !== 'chooseCard') return null;
  const eligible = eligibleSlots(state.deck, step.op, step.filter, step.targets, content);
  return {
    op: step.op,
    remaining: step.remaining,
    eligible,
    filter: step.filter,
    amountMs: step.amountMs,
    previews: eligible.map((slot) => {
      const entry = state.deck[slot]!;
      const before = resolveCard(entry, content);
      const after =
        step.op === 'upgradeCard'
          ? resolveCard(upgradeInstance(entry, content), content)
          : step.op === 'changeDuration'
            ? resolveCard(changeInstanceDuration(entry, step.amountMs ?? 0, content), content)
            : null;
      return { slot, before, after };
    }),
  };
}

/** The pending card offer of an event (a takeCard step): the card ids and the picks left, or null. */
export function pendingCardOffer(state: RunState): { offer: string[]; remaining: number } | null {
  const step = state.phase === 'event' ? state.event?.step : null;
  return step?.kind === 'takeCard' ? { offer: [...step.offer], remaining: step.remaining } : null;
}

export { CARD_OPS };
