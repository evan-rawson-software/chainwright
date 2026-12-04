// Public API of the tutorial module (DESIGN.md section 9): Training lessons, tips and the How to play
// page as validated data, and everything about lessons that is not drawing. Pure, like src/sim and
// src/run: no DOM, no storage, no clock. See src/tutorial/README.md.

import tutorialJson from '../../content/tutorial.json';
import { defaultContent } from '../sim';
import { loadTutorial } from './load';
import type { Tutorial } from './types';

export type * from './types';
export { TIP_IDS } from './types';
export { LESSON_DECK_SIZE, loadTutorial, tutorialTexts, type TutorialLoad } from './load';
export {
  decimal,
  fillText,
  placeholderNames,
  placeholderProblems,
  placeholderText,
  rulesPlaceholders,
  secondsWords,
  TutorialTextError,
  NUMBER_WORDS,
  writtenNumbers,
  type WrittenNumber,
  type Placeholder,
} from './text';
export {
  LESSON_SEED,
  allOrders,
  judgeOrder,
  judgeTask,
  lessonBattle,
  lessonEndMs,
  lessonFights,
  planLessonFight,
  resolveTarget,
  satisfyingOrders,
  triggerTime,
  type LessonFightPlan,
  type Moment,
  type TaskJudgement,
} from './lesson';

/** The bundled tutorial, validated against the bundled content when the module loads. */
export const defaultTutorial: Tutorial = (() => {
  const r = loadTutorial(tutorialJson, defaultContent);
  if (!r.ok) throw new Error(`content/tutorial.json is not valid:\n${r.errors.join('\n')}`);
  return r.value;
})();
