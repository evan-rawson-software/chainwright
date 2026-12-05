// Title: continue the saved run, or start a new one (asking first when that would replace it).

import type { App } from '../app';
import { characterArt, titleArt } from '../art';
import { h } from '../dom';
import { runBrief } from '../runView';
import { rivalsPanel } from './rivalsPanel';

export function renderTitle(root: HTMLElement, app: App): void {
  const run = app.run!;
  root.classList.add('screen--title');
  const brief = runBrief(run, app.content);

  const newRun = async (): Promise<void> => {
    if (!brief.over) {
      const ok = await app.confirm({
        title: 'Start a new run?',
        text: `Your saved run (${brief.character}, ${brief.where.charAt(0).toLowerCase()}${brief.where.slice(1)}, health ${brief.health.replace(/ /g, '\u00a0')}) will be lost once you choose a character.`,
        confirm: 'Start a new run',
        cancel: 'Keep my run',
        danger: true,
      });
      if (!ok) return;
    }
    app.showSelect();
  };

  root.append(
    h(
      'section',
      { class: 'title' },
      h('div', { class: 'title__hero' }, titleArt('title__backdrop'), h('h1', { class: 'title__brand', text: 'CHAINWRIGHT' }), h('p', { class: 'title__tag', text: 'Draft a deck, set its order, and watch it fight.' })),
      h(
        'div',
        { class: 'panel title__save' },
        h('h2', { class: 'eyebrow', text: brief.over ? 'Your last run' : 'Saved run' }),
        h('div', { class: 'title__whorow' }, characterArt(run.characterId, 'title__portrait'), h('p', { class: 'title__who', text: brief.character })),
        h(
          'dl',
          { class: 'summary title__facts' },
          h('dt', { text: brief.over ? 'Reached' : 'Where' }),
          h('dd', { text: brief.where }),
          h('dt', { text: 'Health' }),
          h('dd', { text: brief.health }),
          h('dt', { text: brief.over ? 'Result' : 'Now' }),
          h('dd', { text: brief.doing }),
        ),
        h(
          'div',
          { class: 'title__actions' },
          h('button', {
            class: 'btn btn--primary btn--big',
            text: brief.over ? 'See the summary' : 'Continue',
            attrs: { type: 'button', 'data-autofocus': '' },
            on: { click: () => app.go() },
          }),
          h('button', {
            class: 'btn btn--big',
            text: 'New run',
            attrs: { type: 'button' },
            on: { click: () => void newRun() },
          }),
          // DESIGN.md 9.3: How to play (with Training) from the title screen.
          h('button', {
            class: 'btn btn--big btn--ghost',
            text: 'How to play',
            attrs: { type: 'button' },
            on: { click: () => app.showHowToPlay() },
          }),
        ),
      ),
      rivalsPanel(app, 'panel title__rivals'),
    ),
  );
}
