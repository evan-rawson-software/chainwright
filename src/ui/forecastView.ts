// Pure: turn forecastPass output into the markers and sentences of the arrange-deck screen.
// The forecast itself (who fizzles, which conditions hold) comes from the simulation.

import type { CardDef, CombatantExtras, Content, DeckEntry, ForecastEffect, ForecastExtras, PassForecast, ValueRef } from '../sim';
import { playedEntry, resolveCard } from '../sim';
import { conditionOffLabel, conditionOnLabel, costUnits, energyAmount, formatEnergy, formatSeconds, typeLabel } from './format';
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
   * The player's own cards before this one take them to 0 health or below on the first pass (only
   * when the forecast is worked out at the player's health): they would be defeated before it.
   */
  defeated: boolean;
  /**
   * For a card whose amounts read its place in the deck, the passes so far, your Thorns or your
   * health (DESIGN.md 3.4: "for each card before this one", "the next card's cost", "for each
   * Reload", "your Thorns", "the health you are missing"): what that reads on the first pass and what it adds there, from the forecast's
   * own amounts (ForecastCard.effects). `ok` is false when the reading adds nothing where the card
   * stands (a likely mistake; `why` says so). An Echo gets one when the card it repeats reads its
   * place, which an Echo counts from its own position. `marker` is the short form for the card's
   * tile ("Adds 0 Poison"); `label` the full one ("1 card before: adds 0 Poison").
   */
  value: { label: string; ok: boolean; detail: string; marker: string } | null;
  /** One or two plain sentences explaining a problem, or null when there is none. */
  why: string | null;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Whether anything gives the player Thorns: a card in the deck, or the starting bonus. */
function hasThornsSource(deck: readonly CardDef[], extras: CombatantExtras): boolean {
  if ((extras.bonus?.thorns ?? 0) > 0) return true;
  return deck.some((c) => [...c.effect, ...(c.conditional?.effect ?? [])].some((op) => op.op === 'thorns'));
}

/** The words for what an effect adds: "Poison", "Block", "damage", … */
const EFFECT_WORD: Partial<Record<ForecastEffect['op'], string>> = {
  damage: 'damage',
  damageBonus: 'damage',
  block: 'Block',
  poison: 'Poison',
  energy: 'energy',
  might: 'Might',
  thorns: 'Thorns',
  heal: 'healing',
  loseHealth: 'health lost',
  drainEnergy: 'energy drained',
  removeBlock: 'Block removed',
};

/**
 * "your current health, 40 of 70": the health the forecast was worked out at (ForecastExtras), or
 * "full health" when none was given.
 */
export function forecastHealthWords(extras: ForecastExtras): string {
  return extras.health !== undefined && extras.maxHealth !== undefined ? `your current health, ${extras.health} of ${extras.maxHealth}` : 'full health';
}

/** Whether any card of a deck (as it is now, upgrades included) has a Bloodied line or reads the health you are missing. */
export function readsHealth(deck: readonly DeckEntry[], content?: Content): boolean {
  return deck.some((e) => {
    const c = resolveCard(e, content);
    return c.conditional?.condition.kind === 'bloodied' || readRefsOfCard(c).includes('missingHealth');
  });
}

/** "2 Poison", "1.5 energy", "4 damage per hit": an amount the simulation computed, in words. */
function amountWords(op: ForecastEffect['op'], amount: number, hits = 1): string {
  const n = op === 'energy' || op === 'drainEnergy' ? energyAmount(amount) : String(amount);
  return `${n} ${EFFECT_WORD[op] ?? op}${hits > 1 ? ' per hit' : ''}`;
}

/** What the source adds where the card stands, as the forecast resolved it: "adds 0 Poison". */
const addsWords = (e: ForecastEffect): string => `adds ${amountWords(e.op, e.source!.adds, e.hits)}`;

/** The whole effect as it resolved: "3 Poison", "2 hits of 5 damage". */
function totalWords(e: ForecastEffect): string {
  if (e.op === 'damage' && (e.hits ?? 1) > 1) return `${e.hits} hits of ${amountWords('damage', e.amount)}`;
  return amountWords(e.op, e.amount);
}

/** ", for 6 Block in all", or nothing when the source is the whole amount. */
const inAll = (e: ForecastEffect): string =>
  e.amount === e.source!.adds && (e.hits ?? 1) === 1 ? '' : `, for ${totalWords(e)} in all`;

/**
 * The first-pass reading of the value sources `refs` for the card at `slot` (an Echo's own slot when
 * it repeats a card that reads its place), from what the card resolved to in the forecast
 * (`effects`: the simulation's amounts, never computed here), and why it adds nothing if that is so.
 */
