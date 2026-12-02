// The combat engine: an event-driven, integer-only implementation of DESIGN.md section 2.
// Internal module; the public entry points are simulateBattle (battle.ts) and forecastPass
// (forecast.ts).

import type {
  BattleEvent,
  CardDef,
  CardInstance,
  CardType,
  Condition,
  Content,
  EchoInfo,
  Op,
  PlayRecord,
  ReloadWindow,
  ResolvedCard,
  Rules,
  SideId,
  SideSnapshot,
  StartingBonus,
  Value,
  Winner,
} from './types';

/** "Never" as an integer time, so all time arithmetic stays in safe integers. */
const NEVER = Number.MAX_SAFE_INTEGER;

/** The effect a non-fizzled card resolved with: what an Echo copies. */
interface Resolved {
  card: ResolvedCard;
  conditionMet: boolean | null;
  /** Whole energy spent by the original play (used by cost "all"). */
  energySpent: number;
}

interface PrevCard {
  type: CardType;
  fizzled: boolean;
  resolved: Resolved | null;
}

interface Side {
  id: SideId;
  deck: ResolvedCard[];
  reloadMs: number;
  maxHealth: number;
  health: number;
  block: number;
  /** Energy units, valid at time energyAt. */
  energy: number;
  energyAt: number;
  might: number;
  thorns: number;
  poison: number;
  primed: boolean;
  chain: number;
  pass: number;
  slot: number;
  nextCardMs: number;
  reloadAtMs: number;
  prev: PrevCard | null;
  plays: PlayRecord[];
  reloads: ReloadWindow[];
}

export interface EngineSide {
  /** The deck's effective cards (resolveCard), in order. */
  cards: ResolvedCard[];
  /** This side's reload in ms (already validated). */
  reloadMs: number;
  health: number;
  maxHealth: number;
  bonus?: StartingBonus;
}

export interface EngineOutput {
  /** null when the run stopped at stopMs without a result (forecast mode). */
  winner: Winner | null;
  endReason: 'knockout' | 'safetyStop' | 'stopped';
  endMs: number;
  initial: { a: SideSnapshot; b: SideSnapshot };
  events: BattleEvent[];
  plays: { a: PlayRecord[]; b: PlayRecord[] };
  reloads: { a: ReloadWindow[]; b: ReloadWindow[] };
}

export interface EngineOptions {
  /** Last millisecond processed. */
  stopMs: number;
  /** At stopMs, decide by health (safety stop). Otherwise just stop (forecast). */
  safetyStop: boolean;
}

interface Play {
  side: Side;
  enemy: Side;
  card: ResolvedCard;
  /** { instance } when the card is not a plain id, else {}: spread into every event naming it. */
  tag: { instance?: CardInstance };
  fizzled: boolean;
  resolved: Resolved | null;
  ops: readonly Op[];
  linkResult: 'met' | 'failed' | null;
  /** The deck position of the card played (for cardsBefore and nextCost). */
  slot: number;
}

interface Hit {
  amount: number;
  hitIndex: number;
}

function makeSide(id: SideId, s: EngineSide, rules: Rules): Side {
  // DESIGN.md 2.9: a starting bonus is in place at time 0, capped like any gain (2.8).
  const cap = rules.statCap;
  const bonus = s.bonus ?? {};
  return {
    id,
    deck: s.cards,
    reloadMs: s.reloadMs,
    maxHealth: s.maxHealth,
    health: s.health,
    block: capped(0, bonus.block ?? 0, cap),
    energy: capped(rules.startingEnergy, (bonus.energy ?? 0) * rules.energyUnitsPerEnergy, cap * rules.energyUnitsPerEnergy),
    energyAt: 0,
    might: capped(0, bonus.might ?? 0, cap),
    thorns: capped(0, bonus.thorns ?? 0, cap),
    poison: 0,
    primed: false,
    chain: 0,
    pass: 1,
    slot: 0,
    nextCardMs: s.cards.length > 0 ? 0 : NEVER,
    reloadAtMs: NEVER,
    prev: null,
    plays: [],
    reloads: [],
  };
}

