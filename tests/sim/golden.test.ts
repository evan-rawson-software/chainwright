// Pins the complete result of one fixed battle. If this changes, the rules or the card data
// changed: review the diff in __golden__/battle.json before updating it (vitest -u).
import { describe, expect, it } from 'vitest';
import { fight } from './helpers';

describe('golden battle', () => {
  it('pins the full event log and schedule of a fixed battle', async () => {
    const r = fight(
      ['lunge', 'quick-jab', 'flourish', 'prime', 'crescendo', 'echo', 'parry'],
      ['toxic-dart', 'fester', 'smoke-veil', 'spiked-plate', 'catalyst', 'leech-vial'],
      { seed: 12345, aHealth: 60, bHealth: 70, bMax: 70 },
    );
    expect(r.events.length).toBeGreaterThan(50);
    await expect(JSON.stringify(r, null, 1)).toMatchFileSnapshot('./__golden__/battle.json');
  });
});