function valueNote(
  deck: readonly CardDef[],
  slot: number,
  refs: readonly ValueRef[],
  extras: ForecastExtras,
  effects: readonly ForecastEffect[],
  echoOf: string | null = null,
): { value: SlotNote['value']; why: string | null } {
  // An Echo repeating a card that reads its place reads it from the Echo's own place (DESIGN.md 3.4).
  // One repeating a card that reads the health you are missing reads it when the repeat plays.
  const pre = !echoOf
    ? ''
    : refs.includes('missingHealth')
      ? `It repeats ${echoOf}, reading the health you are missing when the repeat plays. `
      : `It repeats ${echoOf} from its own place. `;
  const off = (label: string, why: string, marker = label) => ({ value: { label, ok: false, detail: pre + why, marker }, why: pre + why });
  const on = (label: string, detail: string, marker = label) => ({ value: { label, ok: true, detail: pre + detail, marker }, why: null });
  /** "Adds 2 Poison": what the source adds, short enough for a tile (the label has the reading). */
  const plus = (e: ForecastEffect): string => `Adds ${amountWords(e.op, e.source!.adds, e.hits)}`;
  const effectOf = (ref: ValueRef): ForecastEffect | undefined => effects.find((e) => e.source?.ref === ref);
  /** " That adds 4 Block, for 6 Block in all." when the forecast has the effect. */
  const result = (e: ForecastEffect | undefined): string => (e ? ` That ${addsWords(e)}${inAll(e)}.` : '');
  if (refs.includes('nextCost')) {
    const e = effectOf('nextCost');
    const next = deck[slot + 1];
    if (!next) return off('No next card', 'It is last in the deck, so there is no next card: the next card’s cost counts as 0.');
    if (next.cost === 'all') return off('Next costs All', `The next card, ${next.name}, costs all your energy, which counts as 0 for the next card’s cost.`);
    if (next.cost === 0) return off('Next costs 0', `The next card, ${next.name}, costs 0, so the next card’s cost adds nothing.`);
    if (e && e.source!.adds === 0) {
      return off(
        `Next costs ${next.cost}: ${addsWords(e)}`,
        `The next card, ${next.name}, costs ${next.cost}, which is too little to add anything.`,
        plus(e),
      );
    }
    return e
      ? on(`Next costs ${next.cost}: ${addsWords(e)}`, `The next card, ${next.name}, costs ${next.cost}.${result(e)}`, plus(e))
      : on(`Next costs ${next.cost}`, `The next card, ${next.name}, costs ${next.cost}.`);
  }
  if (refs.includes('cardsBefore')) {
    const e = effectOf('cardsBefore');
    if (slot === 0) return off('0 cards before', 'It is first in the deck, so it counts no cards before it.');
    const before = `${plural(slot, 'card')} before`;
    if (e && e.source!.adds === 0) {
      return off(
        `${before}: ${addsWords(e)}`,
        `It counts the ${plural(slot, 'card')} ahead of it, which is too few to add anything yet: move it later in the deck.`,
        plus(e),
      );
    }
    return e
      ? on(`${before}: ${addsWords(e)}`, `It counts the ${plural(slot, 'card')} ahead of it in your deck.${result(e)}`, plus(e))
      : on(before, `It counts the ${plural(slot, 'card')} ahead of it in your deck.`);
  }
  if (refs.includes('reloads')) {
    const e = effectOf('reloads');
    return on(
      'Grows each Reload',
      'It counts 0 Reloads on the first pass, 1 on the second, 2 on the third and so on, so it gets stronger the longer the fight goes.' +
        (e ? ` On the first pass it comes to ${totalWords(e)}.` : ''),
    );
  }
  if (refs.includes('missingHealth')) {
    // Not a matter of order: it reads how hurt you are. The forecast reads it at the health it was given.
    const e = effectOf('missingHealth');
    const at = forecastHealthWords(extras);
    if (!e) return on('Reads missing health', 'It grows with the health you are missing as it plays.');
    const missing = e.source!.read;
    return on(
      `${missing} health missing: ${addsWords(e)}`,
      `It grows with the health you are missing as it plays. The forecast starts from ${at}, with what your cards lose or heal before it, so it reads ${missing} health missing, which ${addsWords(e)}${inAll(e)}. In a fight it reads what you are missing then.`,
      plus(e),
    );
  }
  if (refs.includes('thorns')) {
    if (!hasThornsSource(deck, extras)) {
      return off('No Thorns', 'Nothing in your deck or your starting bonus gives you Thorns, so your Thorns stays 0 and adds nothing.');
    }
    // With a Thorns source it can still add nothing on the first pass (the Thorns come later in the
    // deck) and grow on the next: show the amount only when it adds something.
    const e = effectOf('thorns');
    const shown = e && e.source!.adds > 0 ? e : null;
    return on(
      shown ? `Reads your Thorns: ${addsWords(shown)}` : 'Reads your Thorns',
      'It adds your Thorns as it plays, so it grows with every Thorns you gain before it, this pass and earlier ones.' +
        (e ? ` On the first pass it reads ${e.source!.read} Thorns, which ${addsWords(e)}${inAll(e)}.` : ''),
      shown ? plus(shown) : 'Reads your Thorns',
    );
  }
  return { value: null, why: null };
}

