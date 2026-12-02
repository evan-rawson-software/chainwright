// Decks and card instances (DESIGN.md 2.10): resolving a deck entry to its effective card, the small
// pure helpers the run module uses to change instances, and the deck-level checks.

import { bonusErrors, ContentError, defaultContent, type ValidationResult } from './content';
import type {
  CardDef,
  CardInstance,
  CardRef,
  CharacterId,
  CombatantExtras,
  Content,
  DeckEntry,
  ResolvedCard,
} from './types';

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const INSTANCE_KEYS = ['cardId', 'upgraded', 'durationDeltaMs'];

/**
 * Problems with a deck entry (a plain card id or an instance); empty when it is valid. Never throws.
 * `path` prefixes each message, e.g. "deck[3]".
 */
export function instanceErrors(entry: unknown, path: string, content: Content = defaultContent): string[] {
  if (typeof entry === 'string') {
    return content.cardById.has(entry) ? [] : [`${path}: unknown card id "${entry}"`];
  }
  if (!isRec(entry)) return [`${path}: expected a card id or {cardId, upgraded?, durationDeltaMs?}`];
  const errors: string[] = [];
  for (const k of Object.keys(entry)) if (!INSTANCE_KEYS.includes(k)) errors.push(`${path}: unknown field "${k}"`);
  if (typeof entry.cardId !== 'string') errors.push(`${path}.cardId: required (a card id)`);
  else if (!content.cardById.has(entry.cardId)) errors.push(`${path}: unknown card id "${entry.cardId}"`);
  if (entry.upgraded !== undefined && typeof entry.upgraded !== 'boolean') errors.push(`${path}.upgraded: must be true or false`);
  const d = entry.durationDeltaMs;
  const step = content.rules.durationStepMs;
  if (d !== undefined && !(typeof d === 'number' && Number.isSafeInteger(d) && d % step === 0)) {
    errors.push(`${path}.durationDeltaMs: must be an integer multiple of ${step}`);
  }
  return errors;
}

function checked(entry: DeckEntry, content: Content): void {
  const errors = instanceErrors(entry, 'card', content);
  if (errors.length) throw new ContentError(errors);
}

/** The base card id of an entry (no validation). */
export function instanceCardId(entry: DeckEntry): string {
  return typeof entry === 'string' ? entry : entry.cardId;
}

/** Whether an entry is upgraded (no validation). */
export function isUpgraded(entry: DeckEntry): boolean {
  return typeof entry !== 'string' && entry.upgraded === true;
}

/** An entry's stored duration change in ms, 0 if none (no validation, no clamping). */
export function instanceDurationDeltaMs(entry: DeckEntry): number {
  return typeof entry === 'string' ? 0 : (entry.durationDeltaMs ?? 0);
}

/** The entry a play record, event, forecast card or Echo info refers to: `x.instance ?? x.cardId`. */
export function playedEntry(ref: CardRef): DeckEntry {
  return ref.instance ?? ref.cardId;
}

/** Build the canonical form without validating. */
function canonical(cardId: string, upgraded: boolean, delta: number): DeckEntry {
  if (!upgraded && delta === 0) return cardId;
  const out: CardInstance = { cardId };
  if (upgraded) out.upgraded = true;
  if (delta !== 0) out.durationDeltaMs = delta;
  return out;
}

/**
 * The duration change in effect: a stored change never takes the card further below its unchanged
 * duration than rules.minDurationMs allows, so nothing is ever "owed" to a later change (a later
 * +0.5s always moves the card 0.5s from what is shown). No validation.
 */
function effectiveDelta(card: CardDef, upgraded: boolean, delta: number, content: Content): number {
  return Math.max(delta, content.rules.minDurationMs - unchangedDurationMs(card, upgraded));
}

/**
 * The canonical stored form of an entry: the plain card id when it is not upgraded and has no
 * duration change, otherwise `{ cardId, upgraded?: true, durationDeltaMs?: <non-zero> }` with only
 * the non-default fields, the change reduced to what is in effect (see changeInstanceDuration).
 * Throws a ContentError on a malformed entry or unknown card.
 */
