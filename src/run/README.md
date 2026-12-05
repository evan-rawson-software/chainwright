# Chainwright run (`src/run`)

The run of DESIGN.md sections 5.1 and 5.2 (gold, shops, events, card upgrades, floors) and 6.1
(Rival nodes, recorded decks, the bundled rival pool and run links) as plain, serialisable state
and pure transitions. Like `src/sim`, it has no DOM, no storage, no clock and no
`Math.random` (enforced by its own tsconfig and `tests/run/purity.test.ts`). Import everything from
`src/run` (the `index.ts`). The UI renders the state, sends actions, and saves the string from
`serializeRun`; it never re-implements a rule: every number, price, availability and reason a
screen shows comes from a query below.

## The loop

```ts
import { createRun, applyAction, tryApplyAction, serializeRun, deserializeRun } from './run';

let run = createRun(seed, 'kessa', { collected, bundled: defaultRivals }); // phase "draft"; rivals: see "Rivals"
run = applyAction(run, { type: 'draftPick', index: 1 });
localStorage.setItem('chainwright.run', serializeRun(run)); // after every choice
```

`applyAction(state, action)` returns a **new** state and never modifies the one it is given. An
illegal action throws a `RunError` whose message says why (`"buyCard: cannot buy Fortify (Needs 70
gold (you have 45))"`). `tryApplyAction` returns `{ ok: true, state }` or `{ ok: false, error }`
instead. Treat states as immutable values; keep the latest one.

`run.actions` lists every action applied since `createRun`, in order (`applyAction` appends a plain
copy; a `reorderDeck` right after another `reorderDeck` replaces it, so dragging cards does not grow
the list). It is what a save stores.

## State

| field | meaning |
|---|---|
| `health`, `maxHealth` | carried from fight to fight; events can change both |
| `gold` | starts at `rules.run.startingGold` (0); fights pay it, shops and events spend it |
| `bonus` | the player's permanent starting bonus from events (`{ block?, might?, thorns?, energy? }`, only positive fields; `{}` = none) |
| `reloadMs` | the player's reload (3000 unless an event changed it; never below `rules.minReloadMs`) |
| `deck` | `DeckEntry[]` in play order: plain card ids, or instances (`{ cardId, upgraded?, durationDeltaMs? }`) for upgraded or duration-changed cards, always in the sim's canonical form (`normalizeInstance`) |
| `floor`, `map`, `bossId`, `bossIds` | the current floor (1-based), its map, its boss, and every floor's boss (chosen at run start) |
| `path` | node ids entered **on this floor**, in order |
| `history` | every fight on every floor (`FightRecord`) |
| `reward` / `shop` / `event` | the state of the current reward, shop or event (null otherwise) |
| `seenEvents` | event ids already presented (never drawn again) |
| `removalsBought` | shop card removals bought this run (each raises the next price) |
| `outcome` | `'victory'` or `'defeat'` in `over` |
| `rivals` | every Rival node of every floor with its opponent (`RivalSlot`: `{ floor, nodeId, snapshot \| null, source }`), fixed at run start. **Never show it**: use `currentRival` once the fight has started |

Every resolved card (for names, text, cost, duration and width) comes from the sim's
`resolveCard(entry)`: an upgraded card is named "Strike+" with its upgraded numbers, a
duration-changed card has its new `durationMs`.

## Phases and actions