const article = (word: string): string => (/^[AEIOU]/i.test(word) ? `an ${word}` : `a ${word}`);

/** The arrange screen's notes for each card of the first pass. `extras` are the player's (playerExtras). */
export function forecastNotes(deck: readonly CardDef[], f: PassForecast, content?: Content, extras: ForecastExtras = {}): SlotNote[] {
  // The first card the player's own health costs would not live to play; every card after it is
  // out too, even if a heal in between brings the forecast's health back above 0.
  const fallen = f.cards.findIndex((c) => c.healthBefore !== undefined && c.healthBefore <= 0);
  return deck.map((card, slot) => {
    const fc = f.cards[slot];
    const note: SlotNote = { slot, fizzle: null, condition: null, echo: null, defeated: false, value: null, why: null };
    if (!fc) return note;
    if (fallen >= 0 && slot >= fallen) {
      // Nothing dies in a forecast, so the cards after it still show; say so plainly first.
      note.defeated = true;
      note.why =
        slot === fallen
          ? `Starting from ${forecastHealthWords(extras)}, the health your own cards before it cost takes you to 0: you would be defeated before this card.`
          : `You would be defeated before ${deck[fallen]!.name}, earlier in the pass, so this card would not play.`;
      return note;
    }
    if (fc.fizzles) {
      note.fizzle = { needUnits: costUnits(card.cost), hadUnits: fc.energyAvailable };
      const need = card.cost === 'all' ? 'at least 1 energy' : `${card.cost} energy`;
      note.why = `It costs ${need} and you will have ${formatEnergy(fc.energyAvailable)} when it starts.`;
      return note;
    }
    if (card.effect.some((op) => op.op === 'repeatPrevious')) {
      const echoed = fc.echo ? resolveCard(playedEntry(fc.echo), content) : null;
      const bloodied = echoed?.conditional?.condition.kind === 'bloodied' ? fc.echo!.conditionMet : null;
      note.echo = !echoed ? 'Echoes nothing' : bloodied === null ? `Echoes ${echoed.name}` : `Echoes ${echoed.name}, ${bloodied ? 'Bloodied' : 'not Bloodied'}`;
      if (echoed) {
        // The repeated card's amounts that read a place are counted from the repeat's own place, and
        // the health you are missing is read when the repeat plays (DESIGN.md 3.4).
        const refs = readRefsOfCard(echoed).filter((r) => r === 'cardsBefore' || r === 'nextCost' || r === 'missingHealth');
        const v = valueNote(deck, slot, refs, extras, fc.effects, echoed.name);
        note.value = v.value;
        note.why = v.why;
        if (bloodied === false) {
          // The repeat copies whether the card's condition held when that card started.
          note.why ??= `It repeats ${echoed.name} as it played: ${echoed.name} was not Bloodied when it started (the forecast starts from ${forecastHealthWords(extras)}), so its Bloodied line is not repeated.`;
        }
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
      if (!met) note.why = whyUnmet(deck, slot, f, extras);
    }
    const v = valueNote(deck, slot, readRefsOfCard(card), extras, fc.effects);
    note.value = v.value;
    note.why ??= v.why;
    return note;
  });
}

/**
 * A deck tile's accessible label: "2 of 6: Echo, skill. Echoes Procession. 1 card before: adds 0
 * Poison." It names the card's note as the tile's marker does, and adds the flag of a flagged value
 * reading (ok false) when another line (condition or Echo) is the main one, so a screen reader
 * hears every flag. An unflagged reading is said only when it is the card's only note. `marks` is
 * the card's marks label, if any.
 */
export function tileAriaLabel(
  slot: number,
  count: number,
  card: { name: string; type: string },
  n: SlotNote,
  marks = '',
): string {
  const lines: string[] = [];
  if (n.defeated) lines.push('Defeated before this card');
  else if (n.fizzle) lines.push('Will fizzle');
  else {
    if (n.condition) lines.push(n.condition.label);
    else if (n.echo) lines.push(n.echo);
    if (n.value && (!n.value.ok || lines.length === 0)) lines.push(n.value.label);
  }
  const status = lines.map((l) => ` ${l}.`).join('');
  return `${slot + 1} of ${count}: ${card.name}, ${card.type}.${status}${marks ? ` ${marks}` : ''}`;
}

function whyUnmet(deck: readonly CardDef[], slot: number, f: PassForecast, extras: ForecastExtras): string {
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
    case 'bloodied':
      return `Bloodied needs you at half your maximum health or below when it starts. The forecast starts from ${forecastHealthWords(extras)}, and you are still above half when it starts; in a fight it triggers once you are hurt enough.`;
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
