# Chainwright simulation (`src/sim`)

The game rules as a pure, deterministic module: no DOM, no `Math.random`, no clock, integers only.
`docs/DESIGN.md` sections 2–4 are the spec. The UI only replays what this module returns and never
re-implements a rule. Import everything from `src/sim` (the `index.ts`).

## Units

- **Time** is integer milliseconds from the start of the fight.
- **Energy** is integer **units**: 1000 units = 1 energy. Show `Math.floor(energy / 1000)` or
  `(energy / 1000).toFixed(1)`. Card `cost` is in whole energy (or `"all"`).
- **Passes** are 1-based; **slots** (position in the deck) are 0-based.
- **Pulses** (every `rules.pulseMs`, DESIGN.md 2.4): Block decays by `rules.blockDecay` (2); Poison deals
  its value ignoring Block, then drops by `rules.poisonDecay` (1), so N Poison deals N + (N-1) + … + 1
  in total if nothing adds to it; then Overtime.
- **Cap**: Block, Poison, Might, Thorns and Chain stop at `rules.statCap` (9,999), energy at 9,999 points; gain events report the amount actually gained.
- Cost `"all"` spends every whole point, up to the card's `spendLimit` when it has one (Overload: 6).
- Card `type` and `rarity` are lowercase in data (`attack`, `guard`, `skill`); the design colours
  are Attack orange, Guard blue, Skill green.

## Content

Content is plain JSON in `content/` (`cards.json`, `characters.json`, `enemies.json`, `rules.json`),
validated when the module loads. `defaultContent` is the bundled, validated content. Every function
below takes an optional last `content` argument; you normally omit it.

```ts
import { defaultContent, getCard, getCharacter, cardPool, passLengthMs, validateDeck } from './sim';

defaultContent.characters;            // [{ id: 'kessa', name: 'Kessa', title: 'the Duelist', identity, startingHealth: 60 }, …]
getCard('quick-jab');                 // the base card: { id, name, owner, rarity, type, cost, durationMs, text, effect, conditional?, upgrade }
getCharacter('orrin').startingHealth; // 60
cardPool('nettle');                   // her 10 cards + the 24 neutral cards (character select "look at the pool")
passLengthMs(['strike', 'guard']);    // 5000: durations + 3000 reload (deck row width incl. reload segment)
passLengthMs(deck, { reloadMs: 2000 }); // with the player's own reload (see "Reload" below)
validateDeck(deck, 'kessa');          // { ok: true, value: ResolvedCard[] } | { ok: false, errors: string[] }
```

Show `card.text` as the card's text. `effect`/`conditional` are the machine-readable version.
An amount is a number or `{ ref, mul?, div?, add? }` = `floor(ref * mul / div) + add`, where `ref` is
`chain`, `block`, `enemyPoison`, `energySpent`, `thorns`, `reloads` (times this side has reloaded:
0 on pass 1), `cardsBefore` (the played card's slot), `nextCost` (the next card's effective cost; 0
for the last card or a cost-"all" card) or `missingHealth` (maximum health minus health, never below
0, read as the op resolves: health the same card lost earlier in its effect counts, an Echo reads it
afresh, an enemy hit at the same millisecond does not yet; DESIGN.md 3.4). An Echo reads
`cardsBefore` and `nextCost` for its own slot (DESIGN.md 3.4). Conditions are `link`, `opener`,
`closer`, `hasBlock`, `enemyPoisoned`, `energyAtLeast` and `bloodied` (health at most half the
maximum, `health * 2 <= maxHealth`, judged when the card starts, like every condition; DESIGN.md 3.3).
Every function that takes a deck takes plain ids or card instances (next section).

## Card instances and upgrades (DESIGN.md 2.10)

A deck entry (`DeckEntry`) is a plain card id or a `CardInstance`:

```ts
type DeckEntry = string | CardInstance;
interface CardInstance { cardId: string; upgraded?: boolean; durationDeltaMs?: number }
```