export function normalizeInstance(entry: DeckEntry, content: Content = defaultContent): DeckEntry {
  checked(entry, content);
  const card = content.cardById.get(instanceCardId(entry))!;
  const upgraded = isUpgraded(entry);
  return canonical(card.id, upgraded, effectiveDelta(card, upgraded, instanceDurationDeltaMs(entry), content));
}

/**
 * A string that is equal for two entries exactly when they play the same (same card, upgrade and
 * duration change): "strike", "strike+", "strike~-200", "strike+~300". For counting and comparing
 * decks as multisets. No validation.
 */
export function instanceKey(entry: DeckEntry): string {
  const d = instanceDurationDeltaMs(entry);
  return `${instanceCardId(entry)}${isUpgraded(entry) ? '+' : ''}${d !== 0 ? `~${d}` : ''}`;
}

/** Whether two entries are the same card with the same upgrade and duration change. No validation. */
export function sameInstance(a: DeckEntry, b: DeckEntry): boolean {
  return instanceKey(a) === instanceKey(b);
}

/**
 * The upgraded version of an entry (keeping its duration change, reduced to what is in effect on the
 * upgraded card: Prime at 0.2s (-0.3s) upgrades to Prime+ at 0.1s, stored as -0.2s). Throws a
 * ContentError if it is already upgraded (DESIGN.md 2.10: an instance can be upgraded once) or
 * malformed.
 */
export function upgradeInstance(entry: DeckEntry, content: Content = defaultContent): CardInstance {
  checked(entry, content);
  if (isUpgraded(entry)) throw new ContentError([`card "${instanceCardId(entry)}" is already upgraded`]);
  const card = content.cardById.get(instanceCardId(entry))!;
  return canonical(card.id, true, effectiveDelta(card, true, instanceDurationDeltaMs(entry), content)) as CardInstance;
}

/**
 * Add a permanent duration change of deltaMs (a multiple of rules.durationStepMs; negative =
 * shorter) to an entry. The change moves the card's effective duration by deltaMs from what is in
 * effect now, limited only by rules.minDurationMs (DESIGN.md 2.10): the stored change is reduced to
 * what is in effect before and after adding, so it never exceeds it. Returns the normalised entry (a plain id if the change
 * comes back to 0 on a card that is not upgraded). Throws a ContentError on a malformed entry or
 * delta.
 */
export function changeInstanceDuration(entry: DeckEntry, deltaMs: number, content: Content = defaultContent): DeckEntry {
  checked(entry, content);
  const step = content.rules.durationStepMs;
  if (!Number.isSafeInteger(deltaMs) || deltaMs % step !== 0) {
    throw new ContentError([`duration change: must be an integer multiple of ${step}, got ${String(deltaMs)}`]);
  }
  const upgraded = isUpgraded(entry);
  const card = content.cardById.get(instanceCardId(entry))!;
  const now = effectiveDelta(card, upgraded, instanceDurationDeltaMs(entry), content);
  return canonical(card.id, upgraded, effectiveDelta(card, upgraded, now + deltaMs, content));
}

/** The duration of a card, upgraded or not, before any duration change. */
function unchangedDurationMs(card: CardDef, upgraded: boolean): number {
  return upgraded ? (card.upgrade?.durationMs ?? card.durationMs) : card.durationMs;
}

/**
 * THE resolver: a deck entry's effective card. For an upgraded instance: the name with a plus sign
 * ("Quick Jab+") and the upgrade's cost, duration, spend limit, text, effect and conditional where
 * it changes them. Then the duration change, clamped to at least rules.minDurationMs (`durationDeltaMs`
 * and `entry` carry the change in effect, as normalizeInstance gives it). `id` stays the base id. A plain id and a trivial instance resolve to equal cards. Throws a ContentError on a
 * malformed entry or unknown card.
 */
