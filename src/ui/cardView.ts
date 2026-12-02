// Pure: a deck entry as the screens show it. Every number comes from the simulation's resolveCard;
// this only adds the words for the marks an upgraded or duration-changed card carries.

import { defaultContent, resolveCard, type CardDef, type Content, type DeckEntry, type ResolvedCard } from '../sim';
import { formatSeconds } from './format';

/** The two marks a card instance can carry, ready to render. */
export interface CardMarks {
  upgraded: boolean;
  /** The change to the card's printed duration actually in effect (ms; 0 when none). */
  durationDeltaMs: number;
  /** "−0.3s" / "+0.5s", or null when the duration is the printed one. */
  durationText: string | null;
  /** "0.3s faster" / "0.5s slower", or null. */
  durationWords: string | null;
  /** For accessible names: "Upgraded. Duration changed: 0.3s faster." or "". */
  label: string;
}

/** A resolved card with its marks (what fullCard, tile and cardDetail render). */
export type CardView = ResolvedCard & { marks: CardMarks };

/** A card a renderer accepts: a base CardDef (no marks) or a CardView. */
export type ShownCard = CardDef & { marks?: CardMarks };

const MINUS = '−';

/** A duration change as a signed amount: -300 -> "−0.3s", 500 -> "+0.5s", 0 -> "". */
export function formatDurationDelta(ms: number): string {
  if (ms === 0) return '';
  return `${ms < 0 ? MINUS : '+'}${formatSeconds(Math.abs(ms))}`;
}

/** A duration change in words: -300 -> "0.3s faster", 500 -> "0.5s slower", 0 -> "". */
export function durationDeltaWords(ms: number): string {
  if (ms === 0) return '';
  return `${formatSeconds(Math.abs(ms))} ${ms < 0 ? 'faster' : 'slower'}`;
}

/** The marks for a resolved card: `printedMs` is its duration without the instance's change. */
export function marksFor(card: Pick<ResolvedCard, 'upgraded' | 'durationMs'>, printedMs: number): CardMarks {
  const delta = card.durationMs - printedMs;
  const parts: string[] = [];
  if (card.upgraded) parts.push('Upgraded.');
  if (delta !== 0) parts.push(`Duration changed: ${durationDeltaWords(delta)}.`);
  return {
    upgraded: card.upgraded,
    durationDeltaMs: delta,
    durationText: delta === 0 ? null : formatDurationDelta(delta),
    durationWords: delta === 0 ? null : durationDeltaWords(delta),
    label: parts.join(' '),
  };
}

/**
 * The card a deck entry is, as resolveCard gives it, with its marks. The duration change shown is
 * the one in effect (resolveCard clamps at the minimum duration), measured against the same card
 * with no duration change.
 */
export function cardView(entry: DeckEntry, content: Content = defaultContent): CardView {
  const card = resolveCard(entry, content);
  const printed = card.durationDeltaMs === 0 ? card : resolveCard(card.upgraded ? { cardId: card.id, upgraded: true } : card.id, content);
  return { ...card, marks: marksFor(card, printed.durationMs) };
}

/** Whether a shown card has any mark. */
export function hasMarks(card: ShownCard): boolean {
  return !!card.marks && (card.marks.upgraded || card.marks.durationDeltaMs !== 0);
}

/** "Strike+ (upgraded, 0.3s faster)" style name for sentences and lists. */
export function nameWithMarks(card: ShownCard): string {
  const m = card.marks;
  if (!m || !m.durationWords) return card.name;
  return `${card.name} (${m.durationWords})`;
}
