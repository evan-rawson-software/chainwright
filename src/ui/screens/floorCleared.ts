// Between floors (placeholder screen, DESIGN.md 8 "Between floors"): the floor cleared, health
// restored, and the next floor's boss.

import { nextFloorInfo } from '../../run';
import type { App } from '../app';
import { h } from '../dom';
import { runBar } from '../runBar';
import { healthLine } from '../runView';

export function renderFloorCleared(root: HTMLElement, app: App): void {
  const run = app.run!;
  const next = nextFloorInfo(run, app.content)!;
  root.append(
    app.header(`Floor ${run.floor} cleared`),
    runBar(app),
    h(
      'section',
      { class: 'panel' },
      h('h2', { class: 'section-title', text: `Floor ${run.floor} cleared`, attrs: { 'data-autofocus': '', tabindex: '-1' } }),
      h('p', { class: 'lede', text: `Your health is restored to ${healthLine(run.health, run.maxHealth)}. Floor ${next.floor}'s boss is ${next.boss.name}.` }),
      h('button', {
        class: 'btn btn--primary btn--big',
        text: `Go to floor ${next.floor}`,
        attrs: { type: 'button' },
        on: { click: () => app.act({ type: 'nextFloor' }) && app.go() },
      }),
    ),
  );
}