export function resolveCard(entry: DeckEntry, content: Content = defaultContent): ResolvedCard {
  checked(entry, content);
  const base = content.cardById.get(instanceCardId(entry))!;
  const upgraded = isUpgraded(entry);
  const delta = effectiveDelta(base, upgraded, instanceDurationDeltaMs(entry), content);
  const { upgrade, ...rest } = base;
  const out: ResolvedCard = {
    ...rest,
    upgraded,
    durationDeltaMs: delta,
    entry: canonical(base.id, upgraded, delta),
  };
  if (upgraded) {
    if (!upgrade) throw new ContentError([`card "${base.id}" has no upgrade`]);
    out.name = `${base.name}+`;
    out.text = upgrade.text;
    if (upgrade.cost !== undefined) out.cost = upgrade.cost;
    if (upgrade.spendLimit !== undefined) out.spendLimit = upgrade.spendLimit;
    if (upgrade.effect !== undefined) out.effect = upgrade.effect;
    if (upgrade.conditional !== undefined) out.conditional = upgrade.conditional;
  }
  out.durationMs = unchangedDurationMs(base, upgraded) + delta;
  return out;
}

/**
 * Check a deck: at least one card, every entry well formed with a known card, and (when a character
 * is given) every card owned by that character or neutral. On success, the resolved cards in order.
 * Never throws.
 */
export function validateDeck(
  deck: readonly DeckEntry[],
  characterId?: CharacterId,
  content: Content = defaultContent,
): ValidationResult<ResolvedCard[]> {
  const errors: string[] = [];
  if (!Array.isArray(deck) || deck.length === 0) errors.push('deck: needs at least one card');
  const out: ResolvedCard[] = [];
  (Array.isArray(deck) ? deck : []).forEach((entry: unknown, i) => {
    const errs = instanceErrors(entry, `deck[${i}]`, content);
    if (errs.length) {
      errors.push(...errs);
      return;
    }
    const c = resolveCard(entry as DeckEntry, content);
    if (characterId !== undefined && c.owner !== 'neutral' && c.owner !== characterId) {
      errors.push(`deck[${i}]: "${c.id}" belongs to ${c.owner}, not ${characterId}`);
    }
    out.push(c);
  });
  if (characterId !== undefined && !content.characterById.has(characterId)) {
    errors.push(`unknown character id "${characterId}"`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: out };
}

/**
 * Problems with a combatant's extras (starting bonus and reload); empty when valid. Never throws.
 */
export function extrasErrors(extras: CombatantExtras, path: string, content: Content = defaultContent): string[] {
  const errors: string[] = [];
  if (extras.bonus !== undefined) errors.push(...bonusErrors(extras.bonus, `${path}.bonus`));
  const r = extras.reloadMs;
  if (r !== undefined && !(Number.isSafeInteger(r) && r >= content.rules.minReloadMs)) {
    errors.push(`${path}.reloadMs: must be an integer of at least ${content.rules.minReloadMs}`);
  }
  return errors;
}

/** A combatant's reload length: its own reloadMs, or rules.reloadMs. No validation. */
export function reloadMsOf(extras: CombatantExtras | undefined, content: Content = defaultContent): number {
  return extras?.reloadMs ?? content.rules.reloadMs;
}

/** Tell the (extras, content) call form from the (content) one. */
export function splitExtrasArgs(
  extrasOrContent: CombatantExtras | Content | undefined,
  content: Content | undefined,
): { extras: CombatantExtras; content: Content } {
  if (extrasOrContent !== undefined && 'cardById' in extrasOrContent) return { extras: {}, content: extrasOrContent };
  return { extras: extrasOrContent ?? {}, content: content ?? defaultContent };
}

/**
 * The length of one pass in ms: the deck's effective durations plus the reload (the combatant's
 * own reloadMs when given, else rules.reloadMs). Throws on an invalid entry or reload.
 *
 *   passLengthMs(deck)                      // rules reload
 *   passLengthMs(deck, { reloadMs: 2000 })  // a player whose reload was shortened
 *   passLengthMs(deck, content)             // the old form, still valid
 */
export function passLengthMs(deck: readonly DeckEntry[], content?: Content): number;
export function passLengthMs(deck: readonly DeckEntry[], extras: CombatantExtras, content?: Content): number;
export function passLengthMs(
  deck: readonly DeckEntry[],
  extrasOrContent?: CombatantExtras | Content,
  maybeContent?: Content,
): number {
  const { extras, content } = splitExtrasArgs(extrasOrContent, maybeContent);
  const errors = extrasErrors(extras, 'extras', content);
  if (errors.length) throw new ContentError(errors);
  let total = reloadMsOf(extras, content);
  for (const entry of deck) total += resolveCard(entry, content).durationMs;
  return total;
}
