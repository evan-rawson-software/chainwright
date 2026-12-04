// Placeholders in tutorial text (DESIGN.md 9.1: "Numbers in lesson and tip text that come from the
// rules file ... are written as placeholders and filled from the rules"). A placeholder is a name in
// braces: {reload}, {startingEnergy}, or a card's own number: {cost:strike}, {duration:jab}.
// Filling uses the given content, so retuning content/rules.json or content/cards.json changes the
// text with it. Pure: no DOM, no storage, integers only.

import type { Content } from '../sim';

/** A placeholder's filled text, and the rules number it shows (null: not a rules number). */
export interface Placeholder {
  text: string;
  /** The number the text shows, for the bare-number check (rulesNumbers). */
  value: number;
  /** What it is, for the README and error messages. */
  about: string;
}

/** `n / div` written with as few decimals as it needs ("3", "2.5", "0.25"). Integer arithmetic only. */
export function decimal(n: number, div: number): string {
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  const whole = Math.floor(a / div);
  let rest = a % div;
  if (rest === 0) return `${sign}${whole}`;
  let digits = '';
  // div is a power of ten in every use (1000); stop after three digits either way.
  for (let i = 0; i < 3 && rest !== 0; i++) {
    rest *= 10;
    digits += String(Math.floor(rest / div));
    rest %= div;
  }
  return `${sign}${whole}.${digits}`;
}

/** "1 second", "3 seconds", "2.5 seconds". */
export function secondsWords(ms: number): string {
  const s = decimal(ms, 1000);
  return `${s} second${s === '1' ? '' : 's'}`;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * Every rules placeholder, filled from `content`. Each one's `value` is the number it shows, so a
 * test can find that number written out by hand where the placeholder belongs.
 */
export function rulesPlaceholders(content: Content): Record<string, Placeholder> {
  const r = content.rules;
  const unit = r.energyUnitsPerEnergy;
  const healths = [...new Set(content.characters.map((c) => c.startingHealth))];
  const table: Record<string, Placeholder> = {
    reload: { text: secondsWords(r.reloadMs), value: r.reloadMs / 1000, about: 'the reload, with its unit (rules.reloadMs)' },
    startingEnergy: { text: decimal(r.startingEnergy, unit), value: r.startingEnergy / unit, about: 'energy at the start of a fight (rules.startingEnergy)' },
    energyPerSecond: {
      text: decimal(r.energyRegenPerMs * 1000, unit),
      value: (r.energyRegenPerMs * 1000) / unit,
      about: 'energy gained each second (rules.energyRegenPerMs)',
    },
    pulseInterval: {
      text: r.pulseMs === 1000 ? 'second' : secondsWords(r.pulseMs),
      value: r.pulseMs / 1000,
      about: 'how often a pulse happens: "second", else "N seconds" (rules.pulseMs)',
    },
    blockDecay: { text: String(r.blockDecay), value: r.blockDecay, about: 'Block lost at each pulse (rules.blockDecay)' },
    poisonDecay: { text: String(r.poisonDecay), value: r.poisonDecay, about: 'Poison lost at each pulse (rules.poisonDecay)' },
    overtimeStart: { text: secondsWords(r.overtimeStartMs), value: r.overtimeStartMs / 1000, about: 'when Overtime starts, with its unit (rules.overtimeStartMs)' },
    safetyStop: { text: secondsWords(r.safetyStopMs), value: r.safetyStopMs / 1000, about: 'the safety stop, with its unit (rules.safetyStopMs)' },
    openingPicks: { text: plural(r.draft.openingPicks, 'card', 'cards'), value: r.draft.openingPicks, about: 'the opening draft, as "6 cards" (rules.draft.openingPicks)' },
    offerSize: { text: String(r.draft.offerSize), value: r.draft.offerSize, about: 'cards in an offer (rules.draft.offerSize)' },
    floors: { text: plural(r.run.floors, 'floor', 'floors'), value: r.run.floors, about: 'floors in a run, as "3 floors" (rules.run.floors)' },
    restHealPercent: { text: String(r.run.restHealPercent), value: r.run.restHealPercent, about: 'the rest site heal, percent of maximum health (rules.run.restHealPercent)' },
  };
  // Every character starts with the same health today; the placeholder only exists while that holds.
  if (healths.length === 1) {
    table.startingHealth = { text: String(healths[0]), value: healths[0]!, about: "a character's starting health (characters.json)" };
  }
  return table;
}

/** Card placeholders: {cost:id} ("2", or "all") and {duration:id} ("1 second", "0.8 seconds"). */
const CARD_KEYS = ['cost', 'duration'] as const;

const PLACEHOLDER_RE = /\{([^{}]*)\}/g;

/** The placeholder names in a text, in order ("reload", "cost:strike", …). */
export function placeholderNames(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1]!);
}

/** The filled text of one placeholder name, or null when the name is unknown. */
export function placeholderText(name: string, content: Content, table = rulesPlaceholders(content)): string | null {
  const rule = table[name];
  if (rule) return rule.text;
  const m = /^([a-z]+):([a-z0-9-]+)$/.exec(name);
  if (!m || !(CARD_KEYS as readonly string[]).includes(m[1]!)) return null;
  const card = content.cardById.get(m[2]!);
  if (!card) return null;
  if (m[1] === 'cost') return String(card.cost);
  return secondsWords(card.durationMs);
}

/** Problems with a text's placeholders: unknown names and stray braces. Empty when it can be filled. */
export function placeholderProblems(text: string, content: Content): string[] {
  const out: string[] = [];
  const table = rulesPlaceholders(content);
  for (const name of placeholderNames(text)) {
    if (placeholderText(name, content, table) === null) out.push(`unknown placeholder {${name}}`);
  }
  if (/[{}]/.test(text.replace(PLACEHOLDER_RE, ''))) out.push('a brace that is not part of a placeholder');
  return out;
}

export class TutorialTextError extends Error {}

/** The text with every placeholder filled from `content`. Throws on an unknown placeholder. */
export function fillText(text: string, content: Content): string {
  const table = rulesPlaceholders(content);
  return text.replace(PLACEHOLDER_RE, (_, name: string) => {
    const filled = placeholderText(name, content, table);
    if (filled === null) throw new TutorialTextError(`unknown placeholder {${name}} in "${text}"`);
    return filled;
  });
}

/**
 * Numbers written out by hand that equal a rules number which has a placeholder: in "Reload for 3
 * seconds", the 3 should be {reload}. Every number in the text outside a placeholder is compared, by
 * value, with every rules placeholder's value, so the check never depends on wording. The price is
 * that small numbers such as one or two are written as words wherever they are not rules numbers.
 */
export function bareRulesNumbers(text: string, content: Content): string[] {
  const values = new Map<number, string[]>();
  for (const [name, p] of Object.entries(rulesPlaceholders(content))) values.set(p.value, [...(values.get(p.value) ?? []), name]);
  const out: string[] = [];
  for (const m of text.replace(PLACEHOLDER_RE, ' ').matchAll(/\d+(?:\.\d+)?/g)) {
    const names = values.get(Number(m[0]));
    if (names) out.push(`"${m[0]}" is a rules number: write {${names.join('} or {')}}`);
  }
  return out;
}
