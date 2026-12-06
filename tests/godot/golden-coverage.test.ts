// The goldens' self-check (scripts/godot/golden-coverage.ts): make-golden.ts fails when the content
// has a card, upgrade, enemy, event choice, op, value reference or condition kind no golden reaches.
import { describe, expect, it } from 'vitest';
import { Coverage } from '../../scripts/godot/golden-coverage';
import { defaultContent as content, simulateBattle, enemyCombatant, getEnemy } from '../../src/sim';

describe('the goldens self-check', () => {
  it('names everything that nothing exercised', () => {
    const missing = new Coverage(content).missing().join('\n');
    for (const what of ['cards never played', 'cards never played upgraded', 'enemies never fought', 'event choices never taken', 'effect ops never executed', 'value references never used', 'conditions never met', 'conditions never failed']) {
      expect(missing).toContain(what);
    }
  });

  it('counts the cards a battle played, upgraded or not, and the enemies and choices it is told of', () => {
    const cov = new Coverage(content);
    const card = content.cards[0]!;
    const enemy = content.enemies[0]!;
    const deck = [card.id, { cardId: card.id, upgraded: true as const }];
    const result = simulateBattle({ a: { deck, health: 400, maxHealth: 400, bonus: { energy: content.rules.statCap } }, b: enemyCombatant(getEnemy(enemy.id, content)), seed: 1 }, content);
    cov.walk({ v: { result } });
    cov.enemy(enemy.id);
    cov.choice('some-event', 0);
    expect(cov.battles).toBe(1);
    expect(cov.played.has(card.id)).toBe(true);
    expect(cov.playedUpgraded.has(card.id)).toBe(true);
    const missing = cov.missing().join('\n');
    expect(missing).not.toMatch(new RegExp(`never played[^\\n]*\\b${card.id}\\b`));
    expect(missing).not.toMatch(new RegExp(`enemies never fought[^\\n]*\\b${enemy.id}\\b`));
  });
});