`durationDeltaMs` is a permanent change in multiples of 100 (negative = shorter); the effective
duration never goes below 100ms. The stored change never exceeds what is in effect: `changeInstanceDuration`,
`upgradeInstance` and `normalizeInstance` reduce it (Prime at 0.2s upgrades to Prime+ at 0.1s, stored
as -200, not -300), so a later change always moves the card by exactly its amount from what is shown. A plain id and `{ cardId }` with no upgrade and no change behave
identically everywhere (same results, deeply equal). Decks may mix both forms.

**Upgrades** live in `content/cards.json` as each card's `upgrade` entry, holding only what
changes plus the full upgraded text (DESIGN.md 4.5):

```
"upgrade": { "cost"?: 2, "durationMs"?: 2000, "spendLimit"?: 8, "text": "…", "effect"?: [ … ], "conditional"?: { … } }
```

Each field present replaces the base field whole. Validation requires exactly one upgrade per card,
rejects fields equal to the base, an upgrade that changes nothing, any change of type, owner, name,
rarity or keyword (the condition may only change an energy threshold), and switching cost to or
from `"all"`; the upgraded card must also be valid as a card.

**The resolver.** `resolveCard(entry)` is the one way to get a card's effective definition. It
returns a `ResolvedCard` (a `CardDef` plus `upgraded`, `durationDeltaMs` and the normalised
`entry`; never `upgrade`), so anything that renders a `CardDef` renders it:

```ts
resolveCard('quick-jab');                                  // Quick Jab, as getCard, plus upgraded: false
resolveCard({ cardId: 'quick-jab', upgraded: true });      // { name: 'Quick Jab+', text: 'Deal 5 damage. …', effect, … }
resolveCard({ cardId: 'miasma', upgraded: true, durationDeltaMs: -300 }).durationMs; // 1700 (Miasma+ is 2000)
resolveCard({ cardId: 'quick-step', durationDeltaMs: -500 }).durationMs;             // 100 (clamped)
```

It throws a `ContentError` on an unknown card or a malformed instance. `getCard(id)` still returns
the base card.

**Helpers** (pure; none modifies its argument):

```ts
upgradeInstance('strike');                          // { cardId: 'strike', upgraded: true }; throws if already upgraded
changeInstanceDuration('slam', -200);               // { cardId: 'slam', durationDeltaMs: -200 }; clamped so the card stays >= 100ms
changeInstanceDuration({ cardId: 'slam', durationDeltaMs: -200 }, 200); // 'slam' (back to the plain id)
normalizeInstance({ cardId: 'strike', upgraded: false }); // 'strike': the canonical stored form (throws if malformed)
sameInstance('strike', { cardId: 'strike' });       // true: same card, upgrade and duration change
instanceKey({ cardId: 'slam', upgraded: true, durationDeltaMs: -200 }); // 'slam+~-200' (for multiset comparisons)
instanceCardId({ cardId: 'slam', upgraded: true }); // 'slam'
isUpgraded(entry); instanceDurationDeltaMs(entry);  // false / 0 for a plain id
instanceErrors(entry, 'deck[3]');                   // validation messages, [] when valid (never throws)
```

The canonical form (`normalizeInstance`, and what every helper returns) is the plain id when the
entry is trivial, else `{ cardId, upgraded?: true, durationDeltaMs?: <non-zero> }` with only the
non-default fields. `changeInstanceDuration` clamps against the duration the entry has at the time
(upgraded or not); `resolveCard` clamps again, so an upgrade after a big cut can never go below 100ms.

**In results.** Play records, `play` events, every effect event that has a `cardId`, `EchoInfo` and
forecast cards have the base `cardId` plus an `instance` field only when the card was upgraded or
had a duration change. `playedEntry(x)` (= `x.instance ?? x.cardId`) is the entry to resolve:

```ts
const card = resolveCard(playedEntry(play)); // name 'Quick Jab+', its text; width = play.endMs - play.startMs
```

`result.input[side].deck` echoes the deck in canonical form, so `resolveCard(result.input.a.deck[slot])`
gives a slot's card.
`loadContent(raw)` / `validateContent(raw)` validate other JSON (e.g. a future rival pool or mods).

## Draft and enemy

