// How to play (DESIGN.md 9.3): Training's lessons (which are finished, each startable again), the
// rules in brief (data, with rules numbers filled from the rules file), and the tips switch. It
// opens without changing the run, and Back returns to exactly where the player was.

import { fillText } from '../../tutorial';
import type { App } from '../app';
import { h } from '../dom';

export function renderHowToPlay(root: HTMLElement, app: App): void {
  root.classList.add('screen--help');
  const fill = (t: string): string => fillText(t, app.content);
  const progress = app.learn.training();
  const lessons = app.tutorial.lessons;
  const back = h('button', { class: 'btn btn--primary', text: 'Back', attrs: { type: 'button' }, on: { click: () => app.leaveLearning() } });

  const training = h(
    'section',
    { class: 'panel help__training', attrs: { 'aria-labelledby': 'help-training' } },
    h('h2', { class: 'section-title', text: 'Training', attrs: { id: 'help-training' } }),
    h('p', { class: 'muted', text: `${lessons.length} short lessons on the real fight and deck screens. They never touch a run.` }),
    h(
      'ol',
      { class: 'help__lessons' },
      ...lessons.map((l, i) => {
        const done = progress.finished.includes(l.id);
        const title = fill(l.title);
        return h(
          'li',
          { class: 'help__lesson' },
          h('span', { class: 'help__lessonname' }, h('span', { class: 'help__num', text: `${i + 1}.` }), ' ', title),
          h('span', { class: `tag ${done ? 'tag--done' : 'tag--todo'}`, text: done ? 'Finished' : 'Not finished' }),
          h('button', {
            class: 'btn btn--small',
            text: done ? 'Play again' : 'Start',
            attrs: { type: 'button', 'aria-label': `${done ? 'Play again' : 'Start'}: lesson ${i + 1}, ${title}` },
            on: { click: () => app.startTraining(l.id) },
          }),
        );
      }),
    ),
  );

  const rules = app.tutorial.howToPlay.map((s) =>
    h(
      'section',
      { class: 'panel help__section', attrs: { 'aria-labelledby': `help-${s.id}` } },
      h('h2', { class: 'section-title', text: fill(s.title), attrs: { id: `help-${s.id}` } }),
      ...s.paragraphs.map((p) => h('p', { text: fill(p) })),
      s.terms.length
        ? h('dl', { class: 'help__terms' }, ...s.terms.flatMap((t) => [h('dt', { text: fill(t.term) }), h('dd', { text: fill(t.text) })]))
        : null,
    ),
  );

  const tipsOn = h('input', { attrs: { type: 'checkbox', id: 'help-tips-on' } });
  const tipsNote = h('p', { class: 'muted small', attrs: { role: 'status' } });
  const syncTips = (): void => {
    tipsOn.checked = !app.learn.tips().off;
  };
  tipsOn.addEventListener('change', () => {
    app.learn.setTipsOff(!tipsOn.checked);
    tipsNote.textContent = tipsOn.checked ? 'Tips are on.' : 'Tips are off.';
    syncTips();
  });
  syncTips();
  const tips = h(
    'section',
    { class: 'panel help__tips', attrs: { 'aria-labelledby': 'help-tips' } },
    h('h2', { class: 'section-title', text: 'Tips', attrs: { id: 'help-tips' } }),
    h('p', { class: 'muted', text: 'The first time you reach each run screen, a short tip at its top says what the screen is for.' }),
    h('label', { class: 'help__check' }, tipsOn, ' Show tips on run screens'),
    h(
      'div',
      { class: 'help__tipactions' },
      h('button', {
        class: 'btn btn--small',
        text: 'Show the tips again',
        attrs: { type: 'button' },
        on: {
          click: () => {
            app.learn.resetTips();
            syncTips();
            tipsNote.textContent = 'Tips are on, and every tip will show again.';
          },
        },
      }),
    ),
    tipsNote,
  );

  root.append(
    app.header('How to play', null, back),
    h(
      'div',
      { class: 'help' },
      h('p', { class: 'lede', attrs: { 'data-autofocus': '', tabindex: '-1' } }, 'Chainwright in brief: draft a deck, set its order, and watch it fight. Everything below is how the game works now.'),
      training,
      ...rules,
      tips,
    ),
  );
}
