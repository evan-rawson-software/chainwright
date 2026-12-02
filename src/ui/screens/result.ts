// Result: who won, how long it took, final health, the enemy's plan, and what to do next.

import { getCard, getCharacter, type BattleResult, type EnemyDef } from '../../sim';
import type { App } from '../app';
import { h } from '../dom';
import { formatClock } from '../format';

export function renderResult(root: HTMLElement, app: App, result: BattleResult, enemy: EnemyDef): void {
  const run = app.run!;
  root.classList.add('screen--result');
  const character = getCharacter(run.characterId);
  const last = (side: 'a' | 'b'): number => {
    for (let i = result.events.length - 1; i >= 0; i--) {
      const e = result.events[i]!;
      if (e.side === side) return e.after.health;
    }
    return result.initial[side].health;
  };
  const hpA = Math.max(0, last('a'));
  const hpB = Math.max(0, last('b'));
  const won = result.winner === 'a';
  const verdict = won ? 'Victory' : result.winner === 'draw' ? 'Draw' : 'Defeat';
  const line = won
    ? `You beat ${enemy.name}.`
    : result.winner === 'draw'
      ? 'Neither side came out ahead. A draw counts as a loss.'
      : `${enemy.name} beat you.`;
  const how =
    result.endReason === 'safetyStop'
      ? `Time ran out at ${formatClock(result.endMs)}; the side with more health wins.`
      : `The fight lasted ${formatClock(result.endMs)}.`;

  const stat = (k: string, v: string): HTMLElement[] => [h('dt', { text: k }), h('dd', { text: v })];

  root.append(
    app.header('Result'),
    h(
      'section',
      { class: `panel result result--${won ? 'win' : 'loss'}` },
      h('p', { class: 'result__verdict', text: verdict, attrs: { 'data-autofocus': '', tabindex: '-1' } }),
      h('p', { class: 'result__line', text: `${line} ${how}` }),
      h(
        'dl',
        { class: 'summary result__stats' },
        ...stat('Fight length', formatClock(result.endMs)),
        ...stat(`Your health (${character.name})`, `${hpA} / ${result.input.a.maxHealth}`),
        ...stat(`${enemy.name}'s health`, `${hpB} / ${result.input.b.maxHealth}`),
      ),
      h(
        'div',
        { class: 'result__enemy' },
        h('h2', { class: 'eyebrow', text: 'Your opponent' }),
        h('p', { class: 'result__enemyname', text: enemy.name }),
        h('p', { text: enemy.plan }),
        h('p', { class: 'muted small', text: `Their deck: ${enemy.deck.map((id) => getCard(id).name).join(', ')}.` }),
      ),
      h(
        'div',
        { class: 'result__actions' },
        h('button', {
          class: 'btn btn--primary',
          text: `New draft as ${character.name}`,
          attrs: { type: 'button' },
          on: { click: () => app.startRun(run.characterId) },
        }),
        h('button', {
          class: 'btn',
          text: 'Watch the fight again',
          attrs: { type: 'button' },
          on: { click: () => app.showCombat() },
        }),
        h('button', {
          class: 'btn',
          text: 'Choose another character',
          attrs: { type: 'button' },
          on: { click: () => app.showSelect() },
        }),
      ),
    ),
  );
}
