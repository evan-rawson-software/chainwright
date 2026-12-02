// Pure: turn forecastPass output into the markers and sentences of the arrange-deck screen.
// The forecast itself (who fizzles, which conditions hold) comes from the simulation.

import type { CardDef, Content, PassForecast } from '../sim';
import { playedEntry, resolveCard } from '../sim';
import { conditionOffLabel, conditionOnLabel, costUnits, formatEnergy, formatSeconds, typeLabel } from './format';

export interface SlotNote {
  slot: number;
  /** Set when the card will fizzle: the energy it needs and the energy it will have (units). */
  fizzle: { needUnits: number; hadUnits: number } | null;
  /** Set for a card with a conditional line that does not fizzle. */
  condition: { met: boolean; label: string } | null;
  /** For Echo: what it will repeat. */
  echo: string | null;
  /** One or two plain sentences explaining a problem, or null when there is none. */
  why: string | null;
}

const article = (word: string): string => (/^[AEIOU]/i.test(word) ? `an ${word}` : `a ${word}`);

export function forecastNotes(deck: readonly CardDef[], f: PassForecast, content?: Content): SlotNote[] {
  return deck.map((card, slot) => {
    const fc = f.cards[slot];
    const note: SlotNote = { slot, fizzle: null, condition: null, echo: null, why: null };
    if (!fc) return note;
    if (fc.fizzles) {
      note.fizzle = { needUnits: costUnits(card.cost), hadUnits: fc.energyAvailable };
      const need = card.cost === 'all' ? 'at least 1 energy' : `${card.cost} energy`;
      note.why = `It costs ${need} and you will have ${formatEnergy(fc.energyAvailable)} when it starts.`;
      return note;
    }
    if (card.effect.some((op) => op.op === 'repeatPrevious')) {
      note.echo = fc.echo ? `Echoes ${resolveCard(playedEntry(fc.echo), content).name}` : 'Echoes nothing';
      if (!fc.echo) {
        // Echo copies the previous card's resolved effect: none if it is first, the previous card
        // fizzled, or the previous card is an Echo that itself repeated nothing.
        const prev = slot > 0 ? deck[slot - 1]! : null;
        note.why = !prev
          ? 'It is first in the pass, so there is nothing before it to repeat.'
          : f.cards[slot - 1]?.fizzles
            ? `The card before it, ${prev.name}, fizzles, so there is nothing to repeat.`
            : `The card before it, ${prev.name}, repeats nothing itself, so there is nothing to repeat.`;
      }
      return note;
    }
    const cond = card.conditional?.condition;
    if (cond && fc.conditionMet !== null) {
      const met = fc.conditionMet;
      note.condition = { met, label: met ? conditionOnLabel(cond) : conditionOffLabel(cond) };
      if (!met) note.why = whyUnmet(deck, slot, f);
    }
    return note;
  });
}

function whyUnmet(deck: readonly CardDef[], slot: number, f: PassForecast): string {
  const card = deck[slot]!;
  const cond = card.conditional!.condition;
  switch (cond.kind) {
    case 'link': {
      const want = article(typeLabel(cond.after));
      if (slot === 0) return `It is first in the pass, so its Link has no card before it. It needs ${want} before it.`;
      const prev = deck[slot - 1]!;
      if (f.cards[slot - 1]?.fizzles) return `It follows ${prev.name}, which fizzles. Its Link needs ${want} before it.`;
      return `It follows ${article(typeLabel(prev.type))}. Its Link needs ${want} before it.`;
    }
    case 'opener':
      return 'Opener only triggers for the first card of the pass.';
    case 'closer':
      return 'Closer only triggers for the last card of the deck.';
    case 'hasBlock':
      return 'You will have no Block when it starts.';
    case 'enemyPoisoned':
      return 'The enemy will not be Poisoned by your earlier cards when it starts.';
    case 'energyAtLeast':
      return `You will have under ${cond.amount} energy after paying for it.`;
  }
}

export interface ForecastSummary {
  cardsMs: number;
  reloadMs: number;
  passLabel: string;
  fizzles: number;
  cards: number;
  conditionsMet: number;
  conditionsTotal: number;
  energyAtNextPass: number;
}

export function forecastSummary(deck: readonly CardDef[], f: PassForecast): ForecastSummary {
  const conditional = deck.filter((c) => c.conditional);
  const met = f.cards.filter((c) => c.conditionMet === true).length;
  const reloadMs = f.passLengthMs - f.reloadStartMs;
  return {
    cardsMs: f.reloadStartMs,
    reloadMs,
    passLabel: `${formatSeconds(f.reloadStartMs)} + ${formatSeconds(reloadMs)} reload`,
    fizzles: f.fizzleCount,
    cards: deck.length,
    conditionsMet: met,
    conditionsTotal: conditional.length,
    energyAtNextPass: f.energyAtNextPass,
  };
}

/** Plain-language description of the energy curve for the SVG's accessible label. */
export function curveDescription(deck: readonly CardDef[], f: PassForecast): string {
  const start = formatEnergy(f.energyCurve[0]?.energy ?? 0);
  const fizzled = f.cards.filter((c) => c.fizzles).map((c) => deck[c.slot]?.name ?? c.cardId);
  const end = formatEnergy(f.energyAtNextPass);
  const fz = fizzled.length ? ` Not enough energy for ${fizzled.join(', ')}.` : ' Every card can be paid for.';
  return `Energy across the first pass: starts at ${start}.${fz} ${end} banked when the deck restarts.`;
}