```ts
import { draftOffers, generateOffer, pickEnemy, createRng } from './sim';

const offers = draftOffers(runSeed, 'kessa'); // string[6][3]: card ids, 3 distinct per offer
// offers do not depend on picks (unlimited pool), so precompute them and let the player pick one per offer.

const enemy = pickEnemy(runSeed);             // a normal enemy: { id, name, kind, tier, health, plan, deck, bonus? }
// An enemy's deck holds card ids or card instances ({ cardId, upgraded: true }: DESIGN.md 5.1),
// validated at load like a player's deck entries; use enemyCombatant(enemy) to fight it.

// Later drafts (after battles): keep one generator in your run state ({ state: number } is plain data).
const rng = createRng(runSeed, 3);
const nextOffer = generateOffer(rng, 'kessa'); // advances rng
```

`createRng`, `nextU32`, `nextInt`, `pickWeighted` and `shuffled` are exported for any other seeded
choice. Never use `Math.random` for anything that affects play. `generateOfferWith(rng, character,
rarityWeights)` is `generateOffer` with other rarity odds (rewards after a fight).

`pickEnemy` is Stage 1's single battle. A run (`src/run`) chooses its own enemies by tier and row.

**Enemies** (`content/enemies.json`): `kind` is `normal` (with a `tier`: `early`, `middle` or
`late`), `elite` or `boss`. An optional `floor` (1 to `MAX_FLOORS`, default 1) puts it in that
floor's pools; validation requires 2 normal enemies per tier, 2 elites and a boss on every floor up
to `rules.run.floors`. An enemy may have a starting `bonus` (below). Fight one with
`enemyCombatant(enemy)`, which carries its bonus:

```ts
simulateBattle({ seed, a: { deck, health, maxHealth: 60 }, b: enemyCombatant(getEnemy('iron-matron')) });
```

## Deck ordering: `forecastPass`

What the player's own first pass looks like with no enemy interference (own Block, own Poison on
the enemy, pulses and energy gains are simulated).

```ts
import { forecastPass } from './sim';

const f = forecastPass(['lunge', 'quick-jab', 'flourish', 'overload', 'bide']);
// With the player's real situation (the same fields as a Combatant: bonus, reloadMs), so the
// forecast matches simulateBattle once events have changed them:
forecastPass(deck, { bonus: run.bonus, reloadMs: run.reloadMs });
// And with the player's current health (ForecastExtras: health and maxHealth go together, health in
// 1..maxHealth), which Bloodied and missing health are worked out at. Without it the player is at
// full health. Nobody is defeated in a forecast: a pass that would kill still shows every card.
forecastPass(deck, { bonus: run.bonus, reloadMs: run.reloadMs, health: run.health, maxHealth: run.maxHealth });
f.passLengthMs;   // 7900 (cards + reload)
f.reloadStartMs;  // 4900
f.cards[3];       // { slot: 3, cardId: 'overload', startMs: 1900, endMs: 2900,
                  //   energyAvailable: 900, energyAfter: 900, fizzles: true, conditionMet: null, echo: null,
                  //   effects: [] }
f.cards[4].conditionMet; // false → "Link/condition will not trigger" marker; null = no conditional line
f.energyCurve;    // [{ t, energy }…] from 0 to passLengthMs; linear between points, two points at
                  // the same t are an instant jump (paying / gaining). Draw it as a polyline.
f.fizzleCount;
f.cards[i].instance; // present for an upgraded or duration-changed card (resolveCard(playedEntry(f.cards[i])))
```

**What each card resolved to.** `f.cards[i].effects` lists, per effect, what the card came to on the
first pass, taken from the forecast fight's own events (never re-derived), in resolution order
(self effects, enemy effects, then damage); `[]` for a fizzle or an Echo that repeats nothing:

```ts
forecastPass(['jab', 'cumulative-dose']).cards[1].effects;
// [{ op: 'poison', amount: 1, source: { ref: 'cardsBefore', read: 1, adds: 0 } }]
forecastPass(['prime', 'tempo-cut']).cards[1].effects;
// [{ op: 'damage', amount: 8, hits: 1, source: { ref: 'cardsBefore', read: 1, adds: 1 } }]
```

