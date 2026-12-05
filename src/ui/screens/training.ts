// Training (DESIGN.md 9.1): four short lessons on the real arrange and combat screens, given a deck
// or a fight that does not come from a run. Each lesson: an introduction, at most one task on the
// arrange screen, a short fight that pauses while the coach panel points at one thing at a time,
// and an end with a button for the next lesson. Training never acts on the run or writes its save;
// "Leave Training" goes back to exactly where the player came from (app.leaveLearning).

import type { RunState } from '../../run';
import type { DeckEntry, PassForecast } from '../../sim';
import { fillText, judgeTask, lessonFights, planLessonFight, type Lesson, type LessonFight, type ResolvedTarget, type TaskJudgement } from '../../tutorial';
import type { App } from '../app';
import { enemyArt } from '../art';
import { cardView } from '../cardView';
import { showCoach, type CoachPanel } from '../coach';
import { h, prefersReducedMotion } from '../dom';
import { conditionName } from '../format';
import { loadFxMode } from '../fxSetting';
import { renderDeck } from './arrange';
import { renderFight } from './combat';

/** How long the task waits without progress before it offers a hint, then the answer. */
export const HINT_AFTER_MS = 20_000;

/** Start Training at a lesson (by id; default the first). */
export function startTraining(app: App, lessonId?: string): void {
  const lessons = app.tutorial.lessons;
  const i = Math.max(0, lessons.findIndex((l) => l.id === lessonId));
  showIntro(app, i);
}

const lessonTitle = (app: App, i: number): string => `Training · Lesson ${i + 1} of ${app.tutorial.lessons.length}`;

/** "Training · Lesson 2 of 4: Energy", and the way out. Shown under the top bar of every Training screen. */
function trainingBar(app: App, i: number): HTMLElement {
  const lesson = app.tutorial.lessons[i]!;
  return h(
    'div',
    { class: 'trainbar', attrs: { role: 'group', 'aria-label': 'Training' } },
    h('p', { class: 'trainbar__where' }, h('span', { class: 'trainbar__k', text: 'Training' }), ` Lesson ${i + 1} of ${app.tutorial.lessons.length}: `, h('strong', { text: fillText(lesson.title, app.content) })),
    h('button', { class: 'btn btn--small', text: 'Leave Training', attrs: { type: 'button' }, on: { click: () => app.leaveLearning() } }),
  );
}

/** What comes after a stage of a lesson. */
function next(app: App, i: number, done: 'intro' | LessonFight | 'task', order: string[]): void {
  const lesson = app.tutorial.lessons[i]!;
  const fights = lessonFights(lesson);
  if (done === 'intro') {
    if (fights[0] === 'before') showFight(app, i, 'before', lesson.deck);
    else if (lesson.task) showTask(app, i, lesson.deck, 0);
    else showFight(app, i, 'main', lesson.deck);
  } else if (done === 'before') showTask(app, i, lesson.deck, 0);
  else if (done === 'task') showFight(app, i, 'main', order);
  else showDone(app, i);
}

function showIntro(app: App, i: number): void {
  const lesson = app.tutorial.lessons[i]!;
  const fill = (t: string): string => fillText(t, app.content);
  app.showLearning((el) => {
    el.classList.add('screen--training');
    el.append(
      app.header(lessonTitle(app, i)),
      trainingBar(app, i),
      h(
        'section',
        { class: 'panel lesson' },
        h('p', { class: 'eyebrow', text: `Lesson ${i + 1} of ${app.tutorial.lessons.length}` }),
        h('h2', { class: 'lesson__title', text: fill(lesson.title), attrs: { 'data-autofocus': '', tabindex: '-1' } }),
        ...lesson.intro.map((t) => h('p', { class: 'lesson__text', text: fill(t) })),
        h(
          'p',
          { class: 'muted small' },
          lesson.task
            ? 'You will set the order of a small deck, then watch it fight. The fight pauses to point things out: press Continue (or Enter) to go on.'
            : 'The fight pauses to point things out: press Continue (or Enter) to go on. You can pause, change speed or skip at any time.',
        ),
        h(
          'div',
          { class: 'lesson__actions' },
          h('button', { class: 'btn btn--primary btn--big', text: 'Start the lesson', attrs: { type: 'button' }, on: { click: () => next(app, i, 'intro', lesson.deck) } }),
        ),
      ),
    );
  }, `Training: ${fillText(lesson.title, app.content)}`);
}