function snap(s: Side): SideSnapshot {
  return {
    health: s.health,
    block: s.block,
    energy: s.energy,
    might: s.might,
    thorns: s.thorns,
    poison: s.poison,
    primed: s.primed,
    chain: s.chain,
  };
}

/**
 * value + gain, stopping at cap (DESIGN.md 2.8). A value already at or above the cap is left as is.
 * Exported for stateAt and forecastPass, which interpolate energy regeneration.
 */
export function capped(value: number, gain: number, cap: number): number {
  return value >= cap ? value : Math.min(value + gain, cap);
}

/** { instance } for a card that is not a plain id, else {} (so plain results stay unchanged). */
function tagOf(card: ResolvedCard): { instance?: CardInstance } {
  return typeof card.entry === 'string' ? {} : { instance: card.entry };
}

function isEcho(card: CardDef): boolean {
  return card.effect.some((o) => o.op === 'repeatPrevious');
}

/** The ops a resolved card applies: base, conditional instead, or base + conditional. */
export function opsFor(card: CardDef, conditionMet: boolean | null): readonly Op[] {
  const c = card.conditional;
  if (!c || !conditionMet) return card.effect;
  return c.mode === 'instead' ? c.effect : [...card.effect, ...c.effect];
}

/**
 * A card's amount. `slot` is the deck position of the card being played (an Echo's own position),
 * read by the positional refs cardsBefore and nextCost.
 */
function evalValue(v: Value, self: Side, enemy: Side, energySpent: number, slot: number): number {
  if (typeof v === 'number') return v;
  let base: number;
  switch (v.ref) {
    case 'thorns':
      base = self.thorns;
      break;
    case 'reloads':
      // Passes are 1-based and the pass number goes up at each reload.
      base = self.pass - 1;
      break;
    case 'cardsBefore':
      base = slot;
      break;
    case 'nextCost': {
      const next = slot + 1 < self.deck.length ? self.deck[slot + 1]! : null;
      base = next && typeof next.cost === 'number' ? next.cost : 0;
      break;
    }
    case 'chain':
      base = self.chain;
      break;
    case 'block':
      base = self.block;
      break;
    case 'enemyPoison':
      base = enemy.poison;
      break;
    case 'energySpent':
      base = energySpent;
      break;
  }
  return Math.floor((base * (v.mul ?? 1)) / (v.div ?? 1)) + (v.add ?? 0);
}

function evalCondition(cond: Condition, self: Side, enemy: Side, slot: number, unit: number): boolean {
  switch (cond.kind) {
    case 'link':
      return self.prev !== null && !self.prev.fizzled && self.prev.type === cond.after;
    case 'opener':
      return slot === 0;
    case 'closer':
      return slot === self.deck.length - 1;
    case 'hasBlock':
      return self.block > 0;
    case 'enemyPoisoned':
      return enemy.poison > 0;
    case 'energyAtLeast':
      // Judged after this card's cost is paid (the caller pays first).
      return self.energy >= cond.amount * unit;
  }
}

