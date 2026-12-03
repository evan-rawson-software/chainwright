// forecastPass: the player's own first pass with no enemy interference (deck ordering screen).

import { ContentError } from './content';
import { extrasErrors, reloadMsOf, splitExtrasArgs, validateDeck } from './deck';
import { capped, runEngine } from './engine';
import type { BattleEvent, CardRef, CombatantExtras, Content, DeckEntry, EchoInfo, OpName, ValueRef } from './types';

/**
 * One effect of a forecast card, as the engine resolved it on the first pass (in resolution order:
 * self effects, then enemy effects, then damage). Taken from the forecast fight's own events and
 * the engine's record of the op, never re-derived.
 */
export interface ForecastEffect {
  /** The op: 'damage', 'block', 'poison', 'energy', 'prime', … */
  op: OpName;
  /**
   * What it came to, from its events: per hit for damage (with Might, Primed and any damageBonus),
   * energy in units, what was actually gained, healed, drained or removed (so after caps). For
   * damageBonus (no event of its own) the op's own value, added to each hit's base before Might
   * and Primed (a Primed hit gets twice it); for prime, 0. The forecast player starts hurt, so a
   * heal shows its full amount.
   */
  amount: number;
  /** damage only: how many hits (one event each). */
  hits?: number;
  /**
   * Set when the amount reads a value source: the source, what it read when the card resolved
   * (cardsBefore: the slot; nextCost: the next card's effective cost; reloads: 0 on pass 1; …) and
   * what it contributed, floor(read * mul / div), before the card's fixed part, Might and Primed
   * (energy ops: in units). `adds: 0` means the source adds nothing where the card stands.
   */
  source: { ref: ValueRef; read: number; adds: number } | null;
}

/** `instance` is present when the card is upgraded or has a duration change (see CardRef). */
export interface ForecastCard extends CardRef {
  slot: number;
  cardId: string;
  startMs: number;
  endMs: number;
  /** Energy units available when the card starts (before paying). */
  energyAvailable: number;
  /** Energy units after this card resolved (after paying and any energy gain). */
  energyAfter: number;
  fizzles: boolean;
  /** Whether the conditional line triggers; null if the card has none or it fizzles. */
  conditionMet: boolean | null;
  /** For Echo: what it would repeat (null if nothing). */
  echo: EchoInfo | null;
  /** What the card resolved to on the first pass, per effect ([] for a fizzle or an empty Echo). */
  effects: ForecastEffect[];
}

export interface EnergyPoint {
  t: number;
  /** Energy units. Two points can share a t (an instant jump). Linear between points. */
  energy: number;
}

export interface PassForecast {
  /** Sum of effective durations plus the reload (the player's own reload when given). */
  passLengthMs: number;
  /** When the reload starts (end of the last card). */
  reloadStartMs: number;
  cards: ForecastCard[];
  /** From t=0 to t=passLengthMs (the start of pass 2), including the reload. */
  energyCurve: EnergyPoint[];
  /** Energy units at the start of the second pass. */
  energyAtNextPass: number;
  fizzleCount: number;
}

/**
 * Huge health so nothing dies during a forecast. The player starts at half of its maximum so a
 * heal shows what it would heal when hurt.
 */
const FORECAST_HEALTH = 1_000_000_000;

/**
 * Forecast the first pass of a deck on its own: per card, the energy it starts with, whether it
 * fizzles and whether its conditional line triggers; plus the energy curve across the reload.
 * Own Block, Poison on the (inert) enemy, pulses and energy gains are all simulated; nothing from
 * an enemy is. Deck entries may be plain ids or instances. Pass the player's extras (starting
 * bonus, reloadMs: the same fields as a Combatant) so the forecast matches what simulateBattle
 * would do for them. Throws on an invalid deck or extras.
 *
 *   forecastPass(deck)                                   // no bonus, rules reload
 *   forecastPass(deck, { bonus: { energy: 1 }, reloadMs: 2500 })
 *   forecastPass(deck, content)                          // the old form, still valid
 */
