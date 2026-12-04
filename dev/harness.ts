// Development only (see harness.html): mount the real app on test content with its own save key.
import '../src/ui/style.css';
import { defaultContent, loadContent, type Content, type EnemyDef } from '../src/sim';
import { createApp } from '../src/ui/app';
import { mountFight } from './fightLab';
import { floorsContent, labContent, longFightsContent, withOpeningPicks } from './labContent';
import { createRivalStore } from '../src/ui/rivalStore';
import { browserStorage, createRunStore } from '../src/ui/storage';
import { mountLinks, prepareHarness, rivalsContent } from './rivalLab';
import { createLearnStore } from '../src/ui/learnStore';
import { mountTipGallery, prepareLearning } from './learnLab';

/** The bundled content with every enemy replaced (cards, characters and rules unchanged). */
function withEnemies(map: (e: EnemyDef) => EnemyDef): Content {
  return loadContent({
    cards: defaultContent.cards,
    characters: defaultContent.characters,
    enemies: defaultContent.enemies.map((e) => {
      const { bonus: _bonus, ...rest } = JSON.parse(JSON.stringify(e)) as EnemyDef;
      return map(rest);
    }),
    rules: defaultContent.rules,
  });
}

const variants: Record<string, () => Content> = {
  /** Enemies with a little health that jab back: the player nearly always wins but loses some health. */
  easy: () => withEnemies((e) => ({ ...e, health: 12, deck: ['jab'] })),
  /** Enemies with 1 health that never attack: the player always wins. */
  weak: () => withEnemies((e) => ({ ...e, health: 1, deck: ['focus'] })),
  /** Huge enemies that hit hard: the player always loses. */
  strong: () => withEnemies((e) => ({ ...e, health: 999, deck: ['heavy-blow', 'deep-breath'] })),
  /** Easy enemies, 300 gold, event- and shop-heavy maps, and test events reaching every event step. */
  lab: () => labContent(),
  /** Three floors, every enemy weak: reaches the between-floors screens and a three-floor victory. */
  floors: () => floorsContent(3),
  /** Three floors of enemies that take 30-60 seconds to beat: long fights, many passes, Overtime. */
  long: () => longFightsContent(),
  /** Easy enemies and maps full of Rival nodes (rivalLab.ts: &collect=sample, &at=rival-collected|rival-bundled|over, &links=1). */
  rivals: () => rivalsContent(false),
  /** As rivals, but every rival has 999 health: the first rival fight ends the run. */
  rivalwall: () => rivalsContent(true),
};

const params = new URLSearchParams(location.search);
const name = params.get('content') ?? 'easy';
// &picks=N: an opening draft of N picks, for checking the screens with big decks (15, 25, 40 cards).
const picks = Number(params.get('picks'));
const base = (variants[name] ?? variants.easy!)();
const content = Number.isInteger(picks) && picks > 0 && picks <= 60 ? withOpeningPicks(base, picks) : base;
const saveKey = `chainwright.harness.${name}${content === base ? '' : `.picks${picks}`}`;
const root = document.querySelector<HTMLElement>('#app');
// &fight=NAME: the combat screen alone on a hand-built fight (fightLab.ts), for its effects.
const fight = params.get('fight');
if (root && fight) {
  mountFight(root, fight);
} else if (root && params.get('links')) {
  mountLinks(root, content);
} else if (root && params.get('tipgallery')) {
  mountTipGallery(root, content);
} else if (root) {
  const store = createRunStore(browserStorage, content, saveKey);
  // Collected rivals and the share name under the harness's own keys (the real game's are untouched).
  const rivals = createRivalStore(browserStorage, content, `${saveKey}.rivals`, `${saveKey}.shareName`);
  const note = prepareHarness(params, content, store, rivals);
  // Training progress, tips and the played flag under the harness's own keys (learnLab.ts: &tips=reset|off,
  // &training=reset|done, &newplayer=1, &lesson=1..4[&stage=intro|before|task|main|done][&step=N]).
  const learnKeys = { training: `${saveKey}.training`, tips: `${saveKey}.tips`, played: `${saveKey}.played`, playedBefore: [saveKey] };
  const learn = createLearnStore(browserStorage, learnKeys);
  const openLesson = prepareLearning(params, learn, learnKeys, store);
  // &submitLimit=N: a lower limit for the share panel's prefilled GitHub address, to show the paste case.
  const submitLimit = Number(params.get('submitLimit'));
  const app = createApp(root, {
    content,
    store,
    rivals,
    learn,
    search: location.search,
    ...(Number.isInteger(submitLimit) && submitLimit > 0 ? { submitUrlLimit: submitLimit } : {}),
  });
  app.start();
  if (note) app.notify(note);
  openLesson?.(app);
}
