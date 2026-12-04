// Pure formatting helpers for the UI. No DOM.

import type { CardDef, CardType, Condition, Cost, Rarity } from '../sim';

const UNITS_PER_ENERGY = 1000;

/**
 * Energy units (1000 = 1 energy) as one decimal, rounded DOWN so the screen never shows more than
 * the side has (1.95 energy shows "1.9", not "2.0", next to a card that costs 2).
 */
export function formatEnergy(units: number): string {
  const tenths = Math.floor(Math.max(0, units) / (UNITS_PER_ENERGY / 10));
  return (tenths / 10).toFixed(1);
}

/** Whole energy amounts without a decimal ("3"), otherwise one decimal ("0.5"). */
export function energyAmount(units: number): string {
  return units % 1000 === 0 ? String(units / 1000) : formatEnergy(units);
}

/** Milliseconds as seconds with one decimal, rounded down: 4150 -> "4.1s". */
export function formatSeconds(ms: number): string {
  const tenths = Math.floor(Math.max(0, ms) / 100);
  return `${(tenths / 10).toFixed(1)}s`;
}

/** Fight clock: 4150 -> "0:04.1", 75300 -> "1:15.3". */
export function formatClock(ms: number): string {
  const tenths = Math.floor(Math.max(0, ms) / 100);
  const minutes = Math.floor(tenths / 600);
  const secTenths = tenths - minutes * 600;
  const sec = Math.floor(secTenths / 10);
  const frac = secTenths % 10;
  return `${minutes}:${String(sec).padStart(2, '0')}.${frac}`;
}

/** Card cost for the cost badge. */
export function formatCost(cost: Cost): string {
  return cost === 'all' ? 'All' : String(cost);
}

/** Cost in words, for screen readers and sentences. */
export function costWords(cost: Cost): string {
  if (cost === 'all') return 'costs all your energy';
  return `costs ${cost} energy`;
}

export function typeLabel(type: CardType): string {
  return type === 'attack' ? 'Attack' : type === 'guard' ? 'Guard' : 'Skill';
}

export function rarityLabel(rarity: Rarity): string {
  return rarity.charAt(0).toUpperCase() + rarity.slice(1);
}

/** "Attack · Common · 1.0s" style line (shown upper-cased by CSS). */
export function cardMetaLine(card: CardDef): string {
  return `${typeLabel(card.type)} · ${rarityLabel(card.rarity)} · ${formatSeconds(card.durationMs)}`;
}

/** Minimum energy (units) a card needs to avoid fizzling. */
export function costUnits(cost: Cost): number {
  return (cost === 'all' ? 1 : cost) * UNITS_PER_ENERGY;
}

/** Short name of a card's conditional keyword, used in log lines and markers. */
export function conditionName(c: Condition): string {
  switch (c.kind) {
    case 'link':
      return 'Link';
    case 'opener':
      return 'Opener';
    case 'closer':
      return 'Closer';
    case 'hasBlock':
      return 'Block bonus';
    case 'enemyPoisoned':
      return 'Poison bonus';
    case 'energyAtLeast':
      return `${c.amount}+ energy bonus`;
    case 'bloodied':
      return 'Bloodied';
  }
}

/** Tile marker when a conditional line will NOT trigger ("Link off" and equivalents). */
export function conditionOffLabel(c: Condition): string {
  switch (c.kind) {
    case 'link':
      return 'Link off';
    case 'opener':
      return 'Opener off';
    case 'closer':
      return 'Closer off';
    case 'hasBlock':
      return 'No Block';
    case 'enemyPoisoned':
      return 'No Poison';
    case 'energyAtLeast':
      return `Under ${c.amount} energy`;
    case 'bloodied':
      return 'Not Bloodied';
  }
}

/** Tile marker when a conditional line WILL trigger. */
export function conditionOnLabel(c: Condition): string {
  switch (c.kind) {
    case 'link':
      return 'Link on';
    case 'opener':
      return 'Opener on';
    case 'closer':
      return 'Closer on';
    case 'hasBlock':
      return 'Has Block';
    case 'enemyPoisoned':
      return 'Poisoned';
    case 'energyAtLeast':
      return `${c.amount}+ energy`;
    case 'bloodied':
      return 'Bloodied';
  }
}

export interface TextPart {
  text: string;
  /** A keyword at the start of the part to show in bold (Link, Opener, Closer, Bloodied). */
  keyword?: string;
}

const CONDITIONAL_START = /\s(?=(?:Link \(|Opener:|Closer:|Bloodied:|If ))/;
const KEYWORD = /^(Link|Opener|Closer|Bloodied)\b/;

/**
 * Split a card's text into its base line and its conditional line (if any), marking the keyword so
 * it can be bolded, as in the mockups. Joining the parts with a space gives back the original text.
 */
export function splitCardText(text: string): TextPart[][] {
  const m = CONDITIONAL_START.exec(text);
  const lines = m ? [text.slice(0, m.index), text.slice(m.index + 1)] : [text];
  return lines.map((line) => {
    const k = KEYWORD.exec(line);
    if (!k) return [{ text: line }];
    return [{ text: k[1]!, keyword: k[1]! }, { text: line.slice(k[1]!.length) }];
  });
}
