# Chainwright run (`src/run`)

The one-floor run of DESIGN.md section 5.1 as plain, serialisable state and pure transitions. Like
`src/sim`, it has no DOM, no storage, no clock and no `Math.random` (enforced by its own tsconfig
and `tests/run/purity.test.ts`). Import everything from `src/run` (the `index.ts`). The UI renders the
state, sends actions, and saves the string from `serializeRun`; it never re-implements a rule.

## The loop

```ts
import { createRun, applyAction, tryApplyAction, serializeRun, deserializeRun } from './run';

let run = createRun(seed, 'kessa');          // phase "draft"
run = applyAction(run, { type: 'draftPick', index: 1 });
localStorage.setItem('chainwright.run', serializeRun(run)); // after every choice
```

`applyAction(state, action)` returns a **new** state and never modifies the one it is given. An
illegal action throws a `RunError` whose message says why (`"chooseNode: node \"r2l0\" is not
selectable now (selectable: r1l0, r1l2)"`). `tryApplyAction` returns `{ ok: true, state }` or
`{ ok: false, error }` instead. Treat states as immutable values; keep the latest one.

`run.actions` lists every action applied since `createRun`, in order (`applyAction` appends a plain
copy; a `reorderDeck` right after another `reorderDeck` replaces it, so dragging cards does not grow
the list). It is what a save stores.

## Phases and actions

| `run.phase` | What the player does | Actions |
|---|---|---|
| `draft` | Opening draft: pick 1 of 3, 6 times. Offer: `currentDraftOffer(run)`; picks so far: `run.deck.length`. | `{ type: 'draftPick', index }` (0..2) |
| `map` | Choose a node: `selectableNodes(run)` (row 1 at the start, then the current node's `next`). | `{ type: 'chooseNode', nodeId }` |
| `encounter` | At a combat, elite or boss node, before the fight. | `{ type: 'startFight' }` |
| `fight` | The battle was simulated at `startFight` and stored; replay it. | `{ type: 'finishFight' }` (when the player has watched it) |
| `reward` | After a win: `run.reward.offer` (3 card ids). | `{ type: 'takeReward', index }` / `{ type: 'skipReward' }` |
| `rest` | Heal `restHealAmount(run)` or remove a card (`canRemoveCard(run)`). | `{ type: 'restHeal' }` / `{ type: 'restRemove', index }` (deck slot) |
| `over` | `run.outcome` is `'victory'` or `'defeat'`. | none |

`{ type: 'reorderDeck', deck }` is allowed in every phase except `fight` and `over`
(`REORDER_PHASES`). `deck` must hold exactly the same cards; `moveCard(run.deck, from, to)` builds
one. The fight uses the order at the moment `startFight` is sent.

Flow: `draft` → `map` → (`encounter` → `fight` → `reward` | `over`) or `rest` → `map` … → boss →
`fight` → `reward` (three rares) → `over` with `'victory'`. A loss or a draw goes from `finishFight`
straight to `over` with `'defeat'`.

## The map

```ts
run.map;        // { rows: 9, lanes: 4, nodes: MapNode[], bossNodeId: 'boss' }
// MapNode: { id: 'r3l2', row: 3, lane: 2, type: 'combat' | 'elite' | 'rest' | 'boss', next: ['r4l1', 'r4l2'] }
```

- Rows 1..9 from the bottom; lanes 0..3 left to right; each row has 2 to 4 nodes. `next` lists the
  connected nodes of the next row, left to right. Connections never cross, so straight lines from
  (lane, row) to (lane, row + 1) are safe to draw.
- The boss node is `{ id: 'boss', row: 10, lane: null, type: 'boss', next: [] }`; draw it centred
  above row 9. Every row 9 node's `next` is `['boss']`. Its name: `bossOf(run).name`.
- Show every node's type. Never show which enemy a combat or elite node holds (it is not decided
  until `startFight`).
- Player position: `currentNode(run)` (null before the first choice), `currentRow(run)` (0, then
  1..10). Path taken: `run.path` (node ids in order). Reachable next: `selectableNodes(run)`.
- `getNode(run, id)` looks a node up (throws on an unknown id).

## Fights

```ts
const fight = currentFight(run);   // FightRecord | null: during "fight" and "reward", and in "over"
const enemy = currentEnemy(run);   // EnemyDef: name, plan, health, kind, bonus …
const result = currentBattle(run); // BattleResult for the sim's stateAt / battle log (same as Stage 1)
```