/** Words for what a coach step points at ("Your energy"), also used in the panel. */
export function targetWords(t: ResolvedTarget, lesson: Lesson, cardName: (id: string) => string): string {
  const whose = (s: 'a' | 'b', cap = true): string => (s === 'a' ? (cap ? 'Your' : 'your') : `${lesson.opponent.name}'s`);
  switch (t.kind) {
    case 'card':
      return `${whose(t.side)} ${cardName(t.card)} card`;
    case 'energy':
      return `${whose(t.side)} energy`;
    case 'health':
      return `${whose(t.side)} health`;
    case 'block':
      return `${whose(t.side)} Block`;
    case 'reload':
      return `${whose(t.side)} reload, the striped segment`;
    case 'controls':
      return 'The playback controls';
    case 'log':
      return 'The list of what just happened';
  }
}

/**
 * Open a lesson at a stage (the dev harness, to check a screen without playing up to it). `step`:
 * start the fight at that coach step (1-based). The task's fight uses the answer's order.
 */
export function openLessonAt(app: App, lessonId: string, stage: 'intro' | LessonFight | 'task' | 'done', step = 1): void {
  const i = Math.max(0, app.tutorial.lessons.findIndex((l) => l.id === lessonId));
  const lesson = app.tutorial.lessons[i]!;
  if (stage === 'intro') showIntro(app, i);
  else if (stage === 'task' && lesson.task) showTask(app, i, lesson.deck, 0);
  else if (stage === 'done') showDone(app, i);
  else {
    const fight: LessonFight = stage === 'before' && lesson.fightBeforeTask ? 'before' : 'main';
    const order = fight === 'main' && lesson.task ? lesson.task.answer.order : lesson.deck;
    showFight(app, i, fight, order, step);
  }
}