export function forecastPass(deck: readonly DeckEntry[], content?: Content): PassForecast;
export function forecastPass(deck: readonly DeckEntry[], extras: CombatantExtras, content?: Content): PassForecast;
export function forecastPass(
  deck: readonly DeckEntry[],
  extrasOrContent?: CombatantExtras | Content,
  maybeContent?: Content,
): PassForecast {
  const { extras, content } = splitExtrasArgs(extrasOrContent, maybeContent);
  const v = validateDeck(deck, undefined, content);
  if (!v.ok) throw new Error(`Invalid deck:\n  ${v.errors.join('\n  ')}`);
  const extraErrors = extrasErrors(extras, 'extras', content);
  if (extraErrors.length) throw new ContentError(extraErrors);
  const cards = v.value;
  const reloadMs = reloadMsOf(extras, content);
  const reloadStartMs = cards.reduce((s, c) => s + c.durationMs, 0);
  const passLengthMs = reloadStartMs + reloadMs;
  const out = runEngine(
    { cards, reloadMs, health: FORECAST_HEALTH, maxHealth: 2 * FORECAST_HEALTH, bonus: extras.bonus },
    { cards: [], reloadMs: content.rules.reloadMs, health: FORECAST_HEALTH, maxHealth: FORECAST_HEALTH },
    content,
    { stopMs: passLengthMs - 1, safetyStop: false, trace: true },
  );

  // Each play's effects, from the engine's record of its ops and the events they produced.
  const amountOf = (ev: BattleEvent): number => ('amount' in ev ? ev.amount : 0);
  const effectsOf = (playIndex: number): ForecastEffect[] =>
    (out.trace ?? [])
      .filter((tr) => tr.side === 'a' && tr.playIndex === playIndex)
      .map((tr) => {
        const evs = tr.events.map((i) => out.events[i]!);
        const base = { op: tr.op, source: tr.source };
        if (tr.op === 'damage') return { ...base, amount: evs.length ? amountOf(evs[0]!) : 0, hits: evs.length };
        if (tr.op === 'damageBonus') return { ...base, amount: tr.value };
        return { ...base, amount: evs.reduce((n, ev) => n + amountOf(ev), 0) };
      });

  // Energy of side a right after everything at a given millisecond.
  const energyAfterAt = (t: number, fallback: number): number => {
    let e = fallback;
    for (const ev of out.events) {
      if (ev.t > t) break;
      if (ev.t === t && ev.side === 'a') e = ev.after.energy;
    }
    return e;
  };

  const regen = content.rules.energyRegenPerMs;
  const energyCap = content.rules.statCap * content.rules.energyUnitsPerEnergy;
  const curve: EnergyPoint[] = [{ t: 0, energy: out.initial.a.energy }];
  // Regeneration up to point t; if it reaches the cap on the way, add the corner where it levels off.
  const regenTo = (t: number, energy: number): void => {
    const last = curve[curve.length - 1]!;
    if (regen > 0 && last.energy < energyCap && last.energy + (t - last.t) * regen > energyCap) {
      const tCap = last.t + Math.floor((energyCap - last.energy + regen - 1) / regen);
      if (tCap < t) curve.push({ t: tCap, energy: energyCap });
    }
    curve.push({ t, energy });
  };
  const fcCards: ForecastCard[] = out.plays.a.map((p) => {
    const after = energyAfterAt(p.startMs, p.energyBefore - p.energySpent);
    if (p.startMs !== 0 || curve[0]!.energy !== p.energyBefore) regenTo(p.startMs, p.energyBefore);
    curve.push({ t: p.startMs, energy: after });
    return {
      slot: p.slot,
      cardId: p.cardId,
      startMs: p.startMs,
      endMs: p.endMs,
      energyAvailable: p.energyBefore,
      energyAfter: after,
      fizzles: p.fizzled,
      conditionMet: p.conditionMet,
      echo: p.echo,
      effects: effectsOf(p.index),
      ...(p.instance ? { instance: p.instance } : {}),
    };
  });
  const last = curve[curve.length - 1]!;
  regenTo(reloadStartMs, capped(last.energy, (reloadStartMs - last.t) * regen, energyCap));
  const energyAtNextPass = capped(last.energy, (passLengthMs - last.t) * regen, energyCap);
  regenTo(passLengthMs, energyAtNextPass);

  return {
    passLengthMs,
    reloadStartMs,
    cards: fcCards,
    energyCurve: curve,
    energyAtNextPass,
    fizzleCount: fcCards.filter((c) => c.fizzles).length,
  };
}
