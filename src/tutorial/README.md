# Chainwright tutorial (`src/tutorial`)

Training, tips and How to play (DESIGN.md section 9) as validated data from
`content/tutorial.json`, plus everything about a lesson that is not drawing. Like `src/sim` and
`src/run` it is pure: no DOM, no storage, no clock, no `Math.random` (its own `tsconfig.json`
has no DOM types; `npm run typecheck` checks it). Import from `src/tutorial` (the `index.ts`). The UI
(`src/ui/screens/training.ts`, `howToPlay.ts`, `app.tip`) draws it and stores progress
(`src/ui/learnStore.ts`); it never re-decides a lesson's rules.

## Data

`defaultTutorial` is `content/tutorial.json` checked by `loadTutorial(raw, content)`, which returns
`{ ok: true, tutorial }` or `{ ok: false, errors }` and rejects unknown fields, unknown or non-neutral
cards (lessons use neutral cards only), decks outside `LESSON_DECK_SIZE` (3 to 5 cards), steps naming
a card not in a deck, a task answer that is not a reordering of the lesson deck, a missing tip
(`TIP_IDS`), and texts with unknown placeholders.

- `lessons[]`: `id`, `title`, `intro`, the player's `deck` and `health`, the `opponent` (`name`,
  `role`, `health`, `deck`), an optional `task` (`noFizzle`, or `conditionsMet` naming cards; with
  `hint` and `answer`), `fightBeforeTask` / `beforeStopMs` (a fight shown before the task),
  `stopMs` (where the lesson fight stops, if the fight lasts longer), `steps[]` and `outro`.
- A step is `{ fight: 'before' | 'main', trigger, target, text }`. Triggers: `start`, `play`
  (`side`, `card`, optional `pass`), `fizzle`, `reload`, `condition`, `pulse`, `blockDecay`,
  `blocked`, `end`. Targets: `card` (side, card, pass), `energy`, `health`, `block`, `reload`,
  `controls`, `log`.
- `tips`: one text per run screen (`TIP_IDS`). `offer`: the character select offer. `howToPlay`:
  sections of paragraphs and terms.

## Text

Every text can hold placeholders, filled by `fillText(text, content)` from the rules and cards so a
retuned number never leaves a stale claim: `{reload}`, `{startingEnergy}`, `{energyPerSecond}`,
`{pulseInterval}`, `{blockDecay}`, `{poisonDecay}`, `{overtimeStart}`, `{safetyStop}`,
`{openingPicks}`, `{offerSize}`, `{floors}`, `{restHealPercent}`, `{startingHealth}` (defined only
while every character starts with the same health, so unknown while Brakka's differs),
`{cost:<card>}`, `{duration:<card>}`. An unknown one throws `TutorialTextError`
(`placeholderProblems` lists them without throwing). No number is written by hand:
`writtenNumbers(text)` lists every digit and every number word (`NUMBER_WORDS`: two, three, …,
twenty, thirty, hundred, twice, third, …; not "one", "first", "second" or "zero", which are
ordinary words) outside the placeholders, and the content test fails on any occurrence that is not
on its short allow-list, each entry with a reason (the list is empty today). Text that needs an
amount uses a placeholder, or is worded without one ("a few short lessons").

## Lessons

`lessonFights(lesson)` is the fights a lesson shows (`before`, `main`). `planLessonFight(lesson,
fight, deck, content)` runs the fight (`lessonBattle`, fixed `LESSON_SEED`), finds when each step's
trigger happens (`triggerTime`, the first matching event, or `null`), resolves each target to a
side and deck position (`resolveTarget`), and returns `{ fight, deck, result, endMs, moments,
missing }`: `moments` in time order, `missing` the steps whose trigger never happens (the UI skips
them; the content test requires none in any order a fight can be shown in). `judgeTask(task, forecast)` and
`judgeOrder(task, deck, content)` say whether an order does the task (`{ met, done, total, failing
}`); `allOrders` and `satisfyingOrders` list orders, for tests.
