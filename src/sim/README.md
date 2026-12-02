# Chainwright simulation (`src/sim`)

The game rules as a pure, deterministic module: no DOM, no `Math.random`, no clock, integers only.
`docs/DESIGN.md` sections 2–4 are the spec. The UI only replays what this module returns and never
re-implements a rule. Import everything from `src/sim` (the `index.ts`).

## Units

- **Time** is integer milliseconds from the start of the fight.
- **Energy** is integer **units**: 1000 units = 1 energy. Show `Math.floor(energy / 1000)` or
  `(energy / 1000).toFixed(1)`. Card `cost` is in whole energy (or `"all"`).
- **Passes** are 1-based; **slots** (position in the deck) are 0-based.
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
getCard('quick-jab');                 // { id, name, owner, rarity, type, cost, durationMs, text, effect, conditional? }
getCharacter('orrin').startingHealth; // 60
cardPool('nettle');                   // her 10 cards + the 24 neutral cards (character select "look at the pool")
passLengthMs(['strike', 'guard']);    // 5000: durations + 3000 reload (deck row width incl. reload segment)
validateDeck(deck, 'kessa');          // { ok: true, value: CardDef[] } | { ok: false, errors: string[] }
```

Show `card.text` as the card's text. `effect`/`conditional` are the machine-readable version.
`loadContent(raw)` / `validateContent(raw)` validate other JSON (e.g. a future rival pool or mods).

## Draft and enemy

```ts
import { draftOffers, generateOffer, pickEnemy, createRng } from './sim';

const offers = draftOffers(runSeed, 'kessa'); // string[6][3]: card ids, 3 distinct per offer
// offers do not depend on picks (unlimited pool), so precompute them and let the player pick one per offer.

const enemy = pickEnemy(runSeed);             // a normal enemy: { id, name, kind, tier, health, plan, deck, bonus? }

// Later drafts (after battles): keep one generator in your run state ({ state: number } is plain data).
const rng = createRng(runSeed, 3);
const nextOffer = generateOffer(rng, 'kessa'); // advances rng
```

`createRng`, `nextU32`, `nextInt`, `pickWeighted` and `shuffled` are exported for any other seeded
choice. Never use `Math.random` for anything that affects play. `generateOfferWith(rng, character,
rarityWeights)` is `generateOffer` with other rarity odds (rewards after a fight).

`pickEnemy` is Stage 1's single battle. A run (`src/run`) chooses its own enemies by tier and row.

**Enemies** (`content/enemies.json`): `kind` is `normal` (with a `tier`: `early`, `middle` or
`late`), `elite` or `boss`. An enemy may have a starting `bonus` (below). Fight one with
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
f.passLengthMs;   // 7900 (cards + reload)
f.reloadStartMs;  // 4900
f.cards[3];       // { slot: 3, cardId: 'overload', startMs: 1900, endMs: 2900,
                  //   energyAvailable: 900, energyAfter: 900, fizzles: true, conditionMet: null, echo: null }
f.cards[4].conditionMet; // false → "Link/condition will not trigger" marker; null = no conditional line
f.energyCurve;    // [{ t, energy }…] from 0 to passLengthMs; linear between points, two points at
                  // the same t are an instant jump (paying / gaining). Draw it as a polyline.
f.fizzleCount;
```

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

Throws on invalid input (unknown ids, empty deck, health outside 1..maxHealth, malformed bonus).

**Starting bonus** (DESIGN.md 2.9): a combatant may have `bonus: { block?, might?, thorns?, energy? }`
(non-negative integers; `energy` is whole extra energy on top of the usual starting energy). It is
in place at time 0: `result.initial`, `stateAt(result, 0)` and every event's `after` include it, and
`result.input[side].bonus` echoes it. There is no event for it. Absent means none.

**Rows.** `schedule[side].plays` has one entry per card start, in time order:
`{ index, cardId, pass, slot, startMs, endMs, fizzled, conditionMet, energyBefore, energySpent, echo }`.
Lay each pass out as cards of width `durationMs`, then the hatched reload segment from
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
| `blockDecay`, `poisonTick`, `overtime` | `amount` / `damage, poisonBefore` / `damage` | pulse effects |
| `chain` | `chain, reason` | Chain changed (`link`, `linkFailed`, `fizzle`, `reload`) |
| `gainBlock`, `gainEnergy`, `gainMight`, `gainThorns`, `heal`, `loseHealth` | `amount, cardId` | self effects (`gainEnergy` in units) |
| `primed` | `primed, cardId` | gained (`true`) or used up (`false`) |
| `poisoned`, `energyDrained`, `blockRemoved` | `amount, source, cardId` | enemy effects (`side` is the target) |
| `hit` | `source, cardId, hitIndex, amount, blocked, healthDamage` | one hit (`side` is the target) |
| `thorns` | `source, amount, blocked, healthDamage` | Thorns damage (`side` is the attacker hurt) |
| `defeated` | | at the final millisecond |

`cardId` on effect events is the card that was played (an Echo's effects carry `'echo'`; the play's
`echo` field says what it repeated). Several events share one millisecond; they are already in
resolution order.

## Other exports

- Types: `CardDef`, `CharacterDef`, `EnemyDef`, `BattleInput`, `BattleResult`, `BattleEvent`,
  `PlayRecord`, `ReloadWindow`, `SideSnapshot`, `BattleView`, `SideView`, `PassForecast`, …
- `opsFor(card, conditionMet)`: the ops a card applies (for tooltips that want structured data).
- `ContentError` (thrown by `loadContent`/`getCard` with an `errors: string[]` list).
- `bonusErrors(bonus, path)`: validation messages for a starting bonus (empty when valid).

All tunable numbers (starting energy, regen, reload, Block decay, Overtime, safety stop, draft
weights, and the run's numbers under `run`, used by `src/run`) are in `content/rules.json`. Run `npm test` after changing rules or cards; the golden test
(`tests/sim/__golden__/battle.json`) shows exactly what changed (`npx vitest -u` to accept).
