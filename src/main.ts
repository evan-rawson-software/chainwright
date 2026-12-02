// Placeholder entry point. The UI screens replace this file.
import { defaultContent, simulateBattle } from './sim';

const app = document.querySelector<HTMLDivElement>('#app');
if (app) {
  const enemy = defaultContent.enemies[0]!;
  const result = simulateBattle({
    seed: 1,
    a: { deck: ['strike', 'guard', 'strike', 'focus'], health: 60, maxHealth: 60 },
    b: { deck: enemy.deck, health: enemy.health, maxHealth: enemy.health },
  });
  app.textContent =
    `Chainwright: ${defaultContent.cards.length} cards loaded. ` +
    `Sample battle vs ${enemy.name}: winner ${result.winner} at ${(result.endMs / 1000).toFixed(1)}s.`;
}
