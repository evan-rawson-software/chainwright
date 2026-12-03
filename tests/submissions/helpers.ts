// Payloads and snapshots for the submission tests, made from the generated pool (always legal).
import { encodeRunLink, generatedRivals, rivalKey, type RivalSnapshot } from '../../src/run';
import type { CharacterId } from '../../src/sim';

/** One generated snapshot per floor and row for a character, in floor and row order. */
export function oneRun(character: CharacterId = 'kessa', floors = 3): RivalSnapshot[] {
  const out: RivalSnapshot[] = [];
  for (let floor = 1; floor <= floors; floor++) {
    for (let row = 4; row <= 8; row++) {
      const s = generatedRivals.find((x) => x.characterId === character && x.floor === floor && x.row === row);
      if (s) out.push(s);
    }
  }
  return out;
}

/** A legal snapshot unlike any in the generated pool: the deck rotated by k (same cards, another order). */
export function fresh(s: RivalSnapshot, k = 1, name = s.name): RivalSnapshot {
  const taken = new Set(generatedRivals.map(rivalKey));
  for (let shift = k; shift < k + s.deck.length + 1; shift++) {
    const d = shift % Math.max(1, s.deck.length);
    const r = { ...s, deck: [...s.deck.slice(d), ...s.deck.slice(0, d)], name };
    if (!taken.has(rivalKey(r))) return r;
  }
  throw new Error('fresh: this deck cannot be reordered into a new one');
}

/** A run code for snapshots under a name. */
export function payloadOf(snaps: readonly RivalSnapshot[], name = 'Tamsin'): string {
  return encodeRunLink(snaps, name);
}

/** The issue body GitHub makes from the form with this run code. */
export function formBody(payload: string): string {
  return `### Run code\n\n\`\`\`text\n${payload}\n\`\`\`\n`;
}
