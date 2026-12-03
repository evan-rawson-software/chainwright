// Card instances as the screens show them: names, numbers and marks all from resolveCard.
import { describe, expect, it } from 'vitest';
import { resolveCard } from '../../src/sim';
import { cardView, durationDeltaWords, formatDurationDelta, hasMarks, marksFor, nameWithMarks } from '../../src/ui/cardView';
import { removalStatus, shopItemStatus, shopRulesLine, upgradeStatus } from '../../src/ui/shopView';

describe('duration changes in words', () => {
  it('formats a signed change with a real minus sign, and words', () => {
    expect(formatDurationDelta(-300)).toBe('−0.3s');
    expect(formatDurationDelta(500)).toBe('+0.5s');
    expect(formatDurationDelta(0)).toBe('');
    expect(durationDeltaWords(-300)).toBe('0.3s faster');
    expect(durationDeltaWords(1200)).toBe('1.2s slower');
    expect(durationDeltaWords(0)).toBe('');
  });
});

describe('cardView', () => {
  it('a plain card has no marks and is exactly resolveCard', () => {
    const v = cardView('strike');
    const { marks, ...card } = v;
    expect(card).toEqual(resolveCard('strike'));
    expect(marks).toEqual({ upgraded: false, durationDeltaMs: 0, durationText: null, durationWords: null, label: '' });
    expect(hasMarks(v)).toBe(false);
    expect(nameWithMarks(v)).toBe(v.name);
  });

  it('an upgraded card has the upgraded name, text and numbers, and the upgraded mark', () => {
    const v = cardView({ cardId: 'strike', upgraded: true });
    const r = resolveCard({ cardId: 'strike', upgraded: true });
    expect(v.name).toBe(r.name);
    expect(v.name.endsWith('+')).toBe(true);
    expect(v.text).toBe(r.text);
    expect(v.marks.upgraded).toBe(true);
    expect(v.marks.durationText).toBeNull();
    expect(v.marks.label).toBe('Upgraded.');
    expect(hasMarks(v)).toBe(true);
  });

  it('a duration-changed card has its real duration and the change actually in effect', () => {
    const base = resolveCard('slam').durationMs;
    const v = cardView({ cardId: 'slam', durationDeltaMs: -300 });
    expect(v.durationMs).toBe(resolveCard({ cardId: 'slam', durationDeltaMs: -300 }).durationMs);
    expect(v.durationMs).toBe(base - 300);
    expect(v.marks.durationDeltaMs).toBe(-300);
    expect(v.marks.durationText).toBe('−0.3s');
    expect(v.marks.label).toBe('Duration changed: 0.3s faster.');
    expect(nameWithMarks(v)).toBe(`${v.name} (0.3s faster)`);
  });

  it('a change clamped at the minimum duration shows only what took effect', () => {
    const stored = -5000;
    const r = resolveCard({ cardId: 'quick-step', durationDeltaMs: stored });
    const printed = resolveCard('quick-step').durationMs;
    const v = cardView({ cardId: 'quick-step', durationDeltaMs: stored });
    expect(v.marks.durationDeltaMs).toBe(r.durationMs - printed);
    expect(v.marks.durationDeltaMs).toBeGreaterThan(stored);
  });

  it('an upgraded and changed card measures the change against the upgraded card', () => {
    const e = { cardId: 'miasma', upgraded: true, durationDeltaMs: -300 };
    const v = cardView(e);
    expect(v.durationMs).toBe(resolveCard(e).durationMs);
    expect(v.marks.durationDeltaMs).toBe(resolveCard(e).durationMs - resolveCard({ cardId: 'miasma', upgraded: true }).durationMs);
    expect(v.marks.upgraded).toBe(true);
    expect(v.marks.label).toMatch(/^Upgraded\. Duration changed: .* faster\.$/);
  });

  it('marksFor works from any printed duration', () => {
    expect(marksFor({ upgraded: false, durationMs: 1500 }, 1000).durationText).toBe('+0.5s');
  });
});

describe('shop words', () => {
  it('a card that can be bought, one already bought, and one too dear (the reason is the run’s)', () => {
    expect(shopItemStatus({ price: 70, bought: false, canBuy: true, reason: null })).toEqual({ button: 'Buy for 70 gold', tag: null, tone: 'off', reason: null });
    expect(shopItemStatus({ price: 70, bought: true, canBuy: false, reason: 'Already bought' })).toMatchObject({ button: 'Bought', tag: 'Bought', tone: 'done', reason: null });
    expect(shopItemStatus({ price: 70, bought: false, canBuy: false, reason: 'Needs 70 gold (you have 45)' })).toMatchObject({
      button: 'Not enough gold',
      tone: 'off',
      reason: 'Needs 70 gold (you have 45)',
    });
  });
  it('card removal', () => {
    expect(removalStatus({ price: 60, bought: false, canBuy: true, reason: null })).toEqual({ tag: null, tone: 'off', reason: null });
    expect(removalStatus({ price: 60, bought: true, canBuy: false, reason: 'Already bought on this visit' })).toEqual({
      tag: 'Bought this visit',
      tone: 'done',
      reason: 'Already bought on this visit',
    });
    expect(removalStatus({ price: 80, bought: false, canBuy: false, reason: 'Needs 80 gold (you have 10)' }).reason).toBe('Needs 80 gold (you have 10)');
  });
  it('a card upgrade (Part B)', () => {
    expect(upgradeStatus({ price: 80, bought: false, canBuy: true, reason: null })).toEqual({ tag: null, tone: 'off', reason: null });
    expect(upgradeStatus({ price: 80, bought: true, canBuy: false, reason: 'Already bought on this visit' })).toEqual({
      tag: 'Bought this visit',
      tone: 'done',
      reason: 'Already bought on this visit',
    });
    const all = { price: 80, bought: false, canBuy: false, reason: 'Every card in your deck is already upgraded' };
    expect(upgradeStatus(all)).toEqual({ tag: 'Unavailable', tone: 'off', reason: 'Every card in your deck is already upgraded' });
    expect(shopRulesLine({ upgrade: all })).toContain('One card upgrade can be bought per visit, for 80 gold.');
  });
});
