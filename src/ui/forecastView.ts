// Pure: turn forecastPass output into the markers and sentences of the arrange-deck screen.
// The forecast itself (who fizzles, which conditions hold) comes from the simulation.

import type { CardDef, CombatantExtras, Content, PassForecast, ValueRef } from '../sim';
import { playedEntry, resolveCard } from '../sim';
import { conditionOffLabel, conditionOnLabel, costUnits, formatEnergy, formatSeconds, typeLabel } from './format';
import { readRefsOfCard } from './valueReads';

export interface SlotNote {
  slot: number;
  /** Set when the card will fizzle: the energy it needs and the energy it will have (units). */
  fizzle: { needUnits: number; hadUnits: number } | null;
  /** Set for a card with a conditional line that does not fizzle. */
  condition: { met: boolean; label: string } | null;
  /** For Echo: what it will repeat. */
  echo: string | null;
  /**
   * For a card whose amounts read its place in the deck, the passes so far or your Thorns
   * (DESIGN.md 3.4: "for each card before this one", "the next card's cost", "for each Reload",
   * "your Thorns"): what that reads on the first pass. `ok` is false when the reading adds nothing
   * (a likely mistake; `why` says so). An Echo gets one when the card it repeats reads its place,
   * which an Echo counts from its own position.
   */
  value: { label: string; ok: boolean; detail: string } | null;
  /** One or two plain sentences explaining a problem, or null when there is none. */
  why: string | null;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Whether anything gives the player Thorns: a card in the deck, or the starting bonus. */
function hasThornsSource(deck: readonly CardDef[], extras: CombatantExtras): boolean {
  if ((extras.bonus?.thorns ?? 0) > 0) return true;
  return deck.some((c) => [...c.effect, ...(c.conditional?.effect ?? [])].some((op) => op.op === 'thorns'));
}

/**
 * The first-pass reading of the value sources `refs` for the card at `slot` (an Echo's own slot when
 * it repeats a card that reads its place), and why it adds nothing if that is so.
 */
function valueNote(
  deck: readonly CardDef[],
  slot: number,
  refs: readonly ValueRef[],
  extras: CombatantExtras,
  echoOf: string | null = null,
): { value: SlotNote['value']; why: string | null } {
  // An Echo repeating a card that reads its place reads it from the Echo's own place (DESIGN.md 3.4).
  const pre = echoOf ? `It repeats ${echoOf} from its own place. ` : '';
  const off = (label: string, why: string) => ({ value: { label, ok: false, detail: pre + why }, why: pre + why });
  const on = (label: string, detail: string) => ({ value: { label, ok: true, detail: pre + detail }, why: null });
  if (refs.includes('nextCost')) {
    const next = deck[slot + 1];
    if (!next) return off('No next card', 'It is last in the deck, so there is no next card: the next card’s cost counts as 0.');
    if (next.cost === 'all') return off('Next costs All', `The next card, ${next.name}, costs all your energy, which counts as 0 for the next card’s cost.`);
    if (next.cost === 0) return off('Next costs 0', `The next card, ${next.name}, costs 0, so the next card’s cost adds nothing.`);
    return on(`Next costs ${next.cost}`, `The next card, ${next.name}, costs ${next.cost}.`);
  }
  if (refs.includes('cardsBefore')) {
    if (slot === 0) return off('0 cards before', 'It is first in the deck, so it counts no cards before it.');
    return on(`${plural(slot, 'card')} before`, `It counts the ${plural(slot, 'card')} ahead of it in your deck.`);
  }
  if (refs.includes('reloads')) {
    return on(
      'Grows each Reload',
      'It counts 0 Reloads on the first pass, 1 on the second, 2 on the third and so on, so it gets stronger the longer the fight goes.',
    );
  }
  if (refs.includes('thorns')) {
    if (!hasThornsSource(deck, extras)) {
      return off('No Thorns', 'Nothing in your deck or your starting bonus gives you Thorns, so your Thorns stays 0 and adds nothing.');
    }
    return on('Reads your Thorns', 'It adds your Thorns as it plays, so it grows with every Thorns you gain before it, this pass and earlier ones.');
  }
  return { value: null, why: null };
}

const article = (word: string): string => (/^[AEIOU]/i.test(word) ? `an ${word}` : `a ${word}`);

/** The arrange screen's notes for each card of the first pass. `extras` are the player's (playerExtras). */
export function forecastNotes(deck: readonly CardDef[], f: PassForecast, content?: Content, extras: CombatantExtras = {}): SlotNote[] {
  return deck.map((card, slot) => {
    const fc = f.cards[slot];
    const note: SlotNote = { slot, fizzle: null, condition: null, echo: null, value: null, why: null };
    if (!fc) return note;
    if (fc.fizzles) {
      note.fizzle = { needUnits: costUnits(card.cost), hadUnits: fc.energyAvailable };
      const need = card.cost === 'all' ? 'at least 1 energy' : `${card.cost} energy`;
      note.why = `It costs ${need} and you will have ${formatEnergy(fc.energyAvailable)} when it starts.`;
      return note;
    }
    if (card.effect.some((op) => op.op === 'repeatPrevious')) {
      const echoed = fc.echo ? resolveCard(playedEntry(fc.echo), content) : null;
      note.echo = echoed ? `Echoes ${echoed.name}` : 'Echoes nothing';
      if (echoed) {
        // The repeated card's amounts that read a place are counted from the Echo's own place.
        const refs = readRefsOfCard(echoed).filter((r) => r === 'cardsBefore' || r === 'nextCost');
        const v = valueNote(deck, slot, refs, extras, echoed.name);
        note.value = v.value;
        note.why = v.why;
      }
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
    const v = valueNote(deck, slot, readRefsOfCard(card), extras);
    note.value = v.value;
    note.why ??= v.why;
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
