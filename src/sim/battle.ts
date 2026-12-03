// Public battle API: simulateBattle and stateAt.

import { defaultContent } from './content';
import { extrasErrors, normalizeInstance, reloadMsOf, validateDeck } from './deck';
import { capped, runEngine } from './engine';
import type {
  BattleEvent,
  BattleInput,
  BattleResult,
  Combatant,
  Content,
  EnemyDef,
  PlayRecord,
  ReloadWindow,
  ResolvedCard,
  SideId,
  SideSchedule,
  SideSnapshot,
  Winner,
} from './types';

function checkCombatant(c: Combatant, label: string, content: Content): ResolvedCard[] {
  const errors: string[] = [];
  const deck = validateDeck(c.deck, undefined, content);
  if (!deck.ok) errors.push(...deck.errors.map((e) => `${label}.${e}`));
  if (!Number.isInteger(c.maxHealth) || c.maxHealth <= 0) errors.push(`${label}.maxHealth: must be a positive integer`);
  if (!Number.isInteger(c.health) || c.health <= 0 || c.health > c.maxHealth) {
    errors.push(`${label}.health: must be an integer in 1..maxHealth`);
  }
  errors.push(...extrasErrors(c, label, content));
  if (errors.length || !deck.ok) throw new Error(`Invalid battle input:\n  ${errors.join('\n  ')}`);
  return deck.value;
}

/**
 * A plain copy with the deck normalised (normalizeInstance: a trivial instance becomes its plain id);
 * bonus and reloadMs only when the input had them (so results without them are unchanged).
 */
function copyCombatant(c: Combatant, content: Content): Combatant {
  const out: Combatant = { deck: c.deck.map((e) => normalizeInstance(e, content)), health: c.health, maxHealth: c.maxHealth };
  if (c.bonus !== undefined) out.bonus = { ...c.bonus };
  if (c.reloadMs !== undefined) out.reloadMs = c.reloadMs;
  return out;
}

/** The Combatant for an enemy at full health, with its starting bonus if it has one. */
export function enemyCombatant(enemy: EnemyDef): Combatant {
  // An enemy's deck may hold card instances (DESIGN.md 5.1); copy them so the combatant is plain data.
  const deck = enemy.deck.map((e) => (typeof e === 'string' ? e : { ...e }));
  const out: Combatant = { deck, health: enemy.health, maxHealth: enemy.health };
  if (enemy.bonus !== undefined) out.bonus = { ...enemy.bonus };
  return out;
}

/**
 * Run one battle to completion. Pure and deterministic: the same input always gives a deeply
 * equal result. Each deck entry may be a plain card id or an instance (DESIGN.md 2.10); each
 * combatant may carry a starting bonus and its own reloadMs. Throws on invalid input (unknown card
 * ids, malformed instances, empty deck, bad health, bad bonus, reload below rules.minReloadMs).
 */
export function simulateBattle(input: BattleInput, content: Content = defaultContent): BattleResult {
  const aCards = checkCombatant(input.a, 'a', content);
  const bCards = checkCombatant(input.b, 'b', content);
  if (!Number.isInteger(input.seed) || input.seed < 0 || input.seed > 0xffffffff) {
    throw new Error('Invalid battle input: seed must be an unsigned 32-bit integer');
  }
  const aReload = reloadMsOf(input.a, content);
  const bReload = reloadMsOf(input.b, content);
  const out = runEngine(
    { cards: aCards, reloadMs: aReload, health: input.a.health, maxHealth: input.a.maxHealth, bonus: input.a.bonus },
    { cards: bCards, reloadMs: bReload, health: input.b.health, maxHealth: input.b.maxHealth, bonus: input.b.bonus },
    content,
    { stopMs: content.rules.safetyStopMs, safetyStop: true },
  );
  const passLen = (cards: ResolvedCard[], reloadMs: number): number => cards.reduce((sum, c) => sum + c.durationMs, reloadMs);
  return {
    winner: out.winner as Winner,
    endReason: out.endReason === 'knockout' ? 'knockout' : 'safetyStop',
    endMs: out.endMs,
    seed: input.seed,
    input: { a: copyCombatant(input.a, content), b: copyCombatant(input.b, content) },
    initial: out.initial,
    events: out.events,
    schedule: {
      a: { plays: out.plays.a, reloads: out.reloads.a, passLengthMs: passLen(aCards, aReload) },
      b: { plays: out.plays.b, reloads: out.reloads.b, passLengthMs: passLen(bCards, bReload) },
    },
  };
}

// ---------------------------------------------------------------------------
// stateAt
// ---------------------------------------------------------------------------

