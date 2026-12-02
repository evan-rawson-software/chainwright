# Chainwright run (`src/run`)

The run of DESIGN.md sections 5.1 and 5.2 (gold, shops, events, card upgrades, floors) as plain,
serialisable state and pure transitions. Like `src/sim`, it has no DOM, no storage, no clock and no
`Math.random` (enforced by its own tsconfig and `tests/run/purity.test.ts`). Import everything from
`src/run` (the `index.ts`). The UI renders the state, sends actions, and saves the string from
`serializeRun`; it never re-implements a rule: every number, price, availability and reason a
screen shows comes from a query below.

## The loop

```ts
import { createRun, applyAction, tryApplyAction, serializeRun, deserializeRun } from './run';

let run = createRun(seed, 'kessa');          // phase "draft"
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

Every resolved card (for names, text, cost, duration and width) comes from the sim's
`resolveCard(entry)`: an upgraded card is named "Strike+" with its upgraded numbers, a
duration-changed card has its new `durationMs`.

## Phases and actions

| `run.phase` | What the player does | Actions |
|---|---|---|
| `draft` | Opening draft: pick 1 of 3, 6 times. Offer: `currentDraftOffer(run)`; picks so far: `run.deck.length`. | `{ type: 'draftPick', index }` (0..2) |
| `map` | Choose a node: `selectableNodes(run)` (row 1 at the start of a floor, then the current node's `next`). | `{ type: 'chooseNode', nodeId }` |
| `encounter` | At a combat, elite or boss node, before the fight. | `{ type: 'startFight' }` |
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

- combat / elite / boss: `encounter` → `fight` → `reward` (gold paid on `finishFight`) → `map`; a loss
  or a draw goes from `finishFight` straight to `over` with `'defeat'`.
- rest: `rest` → `map`. shop: `shop` (any number of purchases) → `map`.
- event: `event` → (card steps, maybe a fight and its reward) → `event` with `done` → `map`.
- boss win: `reward` (three rares, 80 gold) → `floorCleared` (health restored to full) → `nextFloor`
  → the next floor's `map`; on the last floor → `over` with `'victory'`. With the bundled rules
  (`rules.run.floors` is 3) the run is won by beating the third floor's boss (DESIGN.md 5.2); a
  content with `floors` 1 ends in victory after the first boss, as in Stage 2.

## The map

```ts
run.map;        // { floor: 1, rows: 9, lanes: 4, nodes: MapNode[], bossNodeId: 'boss' }
// MapNode: { id: 'r3l2', floor: 1, row: 3, lane: 2, type: 'combat' | 'elite' | 'rest' | 'event' | 'shop' | 'boss', next: ['r4l1', 'r4l2'] }
```

- Rows 1..9 from the bottom; lanes 0..3 left to right; each row has 2 to 4 nodes. `next` lists the
  connected nodes of the next row, left to right. Connections never cross, so straight lines from
  (lane, row) to (lane, row + 1) are safe to draw.
- Types (DESIGN.md 5.2): row 1 all normal combat, row 9 all rest sites; elites in rows 4-8, rest
  sites in rows 3-7, shops in rows 3-8, events in rows 2-8; never two elites, two rest sites or two
  shops directly connected; weights 45 combat / 22 event / 12 elite / 12 rest / 9 shop; at least 2
  elites, 2 rest sites below row 9, 2 events and 1 shop per floor.
- The boss node is `{ id: 'boss', row: 10, lane: null, type: 'boss', next: [] }`; draw it centred
  above row 9. Its name: `bossOf(run).name`.
- Show every node's type. Never show which enemy a combat or elite node holds, which event an event
  node holds, or what a shop stocks (none is decided until the node is entered).
- Player position: `currentNode(run)` (null before the floor's first choice), `currentRow(run)`.
  Path taken on this floor: `run.path`. Reachable next: `selectableNodes(run)`.
- Each floor has its own map: `generateMap(seed, content, floor)` (floor 1 by default).

## Fights

```ts
const fight = currentFight(run);   // FightRecord | null: during "fight" and "reward", and in "over" after a loss
const enemy = currentEnemy(run);   // EnemyDef: name, plan, health, kind, bonus …
const result = currentBattle(run); // BattleResult for the sim's stateAt / battle log
```

A `FightRecord` is `{ floor, nodeId, row, nodeType, eventId, enemyId, enemyBonus, deck, bonus,
reloadMs, battleSeed, healthBefore, maxHealth, healthAfter, winner, endMs, gold, cardReward }`.
`nodeType` is the kind of fight (`combat`, `elite`, `boss`; an event's fight is `combat` or
`elite`), `eventId` the event that started it (else null), `enemyBonus` the extra starting bonus the
event gave the enemy (on top of its own), `bonus` and `reloadMs` the player's permanent extras used,
`gold` what a win pays (0 when the fight has no standard rewards). The outcome is fixed when the
fight starts; `currentBattle` re-runs the deterministic simulation from the record (cached).
`run.health` changes to `healthAfter`, and `run.gold` rises by `gold`, on `finishFight`.

The enemy always has its starting bonus in the battle (`result.initial.b`), and the player always
has theirs (`result.initial.a`, `result.input.a.bonus`, `result.input.a.reloadMs`).

## Gold

`run.gold`. A won fight pays `fightGoldFor(seed, node, kind)`: 15-25 for a normal fight, 35-45 for
an elite, 80 for a boss (`rules.run.gold`), fixed by the seed and the node. An event fight with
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
deckFizzles(run);            // first-pass fizzles of run.deck with the player's real extras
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
else { showMessage(loaded.error); localStorage.removeItem(KEY); } // e.g. "Saved run is version 3; this game reads version 4."
```