export function runEngine(
  aSetup: EngineSide,
  bSetup: EngineSide,
  content: Content,
  opts: EngineOptions,
): EngineOutput {
  const rules = content.rules;
  const unit = rules.energyUnitsPerEnergy;
  // DESIGN.md 2.8: Block, Poison, Might, Thorns and Chain stop at statCap; energy at statCap points.
  const cap = rules.statCap;
  const energyCap = rules.statCap * unit;
  const a = makeSide('a', aSetup, rules);
  const b = makeSide('b', bSetup, rules);
  const sides: [Side, Side] = [a, b];
  const enemyOf = (s: Side): Side => (s === a ? b : a);
  const events: BattleEvent[] = [];
  const initial = { a: snap(a), b: snap(b) };

  let t = 0;
  let nextPulse = rules.pulseMs;

  // Typed helper: every event gets t, side and the side's state after it.
  type Distribute<T> = T extends BattleEvent ? Omit<T, 't' | 'side' | 'after'> : never;
  const emit = (side: Side, e: Distribute<BattleEvent>): void => {
    events.push({ t, side: side.id, ...e, after: snap(side) } as BattleEvent);
  };
  const setChain = (s: Side, target: number, reason: 'link' | 'linkFailed' | 'fizzle' | 'reload'): void => {
    const value = Math.min(target, cap);
    if (s.chain === value) return;
    s.chain = value;
    emit(s, { kind: 'chain', chain: value, reason });
  };
  const applyDamage = (target: Side, amount: number): { blocked: number; healthDamage: number } => {
    const blocked = Math.min(target.block, amount);
    target.block -= blocked;
    const healthDamage = amount - blocked;
    target.health -= healthDamage;
    return { blocked, healthDamage };
  };

  let winner: Winner | null = null;
  let endReason: EngineOutput['endReason'] = 'stopped';
  let endMs = opts.stopMs;

  for (;;) {
    t = Math.min(nextPulse, a.nextCardMs, a.reloadAtMs, b.nextCardMs, b.reloadAtMs);
    if (t > opts.stopMs) {
      t = opts.stopMs;
      break;
    }
    for (const s of sides) {
      s.energy = capped(s.energy, (t - s.energyAt) * rules.energyRegenPerMs, energyCap);
      s.energyAt = t;
    }

    // 1. Pulse.
    if (t === nextPulse) {
      nextPulse += rules.pulseMs;
      for (const s of sides) {
        if (s.block > 0 && rules.blockDecay > 0) {
          const amount = Math.min(s.block, rules.blockDecay);
          s.block -= amount;
          emit(s, { kind: 'blockDecay', amount });
        }
        if (s.poison > 0) {
          const poisonBefore = s.poison;
          s.health -= poisonBefore;
          s.poison = Math.max(0, poisonBefore - rules.poisonDecay);
          emit(s, { kind: 'poisonTick', damage: poisonBefore, poisonBefore });
        }
        if (t >= rules.overtimeStartMs) {
          const damage = Math.floor((t - rules.overtimeStartMs) / rules.pulseMs) + 1;
          s.health -= damage;
          emit(s, { kind: 'overtime', damage });
        }
      }
    }

    // Reloads beginning now: fresh start for ordering effects.
    for (const s of sides) {
      if (s.reloadAtMs === t) {
        const endR = t + s.reloadMs;
        s.reloads.push({ pass: s.pass, startMs: t, endMs: endR });
        emit(s, { kind: 'reload', pass: s.pass, endMs: endR });
        setChain(s, 0, 'reload');
        s.prev = null;
        s.reloadAtMs = NEVER;
        s.pass += 1;
      }
    }

    // 2. Cards starting now.
    const plays: Play[] = [];
    for (const s of sides) {
      if (s.nextCardMs !== t) continue;
      const enemy = enemyOf(s);
      const slot = s.slot;
      const card = s.deck[slot]!;
      const energyBefore = s.energy;
      // 2.1 Pay or fizzle; judge conditions before any effect of this millisecond.
      let spentUnits: number;
      let fizzled: boolean;
      if (card.cost === 'all') {
        // Every whole point, up to the card's stated limit (DESIGN.md 2.3).
        fizzled = s.energy < unit;
        const points = Math.floor(s.energy / unit);
        spentUnits = fizzled ? 0 : (card.spendLimit === undefined ? points : Math.min(points, card.spendLimit)) * unit;
      } else {
        spentUnits = card.cost * unit;
        fizzled = s.energy < spentUnits;
        if (fizzled) spentUnits = 0;
      }
      let resolved: Resolved | null = null;
      let conditionMet: boolean | null = null;
      let echo: EchoInfo | null = null;
      let linkResult: Play['linkResult'] = null;
      if (!fizzled) {
        s.energy -= spentUnits;
        if (isEcho(card)) {
          const prev = s.prev;
          resolved = prev && !prev.fizzled ? prev.resolved : null;
          echo = resolved ? { cardId: resolved.card.id, conditionMet: resolved.conditionMet, ...tagOf(resolved.card) } : null;
        } else {
          if (card.conditional) {
            conditionMet = evalCondition(card.conditional.condition, s, enemy, slot, unit);
            if (card.conditional.condition.kind === 'link') linkResult = conditionMet ? 'met' : 'failed';
          }
          resolved = { card, conditionMet, energySpent: spentUnits / unit };
        }
      }
      const endMsPlay = t + card.durationMs;
      const tag = tagOf(card);
      const play: PlayRecord = {
        index: s.plays.length,
        cardId: card.id,
        pass: s.pass,
        slot,
        startMs: t,
        endMs: endMsPlay,
        fizzled,
        conditionMet,
        energyBefore,
        energySpent: spentUnits,
        echo,
        ...tag,
      };
      s.plays.push(play);
      emit(s, {
        kind: 'play',
        playIndex: play.index,
        cardId: card.id,
        pass: s.pass,
        slot,
        fizzled,
        conditionMet,
        energySpent: spentUnits,
        echo,
        ...tag,
      });
      plays.push({
        side: s,
        enemy,
        card,
        tag,
        fizzled,
        resolved,
        ops: resolved ? opsFor(resolved.card, resolved.conditionMet) : [],
        linkResult,
        slot,
      });
      // Advance the schedule.
      s.prev = { type: card.type, fizzled, resolved };
      if (slot === s.deck.length - 1) {
        s.slot = 0;
        s.reloadAtMs = endMsPlay;
        s.nextCardMs = endMsPlay + s.reloadMs;
      } else {
        s.slot = slot + 1;
        s.nextCardMs = endMsPlay;
      }
    }

    // 2.2 Self-targeted effects, both sides.
    for (const p of plays) {
      const s = p.side;
      if (p.fizzled) {
        setChain(s, 0, 'fizzle');
        continue;
      }
      if (p.linkResult === 'met') setChain(s, s.chain + 1, 'link');
      else if (p.linkResult === 'failed') setChain(s, 0, 'linkFailed');
      const spent = p.resolved?.energySpent ?? 0;
      const ref = { cardId: p.card.id, ...p.tag };
      for (const op of p.ops) {
        switch (op.op) {
          case 'block': {
            const before = s.block;
            s.block = capped(before, evalValue(op.amount, s, p.enemy, spent, p.slot), cap);
            emit(s, { kind: 'gainBlock', amount: s.block - before, ...ref });
            break;
          }
          case 'energy': {
            const before = s.energy;
            s.energy = capped(before, evalValue(op.amount, s, p.enemy, spent, p.slot) * unit, energyCap);
            emit(s, { kind: 'gainEnergy', amount: s.energy - before, ...ref });
            break;
          }
          case 'might': {
            const before = s.might;
            s.might = capped(before, evalValue(op.amount, s, p.enemy, spent, p.slot), cap);
            emit(s, { kind: 'gainMight', amount: s.might - before, ...ref });
            break;
          }
          case 'thorns': {
            const before = s.thorns;
            s.thorns = capped(before, evalValue(op.amount, s, p.enemy, spent, p.slot), cap);
            emit(s, { kind: 'gainThorns', amount: s.thorns - before, ...ref });
            break;
          }
          case 'heal': {
            const want = evalValue(op.amount, s, p.enemy, spent, p.slot);
            const amount = Math.max(0, Math.min(want, s.maxHealth - s.health));
            s.health += amount;
            emit(s, { kind: 'heal', amount, ...ref });
            break;
          }
          case 'loseHealth': {
            const amount = evalValue(op.amount, s, p.enemy, spent, p.slot);
            s.health -= amount;
            emit(s, { kind: 'loseHealth', amount, ...ref });
            break;
          }
          case 'prime':
            s.primed = true;
            emit(s, { kind: 'primed', primed: true, ...ref });
            break;
          default:
            break;
        }
      }
    }

    // 2.3 Enemy-targeted non-damage effects, both sides.
    for (const p of plays) {
      const s = p.side;
      const e = p.enemy;
      const spent = p.resolved?.energySpent ?? 0;
      const ref = { cardId: p.card.id, ...p.tag };
      for (const op of p.ops) {
        switch (op.op) {
          case 'poison': {
            const before = e.poison;
            e.poison = capped(before, evalValue(op.amount, s, e, spent, p.slot), cap);
            emit(e, { kind: 'poisoned', amount: e.poison - before, source: s.id, ...ref });
            break;
          }
          case 'drainEnergy': {
            const amount = Math.min(e.energy, evalValue(op.amount, s, e, spent, p.slot) * unit);
            e.energy -= amount;
            emit(e, { kind: 'energyDrained', amount, source: s.id, ...ref });
            break;
          }
          case 'removeBlock': {
            const amount = Math.min(e.block, evalValue(op.amount, s, e, spent, p.slot));
            e.block -= amount;
            emit(e, { kind: 'blockRemoved', amount, source: s.id, ...ref });
            break;
          }
          default:
            break;
        }
      }
    }

    // 2.4 Damage, both sides: compute every hit from the current state, then apply together.
    const volleys: { p: Play; hits: Hit[]; thorns: number }[] = [];
    for (const p of plays) {
      if (p.fizzled) continue;
      const s = p.side;
      const spent = p.resolved?.energySpent ?? 0;
      let doubled = false;
      if (p.card.type === 'attack' && s.primed) {
        doubled = true;
        s.primed = false;
        emit(s, { kind: 'primed', primed: false, cardId: p.card.id, ...p.tag });
      }
      let bonus = 0;
      for (const op of p.ops) if (op.op === 'damageBonus') bonus += evalValue(op.amount, s, p.enemy, spent, p.slot);
      const hits: Hit[] = [];
      for (const op of p.ops) {
        if (op.op !== 'damage') continue;
        const perHit = evalValue(op.amount, s, p.enemy, spent, p.slot) + bonus + s.might;
        const amount = doubled ? perHit * 2 : perHit;
        const n = op.hits ?? 1;
        for (let i = 0; i < n; i++) hits.push({ amount, hitIndex: hits.length });
      }
      if (hits.length > 0) volleys.push({ p, hits, thorns: p.enemy.thorns });
    }
    for (const v of volleys) {
      const s = v.p.side;
      const e = v.p.enemy;
      for (const h of v.hits) {
        const r = applyDamage(e, h.amount);
        emit(e, {
          kind: 'hit',
          source: s.id,
          cardId: v.p.card.id,
          hitIndex: h.hitIndex,
          amount: h.amount,
          ...r,
          ...v.p.tag,
        });
        // A hit "lands" when it deals more than 0 (before Block).
        if (h.amount > 0 && v.thorns > 0) {
          const rt = applyDamage(s, v.thorns);
          emit(s, { kind: 'thorns', source: e.id, amount: v.thorns, ...rt });
        }
      }
    }

    // 3. Deaths, once, at the end of the millisecond.
    const aDown = a.health <= 0;
    const bDown = b.health <= 0;
    if (aDown || bDown) {
      if (aDown) emit(a, { kind: 'defeated' });
      if (bDown) emit(b, { kind: 'defeated' });
      if (aDown && bDown) winner = a.health > b.health ? 'a' : b.health > a.health ? 'b' : 'draw';
      else winner = aDown ? 'b' : 'a';
      endReason = 'knockout';
      endMs = t;
      break;
    }
    if (t === opts.stopMs) break;
  }

  if (winner === null) {
    // Sync energy to the stop time so callers can read final state.
    for (const s of sides) {
      s.energy = capped(s.energy, (t - s.energyAt) * rules.energyRegenPerMs, energyCap);
      s.energyAt = t;
    }
    endMs = opts.stopMs;
    if (opts.safetyStop) {
      endReason = 'safetyStop';
      winner = a.health > b.health ? 'a' : b.health > a.health ? 'b' : 'draw';
    }
  }

  return {
    winner,
    endReason,
    endMs,
    initial,
    events,
    plays: { a: a.plays, b: b.plays },
    reloads: { a: a.reloads, b: b.reloads },
  };
}