A `FightRecord` is `{ nodeId, row, nodeType, enemyId, deck, battleSeed, healthBefore, maxHealth,
healthAfter, winner, endMs }`. The outcome (`winner`, `healthAfter`) is fixed when the fight starts.
`currentBattle` re-runs the deterministic simulation from the record (cached), so saves stay small;
it is the same battle every time. `run.health` changes to `healthAfter` on `finishFight`, so the top
bar can show the health before the fight while it plays. `run.history` holds every fight in order,
with the deck used at its row (for Rival nodes later), and `fightsWon(run)` counts the wins.

The enemy always has its starting bonus in the battle (`result.initial.b` shows it).

## Deck screen

- `firstPassFizzles(run.deck)` → deck slots whose card fizzles on the first pass (empty = fine).
  The map shows a warning when it is non-empty. For the full picture use the sim's `forecastPass`.
- `restHealAmount(run)` is what a heal restores now (30% of max, rounded down, never above max).

## Saving

```ts
localStorage.setItem(KEY, serializeRun(run));
const loaded = deserializeRun(localStorage.getItem(KEY) ?? '');
if (loaded.ok) run = loaded.state;
else { showMessage(loaded.error); localStorage.removeItem(KEY); } // e.g. "Saved run is version 1; this game reads version 2."
```

A save is an action log:
`{ format: 'chainwright-run', version: 2, seed, characterId, actions, check }`, where `actions` is
`run.actions` and `check` is a short hash of the state those actions lead to. `deserializeRun`
replays the actions through `applyAction` from `createRun(seed, characterId)`, so a loaded state is
one the rules can reach by construction (no edited health, no cards that were never offered, no
re-rolled fight). It never throws, and rejects with a clear message: anything not valid JSON, another
format or version (version 1 saves are not read), unknown or mistyped fields (in the save or in an
action), more than `MAX_SAVE_ACTIONS` actions or more than `MAX_SAVE_LENGTH` characters of text,
any action the rules refuse at its point in the replay (`"Saved action 9 is not allowed
(startFight: …)"`), and a replay that does not end at the saved `check` (a save made with other game
content). A whole run loads in a few milliseconds (at most a dozen fights are re-simulated).
Abandoning a run is just deleting the save.

## A whole run

```ts
import {
  createRun, applyAction, selectableNodes, getNode, restHealAmount, canRemoveCard,
} from './run';

let run = createRun(20261202, 'orrin');
while (run.phase === 'draft') run = applyAction(run, { type: 'draftPick', index: 0 });

while (run.phase !== 'over') {
  switch (run.phase) {
    case 'map': {
      const options = selectableNodes(run).map((id) => getNode(run, id));
      const pick = options.find((n) => n.type === 'rest') ?? options[0]!;
      run = applyAction(run, { type: 'chooseNode', nodeId: pick.id });
      break;
    }
    case 'encounter':
      run = applyAction(run, { type: 'startFight' });
      break;
    case 'fight':
      // replay currentBattle(run) with stateAt, then:
      run = applyAction(run, { type: 'finishFight' });
      break;
    case 'reward':
      run = applyAction(run, { type: 'takeReward', index: 0 }); // or { type: 'skipReward' }
      break;
    case 'rest':
      run = applyAction(run, restHealAmount(run) > 0 || !canRemoveCard(run) ? { type: 'restHeal' } : { type: 'restRemove', index: 0 });
      break;
  }
}
run.outcome; // 'victory' | 'defeat'
```

## Other exports

- Types: `RunState`, `RunPhase`, `RunAction`, `RunMap`, `MapNode`, `NodeType`, `FightRecord`,
  `RewardOffer`, `RunOutcome`, `RunSave`.
- Save limits: `MAX_SAVE_ACTIONS`, `MAX_SAVE_LENGTH`.
- Seeded choices, each a pure function of the seed and the node (useful for tests and the balance
  work): `generateMap(seed)`, `chooseBoss(seed)`, `chooseEnemy(seed, node, bossId, previousEnemyId)`,
  `rewardOfferFor(seed, characterId, node)`, `battleSeedFor(seed, node)`, `tierForRow(row)`,
  `battleOf(record)`. Map, boss, enemies, rewards and battles each use their own stream
  (`RUN_STREAM`), so a choice in one never shifts another.
- Every function takes an optional last `content` argument (default: the bundled content).

Tunable numbers (map shape, node weights, elite and rest rows, minimums, tier rows, heal percent,
reward rarity odds) are in `content/rules.json` under `run`, validated at load.
