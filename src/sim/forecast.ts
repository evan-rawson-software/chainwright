// forecastPass: the player's own first pass with no enemy interference (deck ordering screen).

import { defaultContent, validateDeck } from './content';
import { runEngine } from './engine';
import type { Content, EchoInfo } from './types';

export interface ForecastCard {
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
}

export interface EnergyPoint {
  t: number;
  /** Energy units. Two points can share a t (an instant jump). Linear between points. */
  energy: number;
}

export interface PassForecast {
  /** Sum of durations plus the reload. */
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

/** Huge health so nothing dies during a forecast. */
const FORECAST_HEALTH = 1_000_000_000;

/**
 * Forecast the first pass of a deck on its own: per card, the energy it starts with, whether it
 * fizzles and whether its conditional line triggers; plus the energy curve across the reload.
 * Own Block, Poison on the (inert) enemy, pulses and energy gains are all simulated; nothing from
 * an enemy is. Throws on an invalid deck.
 */
export function forecastPass(deck: readonly string[], content: Content = defaultContent): PassForecast {
  const v = validateDeck(deck, undefined, content);
  if (!v.ok) throw new Error(`Invalid deck:\n  ${v.errors.join('\n  ')}`);
  const cards = v.value;
  const reloadStartMs = cards.reduce((s, c) => s + c.durationMs, 0);
  const passLengthMs = reloadStartMs + content.rules.reloadMs;
  const out = runEngine(
    { cards, health: FORECAST_HEALTH, maxHealth: FORECAST_HEALTH },
    { cards: [], health: FORECAST_HEALTH, maxHealth: FORECAST_HEALTH },
    content,
    { stopMs: passLengthMs - 1, safetyStop: false },
  );

  // Energy of side a right after everything at a given millisecond.
  const energyAfterAt = (t: number, fallback: number): number => {
    let e = fallback;
    for (const ev of out.events) {
      if (ev.t > t) break;
      if (ev.t === t && ev.side === 'a') e = ev.after.energy;
    }
    return e;
  };

  const curve: EnergyPoint[] = [{ t: 0, energy: content.rules.startingEnergy }];
  const fcCards: ForecastCard[] = out.plays.a.map((p) => {
    const after = energyAfterAt(p.startMs, p.energyBefore - p.energySpent);
    if (p.startMs !== 0 || curve[0]!.energy !== p.energyBefore) curve.push({ t: p.startMs, energy: p.energyBefore });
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
    };
  });
  const last = curve[curve.length - 1]!;
  const regen = content.rules.energyRegenPerMs;
  curve.push({ t: reloadStartMs, energy: last.energy + (reloadStartMs - last.t) * regen });
  const energyAtNextPass = last.energy + (passLengthMs - last.t) * regen;
  curve.push({ t: passLengthMs, energy: energyAtNextPass });

  return {
    passLengthMs,
    reloadStartMs,
    cards: fcCards,
    energyCurve: curve,
    energyAtNextPass,
    fizzleCount: fcCards.filter((c) => c.fizzles).length,
  };
}
