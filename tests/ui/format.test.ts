// Pure UI formatting helpers.
import { describe, expect, it } from 'vitest';
import { defaultContent, resolveCard } from '../../src/sim';
import {
  conditionOffLabel,
  energyAmount,
  formatClock,
  formatCost,
  formatEnergy,
  formatSeconds,
  splitCardText,
} from '../../src/ui/format';
import { parseSeedParam, randomSeed } from '../../src/ui/seed';

describe('formatEnergy', () => {
  it('shows one decimal and rounds down, never showing more than the side has', () => {
    expect(formatEnergy(0)).toBe('0.0');
    expect(formatEnergy(2000)).toBe('2.0');
    expect(formatEnergy(1950)).toBe('1.9');
    expect(formatEnergy(1999)).toBe('1.9');
    expect(formatEnergy(5100)).toBe('5.1');
    expect(formatEnergy(20349)).toBe('20.3');
  });
  it('clamps negatives to zero', () => {
    expect(formatEnergy(-5)).toBe('0.0');
  });
  it('energyAmount drops the decimal for whole energy', () => {
    expect(energyAmount(3000)).toBe('3');
    expect(energyAmount(500)).toBe('0.5');
  });
});

describe('time formatting', () => {
  it('formats seconds rounding down to a tenth', () => {
    expect(formatSeconds(0)).toBe('0.0s');
    expect(formatSeconds(300)).toBe('0.3s');
    expect(formatSeconds(4150)).toBe('4.1s');
    expect(formatSeconds(12999)).toBe('12.9s');
  });
  it('formats the fight clock', () => {
    expect(formatClock(0)).toBe('0:00.0');
    expect(formatClock(4150)).toBe('0:04.1');
    expect(formatClock(59999)).toBe('0:59.9');
    expect(formatClock(75300)).toBe('1:15.3');
    expect(formatClock(120000)).toBe('2:00.0');
  });
  it('formats cost', () => {
    expect(formatCost(0)).toBe('0');
    expect(formatCost(3)).toBe('3');
    expect(formatCost('all')).toBe('All');
  });
});

// Every card of the 108-card pool, plain and upgraded (Part B).
const ALL_TEXTS = defaultContent.cards.flatMap((c) => [c, resolveCard({ cardId: c.id, upgraded: true })]);

describe('splitCardText', () => {
  it('covers the whole pool, plain and upgraded', () => {
    expect(ALL_TEXTS).toHaveLength(360);
  });
  it('round-trips every card text', () => {
    for (const c of ALL_TEXTS) {
      const lines = splitCardText(c.text);
      expect(lines.map((parts) => parts.map((p) => p.text).join('')).join(' ')).toBe(c.text);
    }
  });
  it('puts the conditional line of every conditional card on its own line', () => {
    for (const c of ALL_TEXTS) {
      expect(splitCardText(c.text).length).toBe(c.conditional ? 2 : 1);
    }
  });
  it('marks Link, Opener and Closer keywords', () => {
    expect(splitCardText('Deal 3 damage. Link (after Guard): deal 9 instead.')).toEqual([
      [{ text: 'Deal 3 damage.' }],
      [{ text: 'Link', keyword: 'Link' }, { text: ' (after Guard): deal 9 instead.' }],
    ]);
    expect(splitCardText('Deal 6 damage. Bloodied: deal 9 instead.')).toEqual([
      [{ text: 'Deal 6 damage.' }],
      [{ text: 'Bloodied', keyword: 'Bloodied' }, { text: ': deal 9 instead.' }],
    ]);
    expect(splitCardText('Deal 8 damage. If you have Block: deal 12 instead.')[1]).toEqual([
      { text: 'If you have Block: deal 12 instead.' },
    ]);
  });
});

describe('condition labels', () => {
  it('names the off marker for every condition kind', () => {
    expect(conditionOffLabel({ kind: 'link', after: 'attack' })).toBe('Link off');
    expect(conditionOffLabel({ kind: 'opener' })).toBe('Opener off');
    expect(conditionOffLabel({ kind: 'closer' })).toBe('Closer off');
    expect(conditionOffLabel({ kind: 'hasBlock' })).toBe('No Block');
    expect(conditionOffLabel({ kind: 'enemyPoisoned' })).toBe('No Poison');
    expect(conditionOffLabel({ kind: 'energyAtLeast', amount: 4 })).toBe('Under 4 energy');
  });
});

describe('seed', () => {
  it('parses a valid seed parameter', () => {
    expect(parseSeedParam('?seed=12345')).toBe(12345);
    expect(parseSeedParam('?x=1&seed=0')).toBe(0);
    expect(parseSeedParam('?seed=4294967295')).toBe(4294967295);
  });
  it('rejects missing or invalid seeds', () => {
    expect(parseSeedParam('')).toBeNull();
    expect(parseSeedParam('?seed=')).toBeNull();
    expect(parseSeedParam('?seed=-1')).toBeNull();
    expect(parseSeedParam('?seed=1.5')).toBeNull();
    expect(parseSeedParam('?seed=abc')).toBeNull();
    expect(parseSeedParam('?seed=4294967296')).toBeNull();
  });
  it('random seeds are unsigned 32-bit integers', () => {
    for (let i = 0; i < 20; i++) {
      const s = randomSeed();
      expect(Number.isInteger(s) && s >= 0 && s <= 0xffffffff).toBe(true);
    }
  });
});