| `run.phase` | What the player does | Actions |
|---|---|---|
| `draft` | Opening draft: pick 1 of 3, 6 times. Offer: `currentDraftOffer(run)`; picks so far: `run.deck.length`. | `{ type: 'draftPick', index }` (0..2) |
| `map` | Choose a node: `selectableNodes(run)` (row 1 at the start of a floor, then the current node's `next`). | `{ type: 'chooseNode', nodeId }` |
| `encounter` | At a combat, elite, Rival or boss node, before the fight. Nothing about the opponent is shown. | `{ type: 'startFight' }` |
| `fight` | The battle was simulated at `startFight` and stored; replay it. | `{ type: 'finishFight' }` |
| `reward` | After a win with a card reward: `run.reward.offer` (3 card ids); `run.reward.gold` is what the fight paid. | `{ type: 'takeReward', index }` / `{ type: 'skipReward' }` |
| `rest` | Heal `restHealAmount(run)`, or upgrade a card not yet upgraded (`upgradeableSlots(run)`). | `{ type: 'restHeal' }` / `{ type: 'restUpgrade', index }` (deck slot) |
| `shop` | `shopView(run)`: stock, prices, removal, upgrade, what is affordable and why not. | `{ type: 'buyCard', index }` (stock index) / `{ type: 'buyRemoval', index }` (deck slot) / `{ type: 'buyUpgrade', index }` (deck slot) / `{ type: 'leaveShop' }` |
| `event` | `currentEvent(run)`: the scene, the choices with availability, then the steps. | `{ type: 'chooseEventOption', index }`, then as the step asks: `{ type: 'pickEventCard', index }` (deck slot), `{ type: 'takeEventCard', index }` (offer index), `{ type: 'startFight' }`; finally `{ type: 'leaveEvent' }` |
| `floorCleared` | The floor's boss is beaten and more floors remain; health is already full. `nextFloorInfo(run)`. | `{ type: 'nextFloor' }` |
| `over` | `run.outcome` is `'victory'` or `'defeat'`. | none |

`{ type: 'reorderDeck', deck }` is allowed in every phase in `REORDER_PHASES` (all but `fight` and
`over`, including in the middle of an event). `deck` must hold exactly the same cards (same card,
upgrade and duration change; compared with the sim's `instanceKey`); `moveCard(run.deck, from, to)`
builds one. The fight uses the order at the moment `startFight` is sent.

Flow on a floor: `map` → a node → back to `map`, until the boss:

- combat / elite / rival / boss: `encounter` → `fight` → `reward` (gold paid on `finishFight`) → `map`;
  a loss or a draw goes from `finishFight` straight to `over` with `'defeat'`.
- rest: `rest` → `map`. shop: `shop` (any number of purchases) → `map`.
- event: `event` → (card steps, maybe a fight and its reward) → `event` with `done` → `map`.
- boss win: `reward` (three rares, 80 gold) → `floorCleared` (health restored to full) → `nextFloor`
  → the next floor's `map`; on the last floor → `over` with `'victory'`. With the bundled rules
  (`rules.run.floors` is 3) the run is won by beating the third floor's boss (DESIGN.md 5.2); a
  content with `floors` 1 ends in victory after the first boss, as in Stage 2.

## The map

```ts
run.map;        // { floor: 1, rows: 9, lanes: 4, nodes: MapNode[], bossNodeId: 'boss' }
// MapNode: { id: 'r3l2', floor: 1, row: 3, lane: 2, type: 'combat' | 'elite' | 'rival' | 'rest' | 'event' | 'shop' | 'boss', next: ['r4l1', 'r4l2'] }
```

- Rows 1..9 from the bottom; lanes 0..3 left to right; each row has 2 to 4 nodes. `next` lists the
  connected nodes of the next row, left to right. Connections never cross, so straight lines from
  (lane, row) to (lane, row + 1) are safe to draw.
- Types (DESIGN.md 5.2, 6.1): row 1 all normal combat, row 9 all rest sites; elites in rows 4-8,
  Rival nodes in rows 4-8 (`rules.run.rivals.rows`), rest sites in rows 3-7, shops in rows 3-8,
  events in rows 2-8; never two elites, two Rival nodes, two rest sites or two shops directly
  connected; weights 44 combat / 22 event / 6 elite / 12 rest / 8 shop / 8 rival; at least 1
  elite, 2 rest sites below row 9, 2 events, 1 shop and 1 Rival node per floor.
- Words for every node type: `NODE_TYPE_INFO[type]` (`{ label: 'Rival', noun: 'rival fight',
  description, fight }`); the description never names an opponent. The Rival description says that
  an elite of the floor stands in where no recorded deck is available, and the screens show it as
  it is (the map strip and the step before the fight).
- The boss node is `{ id: 'boss', row: 10, lane: null, type: 'boss', next: [] }`; draw it centred
  above row 9. Its name: `bossOf(run).name`.
- Show every node's type. Never show which enemy a combat or elite node holds, which rival a Rival
  node holds, which event an event node holds, or what a shop stocks (no query exposes any of them
  before the node's fight starts or the node is entered).
- Player position: `currentNode(run)` (null before the floor's first choice), `currentRow(run)`.
  Path taken on this floor: `run.path`. Reachable next: `selectableNodes(run)`.
- Each floor has its own map: `generateMap(seed, content, floor)` (floor 1 by default).

## Fights

```ts
const fight = currentFight(run);       // FightRecord | null: during "fight" and "reward", and in "over" after a loss
const enemy = currentEnemy(run);       // EnemyDef (name, plan, health, kind, bonus …), or null for a rival fight
const rival = currentRival(run);       // RivalView | null: a rival fight's name, character, deck, bonus, reload, health
const opp = currentOpponent(run);      // FightOpponent: either kind in one shape (name, plan, health, deck, bonus, reloadMs)
const result = currentBattle(run);     // BattleResult for the sim's stateAt / battle log
```

A `FightRecord` is `{ floor, nodeId, row, nodeType, eventId, enemyId, rival, enemyBonus, deck,
bonus, reloadMs, battleSeed, healthBefore, maxHealth, healthAfter, winner, endMs, gold, cardReward }`.
`nodeType` is the kind of fight (`combat`, `elite`, `rival`, `boss`; an event's fight is `combat` or
`elite`; a Rival node without a snapshot fights an `elite`), `rival` the rival fought (`{ snapshot,
source, health }`, else null; its `enemyId` is `"rival:<character>"`, never a content id, so use
`fightOpponent(record)` rather than `getEnemy(record.enemyId)`), `eventId` the event that started it (else null), `enemyBonus` the extra starting bonus the
event gave the enemy (on top of its own), `bonus` and `reloadMs` the player's permanent extras used,
`gold` what a win pays (0 when the fight has no standard rewards). The outcome is fixed when the
fight starts; `currentBattle` re-runs the deterministic simulation from the record (cached).
`run.health` changes to `healthAfter`, and `run.gold` rises by `gold`, on `finishFight`.

The enemy always has its starting bonus in the battle (`result.initial.b`), and the player always
has theirs (`result.initial.a`, `result.input.a.bonus`, `result.input.a.reloadMs`).

## Gold

`run.gold`. A won fight pays `fightGoldFor(seed, node, kind)`: 15-25 for a normal fight, 35-45 for
an elite or a rival, 80 for a boss (`rules.run.gold`), fixed by the seed and the node. A rival's
card reward uses the elite rarity odds (`rewardKindOf('rival')` is `'elite'`). An event fight with
standard rewards pays like a fight of its kind at the event's node.

## Shops

```ts
const v = shopView(run)!; // null outside a shop
v.gold;                   // the player's gold
v.items;                  // [{ index, cardId, card: ResolvedCard, price, bought, canBuy, reason }] x5
v.removal;                // { price, bought, canBuy, reason }
v.upgrade;                // { price, bought, canBuy, reason } (Part B)
```

The stock is 3 cards of the character's pool then 2 neutral cards, distinct, with rarity odds
60 / 30 / 10, priced 40 / 70 / 120 by rarity; it is fixed by the seed and the node
(`shopStockFor(seed, characterId, node)`). `buyCard` pays and appends the card to the deck; each
card can be bought once. `buyRemoval` removes the card at a deck slot, once per visit, for
`removalPrice(run)` (60, plus 20 for each removal bought this run); the deck never goes below one
card. `buyUpgrade` upgrades the card at a deck slot, once per visit, for `upgradePrice()` (80,
`rules.run.shop.upgradePrice`; the price does not rise), and only a card that is not yet upgraded
(`upgradeableSlots(run)` lists them; `upgradePreview(entry)` gives the before and after to show). The
removal and the upgrade are separate: a visit can buy both. `reason` is a plain sentence for an
unavailable item (`"Needs 70 gold (you have 45)"`, `"Already bought"`, `"Already bought on this
visit"`, `"Your deck has only one card, and a deck can never be empty"`, `"Every card in your deck is
already upgraded"`).

## Rest sites

`restHealAmount(run)` is what a heal restores (30% of max, rounded down, never above max).
`upgradeableSlots(run)` lists the deck slots that can be upgraded; `canUpgradeCard(run)` says if
any can; `upgradePreview(entry)` gives `{ before, after }` (two `ResolvedCard`s) to show. Card
removal is no longer offered at rest sites (DESIGN.md 5.2).

## Events

Events are data: `content/events.json` holds the events and a `vocabulary` documenting every effect
and requirement. It is validated when the module loads (`validateEvents`): unknown effects,
requirements or fields, bad parameters, unknown card ids, chance odds that do not sum to 100, an
event without a choice free of requirements, a `"same"` with no earlier card-targeting effect, a
random card draw that could find too few cards, and a vocabulary that does not match the engine are
all rejected. A run with plain `Content` uses the bundled events validated against that content
(`eventsOf`); `withEvents(content, rawEventsFile)` attaches others (tests, mods).

**Drawing.** Entering an event node draws, by the seed and the node, one event among those whose own
`requires` hold now and which the run has not seen (`chooseEvent`). If every such event has been
seen, it draws among those whose requirements hold (repeats are better than an empty node).

**Choosing.**

```ts
const v = currentEvent(run)!;   // null outside an event
v.event;                        // EventDef: id, name, text, choices
v.choices;                      // [{ index, label, summary, available, reason }]
v.chosen;                       // null until a choice is made
v.outcomes;                     // the choice's outcome text, then each chance branch's
v.step;                         // what the event waits for, or null
v.log;                          // EventLogEntry[]: what happened (health, gold, cards, bonuses, fight result)
v.done;                         // every effect resolved: leaveEvent goes back to the map
```

A choice is unavailable, with a plain `reason`, when a requirement is not met (`"Needs 50 gold
(you have 20)"`, `"Needs more than 8 health (you have 8)"`, `"Needs at least 1 Nettle card that is
not upgraded in your deck (you have 0)"`), when it could need more gold than the player has, or when
any outcome of it could take health (or maximum health) to 0: an event never ends a run on its own
(a fight it starts can). `choiceStatus(run, choice)` gives the same for any choice.

**Steps.** `chooseEventOption` applies the choice's effects in order until one needs the player:

| `v.step.kind` | Query | Action |
|---|---|---|
| `chooseCard` (remove, upgrade, duplicate, transform or change the duration of a card of your choice) | `pendingCardChoice(run)`: `{ op, remaining, eligible, filter, amountMs, previews }`; `previews[i]` is `{ slot, before, after }` (`after` for an upgrade or a duration change, else null); `describeFilter(filter)` in words | `{ type: 'pickEventCard', index: slot }` (one of `eligible`) |
| `takeCard` (a draft-style pick of 1 of N, no skip) | `pendingCardOffer(run)`: `{ offer, remaining }` | `{ type: 'takeEventCard', index }` |
| `fight` | the outcome text is already in `v.outcomes`; the deck can still be reordered | `{ type: 'startFight' }` |

After the last step the remaining effects run; when none are left `v.done` is true and
`leaveEvent` returns to the map. Each step is an action in `run.actions`, so a save made between
steps resumes exactly there.

**Effects** (`EVENT_EFFECT_OPS`): `heal`, `loseHealth`, `changeMaxHealth` (a gain also heals that
much; a loss only lowers health above the new maximum), `gainGold`, `loseGold`, `addCard`,
`addRandomCard` (count, choiceOf, rarity, pool, type; drawn as a draft offer would be),
`removeCard`, `upgradeCard`, `duplicateCard` (the copy, upgrade and duration change included, goes
right after the original), `transformCard` (a random different card drawn like a draft offer, in
the same place, plain), `changeDuration` (in 100ms steps, never below 0.1s, kept through
upgrades), `fight`, `chance` (one weighted outcome; each chance in an event has its own seed
stream, so the result is fixed by the seed and the node), `startingBonus` (adds to `run.bonus`,
each field capped at `rules.statCap`), `changeReload` (adds to `run.reloadMs`, never below
`rules.minReloadMs`). Card-targeting effects have a `mode`: `choose` (a step), `random` (uniform
among eligible cards, from the event's own generator, picked over the eligible cards sorted by
`instanceKey` so the deck's order cannot steer which cards are hit) or `same` (the cards the previous
card-targeting effect of the choice targeted, followed through any reorder). Fewer eligible cards
than `count` affects all of them; none does nothing; the deck never goes below one card.

**Event fights.** The enemy is drawn like a node fight of the stated kind in the event's row and
floor (`chooseEventEnemy`), never the previous fight's enemy, with the event's `enemyBonus` added to
its own. With `standardRewards`, a win pays the kind's gold and offers the kind's card reward (the
`reward` phase); then the `onWin` effects run back in the `event` phase. A loss or a draw ends the
run.

**Requirements** (`EVENT_REQUIREMENT_KINDS`): `character`, `floor`, `goldAtLeast`, `healthAbove`
(strictly above), `deckHasCards` (at least N cards matching a filter). Card filters (`matchesFilter`)
test the card's current, resolved type, owner, rarity, duration and upgrade.

## Permanent player effects and the forecast

```ts
playerExtras(run);           // { bonus?, reloadMs? }: what simulateBattle, forecastPass and passLengthMs need
deckFizzles(run);            // first-pass fizzles of run.deck with the player's real extras and current health
firstPassFizzles(deck, extras); // the same for any deck (firstPassFizzles(deck) without extras)
forecastPass(run.deck, playerExtras(run));   // the sim's forecast, matching the real fight
passLengthMs(run.deck, playerExtras(run));   // pass length including the player's own reload
```

## Floors

`rules.run.floors` (3 in the bundled rules, at most `MAX_FLOORS` = 4) sets the number of floors.
Each enemy has an optional `floor` (default 1); a floor's normal enemies, elites and bosses are those
on that floor (`enemiesOnFloor`), and content validation requires a full roster on every floor.
`bossIds[f - 1]` is floor f's boss, chosen at run start (`chooseBoss(seed, content, floor)`).
`floorCount()`, `bossForFloor(run, floor)` and, in `floorCleared`, `nextFloorInfo(run)` (`{ floor,
boss }`) serve the top bar and the between-floors screen. Event `floor` requirements use
`run.floor`.

## Saving

```ts
localStorage.setItem(KEY, serializeRun(run));
const loaded = deserializeRun(localStorage.getItem(KEY) ?? '');
if (loaded.ok) run = loaded.state;
else { showMessage(loaded.error); localStorage.removeItem(KEY); } // e.g. "Saved run is version 4; this game reads version 5."
```

A save is an action log:
`{ format: 'chainwright-run', version: 5, seed, characterId, rivals, actions, check }`, where
`rivals` is `run.rivals` (the opponents chosen for its Rival nodes at run start: inputs, like the
seed), `actions` is `run.actions` and `check` is a short hash of the state those actions lead to.
`deserializeRun` checks the rivals strictly (exactly one entry per Rival node of the run's maps, in
order; each snapshot legal by `validateRivalSnapshot` and already in stored form, on its node's
floor, with a matching source, none used twice), then replays the actions through `applyAction`
from the run those rivals start, so a loaded state is
one the rules can reach by construction (no edited health or gold, no cards that were never offered
or bought, no upgrade never earned, no re-rolled fight, shop, event or gamble). It never throws, and
rejects with a clear message: anything not valid JSON, another format or version (versions 1 to 4
are not read: version 5 added Rival nodes, which change every map, and the save's `rivals`; version
4 added the shop's `buyUpgrade` action, and Part B's larger card pool changes what an older save's
draft picks would take), invalid rivals (`"Saved run has invalid rivals (rivals: …)"`), unknown or mistyped fields (in the save, in an action, or in a deck instance in a
reorder), more than `MAX_SAVE_ACTIONS` actions or more than `MAX_SAVE_LENGTH` characters of text,
any action the rules refuse at its point in the replay (`"Saved action 9 is not allowed
(startFight: …)"`), and a replay that does not end at the saved `check` (a save made with other game
content). Mid-event steps, shops and the between-floors step are all ordinary actions, so a save
made anywhere resumes exactly there. Abandoning a run is just deleting the save.

The saved run in the browser contains the run's rivals from the start, so a player who reads their
own save can learn who waits at each Rival node before reaching it, in the same way that the seed
in the save already determines every enemy, reward, shop and event. This is accepted: the screens
never show it, and nothing a player learns this way changes what the rules allow.

## Rivals (DESIGN.md 6.1)

A **snapshot** (`RivalSnapshot`) is one recorded deck:
`{ characterId, floor, row, deck, bonus, reloadMs, name }` (the deck in play order as canonical
`DeckEntry`s, the permanent starting bonus with only positive fields, the reload in ms, and a display
name of at most 20 characters).

- **Legality** (`validateRivalSnapshot(raw)` → `{ ok: true, value }` or `{ ok: false, errors }`,
  each error `"<path>: <plain sentence>"`; `rivalSnapshotProblems(raw)` gives the sentences alone;
  never throws, never trusts its input; `value` is a fresh copy safe to store). The shape first: a
  known character; floor 1..`rules.run.floors`; row in `rules.run.rivals.rows` (4-8); 1 to 40 cards
  (`rules.run.rivals.deckSize`); at most 6 copies of any one card, counted by card id whatever its
  upgrade or duration change (`rules.run.rivals.maxCopies`; `"it has 7 copies of Parry; a deck may
  have at most 6 copies of one card"`); every card known and in that character's pool or the neutral pool;
  every instance valid and canonical (`{ cardId: 'x' }` or `upgraded: false` are refused: write
  `'x'`); a reload between `rivalBounds().reloadMs` (1.0s to 3.0s); no unknown or missing fields;
  the name a string (sanitised in the copy); each starting bonus field a whole number from 1 to
  `rules.statCap` (`"its starting Might is 10000, more than the most any stat can be (9999)"`). Then **depth** (`legality.ts`, DESIGN.md 6.1): the
  snapshot must be something a run could have had by its floor and row.
  - Its starting bonus, reload and duration changes must be explained *together* by event choices
    that character could have met by then. Every event choice is expanded into what that one choice
    grants (each gamble outcome, a fight's win effects included). A set of choices must sum exactly
    to the bonus and the reload, its duration changes must spread over the changed cards (each
    card's change reachable from the amounts events grant, a clamp at 0.1s included, and a copy made
    by Twin Moulds carrying its original's change), and the events must fit the event nodes the run
    could have entered before that floor and row (one per row of `rules.run.eventRows` on earlier
    floors and earlier rows of its floor), within each event's character and floor restrictions,
    and with no event met twice until every event eligible on that floor has been seen (the draw
    rule). This search is exact over the event content; it is bounded and small.
  - No more cards, and no more upgraded cards, than the opening draft and the nodes before could
    supply (a reward card per fight, five shop cards and one upgrade per shop within the most gold
    those rows could pay, a rest site's upgrade, the most an eligible event choice adds or
    upgrades). This part is generous: each row counts as whichever node supplies most.
  - Deliberately generous (documented in `legality.ts`): state requirements (gold, health, deck)
    are assumed met, health-gated events never block repeats, the map's adjacency rules are
    ignored, and events may come in any order.
  - `depthLimits(character, floor, row)` gives each part's limit alone (event visits, cards,
    upgraded cards, each bonus field, the shortest reload, one card's duration change), for screens
    and reports; `depthProblem(snapshot)` the reason a shaped snapshot fails. With the bundled
    content, floor 1 row 4 allows 2 event visits (13 cards, 2 upgraded, Might 1 or energy 1 or a
    2.5s reload, one -0.3s or +0.5s card change); floor 3 row 8 allows 20 (40 cards; e.g. Thorns 16
    for Orrin, energy 2, a 2.0s reload, -2.4s..+4.0s on one card, but not all of them at once).
  - Reasons are plain sentences: `"it starts with Might 3, more than Kessa's events could grant by
    floor 1, row 8"`, `"its starting bonus, reload and duration changes together need more events
    than Kessa could meet by floor 1, row 4"`, `"card 2, Shield Wall, is not one of Kessa's cards or
    a neutral card"`.
- **Names** (`sanitizeRivalName(raw)`): plain text (show it with `textContent`, never as HTML):
  white space collapsed, control and format characters removed (bidi overrides, zero-width
  spaces), invisible letters and marks removed (Hangul fillers, the braille blank, U+034F …), at
  most `MAX_MARKS_PER_CHARACTER` (2) combining marks on a letter, a zero-width joiner kept only
  between two emoji (a family emoji stays one), at most 20 characters as a reader sees them (an
  accented letter or a whole emoji is one; never split) and `MAX_RIVAL_NAME_BYTES` (200) bytes;
  `"A rival"` when nothing visible is left. Right-to-left and other scripts are kept.
- **Recording**: every fight already records the player's deck, bonus and reload
  (`FightRecord`). `shareableSnapshots(run, name)` gives the run's shareable snapshots: the first
  fight of each row 4-8 on each floor, one per floor and row, legal ones only (a deck over 40
  cards is left out), in floor and row order.
- **The bundled pool**: `defaultRivals`, the generated and the contributed pools combined.
  - `generatedRivals` (`content/rivals.json`, validated when the module loads with
    `validateRivalPool`: every snapshot legal and in stored form, no duplicates). It is generated by
    `npm run rivals:generate` (deterministic), which writes only this file; never edit it by hand.
    If a content change makes it invalid (the module then fails to load), replace the file with
    `{ "rivals": [] }` and regenerate.
  - `contributedRivals` (`content/rivals-contributed.json`, Part B: decks players submitted through
    GitHub and the owner merged; docs/SUBMISSIONS.md): `{ about?, rivals: [{ issue, rival }] }`,
    oldest first, read tolerantly when the module loads with `readContributedPool(raw, content?)`
    (never throws): an entry is kept only if it passes the same strict snapshot validation, has a
    positive whole issue number, repeats no earlier deck and fits within `BUNDLED_PER_SLOT` per slot
    (past that the oldest go). Every entry left out is listed in `contributedRivalsDropped`
    (`DroppedContribution`: `index`, `issue`, `name`, `reason`), so a content change that makes an
    entry illegal costs that one deck, not the module. The strict `validateContributedPool` and
    `loadContributedPool` (which throws a `ContentError`) remain for checks: one test,
    tests/submissions/contributed.test.ts, fails while the file has an entry the game leaves out, and
    the next collection removes it (docs/SUBMISSIONS.md, "After a content change"). Written only by
    the collection workflow (`scripts/submissions/contributed.ts`); to remove a deck, delete its entry.
  - **Sharing a slot** (`combineRivalPools(generated, contributed, perSlot = BUNDLED_PER_SLOT)`):
    a slot is a character, floor and row (`rivalSlotKey`), and holds at most `BUNDLED_PER_SLOT` (3)
    bundled snapshots, which is also what the generator keeps per slot. Contributed snapshots fill a
    slot first (the newest, i.e. the last in the file, when there are more), and generated ones fill
    the places left, in file order; a generated snapshot identical to a contributed one counts once.
    So a contributed deck is met exactly as often as the generated deck it displaces, the pool never
    grows past 3 per slot, and slots without contributions are unchanged. The result lists the kept
    generated snapshots, then the kept contributed ones; `planRivals` stays a pure function of the
    seed and these lists.
- **Opponents at run start**: `createRun(seed, character, { collected, bundled })` calls
  `planRivals`: Rival nodes are taken floor by floor, row by row, left to right; each gets an unused
  snapshot recorded on its floor, from `collected` if that list has any for the floor (collected
  rivals are preferred whatever their row), else from `bundled`; among those, one at the nearest
  row, drawn by the seed and the node when several are equally near. Identical snapshots (same
  `rivalKey`: everything but the name) count once; illegal snapshots are ignored. A node left
  without one (or every node, with no rivals at all) fights one of its floor's elites, exactly as an
  elite node would (`nodeType: 'elite'`). The result is stored in `run.rivals`, so changing either
  list later never changes the run.
- **The fight**: entering a Rival node gives the usual `encounter`; nothing about the opponent is
  exposed (`currentRival`, `currentOpponent`, `currentEnemy` are null). `startFight` records a
  `nodeType: 'rival'` fight against the snapshot's deck, bonus and reload, with health
  `rivalHealthFor(floor, row)` (`rules.run.rivals.health`, by the node's floor and row). Its result
  is fixed then; a loss or a draw ends the run; a win pays an elite's gold and offers an elite's
  card reward. From then on `currentRival(run)` (during `fight`, `reward`, and `over` after losing
  to it) gives `{ name, characterId, characterName, characterTitle, recordedFloor, recordedRow,
  deck, bonus, reloadMs, health, source }`; `rivalOfFight(record)` and `fightOpponent(record)` do
  the same for any recorded fight. `rivalNodeCounts(run)` says how many of this floor's Rival nodes
  hold recorded decks (not which).
- **Run links**: `runLinkPayload(run, name)` encodes the run's shareable snapshots and the name
  (null when there are none); `encodeRunLink(snapshots, name)` encodes any legal set (1 to
  `MAX_LINK_SNAPSHOTS` = 20, one per floor and row). The payload is `cw1.` plus unpadded base64url
  (`A-Z a-z 0-9 - _` only), about 1,100 characters for a full three-floor run; put it in a URL
  fragment or query value as it is. Card ids travel as text, so a link survives cards being added.
  `decodeRunLink(text)` never throws: `{ ok: true, name, snapshots }` (every snapshot validated,
  named with the link's sanitised name) or `{ ok: false, reason }` with a sentence for the player
  (`"This link was made by a newer version of the game, so this version cannot read it."`, `"This
  link is incomplete. Check that you copied all of it."`, `"The third deck in this link cannot be
  used: it has 23 cards, but a run can have at most 13 by floor 1, row 4."`). Input over
  `MAX_LINK_LENGTH` (8,000) is refused before anything else is read.
- **Collected rivals** live in the browser, separate from the save. `validateRivalList(raw, content?,
  cap = MAX_COLLECTED_RIVALS)` reads a stored list, oldest first, and returns `{ rivals, invalid,
  duplicates, overCap, rejected }`: the legal, distinct rivals (the newest `cap` of them), how many
  entries were dropped as not legal, as repeats of an earlier entry, and as older than the newest
  `cap`, and the first reasons for the invalid ones. The cap applies wherever a collected list is
  accepted: `planRivals` (and so `createRun`) uses only the newest 300 collected rivals.
  `mergeCollectedRivals(list, decoded.snapshots)` adds new ones, de-duplicated by `rivalKey` (an
  existing copy wins), keeping at most `MAX_COLLECTED_RIVALS` (300; the oldest go first), and reports
  `{ added, duplicates, invalid, dropped }`.

```ts
import {
  createRun, applyAction, defaultRivals, currentNode, currentRival, NODE_TYPE_INFO, runLinkPayload,
  decodeRunLink, mergeCollectedRivals, validateRivalList, sanitizeRivalName,
} from './run';

// Starting a run: the rivals collected in this browser, then the bundled pool.
const collected = validateRivalList(JSON.parse(localStorage.getItem('chainwright.rivals') ?? '[]')).rivals;
let run = createRun(seed, 'nettle', { collected, bundled: defaultRivals });

// On the map a Rival node shows NODE_TYPE_INFO.rival.label ("Rival") and its description.
// Entering it: phase "encounter", and nothing about the opponent yet.
run = applyAction(run, { type: 'chooseNode', nodeId: rivalNodeId });
currentRival(run);                                  // null
run = applyAction(run, { type: 'startFight' });     // the result is fixed now
const r = currentRival(run)!;                       // { name: 'Tamsin Reed', characterName: 'Orrin', characterTitle: 'the Warden', deck, health: 14, … }
heading.textContent = `${r.name} (${r.characterName}, ${r.characterTitle})`;
run = applyAction(run, { type: 'finishFight' });    // a win: "reward" with an elite's odds and gold; a loss: "over"
// After the fight the screen can list r.deck (resolveCard for each entry).

// When the run ends: a link to share.
const payload = runLinkPayload(run, sanitizeRivalName(nameInput.value)); // 'cw1.C1RhbXNp…' or null
if (payload) shareUrl = `${location.origin}${location.pathname}#rivals=${payload}`;

// Opening a link: show who it is from and how many decks, ask, then add them.
const got = decodeRunLink(fragmentValue);
if (!got.ok) showMessage(got.reason);               // e.g. "The link is damaged or cut short."
else if (await confirm(`Add ${got.snapshots.length} decks from ${got.name}?`)) {
  const merged = mergeCollectedRivals(collected, got.snapshots);
  localStorage.setItem('chainwright.rivals', JSON.stringify(merged.rivals));
  showMessage(`${merged.added} added, ${merged.duplicates} already collected.`);
}
```

## A worked example

A shop, an event with a card choice, an event fight, and a rest-site upgrade.

```ts
import {
  createRun, applyAction, selectableNodes, getNode, shopView, currentEvent, pendingCardChoice,
  pendingCardOffer, upgradeableSlots, upgradePreview, restHealAmount, describeFilter,
} from './run';
import { resolveCard } from './sim';

let run = createRun(20261202, 'orrin');
while (run.phase === 'draft') run = applyAction(run, { type: 'draftPick', index: 0 });

// The map: prefer a shop, then an event, then a rest site.
const go = (types: string[]) => {
  const options = selectableNodes(run).map((id) => getNode(run, id));
  const pick = types.map((t) => options.find((n) => n.type === t)).find(Boolean) ?? options[0]!;
  run = applyAction(run, { type: 'chooseNode', nodeId: pick.id });
};

while (run.phase !== 'over') {
  switch (run.phase) {
    case 'map':
      go(['shop', 'event', 'rest']);
      break;
    case 'encounter':
      run = applyAction(run, { type: 'startFight' });
      break;
    case 'fight':
      // replay currentBattle(run) with the sim's stateAt, then:
      run = applyAction(run, { type: 'finishFight' }); // gold is paid here on a win
      break;
    case 'reward':
      run = applyAction(run, { type: 'takeReward', index: 0 });
      break;

    case 'shop': {
      const shop = shopView(run)!;
      // e.g. "Fortify, 70 gold: Needs 70 gold (you have 45)"
      for (const it of shop.items) console.log(`${it.card.name}, ${it.price} gold${it.canBuy ? '' : `: ${it.reason}`}`);
      const buy = shop.items.find((i) => i.canBuy);
      if (buy) run = applyAction(run, { type: 'buyCard', index: buy.index });      // to the end of the deck
      else if (shopView(run)!.removal.canBuy) run = applyAction(run, { type: 'buyRemoval', index: 0 });
      if (shopView(run)!.upgrade.canBuy) run = applyAction(run, { type: 'buyUpgrade', index: upgradeableSlots(run)[0]! });
      run = applyAction(run, { type: 'leaveShop' });
      break;
    }

    case 'event': {
      const ev = currentEvent(run)!;
      if (ev.chosen === null) {
        // Show ev.event.text, then every choice; disabled ones with c.reason.
        const c = ev.choices.find((x) => x.available)!;   // there is always one
        run = applyAction(run, { type: 'chooseEventOption', index: c.index });
      } else if (ev.step?.kind === 'chooseCard') {
        // e.g. The Bellfounder's Yard: "Choose a card: upgrade it, and it takes 0.5s longer to play."
        const choice = pendingCardChoice(run)!;          // { op: 'upgradeCard', eligible: [0, 2, …], previews }
        const p = choice.previews[0]!;                   // show p.before and p.after side by side
        console.log(`${p.before.name} → ${p.after?.name}`, choice.filter ? describeFilter(choice.filter) : '');
        run = applyAction(run, { type: 'pickEventCard', index: p.slot });
        // The next effect ("same", +500ms) applied at once: the card is now
        // { cardId: 'slam', upgraded: true, durationDeltaMs: 500 } and resolveCard shows "Slam+", 2.0s.
      } else if (ev.step?.kind === 'takeCard') {
        run = applyAction(run, { type: 'takeEventCard', index: 0 }); // pendingCardOffer(run)!.offer
      } else if (ev.step?.kind === 'fight') {
        // e.g. The Ring at Slag Pit: ev.outcomes[0] is "The crowd goes quiet as you duck under the rope."
        run = applyAction(run, { type: 'startFight' });   // phase "fight": the result is fixed now
        // finishFight: a loss ends the run; a win runs onWin (+75 gold) and returns to "event",
        // or with standard rewards goes to "reward" first, then back to "event".
      } else {
        // ev.done: show ev.outcomes and ev.log ("Gained 75 gold", "Slam upgraded to Slam+", …)
        run = applyAction(run, { type: 'leaveEvent' });
      }
      break;
    }

    case 'rest': {
      const slots = upgradeableSlots(run);
      if (restHealAmount(run) >= 15 || slots.length === 0) {
        run = applyAction(run, { type: 'restHeal' });
      } else {
        const { before, after } = upgradePreview(run.deck[slots[0]!]!); // "Shield Wall" → "Shield Wall+"
        console.log(`${before.name}: ${before.text} → ${after.name}: ${after.text}`);
        run = applyAction(run, { type: 'restUpgrade', index: slots[0]! });
      }
      break;
    }

    case 'floorCleared':
      run = applyAction(run, { type: 'nextFloor' }); // health is already full
      break;
  }
}
run.outcome; // 'victory' | 'defeat'
```

## Other exports

- Types: `RunState`, `RunPhase`, `RunAction`, `RunMap`, `MapNode`, `NodeType`, `FightNodeType`,
  `NodeTypeInfo`, `RivalSnapshot`, `RivalPools`, `RivalSlot`, `RivalSource`, `RivalFight`,
  `RivalView`, `FightOpponent`, `RivalBounds`, `DepthLimits`, `DepthBudget`, `RivalListResult`, `MergeResult`, `RunLinkResult`, `FightRecord`,
  `RewardOffer`, `RunOutcome`, `RunSave`, `ShopState`, `ShopItem`, `ShopView`, `ShopItemView`,
  `EventDef`, `EventChoiceDef`, `EventEffect`, `EventRequirement`, `CardFilter`, `EventState`,
  `EventStep`, `EventLogEntry`, `EventView`, `EventChoiceView`, `CardChoiceView`, `ChoiceStatus`,
  `RunContent`, `CardDrawSpec`.
- Save limits: `MAX_SAVE_ACTIONS`, `MAX_SAVE_LENGTH`.
- Rivals: `defaultRivals`, `generatedRivals`, `contributedRivals`, `contributedRivalsDropped`,
  `combineRivalPools`, `readContributedPool`, `validateContributedPool`, `loadContributedPool`,
  `rivalSlotKey`, `BUNDLED_PER_SLOT`, `ContributedRival`, `DroppedContribution`, `validateRivalSnapshot`, `rivalSnapshotProblems`, `isLegalRivalSnapshot`,
  `rivalBounds`, `depthLimits`, `depthBudget`, `depthProblem`, `MAX_MARKS_PER_CHARACTER`,
  `MAX_RIVAL_NAME_BYTES`,
  `rivalKey`, `sanitizeRivalName`, `shareableSnapshots`, `planRivals`, `rivalNodesOf`,
  `rivalHealthFor`, `validateRivalPool`, `loadRivalPool`, `validateRivalList`,
  `mergeCollectedRivals`, `currentRival`, `currentOpponent`, `rivalOfFight`, `fightOpponent`,
  `rivalNodeCounts`, `NODE_TYPE_INFO`, `RIVAL_ENEMY_PREFIX`, `RIVAL_CHARACTERS`,
  `RIVAL_NAME_FALLBACK`, `MAX_RIVAL_NAME_LENGTH`, `MAX_RAW_RIVAL_NAME_LENGTH`,
  `MAX_COLLECTED_RIVALS`; run links: `encodeRunLink`, `decodeRunLink`, `runLinkPayload`,
  `RUN_LINK_VERSION`, `RUN_LINK_PREFIX`, `MAX_LINK_LENGTH`, `MAX_LINK_SNAPSHOTS`,
  `MAX_LINK_NAME_BYTES`.
- Seeded choices, each a pure function of the seed and the node (useful for tests and the balance
  work): `generateMap(seed, content?, floor?)`, `chooseBoss(seed, content?, floor?)`,
  `chooseEnemy(seed, node, bossId, previousEnemyId)`, `chooseEventEnemy(seed, node, kind,
  previousEnemyId)`, `rewardOfferFor(seed, characterId, node)`, `rewardOfferForKind(…, kind)`,
  `battleSeedFor(seed, node)`, `fightGoldFor(seed, node, kind)`, `shopStockFor(seed, characterId,
  node)`, `tierForRow(row)`, `rewardKindOf(kind)`, `battleOf(record)`, `drawCard` / `drawDistinctCards` /
  `drawCandidates`. Map, bosses, enemies, rewards, battles, gold, shops, event draws, event random
  cards and targets, each event gamble and each Rival node's choice use their own streams (`RUN_STREAM`; node keys include
  the floor), so a choice in one never shifts another.
- Event helpers: `eventsOf`, `getEvent`, `defaultEvents`, `validateEvents`, `loadEvents`,
  `withEvents`, `matchesFilter`, `describeFilter`, `requirementProblem`, `requirementsProblem`,
  `choiceStatus`, `chooseEvent`, `eligibleSlots`, `EVENT_EFFECT_OPS`, `EVENT_REQUIREMENT_KINDS`,
  `CARD_OPS`.
- `addBonus`, `isEmptyBonus` (starting bonuses), `cardPrice`, `removalPrice`, `upgradePrice`.
- Every function takes an optional `content` argument (default: the bundled content), last except
  in `generateMap` and `chooseBoss`, where the floor follows it, and `validateRivalSnapshot`, where
  an error-message path follows it. `createRun(seed, character, content?)` and
  `createRun(seed, character, rivals, content?)` both work.

Tunable numbers are in `content/rules.json` under `run`, validated at load: floors, map shape,
node weights, the rows each type may use, per-floor minimums, tier rows, heal percent, reward
rarity odds, starting gold, gold per fight kind, and the shop (cards per pool, rarity odds, prices,
removal price and step, upgrade price), and `rivals` (`rows`: the Rival node rows and the rows a
snapshot may come from; `minPerFloor`; `deckSize`: a legal snapshot's 1 to 40 cards; `maxCopies`: the most copies of one card it may hold, 6; `health`: the
rival's health by floor and row, `health[floor - 1][row - rows.from]`; a first draft, for tuning).