- `op` is the card op (`damage`, `block`, `poison`, `energy`, `prime`, …). `amount` is what its
  events show: per hit for `damage` (with Might, Primed and any `damageBonus`; `hits` events),
  energy in units, and what was actually gained, drained or removed (after caps). A `heal`
  shows its full amount, whatever the player's health. `damageBonus` has no event: its `amount` is the
  damageBonus op's own value, added to each hit's base before Might and Primed (a Primed hit gets
twice it, along with the rest of the hit). `prime` is 0.
- `source` is set when the amount reads a value source: `read` is what the source read as the card
  resolved (`cardsBefore`: its slot, an Echo's own; `nextCost`: the next card's effective cost, 0 for
  none or "all"; `reloads`: 0 on pass 1; `thorns`, `block`, … the state then) and `adds` is what it
  contributed, `floor(read * mul / div)`, before the fixed `add`, Might and Primed (energy ops: in
  units). `adds: 0` means the source adds nothing where the card stands (Cumulative Dose with one
  card before it). Upgraded, duration-changed and Echoed cards report what they resolved to.

`forecastPass(deck, content)` (the old form) still works; so does `forecastPass(deck, extras, content)`.

## Combat: `simulateBattle` then `stateAt`

```ts
import { simulateBattle, stateAt } from './sim';

const result = simulateBattle({
  seed: runSeed,
  a: { deck: playerDeck, health: playerHealth, maxHealth: 60 },      // player is always side "a"
  b: { deck: enemy.deck, health: enemy.health, maxHealth: enemy.health },
});
result.winner;     // 'a' | 'b' | 'draw' (a draw is a loss for the player)
result.endMs;      // when it ended; result.endReason: 'knockout' | 'safetyStop'
result.schedule.a; // { plays: PlayRecord[], reloads: ReloadWindow[], passLengthMs }
result.events;     // BattleEvent[] in resolution order
```

Throws on invalid input (unknown ids, malformed instances, empty deck, health outside
1..maxHealth, malformed bonus, reload below `rules.minReloadMs`).