function showFight(app: App, i: number, fight: LessonFight, order: string[], fromStep = 1): void {
  const lesson = app.tutorial.lessons[i]!;
  const content = app.content;
  const plan = planLessonFight(lesson, fight, order, content);
  const name = (id: string): string => cardView(id, content).name;
  app.showLearning((el) => {
    el.classList.add('screen--training');
    let panel: CoachPanel | null = null;
    const cleanup = renderFight(el, app, {
      result: plan.result,
      stopMs: plan.endMs,
      title: `${lessonTitle(app, i)} · You vs ${lesson.opponent.name}`,
      opponent: { name: lesson.opponent.name, role: fillText(lesson.opponent.role, content), kind: 'Opponent' },
      portraits: { b: () => enemyArt(`lesson-${lesson.opponent.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, 'normal', 'status__portrait') },
      finishLabel: fight === 'before' ? 'Go to the task' : 'Continue',
      finishShown: false,
      onFinish: () => next(app, i, fight, order),
      pre: [trainingBar(app, i)],
      startMs: plan.moments[fromStep - 1]?.t ?? 0,
      coach: {
        holds: plan.moments.map((m) => m.t),
        onHold(k, control) {
          const m = plan.moments[k]!;
          const reduced = prefersReducedMotion();
          panel = showCoach({
            host: el,
            text: fillText(m.text, content),
            targetName: targetWords(m.target, lesson, name),
            step: k + 1,
            total: plan.moments.length,
            target: control.target(m.target),
            motion: !reduced && loadFxMode(reduced) !== 'off',
            onContinue: () => {
              panel = null;
              control.resume();
            },
            onSkip: () => {
              panel = null;
              control.skip();
            },
            fallbackFocus: () => el.querySelector<HTMLElement>('.controls .btn:not([hidden]):not(:disabled)'),
          });
        },
        onSkip() {
          panel?.close();
          panel = null;
        },
      },
    });
    return () => {
      panel?.close();
      cleanup();
    };
  }, `Training: ${fillText(lesson.title, content)}`);
}

/** The task's status line: whether the goal holds now, and what keeps it from holding. */
export function taskStatus(lesson: Lesson, j: TaskJudgement, deck: readonly DeckEntry[], app: App): string {
  const task = lesson.task!;
  const names = j.failing.map((slot) => cardView(deck[slot]!, app.content));
  const list = (xs: string[]): string => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  if (task.goal.kind === 'noFizzle') {
    return j.met ? 'Done: no card fizzles on the first pass. Start the fight when you are ready.' : `Not yet: ${list(names.map((c) => c.name))} will fizzle on the first pass.`;
  }
  if (j.met) return 'Done: every condition triggers on the first pass. Start the fight when you are ready.';
  return `Not yet: ${list(names.map((c) => `${c.name}'s ${c.conditional ? conditionName(c.conditional.condition) : 'condition'}`))} will not trigger on the first pass.`;
}

/**
 * The task on the arrange screen. `help`: 0 nothing offered yet, 1 the hint offered, 2 the answer
 * offered; 'applied': drawn again after "Put the cards in this order", so the task is met and no
 * help is offered (the answer comes back at once if the order is changed so the task is not met).
 */
function showTask(app: App, i: number, startOrder: string[], help: 0 | 1 | 2 | 'applied'): void {
  const lesson = app.tutorial.lessons[i]!;
  const task = lesson.task!;
  const content = app.content;
  const fill = (t: string): string => fillText(t, content);
  let order = [...startOrder];
  app.showLearning((el) => {
    el.classList.add('screen--training');
    const startBtn = h('button', {
      class: 'btn btn--fight',
      text: 'Start the fight',
      attrs: { type: 'button' },
      on: { click: () => next(app, i, 'task', order) },
    });
    const status = h('p', { class: 'taskpanel__status', attrs: { role: 'status' } });
    const helpBox = h('div', { class: 'taskpanel__help' });
    let applied = help === 'applied';
    let offered: 0 | 1 | 2 = help === 'applied' ? 2 : help;
    let hintShown = false;
    let answerShown = false;
    let best = -1;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const renderHelp = (): void => {
      // Drawn again while focus may be on one of its buttons: keep focus on the same one.
      const active = document.activeElement;
      const key = active instanceof HTMLElement && helpBox.contains(active) ? active.dataset.focus : undefined;
      helpBox.replaceChildren(
        ...(applied
          ? []
          : [
              ...(hintShown
                ? [h('p', { class: 'taskpanel__hint', attrs: { tabindex: '-1', 'data-focus': 'hint-text' } }, h('strong', { text: 'Hint: ' }), fill(task.hint))]
                : []),
              ...(offered >= 1 && !hintShown
                ? [h('button', { class: 'btn btn--small', text: 'Show a hint', attrs: { type: 'button', 'data-focus': 'show-hint' }, on: { click: () => reveal('hint') } })]
                : []),
              ...(answerShown
                ? [
                    h(
                      'p',
                      { class: 'taskpanel__hint', attrs: { tabindex: '-1', 'data-focus': 'answer-text' } },
                      h('strong', { text: 'Answer: ' }),
                      fill(task.answer.text),
                      ` The order: ${task.answer.order.map((id) => cardView(id, content).name).join(', ')}.`,
                    ),
                    h('button', {
                      class: 'btn btn--small',
                      text: 'Put the cards in this order',
                      attrs: { type: 'button', 'data-focus': 'use-answer' },
                      on: { click: () => showTask(app, i, [...task.answer.order], 'applied') },
                    }),
                  ]
                : []),
              ...(offered >= 2 && !answerShown
                ? [h('button', { class: 'btn btn--small', text: 'Show the answer', attrs: { type: 'button', 'data-focus': 'show-answer' }, on: { click: () => reveal('answer') } })]
                : []),
            ]),
      );
      if (key) helpBox.querySelector<HTMLElement>(`[data-focus="${key}"]`)?.focus();
    };
    const reveal = (what: 'hint' | 'answer'): void => {
      if (what === 'hint') hintShown = true;
      else answerShown = true;
      renderHelp();
      // The button pressed has gone: focus goes to the text it showed, which is read out.
      helpBox.querySelector<HTMLElement>(`[data-focus="${what}-text"]`)?.focus();
    };
    /** Offer the next piece of help after a while without progress. */
    const arm = (): void => {
      if (timer) clearTimeout(timer);
      timer = offered >= 2 || applied ? null : setTimeout(() => {
        offered = (offered + 1) as 1 | 2;
        renderHelp();
        arm();
      }, HINT_AFTER_MS);
    };
    const onChange = (forecast: PassForecast, deck: readonly DeckEntry[]): void => {
      order = deck.map((e) => (typeof e === 'string' ? e : e.cardId));
      const j = judgeTask(task, forecast);
      status.textContent = taskStatus(lesson, j, deck, app);
      status.classList.toggle('is-met', j.met);
      startBtn.disabled = !j.met;
      // The answer's order changed so the task is no longer met: the answer is on offer again.
      if (applied && !j.met) {
        applied = false;
        renderHelp();
      }
      if (j.done > best) {
        best = j.done;
        arm();
      }
    };
    const taskPanel = h(
      'section',
      { class: 'panel taskpanel', attrs: { 'aria-labelledby': 'task-title' } },
      h('h2', { class: 'eyebrow', text: 'Your task', attrs: { id: 'task-title', 'data-autofocus': '', tabindex: '-1' } }),
      h('p', { class: 'taskpanel__goal', text: fill(task.text) }),
      status,
      helpBox,
    );
    renderHelp();
    const cleanup = renderDeck(el, app, {
      title: lessonTitle(app, i),
      deck: order,
      extras: {},
      reloadMs: content.rules.reloadMs,
      summaryExtras: { reload: null, bonus: null },
      action: startBtn,
      lede: 'Drag a card to move it, or select it and use the move buttons. With a card focused, Alt + arrow keys move it too. The fight starts once the task is done.',
      save: () => true,
      onChange,
      pre: [trainingBar(app, i), taskPanel],
    });
    // After "Put the cards in this order" the task is met: the next step is the fight.
    if (help === 'applied') queueMicrotask(() => startBtn.focus());
    return () => {
      if (timer) clearTimeout(timer);
      cleanup();
    };
  }, `Training: ${fill(lesson.title)}`);
}

/**
 * Where the end of Training leads (its main button). With a saved run that is not over it is "Back to
 * my run": character select would replace that run on one click, without the title's "Start a new
 * run?" question. Only with no run, or one that is over, is it character select. Pure.
 */
export function trainingExit(run: Pick<RunState, 'phase'> | null): 'backToRun' | 'chooseCharacter' {
  return run && run.phase !== 'over' ? 'backToRun' : 'chooseCharacter';
}

/**
 * The words on that button: where it really leads. Going back (backToRun) shows the screen Training
 * was opened from, which is a run screen only some of the time (app.leavingTo). Pure.
 */
export function trainingExitLabel(exit: 'backToRun' | 'chooseCharacter', leavingTo: 'run' | 'select' | 'other'): string {
  if (exit === 'chooseCharacter' || leavingTo === 'select') return 'Choose a character';
  return leavingTo === 'run' ? 'Back to my run' : 'Back';
}

function showDone(app: App, i: number): void {
  const lessons = app.tutorial.lessons;
  const lesson = lessons[i]!;
  const fill = (t: string): string => fillText(t, app.content);
  app.learn.finishLesson(lesson.id);
  const nextLesson = lessons[i + 1];
  app.showLearning((el) => {
    el.classList.add('screen--training');
    // The last lesson's main button, decided again on every click: a run may have been started (or
    // ended) in another tab since the screen was drawn. Its label follows such a change too.
    const exitBtn = h('button', {
      class: 'btn btn--primary btn--big',
      text: trainingExitLabel(trainingExit(app.run), app.leavingTo()),
      attrs: { type: 'button' },
      on: { click: () => (trainingExit(app.run) === 'backToRun' ? app.leaveLearning() : app.showSelect()) },
    });
    const relabel = (): void => {
      exitBtn.textContent = trainingExitLabel(trainingExit(app.run), app.leavingTo());
    };
    window.addEventListener('storage', relabel);
    el.append(
      app.header(lessonTitle(app, i)),
      trainingBar(app, i),
      h(
        'section',
        { class: 'panel lesson' },
        h('p', { class: 'eyebrow', text: nextLesson ? `Lesson ${i + 1} of ${lessons.length} finished` : 'Training finished' }),
        h('h2', { class: 'lesson__title', text: `${fill(lesson.title)}: done`, attrs: { 'data-autofocus': '', tabindex: '-1' } }),
        ...lesson.outro.map((t) => h('p', { class: 'lesson__text', text: fill(t) })),
        h(
          'div',
          { class: 'lesson__actions' },
          nextLesson
            ? h('button', {
                class: 'btn btn--primary btn--big',
                text: `Next lesson: ${fill(nextLesson.title)}`,
                attrs: { type: 'button' },
                on: { click: () => showIntro(app, i + 1) },
              })
            : exitBtn,
          h('button', { class: 'btn btn--big', text: 'Play this lesson again', attrs: { type: 'button' }, on: { click: () => showIntro(app, i) } }),
        ),
      ),
    );
    return () => window.removeEventListener('storage', relabel);
  }, `Training: ${fill(lesson.title)}`);
}
