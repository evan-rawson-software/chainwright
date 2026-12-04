// Development only: harness options for learning the game (DESIGN.md 9), so Training, the offer and
// the tips can be checked and screenshotted without playing up to them. Never imported by src/.
//
//   &lesson=1..4 (or an id)  open that lesson; &stage=intro|before|task|main|done (default intro);
//                            &step=N starts its fight at coach step N
//   &tips=reset|off          every tip shows again / tips are off
//   &training=reset|done     no lesson finished and the offer not dismissed / every lesson finished
//   &newplayer=1             no saved run and no played flag (the character select offer shows)
//   ?tipgallery=1            every tip, filled from the rules, on one page

import type { Content } from '../src/sim';
import { TIP_IDS, defaultTutorial, fillText, type LessonFight } from '../src/tutorial';
import type { App } from '../src/ui/app';
import { h } from '../src/ui/dom';
import type { LearnKeys, LearnStore } from '../src/ui/learnStore';
import { openLessonAt } from '../src/ui/screens/training';
import { tipNote } from '../src/ui/tips';
import { browserStorage, type RunStore } from '../src/ui/storage';

type Stage = 'intro' | LessonFight | 'task' | 'done';
const STAGES: readonly Stage[] = ['intro', 'before', 'task', 'main', 'done'];

/** Apply the learning options; returns what to open once the app has started (a lesson), if anything. */
export function prepareLearning(params: URLSearchParams, learn: LearnStore, keys: LearnKeys, store: RunStore): ((app: App) => void) | null {
  const tips = params.get('tips');
  if (tips === 'reset') learn.resetTips();
  if (tips === 'off') learn.setTipsOff(true);
  const training = params.get('training');
  const ids = defaultTutorial.lessons.map((l) => l.id);
  const remove = (key: string): void => {
    try {
      browserStorage()?.removeItem(key);
    } catch {
      // dev only
    }
  };
  if (training === 'reset') remove(keys.training);
  if (training === 'done') for (const id of ids) learn.finishLesson(id);
  if (params.get('newplayer')) {
    store.clear();
    remove(keys.played);
    remove(keys.training);
  }
  const lesson = params.get('lesson');
  if (!lesson) return null;
  const id = /^\d+$/.test(lesson) ? ids[Number(lesson) - 1] : lesson;
  const stage = (STAGES as readonly string[]).includes(params.get('stage') ?? '') ? (params.get('stage') as Stage) : 'intro';
  const step = Math.max(1, Number(params.get('step')) || 1);
  return (app) => openLessonAt(app, id ?? ids[0]!, stage, step);
}

/** Every tip as it shows on its screen, with its rules numbers filled in. */
export function mountTipGallery(root: HTMLElement, content: Content): void {
  const main = h('main', { class: 'screen', attrs: { id: 'main', tabindex: '-1' } });
  root.replaceChildren(main);
  main.append(h('h1', { class: 'section-title', text: 'Tips (dev gallery)' }));
  for (const id of TIP_IDS) {
    const tip = defaultTutorial.tips.find((t) => t.id === id)!;
    main.append(
      h('h2', { class: 'eyebrow', text: id }),
      tipNote(fillText(tip.text, content), { onGotIt: () => undefined, onTurnOff: () => undefined, onGone: () => undefined }),
    );
  }
}