**Reload** (DESIGN.md 2.10): a combatant may carry `reloadMs` (an integer, at least
`rules.minReloadMs` = 1000; absent means `rules.reloadMs` = 3000). Its schedule, reload windows,
`passLengthMs` and `stateAt` positions all use it; `result.input[side].reloadMs` echoes it when
given. `reloadMsOf(combatant)` gives the effective value (e.g. for the reload segment's width).

```ts
simulateBattle({ seed, a: { deck, health, maxHealth: 60, reloadMs: 2000, bonus: { might: 1 } }, b: enemyCombatant(enemy) });
```

`CombatantExtras` (`{ bonus?, reloadMs? }`) is the part of a `Combatant` that `forecastPass` and
`passLengthMs` also take; `extrasErrors(extras, path)` validates it.

**Starting bonus** (DESIGN.md 2.9): a combatant may have `bonus: { block?, might?, thorns?, energy? }`
(non-negative integers; `energy` is whole extra energy on top of the usual starting energy). It is
in place at time 0: `result.initial`, `stateAt(result, 0)` and every event's `after` include it, and
`result.input[side].bonus` echoes it. There is no event for it. Absent means none.

**Rows.** `schedule[side].plays` has one entry per card start, in time order:
`{ index, cardId, instance?, pass, slot, startMs, endMs, fizzled, conditionMet, energyBefore, energySpent, echo }`.
Lay each pass out as cards of width `endMs - startMs` (the effective duration), then the hatched reload segment from
`schedule[side].reloads` (`{ pass, startMs, endMs }`). Both rows use the same pixels per second.

**Each frame**, call `stateAt(result, t)` with your playback clock (any speed, pause, skip):

```ts
const v = stateAt(result, t); // t is clamped to [0, endMs]
v.a.health; v.a.maxHealth; v.a.block; v.a.energy /* interpolated units */;
v.a.might; v.a.thorns; v.a.poison; v.a.primed; v.a.chain; v.a.defeated;
v.a.position;       // { pass, passStartMs, passElapsedMs, phase: 'card' | 'reload', slot, playIndex,
                    //   phaseElapsedMs, phaseLengthMs } → playhead = passElapsedMs within this pass's row
v.a.playsTriggered; // plays [0, n) have triggered: grey them out; mark those with fizzled = true
v.eventCount;       // events [0, n) have happened: feed the running log with the new ones
v.winner;           // null until t reaches endMs
```

**Events.** Every event has `t`, `kind`, `side` (the side whose state changed) and `after` (that
side's full `SideSnapshot` right after it), so a log line or a floating number needs no rules:

| kind | extra fields | meaning |
|---|---|---|
| `play` | `playIndex, cardId, pass, slot, fizzled, conditionMet, energySpent, echo` | a card started (paid or fizzled) |
| `reload` | `pass, endMs` | the deck started reloading |
| `blockDecay`, `poisonTick`, `overtime` | `amount` / `damage, poisonBefore` / `damage` | pulse effects (`poisonTick`: `damage` = `poisonBefore`, ignoring Block; Poison then drops by `rules.poisonDecay`, 1, not below 0) |
| `chain` | `chain, reason` | Chain changed (`link`, `linkFailed`, `fizzle`, `reload`) |
| `gainBlock`, `gainEnergy`, `gainMight`, `gainThorns`, `heal`, `loseHealth` | `amount, cardId` | self effects (`gainEnergy` in units) |
| `primed` | `primed, cardId` | gained (`true`) or used up (`false`) |
| `poisoned`, `energyDrained`, `blockRemoved` | `amount, source, cardId` | enemy effects (`side` is the target) |
| `hit` | `source, cardId, hitIndex, amount, blocked, healthDamage` | one hit (`side` is the target) |
| `thorns` | `source, amount, blocked, healthDamage` | Thorns damage (`side` is the attacker hurt) |
| `defeated` | | at the final millisecond |

`cardId` on effect events is the card that was played (an Echo's effects carry `'echo'`; the play's
`echo` field says what it repeated). Each of these (and `play`, and `echo`) also has `instance` when
that card was upgraded or had a duration change: show `resolveCard(playedEntry(event)).name`. Several events share one millisecond; they are already in
resolution order.

Neither side has priority at one millisecond (DESIGN.md 2.5): every enemy-targeted amount (Poison,
energy drain, Block removal) of both sides is computed from the state after both sides' self
effects before any is applied, and every hit from the state after those, so Miasmic Veil reads the
same Block whether or not the enemy's Shove is listed first. Events are listed in the engine's step
order (pulse, reloads, then the DESIGN.md 2.5 steps: plays, self effects, enemy effects, damage,
defeats), and within each step side `a`'s plays resolve before side `b`'s. Each event is tagged
with the side it changes, not the side whose card caused it, so in the enemy-effect and damage steps
side `a`'s card produces events tagged `b` first. With both sides attacking at t=0 the order is
`play a, play b, hit (side b, from a), hit (side a, from b), thorns (side b), thorns (side a)`:
the Thorns of the first-resolved attack waits until the other side's hits are in. The state they
reach does not depend on that order: each side's log shows the hits it takes before the Thorns
damage it takes. Fighting
`(x, y)` and `(y, x)` gives the same fight with the sides swapped (`tests/sim/symmetry.test.ts`).

## Other exports

- Types: `CardDef`, `CardUpgrade`, `CardInstance`, `DeckEntry`, `ResolvedCard`, `CardRef`,
  `Combatant`, `CombatantExtras`, `CharacterDef`, `EnemyDef`, `BattleInput`, `BattleResult`,
  `BattleEvent`, `PlayRecord`, `ReloadWindow`, `SideSnapshot`, `BattleView`, `SideView`,
  `PassForecast`, `ForecastCard`, `ForecastEffect`, …
- `opsFor(card, conditionMet)`: the ops a card applies (for tooltips that want structured data).
- `ContentError` (thrown by `loadContent`/`getCard` with an `errors: string[]` list).
- `bonusErrors(bonus, path)`: validation messages for a starting bonus (empty when valid).

All tunable numbers (starting energy, regen, reload, Block decay, Poison decay, Overtime, safety stop, draft
weights, and the run's numbers under `run`, used by `src/run`) are in `content/rules.json`. Run `npm test` after changing rules or cards; the golden test
(`tests/sim/__golden__/battle.json`) shows exactly what changed (`npx vitest -u` to accept).