A save is an action log:
`{ format: 'chainwright-run', version: 4, seed, characterId, actions, check }`, where `actions` is
`run.actions` and `check` is a short hash of the state those actions lead to. `deserializeRun`
replays the actions through `applyAction` from `createRun(seed, characterId)`, so a loaded state is
one the rules can reach by construction (no edited health or gold, no cards that were never offered
or bought, no upgrade never earned, no re-rolled fight, shop, event or gamble). It never throws, and
rejects with a clear message: anything not valid JSON, another format or version (versions 1 to 3
are not read: version 4 added the shop's `buyUpgrade` action, and Part B's larger card pool changes
what an older save's draft picks would take), unknown or mistyped fields (in the save, in an action, or in a deck instance in a
reorder), more than `MAX_SAVE_ACTIONS` actions or more than `MAX_SAVE_LENGTH` characters of text,
any action the rules refuse at its point in the replay (`"Saved action 9 is not allowed
(startFight: …)"`), and a replay that does not end at the saved `check` (a save made with other game
content). Mid-event steps, shops and the between-floors step are all ordinary actions, so a save
made anywhere resumes exactly there. Abandoning a run is just deleting the save.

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

- Types: `RunState`, `RunPhase`, `RunAction`, `RunMap`, `MapNode`, `NodeType`, `FightRecord`,
  `RewardOffer`, `RunOutcome`, `RunSave`, `ShopState`, `ShopItem`, `ShopView`, `ShopItemView`,
  `EventDef`, `EventChoiceDef`, `EventEffect`, `EventRequirement`, `CardFilter`, `EventState`,
  `EventStep`, `EventLogEntry`, `EventView`, `EventChoiceView`, `CardChoiceView`, `ChoiceStatus`,
  `RunContent`, `CardDrawSpec`.
- Save limits: `MAX_SAVE_ACTIONS`, `MAX_SAVE_LENGTH`.
- Seeded choices, each a pure function of the seed and the node (useful for tests and the balance
  work): `generateMap(seed, content?, floor?)`, `chooseBoss(seed, content?, floor?)`,
  `chooseEnemy(seed, node, bossId, previousEnemyId)`, `chooseEventEnemy(seed, node, kind,
  previousEnemyId)`, `rewardOfferFor(seed, characterId, node)`, `rewardOfferForKind(…, kind)`,
  `battleSeedFor(seed, node)`, `fightGoldFor(seed, node, kind)`, `shopStockFor(seed, characterId,
  node)`, `tierForRow(row)`, `battleOf(record)`, `drawCard` / `drawDistinctCards` /
  `drawCandidates`. Map, bosses, enemies, rewards, battles, gold, shops, event draws, event random
  cards and targets, and each event gamble use their own streams (`RUN_STREAM`; node keys include
  the floor), so a choice in one never shifts another.
- Event helpers: `eventsOf`, `getEvent`, `defaultEvents`, `validateEvents`, `loadEvents`,
  `withEvents`, `matchesFilter`, `describeFilter`, `requirementProblem`, `requirementsProblem`,
  `choiceStatus`, `chooseEvent`, `eligibleSlots`, `EVENT_EFFECT_OPS`, `EVENT_REQUIREMENT_KINDS`,
  `CARD_OPS`.
- `addBonus`, `isEmptyBonus` (starting bonuses), `cardPrice`, `removalPrice`, `upgradePrice`.
- Every function takes an optional `content` argument (default: the bundled content), last except
  in `generateMap` and `chooseBoss`, where the floor follows it.

Tunable numbers are in `content/rules.json` under `run`, validated at load: floors, map shape,
node weights, the rows each type may use, per-floor minimums, tier rows, heal percent, reward
rarity odds, starting gold, gold per fight kind, and the shop (cards per pool, rarity odds, prices,
removal price and step, upgrade price).