export interface SidePosition {
  /** 1-based pass the side is in. */
  pass: number;
  /** Start time of that pass (its first card). */
  passStartMs: number;
  /** Milliseconds since the pass started, 0..passLengthMs. */
  passElapsedMs: number;
  /** "card": a card's duration is running; "reload": the reload is running. */
  phase: 'card' | 'reload';
  /** The deck slot whose duration is running (the last slot during a reload). */
  slot: number;
  /** Index into schedule.plays of the current (most recent) play. */
  playIndex: number;
  /** Milliseconds into the current card's duration, or into the reload. */
  phaseElapsedMs: number;
  /** Length of the current phase (card duration or reload length). */
  phaseLengthMs: number;
}

export interface SideView extends SideSnapshot {
  maxHealth: number;
  /** Energy units, smoothly interpolated (1000 = 1 energy). */
  energy: number;
  defeated: boolean;
  position: SidePosition;
  /** Plays [0, playsTriggered) of schedule.plays have triggered by this time. */
  playsTriggered: number;
}

export interface BattleView {
  /** The time shown, clamped to [0, endMs]. */
  t: number;
  a: SideView;
  b: SideView;
  /** events[0, eventCount) have happened by this time (inclusive of t). */
  eventCount: number;
  /** Set once t reaches endMs. */
  winner: Winner | null;
}

/** Number of items with key(item) <= t in a list sorted by key. */
function countUpTo<T>(list: readonly T[], t: number, key: (x: T) => number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (key(list[mid]!) <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function positionAt(schedule: SideSchedule, t: number): SidePosition {
  const plays = schedule.plays;
  const n = countUpTo(plays, t, (p) => p.startMs);
  const p: PlayRecord = plays[Math.max(0, n - 1)]!;
  const first = plays.find((q) => q.pass === p.pass && q.slot === 0) ?? p;
  const passStartMs = first.startMs;
  const reload: ReloadWindow | undefined = schedule.reloads.find((r) => r.pass === p.pass);
  if (t >= p.endMs && reload && t >= reload.startMs) {
    return {
      pass: p.pass,
      passStartMs,
      passElapsedMs: t - passStartMs,
      phase: 'reload',
      slot: p.slot,
      playIndex: p.index,
      phaseElapsedMs: t - reload.startMs,
      phaseLengthMs: reload.endMs - reload.startMs,
    };
  }
  return {
    pass: p.pass,
    passStartMs,
    passElapsedMs: t - passStartMs,
    phase: 'card',
    slot: p.slot,
    playIndex: p.index,
    phaseElapsedMs: t - p.startMs,
    phaseLengthMs: p.endMs - p.startMs,
  };
}

/**
 * The full display state of both sides at timeMs (clamped to [0, endMs]): every status, energy
 * interpolated between events, each side's position within its pass, and how many plays and events
 * have happened. Pure; call it every frame.
 */
export function stateAt(result: BattleResult, timeMs: number, content: Content = defaultContent): BattleView {
  const t = Math.max(0, Math.min(Math.floor(timeMs), result.endMs));
  const events = result.events;
  const eventCount = countUpTo(events, t, (e) => e.t);
  const latest: Record<SideId, { snap: SideSnapshot; at: number }> = {
    a: { snap: result.initial.a, at: 0 },
    b: { snap: result.initial.b, at: 0 },
  };
  const defeated: Record<SideId, boolean> = { a: false, b: false };
  const found: Record<SideId, boolean> = { a: false, b: false };
  for (let i = eventCount - 1; i >= 0 && !(found.a && found.b); i--) {
    const e: BattleEvent = events[i]!;
    if (!found[e.side]) {
      found[e.side] = true;
      latest[e.side] = { snap: e.after, at: e.t };
    }
  }
  // defeated events only exist at the final millisecond, so scanning the tail is enough.
  for (let i = eventCount - 1; i >= 0 && events[i]!.t === result.endMs; i--) {
    const e = events[i]!;
    if (e.kind === 'defeated') defeated[e.side] = true;
  }
  const regen = content.rules.energyRegenPerMs;
  const energyCap = content.rules.statCap * content.rules.energyUnitsPerEnergy;
  const view = (id: SideId): SideView => {
    const { snap, at } = latest[id];
    const schedule = result.schedule[id];
    return {
      ...snap,
      energy: capped(snap.energy, (t - at) * regen, energyCap),
      maxHealth: result.input[id].maxHealth,
      defeated: defeated[id],
      position: positionAt(schedule, t),
      playsTriggered: countUpTo(schedule.plays, t, (p) => p.startMs),
    };
  };
  return {
    t,
    a: view('a'),
    b: view('b'),
    eventCount,
    winner: t >= result.endMs ? result.winner : null,
  };
}
