# Chainwright — design document

Status: agreed with the project owner on 2026-12-02. Numbers marked *tuning* are first-pass values
and are expected to change; the rules around them are not.

Chainwright is a roguelite deckbuilder autobattler with asynchronous multiplayer. You draft a deck,
decide the order of its cards, and watch it fight. Cards always play in the same order, so the game
is about building a sequence that works: a chain.

## 1. Platform plan

- **Now:** a TypeScript web app served from GitHub Pages out of this repository.
- **Next:** a Godot app using Steam for multiplayer, alongside the web app (section 11).
- **Consequence:** the game rules live in a simulation module with no rendering, no browser APIs,
  no wall clock and no floating-point time. Content (cards, characters, enemies) is plain JSON.
  Both are meant to be ported or reused directly. The web UI only replays what the simulation
  produces.

## 2. Combat rules

These rules are normative. Where a number is *tuning*, the constant must live in one place.

### 2.1 Time

- Time is a whole number of milliseconds. The simulation is event-driven: it jumps from one event
  to the next. There is no fixed tick.
- Card durations are authored in seconds to 0.1s precision (stored as milliseconds). The minimum
  duration is 0.1s.

### 2.2 The two decks

- Each side has an ordered deck of at least 1 card. There is no maximum deck size.
- At time 0 both sides start their first card.
- A card **triggers the moment it starts**: its energy cost is paid and its effect resolves
  immediately. Its duration is then the wait before that side's next card starts.
- After the last card's duration ends, the deck **reloads** for 3.0s (*tuning*), then starts again
  from the first card. One run through the deck plus its reload is a **pass**.
- Each side passes through its own deck on its own schedule. Two decks of different lengths drift
  out of step.
- Each pass is a fresh start for ordering effects: at the reload, Chain resets to 0 and there is no
  "previous card", so the first card of a pass never satisfies a Link and an Echo there does
  nothing. Everything else (Might, Thorns, Poison, Block, energy, Primed) carries on.
- Nothing pauses during a reload: the enemy's cards still land, pulses still happen, and energy
  keeps filling.

### 2.3 Energy

- Each side starts a fight with 2 energy (*tuning*).
- Energy fills smoothly at 1 per second (*tuning*): a 0.7s wait earns 0.7 energy. Store it as an
  integer in thousandths (1 energy = 1000 units, 1 unit per millisecond).
- There is no maximum.
- Card effects can add energy or remove the enemy's (never below 0).
- A card whose cost cannot be paid when it starts **fizzles**: nothing happens, no energy is spent,
  and its duration still passes. A fizzled card does not count as the previous card for Link or
  Echo, and it resets Chain to 0.
- A card with cost "all" spends every whole point of energy the side has (keeping any fraction), up
  to the card's stated limit if it has one, and needs at least 1 to avoid fizzling.

### 2.4 Pulses

Every 1000ms of the fight clock (1.0s, 2.0s, …) a pulse happens to both sides, in this order:

1. **Block decay:** lose 2 Block (*tuning*), not below 0.
2. **Poison:** take damage equal to current Poison, ignoring Block; then Poison drops by 1
   (*tuning*).
3. **Overtime:** from 40.0s (*tuning*), take Overtime damage ignoring Block: 1 at 40s, 2 at 41s,
   3 at 42s, and so on.

### 2.5 Things that happen at the same millisecond

All events at one millisecond resolve together, with neither side having priority:

1. The pulse, if this is a whole second.
2. Every card that starts at this millisecond, for both sides:
   1. Each side's card checks its cost against the energy it has now and either pays or fizzles.
      Conditions on the card (section 3.3) are evaluated now, before any card effect of this
      millisecond is applied, except "energy after paying".
   2. Self-targeted effects for both sides (Block, energy gain, Might, Thorns, healing, losing
      health, Primed, Chain changes).
   3. Enemy-targeted non-damage effects for both sides (Poison, energy drain, Block removal).
   4. Damage for both sides: all hit amounts are computed from the state after steps 2–3, then all
      are applied together, including Thorns.
3. Deaths are checked once, at the end of the millisecond.

### 2.6 Damage

- A card's damage is one or more **hits**. Each hit is the stated amount plus the attacker's Might.
- If the attacker is **Primed** and the card is an Attack, every hit of that card is doubled (after
  adding Might) and Primed is removed. A fizzled Attack does not use up Primed. An Attack uses up
  only the Primed it had when it started: if the card itself makes you Primed (Pincer), that is
  kept for the Attack after it.
- Block absorbs damage before health.
- **Thorns:** each hit that lands makes the attacker take damage equal to the defender's Thorns.
  Thorns damage is absorbed by Block, is not affected by Might, and does not trigger Thorns.
- Poison, Overtime and "lose health" effects ignore Block.

### 2.7 Winning

- A side at 0 health or less at the end of a millisecond is defeated.
- If both are defeated at the same millisecond, the side with more health remaining (less overkill)
  wins; exactly equal is a draw.
- Safety stop at 120.0s (*tuning*): higher health wins, equal is a draw.
- The simulation reports `a`, `b` or `draw`. In a run, a draw counts as a loss for the player.

### 2.8 Determinism

- A battle is a pure function of the two combatants (deck order, starting health, max health) and a
  seed. The same inputs give the same event log on every machine and in every language.
- Integer arithmetic only. Divisions round down.
- Block, Poison, Might, Thorns and Chain are each capped at 9,999, and energy at 9,999 points. A
  gain that would pass the cap stops at it. This keeps every quantity inside a 32-bit integer, so
  runaway doubling cannot make two implementations disagree.

### 2.9 Starting bonuses

A combatant may begin a fight with Block, Might, Thorns or extra energy already in place. Elites and
bosses use this to give each a distinct character without new card rules. The player starts with
none and can gain permanent ones from events (section 5.2); they add up, within the caps in 2.8.

### 2.10 Reload and card instances

- A combatant's reload may differ from 3.0s. It is never shorter than 1.0s. Enemies use 3.0s.
- A card in a deck is an **instance** of a card: the card, whether it is upgraded, and an optional
  permanent change to its duration. The simulation, the forecast and every screen use the
  instance's effective cost, duration and effect.
- Every card has exactly one upgraded version, written with a plus sign after its name and defined
  as data alongside the card. An instance can be upgraded once.
- A duration change is in steps of 0.1s and can never take a card below 0.1s.
- No card in the current set uses randomness in combat. The seed and a small seeded generator exist
  for the draft and for future cards.
- The simulation returns an event log and each side's schedule of card plays. A renderer needs no
  rules knowledge to replay a fight.

## 3. Cards

### 3.1 Anatomy

Every card has a name, an owner (a character, or neutral), a rarity (common, uncommon, rare), a
type (Attack, Guard or Skill), an energy cost, a duration and an effect. On screen, a card's width
in a deck row is proportional to its duration.

Baseline (*tuning*): 1 energy and 1.0s buys 6 damage or 6 Block. A card earns back 1 energy per
second of its own duration, so long cards are discounted and fast cards burn energy.

### 3.2 Statuses

| Status | Effect |
|---|---|
| Block | Absorbs damage. Loses 2 each pulse. |
| Poison | Each pulse: take that much damage ignoring Block, then it drops by 1. |
| Might | Added to every hit of your Attacks for the rest of the fight. |
| Thorns | Attackers take this much damage per hit that lands on you. |
| Primed | Your next Attack deals double damage. Does not stack. |
| Chain | A counter. +1 each time one of your Links triggers. Resets to 0 when a card with a Link fails its condition, when any of your cards fizzles, and at your reload. |

### 3.3 Conditions

A card may have one conditional line. Conditions are judged when the card starts.

| Keyword | Condition |
|---|---|
| **Link (after X)** | The previous card you played this pass was of type X and did not fizzle. The only condition that feeds Chain. |
| **Opener** | This is the first card of the pass. |
| **Closer** | This is the last card of the deck. |
| If you have Block | Your Block is above 0. |
| If the enemy is Poisoned | The enemy's Poison is above 0. |
| If you have N or more energy | Judged after this card's cost is paid. |
| **Bloodied** | Your health is at or below half your maximum. |

"Instead" replaces the card's base effect; otherwise the conditional effect is added to it.

### 3.4 Other effect wording

- **Echo:** "Repeat the effect of the card before this one" re-applies the effect the previous card
  resolved with, including whether its condition was met, with amounts computed fresh. It copies an
  Echo's copied effect, so two Echoes in a row repeat the same card twice. It does not change Chain.
  If there is no previous card, or it fizzled, nothing happens (the Echo still costs energy and is
  not a fizzle).
- "Half your Block" rounds down. "Double your Block" and "Double the enemy's Poison" add an amount
  equal to the current value.
- Healing cannot exceed maximum health. "Lose N health" ignores Block.
- **Reload:** "for each Reload" counts how many times your deck has reloaded this fight: 0 on your
  first pass, 1 on your second, and so on.
- **Cards before:** "for each card before this one" counts the cards ahead of it in your deck,
  fizzled or not: 0 for the first card. An Echo counts from its own position.
- **Next card's cost:** "the next card's cost" is the cost of the card after this one in your deck:
  0 for the last card or a card that costs "all". An Echo reads the card after itself.
- **Your Thorns:** "your Thorns" is your Thorns when the card resolves, as "your Block" is your
  Block.
- **Missing health:** "health you are missing" is your maximum health minus your health when the
  card's amounts are worked out (section 2.5): never below 0 or above your maximum health, and it
  counts health this same card has just made you lose. In a run it is real: a hurt character starts the fight already missing
  health. The arrange screen's forecast uses the health the player has now, for this and for
  Bloodied, and says so; it then follows what the player's own cards lose and heal along the pass.
  If the player's own cards would take them to 0, the forecast says which card they would be
  defeated before, and marks that card and those after it.

### 3.5 Where ordering combos come from

1. Links, and the Chain they build.
2. Openers and Closers: what goes first and last.
3. Setups that change the next card: Primed, Echo.
4. Energy: builders before spenders, expensive cards right after the reload.
5. Stacking: build Might or Poison, then cash it in.

## 4. Characters and card pools

A run is played as one character. Draft offers draw from that character's pool and from the neutral
pool. All numbers below are *tuning*. There are six characters: Kessa, Orrin and Nettle (sections
4.1 to 4.3), and Vex, Brakka and Odalys (sections 4.6 to 4.8, added in Stage 6).

Cost "all" means every whole point of energy. Durations are in seconds.

### 4.1 Kessa, the Duelist

Fast cards and Links. Builds Chain and Might, then cashes them in. Burns energy quickly.

| Card | Rarity | Type | Cost | Duration | Effect |
|---|---|---|---|---|---|
| Quick Jab | Common | Attack | 1 | 0.5 | Deal 4 damage. Link (after Attack): deal 3 more. |
| Lunge | Common | Attack | 1 | 0.8 | Deal 5 damage. Opener: deal 9 instead. |
| Riposte | Common | Attack | 1 | 0.5 | Deal 4 damage. Link (after Guard): deal 11 instead. |
| Parry | Common | Guard | 1 | 0.5 | Gain 10 Block. |
| Flourish | Common | Skill | 1 | 0.6 | Gain 1 Might. Link (after Attack): gain 2 Might instead. |
| Flurry | Uncommon | Attack | 2 | 1.0 | Deal 5 damage three times. |
| War Cry | Uncommon | Skill | 1 | 1.0 | Gain 2 Might. |
| Crescendo | Uncommon | Attack | 2 | 1.2 | Deal 8 damage, plus 3 for each Chain. |
| Thousand Cuts | Rare | Attack | 2 | 1.5 | Deal 2 damage six times. |
| Bladesong | Rare | Skill | 1 | 1.0 | Gain 1 Might for each Chain. |
| Feint | Common | Skill | 1 | 0.5 | Gain 3 Block. Link (after Attack): your next Attack deals double damage instead. |
| Measured Step | Common | Skill | 0 | 0.8 | Gain 1 energy. Link (after Attack): gain 2 energy instead. |
| Disengage | Common | Guard | 0 | 0.4 | Gain 3 Block. Link (after Attack): gain 6 Block instead. |
| Measured Cut | Common | Attack | 1 | 1.2 | Deal 7 damage. Link (after Skill): deal 13 instead. |
| Long Thrust | Common | Attack | 2 | 1.6 | Deal 10 damage. Link (after Attack): deal 17 instead. |
| Tempo Cut | Common | Attack | 1 | 0.5 | Deal 3 damage, plus 1 for each card before this one. |
| Flicker | Uncommon | Attack | 1 | 0.4 | Deal 2 damage twice. Opener: deal 4 damage twice instead. |
| Battle Trance | Uncommon | Skill | 1 | 1.5 | Gain 2 Might, plus 1 for each Reload. |
| Overhand Cut | Uncommon | Attack | 3 | 2.2 | Deal 14 damage. Link (after Skill): deal 22 instead. |
| Crossguard | Uncommon | Guard | 1 | 0.8 | Gain 5 Block, plus 2 for each Chain. |
| Coiled Stance | Uncommon | Guard | 0 | 0.6 | Gain 2 Block, plus twice the next card's cost. |
| Unbroken Line | Rare | Attack | 2 | 1.0 | Deal 3 damage for each card before this one. |
| Masterstroke | Rare | Attack | 2 | 2.0 | Deal 12 damage. Link (after Attack): deal 12 damage twice instead. |
| Killing Intent | Rare | Skill | 2 | 1.0 | Your next Attack deals double damage. Link (after Attack): gain 1 Might. |

### 4.2 Orrin, the Warden

Block as a weapon. Slow, heavy cards, Thorns, and attacks that scale with Block.

| Card | Rarity | Type | Cost | Duration | Effect |
|---|---|---|---|---|---|
| Brace | Common | Guard | 0 | 0.5 | Gain 3 Block. |
| Shield Wall | Common | Guard | 1 | 1.2 | Gain 8 Block. |
| Shield Bash | Common | Attack | 1 | 1.0 | Deal damage equal to half your Block. Link (after Guard): deal damage equal to all of your Block instead. |
| Hammer Swing | Common | Attack | 2 | 2.0 | Deal 14 damage and gain 6 Block. |
| Spiked Plate | Common | Skill | 1 | 1.5 | Gain 2 Thorns. |
| Fortify | Uncommon | Guard | 2 | 2.0 | Gain 16 Block. |
| Counterweight | Uncommon | Attack | 1 | 1.5 | Deal 8 damage. If you have Block: deal 14 instead. |
| Stand Fast | Uncommon | Guard | 1 | 1.0 | Gain 5 Block. Closer: gain 12 Block instead. |
| Avalanche | Rare | Attack | 3 | 3.0 | Deal 22 damage. |
| Bulwark | Rare | Skill | 2 | 2.0 | Double your Block. |
| Bramble Guard | Common | Guard | 1 | 1.2 | Gain 7 Block and 1 Thorns. |
| Barbed Retort | Common | Attack | 1 | 1.0 | Deal 5 damage, plus twice your Thorns. |
| Hold Ground | Common | Guard | 1 | 1.5 | Gain 8 Block, plus 2 for each Reload. |
| Set Feet | Common | Guard | 0 | 0.6 | Gain Block equal to five times the next card's cost. |
| Thornhide | Common | Skill | 1 | 1.0 | Gain 1 Thorns. Opener: gain 3 Thorns instead. |
| Shoulder Check | Common | Attack | 1 | 1.0 | Deal 7 damage. If you have Block: gain 4 Block. |
| Spined Bulwark | Uncommon | Skill | 0 | 1.0 | Gain 1 Thorns for each 5 Block you have. |
| Long Siege | Uncommon | Attack | 2 | 2.0 | Deal 10 damage, plus 4 for each Reload. |
| Rampart | Uncommon | Guard | 2 | 1.8 | Gain 12 Block. Closer: gain 20 Block instead. |
| Bristle | Uncommon | Skill | 0 | 0.8 | Gain 1 Thorns. If you have Block: gain 2 Thorns instead. |
| Briar Maul | Uncommon | Attack | 2 | 2.0 | Deal 10 damage, plus three times your Thorns. |
| Last Bastion | Rare | Guard | 1 | 1.0 | Gain 3 Block for each card before this one. |
| Briar Crown | Rare | Skill | 2 | 2.0 | Gain 2 Thorns, plus 2 for each Reload. |
| Briarwall | Rare | Guard | 1 | 1.5 | Gain 4 Block, plus three times your Thorns. |

### 4.3 Nettle, the Apothecary

Poison. Stacks it, then cashes it in or lets it work while she hides behind smoke.

| Card | Rarity | Type | Cost | Duration | Effect |
|---|---|---|---|---|---|
| Toxic Dart | Common | Attack | 1 | 0.5 | Deal 4 damage and apply 2 Poison. |
| Envenom | Common | Skill | 1 | 1.0 | Apply 2 Poison. |
| Fester | Common | Skill | 1 | 1.0 | Apply 2 Poison. Link (after Skill): apply 4 Poison instead. |
| Smoke Veil | Common | Guard | 1 | 1.0 | Gain 6 Block and apply 1 Poison. |
| Lancet | Common | Attack | 1 | 0.8 | Deal 4 damage. If the enemy is Poisoned: deal 7 instead. |
| Catalyst | Uncommon | Attack | 1 | 1.0 | Deal damage equal to four times the enemy's Poison. |
| Miasma | Uncommon | Skill | 2 | 3.0 | Apply 4 Poison. |
| Leech Vial | Uncommon | Skill | 1 | 1.0 | Heal 3. If the enemy is Poisoned: heal 4 instead. |
| Plague Bloom | Rare | Skill | 2 | 1.0 | Double the enemy's Poison. |
| Black Draught | Rare | Skill | 0 | 1.0 | Lose 2 health. Gain 4 energy. |
| Needle Spray | Common | Attack | 1 | 0.6 | Deal 1 damage three times and apply 2 Poison. |
| Tincture | Common | Skill | 1 | 1.0 | Apply 1 Poison, plus the next card's cost. |
| Slow Brew | Common | Skill | 1 | 1.5 | Apply 2 Poison, plus 1 for each Reload. |
| Bitter Smoke | Common | Guard | 1 | 1.2 | Gain 6 Block. If the enemy is Poisoned: gain 9 Block instead. |
| Thornapple Dart | Common | Attack | 0 | 0.5 | Deal 3 damage. If the enemy is Poisoned: apply 1 Poison. |
| Distill | Common | Skill | 0 | 0.8 | Gain 1 energy. Link (after Skill): gain 2 energy instead. |
| Seeping Wound | Uncommon | Attack | 1 | 1.0 | Deal 5 damage. Link (after Skill): apply 2 Poison. |
| Concentrate | Uncommon | Skill | 1 | 1.2 | Apply 2 Poison, plus half the enemy's Poison. |
| Cumulative Dose | Uncommon | Skill | 1 | 1.0 | Apply 1 Poison, plus 1 for each 2 cards before this one. |
| Creeping Rot | Uncommon | Attack | 1 | 0.8 | Deal 4 damage and apply 1 Poison. Link (after Attack): apply 1 more Poison. |
| Miasmic Veil | Uncommon | Guard | 2 | 2.0 | Gain 8 Block and apply 1 Poison for each 4 Block you have. |
| Long Infusion | Rare | Skill | 2 | 3.0 | Apply 3 Poison, plus 2 for each Reload. |
| Bloodroot Tonic | Rare | Skill | 0 | 1.0 | Lose 2 health. Gain 2 energy, plus 1 for each Reload. |
| Final Dose | Rare | Attack | 2 | 1.5 | Deal 6 damage. Closer: deal damage equal to five times the enemy's Poison instead. |

### 4.4 Neutral cards

Available to every character. They carry the shared grammar: basics, energy and setups.

| Card | Rarity | Type | Cost | Duration | Effect |
|---|---|---|---|---|---|
| Jab | Common | Attack | 0 | 1.0 | Deal 3 damage. |
| Strike | Common | Attack | 1 | 1.0 | Deal 6 damage. |
| Guard | Common | Guard | 1 | 1.0 | Gain 6 Block. |
| Focus | Common | Skill | 0 | 1.0 | Gain 1 energy. |
| Heavy Blow | Common | Attack | 2 | 2.0 | Deal 14 damage. |
| Quick Step | Common | Guard | 0 | 0.3 | Gain 2 Block. |
| Slam | Common | Attack | 1 | 1.5 | Deal 8 damage. |
| Deep Breath | Common | Skill | 0 | 2.0 | Gain 2 energy and 3 Block. |
| Twin Strike | Common | Attack | 1 | 1.0 | Deal 3 damage twice. |
| Shove | Common | Attack | 1 | 0.7 | Deal 3 damage. The enemy loses 3 Block. |
| Opening Gambit | Common | Attack | 1 | 1.0 | Deal 5 damage. Opener: deal 10 instead. |
| Last Word | Common | Attack | 1 | 1.0 | Deal 5 damage. Closer: deal 10 instead. |
| Charge Up | Uncommon | Skill | 0 | 1.5 | Gain 3 energy. |
| Prime | Uncommon | Skill | 1 | 0.5 | Your next Attack deals double damage. |
| Short Circuit | Uncommon | Attack | 1 | 1.0 | Deal 4 damage. The enemy loses 1 energy. |
| Second Wind | Uncommon | Skill | 1 | 1.0 | Heal 4. |
| Whetstone | Uncommon | Skill | 1 | 1.0 | Gain 1 Might. |
| Reckless Swing | Uncommon | Attack | 1 | 1.0 | Deal 11 damage. Lose 2 health. |
| Follow Through | Uncommon | Attack | 1 | 0.8 | Deal 4 damage. Link (after Attack): gain 1 energy. |
| Bide | Uncommon | Guard | 1 | 2.0 | Gain 7 Block. If you have 4 or more energy: gain 12 Block instead. |
| Echo | Rare | Skill | 1 | 0.5 | Repeat the effect of the card before this one. |
| Overload | Rare | Attack | all | 1.0 | Spend all your energy, up to 6. Deal 4 damage for each energy spent. |
| Arc Lance | Rare | Attack | 3 | 2.0 | Deal 18 damage. Link (after Skill): gain 2 energy. |
| Grand Finale | Rare | Attack | 2 | 1.5 | Deal 8 damage. Closer: deal 20 instead. |
| Rear Guard | Common | Guard | 1 | 1.0 | Gain 3 Block, plus 1 for each card before this one. |
| Patient Strike | Common | Attack | 1 | 1.2 | Deal 6 damage, plus 2 for each Reload. |
| Hunker | Common | Guard | 2 | 2.0 | Gain 13 Block. |
| Parting Shot | Common | Attack | 0 | 0.5 | Deal 2 damage. Closer: deal 6 instead. |
| Counterblow | Common | Attack | 1 | 1.0 | Deal 5 damage. If you have Block: deal 8 instead. |
| Wind-Up | Uncommon | Skill | 0 | 0.8 | Gain energy equal to the next card's cost. |
| Long March | Uncommon | Attack | 1 | 1.5 | Deal 3 damage, plus 2 for each card before this one. |
| Catch Breath | Uncommon | Skill | 0 | 1.0 | Gain 1 energy. Closer: gain 3 energy instead. |
| Field Dressing | Uncommon | Skill | 1 | 1.0 | Heal 3, plus 1 for each Reload. |
| Procession | Rare | Skill | 0 | 1.0 | Gain 1 energy, plus 1 for each 2 cards before this one. |
| Grand Overture | Rare | Skill | 0 | 1.5 | Gain 1 energy. Opener: gain 5 energy instead. |
| Long Game | Rare | Attack | 1 | 1.0 | Deal 4 damage for each Reload. |

Totals before Stage 6: 108 cards — 72 character cards (24 each: 11 common, 8 uncommon, 5 rare) and
36 neutral (17 common, 12 uncommon, 7 rare). Stage 6 adds 72 more character cards (sections 4.6 to
4.8), for 180.

### 4.5 Upgrades

Every card has exactly one upgraded version (section 2.10), written with a plus sign after its name.
An upgrade keeps the card's owner, rarity, type and keyword and changes only what this table shows;
the base card's row in sections 4.1 to 4.4 still holds for everything else. All numbers are *tuning*.

| Card | Cost | Duration | Effect |
|---|---|---|---|
| Quick Jab+ | 1 | 0.5 | Deal 5 damage. Link (after Attack): deal 4 more. |
| Lunge+ | 1 | 0.8 | Deal 6 damage. Opener: deal 13 instead. |
| Riposte+ | 1 | 0.5 | Deal 4 damage. Link (after Guard): deal 15 instead. |
| Parry+ | 1 | 0.5 | Gain 13 Block. |
| Flourish+ | 1 | 0.6 | Gain 1 Might. Link (after Attack): gain 3 Might instead. |
| Flurry+ | 2 | 1.0 | Deal 5 damage four times. |
| War Cry+ | 1 | 1.0 | Gain 4 Might. |
| Crescendo+ | 2 | 1.2 | Deal 8 damage, plus 4 for each Chain. |
| Thousand Cuts+ | 1 | 1.5 | Deal 2 damage six times. |
| Bladesong+ | 1 | 0.6 | Gain 1 Might for each Chain. |
| Brace+ | 0 | 0.5 | Gain 4 Block. |
| Shield Wall+ | 1 | 1.2 | Gain 11 Block. |
| Shield Bash+ | 1 | 1.0 | Deal damage equal to half your Block. Link (after Guard): deal damage equal to all of your Block plus 5 instead. |
| Hammer Swing+ | 2 | 2.0 | Deal 17 damage and gain 8 Block. |
| Spiked Plate+ | 1 | 1.5 | Gain 3 Thorns. |
| Fortify+ | 2 | 2.0 | Gain 22 Block. |
| Counterweight+ | 1 | 1.5 | Deal 8 damage. If you have Block: deal 18 instead. |
| Stand Fast+ | 1 | 1.0 | Gain 7 Block. Closer: gain 16 Block instead. |
| Avalanche+ | 2 | 3.0 | Deal 22 damage. |
| Bulwark+ | 2 | 1.0 | Double your Block. |
| Toxic Dart+ | 1 | 0.5 | Deal 4 damage and apply 3 Poison. |
| Envenom+ | 1 | 1.0 | Apply 3 Poison. |
| Fester+ | 1 | 1.0 | Apply 2 Poison. Link (after Skill): apply 5 Poison instead. |
| Smoke Veil+ | 1 | 1.0 | Gain 8 Block and apply 2 Poison. |
| Lancet+ | 1 | 0.8 | Deal 5 damage. If the enemy is Poisoned: deal 10 instead. |
| Catalyst+ | 1 | 1.0 | Deal damage equal to five times the enemy's Poison. |
| Miasma+ | 2 | 2.0 | Apply 4 Poison. |
| Leech Vial+ | 1 | 1.0 | Heal 3. If the enemy is Poisoned: heal 6 instead. |
| Plague Bloom+ | 2 | 0.5 | Double the enemy's Poison. |
| Black Draught+ | 0 | 1.0 | Lose 2 health. Gain 5 energy. |
| Jab+ | 0 | 1.0 | Deal 4 damage. |
| Strike+ | 1 | 1.0 | Deal 8 damage. |
| Guard+ | 1 | 1.0 | Gain 8 Block. |
| Focus+ | 0 | 0.6 | Gain 1 energy. |
| Heavy Blow+ | 2 | 2.0 | Deal 18 damage. |
| Quick Step+ | 0 | 0.3 | Gain 3 Block. |
| Slam+ | 1 | 1.5 | Deal 11 damage. |
| Deep Breath+ | 0 | 2.0 | Gain 3 energy and 3 Block. |
| Twin Strike+ | 1 | 1.0 | Deal 4 damage twice. |
| Shove+ | 1 | 0.7 | Deal 4 damage. The enemy loses 6 Block. |
| Opening Gambit+ | 1 | 1.0 | Deal 5 damage. Opener: deal 14 instead. |
| Last Word+ | 1 | 1.0 | Deal 5 damage. Closer: deal 14 instead. |
| Charge Up+ | 0 | 1.5 | Gain 4 energy. |
| Prime+ | 1 | 0.3 | Your next Attack deals double damage. |
| Short Circuit+ | 1 | 1.0 | Deal 4 damage. The enemy loses 2 energy. |
| Second Wind+ | 1 | 1.0 | Heal 6. |
| Whetstone+ | 1 | 0.6 | Gain 1 Might. |
| Reckless Swing+ | 1 | 1.0 | Deal 14 damage. Lose 2 health. |
| Follow Through+ | 1 | 0.8 | Deal 4 damage. Link (after Attack): gain 2 energy. |
| Bide+ | 1 | 2.0 | Gain 7 Block. If you have 3 or more energy: gain 14 Block instead. |
| Echo+ | 1 | 0.3 | Repeat the effect of the card before this one. |
| Overload+ | all | 1.0 | Spend all your energy, up to 8. Deal 5 damage for each energy spent. |
| Arc Lance+ | 2 | 2.0 | Deal 18 damage. Link (after Skill): gain 2 energy. |
| Grand Finale+ | 2 | 1.5 | Deal 8 damage. Closer: deal 26 instead. |
| Feint+ | 1 | 0.5 | Gain 5 Block. Link (after Attack): your next Attack deals double damage instead. |
| Measured Step+ | 0 | 0.5 | Gain 1 energy. Link (after Attack): gain 2 energy instead. |
| Disengage+ | 0 | 0.4 | Gain 4 Block. Link (after Attack): gain 8 Block instead. |
| Measured Cut+ | 1 | 1.2 | Deal 8 damage. Link (after Skill): deal 16 instead. |
| Long Thrust+ | 2 | 1.6 | Deal 12 damage. Link (after Attack): deal 21 instead. |
| Tempo Cut+ | 1 | 0.5 | Deal 4 damage, plus 1 for each card before this one. |
| Flicker+ | 1 | 0.4 | Deal 2 damage twice. Opener: deal 5 damage twice instead. |
| Battle Trance+ | 1 | 1.0 | Gain 2 Might, plus 1 for each Reload. |
| Overhand Cut+ | 2 | 2.2 | Deal 14 damage. Link (after Skill): deal 22 instead. |
| Crossguard+ | 1 | 0.8 | Gain 5 Block, plus 3 for each Chain. |
| Coiled Stance+ | 0 | 0.6 | Gain 2 Block, plus three times the next card's cost. |
| Unbroken Line+ | 2 | 1.0 | Deal 4 damage for each card before this one. |
| Masterstroke+ | 2 | 1.5 | Deal 12 damage. Link (after Attack): deal 12 damage twice instead. |
| Killing Intent+ | 1 | 1.0 | Your next Attack deals double damage. Link (after Attack): gain 1 Might. |
| Bramble Guard+ | 1 | 1.2 | Gain 9 Block and 1 Thorns. |
| Barbed Retort+ | 1 | 1.0 | Deal 5 damage, plus three times your Thorns. |
| Hold Ground+ | 1 | 1.5 | Gain 9 Block, plus 3 for each Reload. |
| Set Feet+ | 0 | 0.6 | Gain Block equal to six times the next card's cost. |
| Thornhide+ | 1 | 0.6 | Gain 1 Thorns. Opener: gain 3 Thorns instead. |
| Shoulder Check+ | 1 | 1.0 | Deal 8 damage. If you have Block: gain 6 Block. |
| Spined Bulwark+ | 0 | 1.0 | Gain 1 Thorns for each 4 Block you have. |
| Long Siege+ | 2 | 2.0 | Deal 12 damage, plus 5 for each Reload. |
| Rampart+ | 2 | 1.8 | Gain 14 Block. Closer: gain 24 Block instead. |
| Bristle+ | 0 | 0.5 | Gain 1 Thorns. If you have Block: gain 2 Thorns instead. |
| Briar Maul+ | 2 | 2.0 | Deal 10 damage, plus four times your Thorns. |
| Last Bastion+ | 1 | 1.0 | Gain 4 Block for each card before this one. |
| Briar Crown+ | 1 | 2.0 | Gain 2 Thorns, plus 2 for each Reload. |
| Briarwall+ | 1 | 1.5 | Gain 4 Block, plus four times your Thorns. |
| Needle Spray+ | 1 | 0.6 | Deal 1 damage three times and apply 3 Poison. |
| Tincture+ | 1 | 1.0 | Apply 2 Poison, plus the next card's cost. |
| Slow Brew+ | 1 | 1.5 | Apply 3 Poison, plus 1 for each Reload. |
| Bitter Smoke+ | 1 | 1.2 | Gain 7 Block. If the enemy is Poisoned: gain 11 Block instead. |
| Thornapple Dart+ | 0 | 0.5 | Deal 4 damage. If the enemy is Poisoned: apply 1 Poison. |
| Distill+ | 0 | 0.5 | Gain 1 energy. Link (after Skill): gain 2 energy instead. |
| Seeping Wound+ | 1 | 1.0 | Deal 6 damage. Link (after Skill): apply 3 Poison. |
| Concentrate+ | 1 | 1.2 | Apply 3 Poison, plus half the enemy's Poison. |
| Cumulative Dose+ | 1 | 1.0 | Apply 2 Poison, plus 1 for each 2 cards before this one. |
| Creeping Rot+ | 1 | 0.8 | Deal 5 damage and apply 1 Poison. Link (after Attack): apply 2 more Poison. |
| Miasmic Veil+ | 2 | 2.0 | Gain 11 Block and apply 1 Poison for each 4 Block you have. |
| Long Infusion+ | 2 | 2.0 | Apply 3 Poison, plus 2 for each Reload. |
| Bloodroot Tonic+ | 0 | 1.0 | Lose 1 health. Gain 2 energy, plus 1 for each Reload. |
| Final Dose+ | 1 | 1.5 | Deal 6 damage. Closer: deal damage equal to five times the enemy's Poison instead. |
| Rear Guard+ | 1 | 1.0 | Gain 5 Block, plus 1 for each card before this one. |
| Patient Strike+ | 1 | 1.2 | Deal 7 damage, plus 3 for each Reload. |
| Hunker+ | 2 | 2.0 | Gain 17 Block. |
| Parting Shot+ | 0 | 0.5 | Deal 3 damage. Closer: deal 8 instead. |
| Counterblow+ | 1 | 1.0 | Deal 6 damage. If you have Block: deal 10 instead. |
| Wind-Up+ | 0 | 0.5 | Gain energy equal to the next card's cost. |
| Long March+ | 1 | 1.0 | Deal 3 damage, plus 2 for each card before this one. |
| Catch Breath+ | 0 | 1.0 | Gain 1 energy. Closer: gain 4 energy instead. |
| Field Dressing+ | 1 | 1.0 | Heal 3, plus 2 for each Reload. |
| Procession+ | 0 | 0.5 | Gain 1 energy, plus 1 for each 2 cards before this one. |
| Grand Overture+ | 0 | 1.5 | Gain 1 energy. Opener: gain 6 energy instead. |
| Long Game+ | 1 | 1.0 | Deal 5 damage for each Reload. |
| Spark+ | 0 | 0.5 | Deal 3 damage. If you have 3 or more energy: deal 8 instead. |
| Siphon+ | 1 | 1.0 | Deal 7 damage. The enemy loses 1 energy. |
| Capacitor+ | 0 | 1.0 | Gain 2 energy. |
| Static Guard+ | 1 | 1.0 | Gain 8 Block. If you have 3 or more energy: gain 13 Block instead. |
| Discharge+ | all | 1.0 | Spend all your energy, up to 4. Deal 8 damage for each energy spent. |
| Ground+ | all | 1.0 | Spend all your energy, up to 3. Gain 8 Block for each energy spent. |
| Arc+ | 1 | 0.6 | Deal 6 damage. Link (after Skill): gain 1 energy. |
| Trickle Charge+ | 0 | 0.6 | Gain 1 energy and 4 Block. |
| Jolt+ | 2 | 0.8 | Deal 15 damage. |
| Dampen+ | 1 | 0.8 | The enemy loses 4 energy. |
| Insulate+ | 1 | 1.0 | Gain 8 Block and 1 energy. |
| Overcharge+ | 0 | 1.0 | Gain 4 energy. |
| Brownout+ | 2 | 1.0 | Deal 18 damage. The enemy loses 2 energy. |
| Surge+ | all | 1.2 | Spend all your energy, up to 6. Deal 7 damage for each energy spent. |
| Feedback+ | 1 | 1.0 | Deal 7 damage. If you have 3 or more energy: deal 16 instead. |
| Null Field+ | 1 | 1.2 | Gain 12 Block. The enemy loses 1 energy. |
| Short Fuse+ | 1 | 0.4 | Deal 9 damage. The enemy loses 1 energy. |
| Stored Power+ | 0 | 1.0 | Gain 3 Block. If you have 5 or more energy: gain 16 Block instead. |
| Residual Charge+ | 1 | 0.6 | Gain 1 energy. If you have 4 or more energy: gain 5 energy instead. |
| Thunderhead+ | all | 2.0 | Spend all your energy, up to 8. Deal 8 damage for each energy spent. |
| Blackout+ | 1 | 2.0 | The enemy loses 6 energy. |
| Perpetual Engine+ | 0 | 1.5 | Gain 3 energy, plus 1 for each Reload. |
| Chain Lightning+ | 3 | 1.0 | Deal 10 damage three times. |
| Faraday Cage+ | all | 1.5 | Spend all your energy, up to 6. Gain 9 Block for each energy spent. |
| Cleave+ | 1 | 1.0 | Deal 9 damage. Bloodied: deal 15 instead. |
| Bloodletting+ | 0 | 0.6 | Lose 1 health. Gain 3 energy. |
| Gash+ | 0 | 0.6 | Lose 1 health. Deal 9 damage. |
| Scar Tissue+ | 1 | 1.0 | Gain 10 Block. Bloodied: gain 16 Block instead. |
| Hack+ | 1 | 0.8 | Deal 4 damage, plus 1 for each 2 health you are missing. |
| Lick Wounds+ | 1 | 1.2 | Heal 6. Bloodied: heal 10 instead. |
| Grit+ | 1 | 1.2 | Gain 7 Block, plus 1 for each 3 health you are missing. |
| Blood Price+ | 2 | 1.5 | Lose 3 health. Deal 24 damage. |
| Leeching Strike+ | 1 | 1.0 | Deal 8 damage and heal 3. |
| Brace for Pain+ | 0 | 0.5 | Lose 1 health. Gain 9 Block. |
| Bare Teeth+ | 1 | 0.8 | Gain 2 Might. Bloodied: gain 3 Might instead. |
| Frenzy+ | 2 | 1.0 | Deal 5 damage three times. Bloodied: deal 5 damage four times instead. |
| Blood Pact+ | 0 | 1.0 | Lose 2 health. Gain 3 Might. |
| Crimson Tide+ | 2 | 1.2 | Deal 9 damage, plus 1 for each 2 health you are missing. |
| Second Skin+ | 2 | 2.0 | Gain 16 Block, plus 1 for each 2 health you are missing. |
| Feast+ | 2 | 1.5 | Deal 15 damage and heal 6. |
| Adrenaline+ | 0 | 0.5 | Gain 1 energy. Bloodied: gain 5 energy instead. |
| Death Wish+ | 0 | 0.5 | Lose 1 health. Your next Attack deals double damage. |
| Rend+ | 1 | 1.2 | Deal 6 damage twice. Bloodied: heal 4. |
| Last Stand+ | 1 | 1.0 | Gain 3 Block, plus half the health you are missing. |
| Executioner+ | 2 | 2.5 | Deal 14 damage, plus half the health you are missing. |
| Blood Moon+ | 1 | 1.5 | Lose 4 health. Gain 5 Might. |
| Undying+ | 1 | 2.0 | Heal 4. Bloodied: heal 16 instead. |
| Berserk+ | 0 | 1.0 | Lose 4 health. Deal 9 damage three times. |
| Opening Volley+ | 1 | 0.8 | Deal 5 damage twice. Opener: deal 5 damage four times instead. |
| Closing Argument+ | 1 | 1.0 | Deal 7 damage. Closer: deal 17 instead. |
| Drill+ | 1 | 0.8 | Deal 6 damage, plus 3 for each Reload. |
| Formation+ | 1 | 1.0 | Gain 7 Block. Opener: gain 15 Block instead. |
| Rearguard Action+ | 1 | 1.0 | Gain 7 Block. Closer: gain 16 Block instead. |
| Briefing+ | 0 | 1.0 | Gain 1 energy and 3 Block. Opener: gain 3 energy and 6 Block instead. |
| Rear Rank+ | 1 | 1.0 | Deal 7 damage, plus 1 for each card before this one. |
| Mark Target+ | 1 | 0.8 | Your next Attack deals double damage. Opener: gain 2 energy. |
| Probe+ | 0 | 0.5 | Deal 4 damage. Opener: deal 8 instead. |
| Entrench+ | 1 | 1.5 | Gain 8 Block, plus 4 for each Reload. |
| Countermarch+ | 1 | 0.8 | Gain 1 Might. Closer: gain 3 Might instead. |
| Rehearse+ | 1 | 0.5 | Repeat the effect of the card before this one. |
| Pincer+ | 1 | 1.0 | Deal 8 damage. Closer: your next Attack deals double damage. |
| Final Push+ | 1 | 1.2 | Deal 6 damage. Closer: deal 6 damage three times instead. |
| Attrition+ | 2 | 1.5 | Deal 10 damage, plus 6 for each Reload. |
| Phalanx+ | 2 | 1.5 | Gain 8 Block. Closer: gain 8 Block, plus 3 for each card before this one, instead. |
| Read the Field+ | 1 | 0.6 | Your next Attack deals double damage. Gain 1 energy for each Reload. |
| Drilled Volley+ | 2 | 1.0 | Deal 4 damage, plus 1 for each Reload, three times. |
| Hold the Line+ | 1 | 1.0 | Gain 7 Block. Link (after Skill): gain 14 Block instead. |
| Encore+ | 1 | 0.1 | Repeat the effect of the card before this one. |
| Campaign+ | 1 | 1.0 | Gain 1 Might, plus 3 for each Reload. |
| Alpha Strike+ | 2 | 2.0 | Deal 12 damage. Opener: deal 12 damage three times instead. |
| Curtain Call+ | 2 | 1.5 | Deal 6 damage. Closer: deal 6 damage for each card before this one instead. |
| Master Plan+ | 0 | 1.0 | Gain 1 energy. Opener: gain 4 energy and your next Attack deals double damage instead. |

### 4.6 Vex, the Conduit

Energy. Banks it, spends it all at once, and starves the enemy of theirs. Starting health 56.

Vex's cards use only rules that already exist: energy gain, energy drain, cost "all" and "if you
have N or more energy". An enemy with no energy fizzles its cards (section 2.3), which is how Vex
defends.

| Card | Rarity | Type | Cost | Duration | Effect |
|---|---|---|---|---|---|
| Spark | Common | Attack | 0 | 0.5 | Deal 2 damage. If you have 3 or more energy: deal 5 instead. |
| Siphon | Common | Attack | 1 | 1.0 | Deal 4 damage. The enemy loses 1 energy. |
| Capacitor | Common | Skill | 0 | 1.4 | Gain 2 energy. |
| Static Guard | Common | Guard | 1 | 1.0 | Gain 5 Block. If you have 3 or more energy: gain 9 Block instead. |
| Discharge | Common | Attack | all | 1.0 | Spend all your energy, up to 3. Deal 6 damage for each energy spent. |
| Ground | Common | Guard | all | 1.0 | Spend all your energy, up to 3. Gain 6 Block for each energy spent. |
| Arc | Common | Attack | 1 | 0.6 | Deal 4 damage. Link (after Skill): gain 1 energy. |
| Trickle Charge | Common | Skill | 0 | 0.6 | Gain 1 energy and 2 Block. |
| Jolt | Common | Attack | 2 | 0.8 | Deal 9 damage. |
| Dampen | Common | Skill | 1 | 0.8 | The enemy loses 3 energy. |
| Insulate | Common | Guard | 1 | 1.0 | Gain 5 Block and 1 energy. |
| Overcharge | Uncommon | Skill | 0 | 1.5 | Gain 4 energy. |
| Brownout | Uncommon | Attack | 2 | 1.0 | Deal 13 damage. The enemy loses 2 energy. |
| Surge | Uncommon | Attack | all | 1.2 | Spend all your energy, up to 5. Deal 6 damage for each energy spent. |
| Feedback | Uncommon | Attack | 1 | 1.0 | Deal 7 damage. If you have 4 or more energy: deal 16 instead. |
| Null Field | Uncommon | Guard | 1 | 1.2 | Gain 9 Block. The enemy loses 1 energy. |
| Short Fuse | Uncommon | Attack | 1 | 0.4 | Deal 6 damage. The enemy loses 1 energy. |
| Stored Power | Uncommon | Guard | 0 | 1.0 | Gain 3 Block. If you have 5 or more energy: gain 12 Block instead. |
| Residual Charge | Uncommon | Skill | 1 | 0.6 | Gain 1 energy. If you have 4 or more energy: gain 4 energy instead. |
| Thunderhead | Rare | Attack | all | 2.0 | Spend all your energy, up to 8. Deal 6 damage for each energy spent. |
| Blackout | Rare | Skill | 2 | 2.0 | The enemy loses 6 energy. |
| Perpetual Engine | Rare | Skill | 0 | 1.5 | Gain 2 energy, plus 1 for each Reload. |
| Chain Lightning | Rare | Attack | 3 | 1.0 | Deal 8 damage three times. |
| Faraday Cage | Rare | Guard | all | 1.5 | Spend all your energy, up to 6. Gain 7 Block for each energy spent. |

### 4.7 Brakka, the Reaver

Blood. Pays health for power, hits harder the more hurt they are, and takes some of it back.
Starting health 64.

Brakka uses two additions to the rules: the **Bloodied** condition (section 3.3) and the **missing
health** value (section 3.4). Because health carries between fights, a hurt Brakka starts the next
fight already stronger and already closer to death.

| Card | Rarity | Type | Cost | Duration | Effect |
|---|---|---|---|---|---|
| Cleave | Common | Attack | 1 | 1.0 | Deal 4 damage. Bloodied: deal 11 instead. |
| Bloodletting | Common | Skill | 0 | 0.6 | Lose 2 health. Gain 2 energy. |
| Gash | Common | Attack | 0 | 0.6 | Lose 1 health. Deal 4 damage. |
| Scar Tissue | Common | Guard | 1 | 1.0 | Gain 4 Block. Bloodied: gain 12 Block instead. |
| Hack | Common | Attack | 1 | 0.8 | Deal 1 damage, plus 1 for each 3 health you are missing. |
| Lick Wounds | Common | Skill | 1 | 1.2 | Heal 2. Bloodied: heal 6 instead. |
| Grit | Common | Guard | 1 | 1.2 | Gain 3 Block, plus 1 for each 4 health you are missing. |
| Blood Price | Common | Attack | 2 | 1.5 | Lose 3 health. Deal 16 damage. |
| Leeching Strike | Common | Attack | 1 | 1.0 | Deal 4 damage and heal 2. |
| Brace for Pain | Common | Guard | 0 | 0.5 | Lose 1 health. Gain 4 Block. |
| Bare Teeth | Common | Skill | 1 | 1.2 | Gain 1 Might. Bloodied: gain 2 Might instead. |
| Frenzy | Uncommon | Attack | 2 | 1.0 | Deal 3 damage three times. Bloodied: deal 3 damage four times instead. |
| Blood Pact | Uncommon | Skill | 0 | 1.0 | Lose 3 health. Gain 2 Might. |
| Crimson Tide | Uncommon | Attack | 2 | 1.2 | Deal 4 damage, plus 1 for each 2 health you are missing. |
| Second Skin | Uncommon | Guard | 2 | 2.0 | Gain 8 Block, plus 1 for each 2 health you are missing. |
| Feast | Uncommon | Attack | 2 | 1.5 | Deal 9 damage and heal 5. |
| Adrenaline | Uncommon | Skill | 0 | 0.5 | Gain 1 energy. Bloodied: gain 4 energy instead. |
| Death Wish | Uncommon | Skill | 0 | 0.5 | Lose 2 health. Your next Attack deals double damage. |
| Rend | Uncommon | Attack | 1 | 1.2 | Deal 4 damage twice. Bloodied: heal 3. |
| Last Stand | Rare | Guard | 1 | 1.0 | Gain Block equal to half the health you are missing. |
| Executioner | Rare | Attack | 3 | 2.5 | Deal 11 damage, plus half the health you are missing. |
| Blood Moon | Rare | Skill | 1 | 1.5 | Lose 4 health. Gain 4 Might. |
| Undying | Rare | Skill | 2 | 2.0 | Heal 4. Bloodied: heal 14 instead. |
| Berserk | Rare | Attack | 0 | 1.0 | Lose 4 health. Deal 7 damage three times. |

### 4.8 Odalys, the Tactician

Sequence. Openers, Closers and repeats; her deck gets better every time it comes round. Starting
health 59.

Odalys's cards use only rules that already exist. Only one card can be first and one last, so her
Openers and Closers compete for the same two places; Primed carries across the reload, so a Closer
can set up the next pass's Opener.

| Card | Rarity | Type | Cost | Duration | Effect |
|---|---|---|---|---|---|
| Opening Volley | Common | Attack | 1 | 0.8 | Deal 4 damage twice. Opener: deal 4 damage four times instead. |
| Closing Argument | Common | Attack | 1 | 1.0 | Deal 6 damage. Closer: deal 14 instead. |
| Drill | Common | Attack | 1 | 0.8 | Deal 5 damage, plus 2 for each Reload. |
| Formation | Common | Guard | 1 | 1.0 | Gain 6 Block. Opener: gain 12 Block instead. |
| Rearguard Action | Common | Guard | 1 | 1.0 | Gain 6 Block. Closer: gain 13 Block instead. |
| Briefing | Common | Skill | 0 | 1.0 | Gain 1 energy and 3 Block. Opener: gain 2 energy and 6 Block instead. |
| Rear Rank | Common | Attack | 1 | 1.0 | Deal 5 damage, plus 1 for each card before this one. |
| Mark Target | Common | Skill | 1 | 0.8 | Your next Attack deals double damage. Opener: gain 1 energy. |
| Probe | Common | Attack | 0 | 0.5 | Deal 3 damage. Opener: deal 6 instead. |
| Entrench | Common | Guard | 1 | 1.5 | Gain 6 Block, plus 3 for each Reload. |
| Countermarch | Common | Skill | 1 | 0.8 | Gain 1 Might. Closer: gain 2 Might instead. |
| Rehearse | Uncommon | Skill | 2 | 0.5 | Repeat the effect of the card before this one. |
| Pincer | Uncommon | Attack | 1 | 1.0 | Deal 6 damage. Closer: your next Attack deals double damage. |
| Final Push | Uncommon | Attack | 1 | 1.2 | Deal 5 damage. Closer: deal 5 damage three times instead. |
| Attrition | Uncommon | Attack | 2 | 1.5 | Deal 8 damage, plus 5 for each Reload. |
| Phalanx | Uncommon | Guard | 2 | 1.5 | Gain 8 Block. Closer: gain 8 Block, plus 2 for each card before this one, instead. |
| Read the Field | Uncommon | Skill | 1 | 1.0 | Your next Attack deals double damage. Gain 1 energy for each Reload. |
| Drilled Volley | Uncommon | Attack | 2 | 1.0 | Deal 3 damage, plus 1 for each Reload, three times. |
| Hold the Line | Uncommon | Guard | 1 | 1.0 | Gain 6 Block. Link (after Skill): gain 11 Block instead. |
| Encore | Rare | Skill | 1 | 0.3 | Repeat the effect of the card before this one. |
| Campaign | Rare | Skill | 1 | 1.0 | Gain 1 Might, plus 2 for each Reload. |
| Alpha Strike | Rare | Attack | 2 | 2.0 | Deal 10 damage. Opener: deal 10 damage three times instead. |
| Curtain Call | Rare | Attack | 2 | 1.5 | Deal 6 damage. Closer: deal 5 damage for each card before this one instead. |
| Master Plan | Rare | Skill | 0 | 1.0 | Gain 1 energy. Opener: gain 3 energy and your next Attack deals double damage instead. |

### 4.9 Adding the Stage 6 characters

- Each new character has 24 cards (11 common, 8 uncommon, 5 rare), each with one upgrade listed in
  section 4.5 under the same conventions as the existing ones.
- The tables in 4.6 to 4.8 fix each card's name, type, rarity and what it does. Their numbers are
  first drafts: they are tuned with the automated players until the targets below hold, and the
  tables are then updated to the numbers shipped.
- **Targets.** For each new character the sensible automated player's results (win the whole run,
  reach floor 2, reach floor 3) fall inside the range the three existing characters span, widened
  by 3 points each way. The automated player may not be given a way of playing that only one
  character's decks can trigger in order to meet them: where it is, the character must be inside
  the range with and without it. Existing characters' cards, the neutral pool and the enemies do not
  change, so the existing characters' results move only as far as meeting the new characters'
  decks at Rival nodes moves them (a point or two as measured, which is within the noise of the
  samples). No single card may be the reason a
  character meets its targets: with any one of its cards removed from the pool, the character's
  whole-run win rate stays within 5 points.
- **Order.** The new characters come after the existing three everywhere an order matters (lists,
  data files, the encoding of run links), so every existing run link and every collected or
  contributed rival still reads the same.
- **Rivals.** The bundled pool gains generated decks for the new characters on every floor, chosen
  the same way as the existing ones and measured against the same yardstick (section 6.1). The
  decks already in the pool stay as they are.
- **Saved runs.** A run saved before the new characters arrive must still open, or be refused with
  the existing clear message; it must never open as a different run.
- **Screens.** Character select shows six characters without crowding at any width. Wherever a
  card can read missing health or be Bloodied, the screen showing it (the forecast, the fight's
  detail panel and log) says what it read.
- **How to play** gains Bloodied and missing health.

### 4.10 Finishing the Stage 6 characters (Stage 7)

Stage 6 shipped the new characters inside their targets but near the edges, and without events of
their own. Stage 7 finishes them. Existing characters' cards, the neutral pool, the enemies and
the first 135 rival decks still do not change.

**Events.** Each new character gets two events only they can meet, as Kessa, Orrin and Nettle
have. Each offers a way to lean further into the character's theme at a real cost, a second use
for the same place, and a way to walk on; every choice states exactly what it does, and no choice
is so good or so bad that the decision is made for the player. The sketches below fix what each
event is about; the numbers are *tuning*.

| Event | Character | Choices |
|---|---|---|
| The Dead Substation | Vex | Wire yourself in: start every fight with 1 extra energy, lose maximum health. Strip the coils: lose health, choose 1 of 3 uncommon Vex cards. Sell the copper: gain gold. |
| The Lightning Rod | Vex | Stand at the rod: a stated gamble, upgrade 2 random Vex cards or lose health. Retune a card: pay gold, a card of your choice takes less time to play. Step back: nothing happens. |
| The Blood Altar | Brakka | Give blood: lose health, upgrade 2 random Brakka cards. Give more: lose maximum health, start every fight with 1 Might. Walk on: nothing happens. |
| The Leech-Wife's Hut | Brakka | Be bled: lose health, remove a card of your choice. Be stitched: pay gold, heal. Trade scars: pay gold, gain maximum health. Leave the hut: nothing happens. |
| The War Table | Odalys | Redraw the plan: reload takes 0.5s less for the rest of the run, lose maximum health. Study old campaigns: pay gold, choose 1 of 3 uncommon Odalys cards. Leave the tent: nothing happens. |
| The Drill Yard | Odalys | Drill it again: lose health, duplicate a card of your choice. Drill for speed: pay gold, a card of your choice takes less time to play. Dismiss the troops: gain gold. |

- An event can only do what the event rules in section 5.2 already allow; no new kind of effect
  is added for these.
- A recorded deck of a new character may now carry what these events give, and is legal if these
  events could have given it (section 6.1).

**How the new characters are measured.** Stage 6 let the automated player practise at half health,
but only with decks that already held a card reading health, which in practice meant only
Brakka's. Stage 7 found two things wrong with that. Practising at half health is simply better
play: it wins 1 to 4 points more of its runs with characters that have no such card at all. And
because the practice only began once a deck held such a card, the player was slow to pick the
first one, which hid how much more Brakka gains from it than anyone else. So from Stage 7 there
are two automated players, and neither knows which character it is playing:

- the **plain** player judges a deck at full health only;
- the **careful** player also judges every deck at half health, whoever it is playing.

Like is compared with like: a new character played by one of these is compared with Kessa, Orrin
and Nettle played by the same one. This replaces section 4.9's "with and without" rule, since no
player now has a way of playing that only one character's decks can trigger.

**Tuning targets.** Measured over at least three separate sets of 1,000 runs per character and
player, with the new events in play:

- **Careful player.** Pooled over all the sets, each new character's results (win the run, reach
  floor 2, reach floor 3) fall inside the range Kessa, Orrin and Nettle span, with no widening.
- **Plain player.** Pooled, each new character's results are no higher than the top of the range
  the first three span, and no more than 8 points below its bottom. A character whose cards
  reward careful play may ask more of a player who ignores that, by a bounded amount; it may not
  be easier for anyone. (The first figure tried here was 3 points. Measurement showed that no
  Brakka whose cards still read her health can come that close: across ten versions the careful
  player reached floor 2 between 5 and 15 points more often than the plain one. The 8 is the
  project owner's to confirm.)
- On every set taken alone, the same limits hold widened by 3 points each way.
- With any one card removed from a new character's pool, the whole-run win rate stays within 5
  points, as before; the same holds with either of the character's events removed. This is
  measured over 2,000 runs from one fixed starting seed with the careful player, for every card of
  the character, and for Brakka with the plain player as well. At that size a difference is known
  to about 1 point either way, so a card should sit clear of the limit, not on it.
- Kessa's, Orrin's and Nettle's cards do not change, and their runs with the plain player and no
  rivals are the same runs as before. Their results move only as far as meeting the retuned decks
  at Rival nodes moves them.
- Generated rival decks are made by the plain player for Kessa, Orrin, Nettle, Vex and Odalys, as
  they always were, and by the careful player for Brakka.

The new characters' generated rival decks are made again from the retuned cards and events; a run
of a new character saved before this may be refused with the existing message, and a run of an
existing character must open exactly as before. A new character's deck that a player collected
from a run link before this may no longer be legal, because the new events change how early an
event can come round again; such a deck is dropped from the collection like any other illegal one.

## 5. Run structure

- **Character:** choose one at the start of a run.
- **Opening draft:** there is no starting deck. The run opens with 6 picks, each 1 card from 3
  offered. The result is a 6-card deck.
- **Offers** (*tuning*): each offered card is independently a character card (60%) or a neutral
  card (40%), with rarity common 60%, uncommon 30%, rare 10%. An offer never shows the same card
  twice. Offers are generated from the run's seed. The pool is unlimited: taking a card does not
  remove it from future offers.
- **Map:** 3 floors of roughly 10 encounters each on a branching map, with a boss at the end of
  each floor. Node types: normal combat, elite, Rival, event, rest site, shop.
- **After each battle:** one more draft pick of 1 from 3, which may be skipped. Elites, Rivals and
  bosses offer rarer cards.
- **Deck size:** unlimited. A bigger deck takes longer to come back around to its best cards, so a
  short deck of only your best cards can be the stronger choice.
- **Ordering:** you can reorder your deck between battles at any time. You never see the enemy's
  deck before a fight, and nothing asks you to reorder for a particular opponent.
- **Health:** carries over from battle to battle. One life: reaching 0 ends the run. Beating the
  third boss wins it. Starting health is 60 unless the character's section says otherwise
  (*tuning*).
- **Shops:** battles pay gold. Shops sell cards and card removal.
- **Rest sites:** heal, or upgrade one card.
- **Events:** a short choice with a trade-off.

### 5.1 The one-floor run (Stage 2)

Stage 2 plays a single floor. Everything here is generated from the run's seed, so the same seed and
the same choices always give the same run. All numbers are *tuning*.

**Map**

- The floor is 9 rows of nodes with the boss above them. Each row has 2 to 4 nodes in up to 4 lanes.
- A node connects to 1 to 3 nodes in the next row, in its own lane or a neighbouring one. Connections
  never cross. Every node can be reached from row 1 and leads on to the boss. Every row 9 node
  connects to the boss.
- The player starts by choosing any row 1 node, then moves along connections one row at a time.
- Node types in this stage: normal combat, elite, rest site, boss. Events, shops and Rival nodes
  arrive in later stages.
- Row 1 is always normal combat. Row 9 is always rest sites. Elites appear only in rows 4 to 8. Rest
  sites appear only in rows 3 to 7 (and row 9). Two elites are never directly connected, and neither
  are two rest sites.
- Other nodes are drawn with weights 60 normal combat, 20 elite, 20 rest site, subject to those
  rules. A map has at least 2 elites and at least 2 rest sites below row 9.
- The map shows every node's type, and the boss's name, from the start. It never shows which enemy
  a combat or elite node holds.

**Enemies**

- Normal enemies come in three tiers by row: early (rows 1 to 3), middle (rows 4 to 6) and late
  (rows 7 and 8). There are 3 normal enemies per tier, 3 elites and 2 bosses.
- A combat node's enemy is drawn from its tier, never the same enemy as the player's previous fight.
  One boss is chosen when the run starts.
- Elites and bosses may have a starting bonus (section 2.9).
- From Part B, an enemy's deck may contain upgraded cards.

**Fights and health**

- The player starts the run at full health (60). Health carries from fight to fight. A fight's
  result is fixed the moment it starts.
- Losing a fight, or a draw, ends the run. Beating the boss wins it.

**Rewards**

- After each win the player picks 1 card from 3, or skips. The new card goes at the end of the deck.
- Rarity odds (common / uncommon / rare): normal combat 60 / 30 / 10, elite 25 / 50 / 25. The boss
  offers three rares.
- The offers for a node are fixed by the seed and the node, so leaving and returning cannot change
  them.

**Rest sites**

- Choose one: heal 30% of maximum health (rounded down), or remove one card from the deck. The deck
  can never go below 1 card. Card upgrades arrive in Stage 3.

**Deck**

- The deck can be reordered from the map at any time. The map points out when the current order has
  a card that will fizzle on its first pass.
- The player's deck is recorded at each fight, ready for Rival nodes in Stage 4.

**Saving**

- The run is saved in the browser after every choice and can be continued later or abandoned.

**Difficulty targets**

- A normal combat is nearly always won, at a cost of about 8 to 12 health.
- An elite costs about 15 to 20 health.
- A simple automated player (sensible card order, simple picks and path) clears the floor about a
  third of the time. The three characters' clear rates are within about 8 points of each other.

### 5.2 The full run (Stage 3)

Stage 3 is released in two parts. Part A adds gold, shops, events and card upgrades to the one-floor
run. Part B adds floors 2 and 3, a larger card pool and more enemies. Where this section differs
from 5.1, this section wins. All numbers are *tuning*.

**Gold**

- A run starts with 0 gold. A normal fight pays 15 to 25, an elite 35 to 45, a boss 80. The amount
  is fixed by the seed and the node.

**Map** (replaces the node-type rules in 5.1; the shape rules stand)

- Node types: normal combat, elite, rest site, event, shop, boss.
- Row 1 is always normal combat and row 9 always rest sites. Elites appear only in rows 4 to 8,
  rest sites in rows 3 to 7 (and row 9), shops in rows 3 to 8, events in rows 2 to 8.
- Never directly connected: two elites, two rest sites, or two shops.
- Other nodes are drawn with weights 45 normal combat, 22 event, 12 elite, 12 rest site, 9 shop.
  Each floor has at least 2 elites, 2 rest sites below row 9, 2 events and 1 shop.
- From Stage 4 the map also has Rival nodes; section 6.1 gives their placement and the weights that
  replace these.

**Shops**

- A shop sells 5 cards: 3 from the character's pool and 2 neutral, with the normal rarity odds
  (60 / 30 / 10). A common costs 40 gold, an uncommon 70, a rare 120. The stock is fixed by the seed
  and the node, each card can be bought once, and a bought card goes to the end of the deck.
- A shop also sells card removal, once per visit: 60 gold, rising by 20 each time it is bought in
  the run. The deck can never go below 1 card.
- From Part B, a shop also sells one card upgrade per visit, for a card that is not yet upgraded:
  80 gold.

**Rest sites** (replaces 5.1)

- Choose one: heal 30% of maximum health, or upgrade one card that is not yet upgraded. Card
  removal moves to shops and events.

**Events**

- An event node presents one event from the event content, chosen by the seed from those whose
  restrictions are met and which the run has not already seen.
- Every choice shows exactly what it does before it is chosen. A gamble states its odds, and its
  outcome is fixed by the seed and the node.
- A choice whose requirement is not met is disabled. That includes any choice whose health cost
  would be fatal: an event cannot end a run. A fight started by an event can.
- A fight started by an event follows the fight rules: its result is fixed when it starts, and a
  loss or draw ends the run.
- Events can grant permanent effects for the rest of the run: starting bonuses for the player
  (section 2.9), a shorter reload, and a duration change on one card (section 2.10).
- Transforming a card replaces it, in the same position, with a random card drawn as a draft offer
  would be, never the same card. The new card is not upgraded and has no duration change.
- Duplicating a card places the copy directly after the original. The copy keeps the original's
  upgrade and duration change.

**Floors** (Part B)

- A run is 3 floors. Each floor has its own map, its own normal enemies in three tiers, its own
  elites and two possible bosses, one of which is chosen when the run starts.
- Beating the boss of floor 1 or 2 gives its reward, restores health to full, and starts the next
  floor. Beating the third boss wins the run.

**Difficulty targets** (replace 5.1's)

- Part A, one floor: the sensible automated player clears the floor about 60% of the time. A
  normal combat costs about 6 to 10 health and an elite about 12 to 18. The three characters'
  clear rates are within about 8 points of each other.
- Part B, three floors: the sensible automated player wins the whole run about 15% of the time,
  reaches floor 2 about 60% of the time and floor 3 about 35% of the time.

## 6. Asynchronous multiplayer

- **Rival nodes:** optional nodes on the map, a few per floor. The opponent is a deck another
  player was running at the same depth of their own run. The rival's health is set by depth, not by
  that player's health at the time. The reward is elite-level. If no stored deck exists for that
  depth, the node uses a scripted elite deck.
- **Recording:** your own deck is recorded at each depth as you play, so your run supplies rivals
  for other players.
- **Fights are local:** a stored deck is an ordered list of card ids plus the depth. The
  deterministic simulation computes the result on the player's machine.
- **Web version, no server:**
  - A bundled rival pool ships with the game as a file in this repository.
  - A finished run produces a run link carrying its recorded decks. Opening the link adds those
    decks as rivals for the next run.
  - Later, a "submit my run" button opens a prefilled GitHub issue; an automated check validates it
    and adds it to the bundled pool.
  - There is no anti-cheat beyond checking that a stored deck is legal.

### 6.1 Rivals in detail (Stage 4)

Stage 4 is released in two parts. Part A adds Rival nodes, the bundled pool and run links. Part B
adds submissions through GitHub. All numbers are *tuning*.

**A recorded deck**

- A rival is one snapshot of a player's deck: the character, the floor and row it was recorded at,
  the deck in play order (card instances, so upgrades and duration changes are kept), the player's
  permanent starting bonuses and reload at that moment, and a display name.
- Every run records a snapshot at each fight it starts. The snapshots from rows 4 to 8 of each
  floor are the ones a run can share.
- A snapshot is legal if every card belongs to that character's pool or the neutral pool, the deck
  has between 1 and 40 cards, every instance is valid, and everything else about it is something a
  run could have had by the floor and row it was recorded at:
  - its starting bonuses, reload and duration changes can all be explained together by event
    choices that character could have met by then, counting each node the run could have visited
    once and each event no more often than a run can meet it;
  - it has no more cards, and no more upgraded cards, than the nodes before that point could
    have supplied;
  - it has no more than 6 copies of any one card.
  Nothing else about it is checked. This keeps out decks no run could have built; it does not stop
  a player sharing the strongest deck a run could build.
- The display name is chosen by the player who shares the run. It is shown as plain text, limited
  to 20 characters, and falls back to "A rival".

**Rival nodes**

- Rival is a node type on the map, in rows 4 to 8. Two rivals are never directly connected. Each
  floor has at least 1.
- Node weights with rivals: 44 normal combat, 22 event, 6 elite, 12 rest site, 8 shop, 8 rival.
  A floor now needs at least 1 elite, not 2: a Rival node is an elite-strength fight, so there are
  fewer scripted elites to keep the number of such fights on a route the same.
- When a run starts, each Rival node on each floor is given its opponent from the rivals available
  to that run: a snapshot recorded on the same floor, at the nearest row. Rivals the player has
  collected from run links are preferred over the bundled pool, and no snapshot is used twice in a
  run. The choice is fixed by the seed, and the chosen snapshots are stored with the run, so
  collecting more rivals later never changes a run in progress.
- A Rival node with no snapshot for its floor uses one of that floor's scripted elites instead.
  The map and the pre-fight step do not say which Rival nodes those are.
- As with every fight, the player sees nothing about the opponent until the fight starts. The fight
  then shows the rival's name and character, and their deck is listed afterwards.
- The rival fights with the recorded deck, bonuses and reload. Its health is set by the floor and
  row of the node from a table in the rules, not by the recorded player's health.
- The reward is an elite's: elite gold and a card offer with elite rarity odds.
- Difficulty target: a Rival node costs about what an elite on its floor costs, and the whole-run
  targets in section 5.2 still hold.

**The bundled pool**

- The game ships with a pool of snapshots covering every floor, rows 4 to 8, for every
  character. Until players contribute, it is generated by automated players' runs and stored as a
  content file.
- **The yardstick.** How dangerous a deck is, both when the generated pool is chosen and when a
  contributed deck is judged, is measured against the generated decks of the first three
  characters (Kessa, Orrin, Nettle) at that floor and row. Characters added later are measured
  against that same yardstick, so adding a character changes neither the decks already chosen nor
  the verdict on a deck already judged.

**Run links** (Part A)

- When a run ends, win or lose, the summary offers a link that carries the run's shareable
  snapshots and the player's chosen display name. Everything is inside the link itself; nothing is
  uploaded.
- Opening such a link shows who it is from and how many decks it carries, lets the player look at
  the decks, and asks before adding them to the rivals collected in that browser. A link that is damaged or carries an illegal
  snapshot is refused with a reason.
- Collected rivals are stored in the browser, separate from the saved run, and can be reviewed and
  cleared from the title screen.

**Submissions through GitHub** (Part B)

- A "submit my run" button opens a prefilled GitHub issue carrying the same data as a run link.
- An automated check validates the submission and reports the result on the issue. Valid
  submissions are added to the bundled pool through a pull request that the project owner merges,
  so nothing reaches the game without the owner's approval.
- **Shared draft pool:** leagues where players draft from one finite pool, so that picks push
  players into different archetypes, are not built yet. They need a server that can settle who
  picked first, which neither the web version nor Steam alone provides (section 11.5). Every run
  drafts from an unlimited pool.

## 7. Build stages

Each stage is a playable release on the GitHub Pages site.

1. **Stage 1 — one battle.** The combat simulation with unit tests; all 54 cards and 3 characters;
   character select; the opening draft; the deck ordering screen; one blind battle against a
   scripted enemy on the combat screen; the result, then draft again.
2. **Stage 2 — a one-floor run.** The branching map with normal combats, elites, rest sites and a
   boss; a draft pick after each battle; health carried between fights; one life; card removal at
   rest sites; the run saved in the browser. The run replaces Stage 1's single battle. Details in
   section 5.1.
3. **Stage 3 — the full run.** Released in two parts. Part A: gold, shops, events and card
   upgrades on the one-floor run, and Poison that drops by 1 each second instead of halving.
   Part B: floors 2 and 3, a much larger card pool, and more enemy decks. Details in section 5.2.
4. **Stage 4 — rivals.** Released in two parts. Part A: Rival nodes, the bundled rival pool and
   run links. Part B: submissions through GitHub. Details in section 6.1.
5. **Stage 5 — learning the game.** Training lessons, first-time tips on every run screen, and a
   How to play page. Details in section 9.
6. **Stage 6 — more classes.** Vex, Brakka and Odalys, each with 24 cards and upgrades, rival
   decks and tuning. Details in sections 4.6 to 4.9.
7. **Stage 7 — finishing the new classes.** Two events of their own for Vex, Brakka and Odalys,
   and tuning to tighter targets. Details in section 4.10.
8. **Stage 8 — look and feel.** Placeholder art in a minimalist fantasy style, one consistent
   look across every screen, and motion outside fights. Details in section 10.
9. **Stage 9 — Godot rules.** The rules in GDScript, proven identical to the TypeScript rules.
   Details in section 11.2.
10. **Stage 10 — Godot screens.** The whole game playable in Godot. Details in section 11.3.
11. **Stage 11 — Steam.** Steam integration and Windows and Linux builds. Details in section 11.4.
12. **Stage 12 — multiplayer over Steam.** Rival decks exchanged between players through Steam.
    Details in section 11.5.
13. **Later.** Shared-draft leagues; final art, audio and progression between runs.

## 8. Screens (Stage 1)

- **Character select:** every character, each with a one-line identity and a look at their
  card pool.
- **Opening draft:** three full-size cards to choose from, the pick count, and the deck so far.
- **Arrange deck:** the cards in play order as a row whose widths follow duration, ending in the
  reload segment. Cards are reordered by dragging or with move buttons. A forecast of the first
  pass shows energy over time, cards that will fizzle, and Links that will not trigger. The
  forecast covers the player's own cards only.
- **Combat:** the enemy's row along the top and the player's along the bottom, both at the same
  scale of pixels per second. Each row has its own playhead moving left to right. A card greys out
  once it has triggered; a fizzled card is marked differently; the reload is a hatched segment at
  the end of the row. Each side shows health, Block, energy and statuses. The middle shows a
  running list of what just happened and a detail panel for the card being pointed at, since thin
  cards cannot show their text. Playback controls: pause, 1×, 2×, skip. They change how the fight
  is watched, not its outcome. When a run's fight ends, the game moves on by itself after a short
  beat; skip moves on at once. The move waits while the player has paused or has a card held open
  in the detail panel, and a button to move on is always shown once the fight is over. Watching a
  fight again and Training's fights never move on by themselves.
- **Result:** who won, how long it took, and a button to start again.

Added in Stage 2:

- **Title:** continue a saved run, or start a new one.
- **Map:** the floor's nodes and connections, with the player's position, the nodes reachable next,
  the path taken so far and the boss's name. A bar across the top shows the character, health, row
  and deck size, with a button to open the deck. Choosing a reachable node enters it.
- **Reward:** after a win, three cards to choose from or skip.
- **Rest site:** heal or remove a card. Removing shows the deck to choose from.
- **Run summary:** after a loss or beating the boss: how far the run got, the fights won, the final
  deck, and a button to start a new run.
- The Stage 1 result screen becomes the after-fight screen, leading to the reward or to the run
  summary.

Card types are told apart by colour and by a written label: Attack orange, Guard blue, Skill green.

Added in Stage 3:

- **Top bar:** gold, and the floor once there is more than one.
- **Cards:** an upgraded card shows a plus sign and its improved numbers. A card whose duration has
  been changed shows its new duration and takes that width in every deck row.
- **Shop:** the five cards with prices, card removal with its price, the player's gold, and a way
  to leave. What cannot be afforded is shown as unavailable.
- **Event:** the scene, and each choice with a plain statement of what it does. Unavailable choices
  are shown with the reason. After choosing, the outcome is shown before returning to the map.
- **Rest site:** heal, or upgrade a card, showing the card before and after.
- **Between floors** (Part B): the floor cleared, health restored, and the next floor's boss.

Added in Stage 4:

- **Map:** Rival nodes, with a written label and their own styling, described as another player's
  deck from this depth with an elite's reward.
- **Rival fight:** once the fight starts, the rival's name and character; afterwards their deck.
- **Run summary:** a share panel with a field for a display name and a link to copy.
- **Opening a run link:** who it is from, how many decks it carries, and a choice to add them or
  not; a clear message when a link is refused.
- **Title:** how many rivals have been collected, with a way to review and clear them.

Added in Stage 5:

- **Training:** the lessons of section 9.1, on the real arrange and combat screens, with a coach
  panel that points at one thing at a time.
- **Tips:** a one-time note at the top of each run screen (section 9.2).
- **How to play:** the rules in brief, and the way back into Training (section 9.3).

Changed after Stage 6:

- **After a fight** there is no screen of its own. The game goes on to the reward after a win, back
  to the event for a fight inside an event, or to the run summary after a loss or a draw. That
  screen opens with a short recap of the fight: the outcome and how long it took, health lost and
  health now, gold earned, a way to watch the fight again, and the opponent's details (for a rival:
  name, character and deck) folded away until asked for.

## 9. Learning the game (Stage 5)

The game's unusual ideas are few: the deck plays itself in order, a card's duration is the wait
before the next card, energy fills over time and a card that cannot be paid for fizzles, the deck
reloads and starts again, and the order decides which combos happen. A new player meets each idea
once, on the real screens, before or during their first run. Nothing here is forced: every part
can be skipped, and none of it touches the saved run or the collected rivals.

### 9.1 Training

Four short lessons, about three minutes in all. Each has the same shape: one or two sentences of
introduction, at most one task on the arrange screen, then a short fight on the combat screen that
pauses at chosen moments while a **coach panel** points at one thing and explains it.

1. **Your deck plays itself.** A three-card deck against a target that does no damage. No task.
   The fight pauses to show: a card triggers the moment it starts; its width is its duration, the
   wait before the next card; after the last card the deck reloads, then starts again from the
   first card.
2. **Energy.** A deck whose starting order makes a card fizzle. The fight is shown first, pausing
   at the fizzle. Task: reorder so no card fizzles on the first pass, using the forecast. Then the
   fight again, pausing where energy pays for the card that fizzled before.
3. **Order makes combos.** A deck with a Link and an Opener or Closer, in an order where neither
   triggers. Task: reorder so both do. The fight pauses where each triggers.
4. **The enemy fights back.** A full fight against an enemy that attacks and blocks. It pauses to
   show: both decks run at once, each on its own schedule; Block absorbs damage and fades every
   second; you never see an enemy's deck before a fight, so an order has to work in general. No
   task. It ends with what a run is and a button to choose a character.

Rules for lessons:

- A lesson is data: an id, a title, the player's deck in its starting order, the opponent (a name,
  health and a deck, defined in the lesson and never part of a run), an optional task, and the
  coach steps. Lessons use real cards from the neutral pool, unupgraded, so nothing learned is
  wrong later. They live in `content/tutorial.json`.
- A **task** is a goal judged from the first-pass forecast of the player's current order: "no card
  fizzles", or "these cards' conditions are met". The fight cannot start until the goal holds. The
  arrange screen names the goal and says whether it holds now. After a while without progress it
  offers a hint, then the answer.
- A **coach step** has a trigger, a target and a text. Triggers are moments in the fight's own
  event log: the start, a named card's play on a named side, the first fizzle, the first reload, a
  condition being met, the first pulse, the end. Targets are parts of the screen: a card in a
  lane, a side's energy, health or Block, a reload segment, the playback controls, the log.
  Playback pauses when the step shows and resumes when the player continues.
- Numbers in lesson and tip text that come from the rules file (reload time, starting energy,
  energy per second, Block lost per second, draft picks, floors) are written as placeholders and
  filled from the rules, so tuning cannot make the text false.
- A lesson's fight stops at a set time or at the fight's end, whichever comes first. Winning is
  not the point and a lesson cannot be failed.
- Everything about lessons that is not drawing is pure and testable without a page: reading and
  validating the data, judging a task from a forecast, and finding each step's moment in a fight.
  A content test proves, for every lesson: the data is valid; the starting order does not already
  satisfy the task; at least one order does; and every coach step's trigger happens before the
  lesson's stop time, in the starting order for fights shown before the task and in every order
  that satisfies the task for fights shown after it.
- The combat and arrange screens used are the real ones, given a fight or a deck that does not come
  from a run. The playback controls stay. Skip jumps to the end of the lesson's fight and drops
  its remaining steps.
- The coach panel is keyboard and screen-reader friendly: it takes focus when it appears, its text
  is announced, Enter or its button continues, and the highlighted target is also named in the
  text. It never covers its target. On a narrow screen it docks to the bottom edge. It respects
  the effects setting and reduced motion.
- Every lesson shows which lesson it is of how many, a way to leave Training, and at its end a
  button for the next lesson. Leaving returns to where the player came from.
- Progress (which lessons are finished, and whether the offer below was dismissed) is kept in the
  browser under its own key. Reading it must never fail the page; unreadable progress counts as
  none.

**The offer.** When there is no saved run, no run has ever been started in this browser, and
Training has neither been finished nor dismissed, the character select screen shows a panel above
the characters: what Training is, how long it takes, a button to start it and one to skip it.
Skipping dismisses the offer for good. It is an offer, never a gate: the characters stay usable
below it.

### 9.2 Tips

The first time the player reaches each run screen, a short tip appears at the top of it: one to
three sentences on what the screen is for and the one thing most worth knowing. Screens with a
tip: the opening draft, arrange deck, the map, the screen before a fight, the fight, the reward,
the rest site, the shop, an event, a Rival node's fight, and between floors. The recap of a fight
(section 8) has a tip of its own, shown with the recap the first time the screen it sits on is
not showing its own tip, so there is never more than one tip on a screen.

- A tip has a "Got it" button and is not shown again once dismissed or once the player has left
  that screen. "Turn off tips" stops all of them; the How to play page can turn them back on and
  reset them.
- A tip never moves focus, never blocks the screen and never changes what the screen does.
- Every statement in a tip is true of the game as built, with rules numbers filled from the rules
  file. Tips are data, in the same file as the lessons.
- Seen tips and the on/off setting are kept in the browser under their own key, with the same
  rule as Training progress.

### 9.3 How to play

A page reachable from the title screen, character select and the top bar of every run screen. It
opens without changing the run and returns to where the player was.

- **Training:** the four lessons with which are finished, each startable again.
- **The rules in brief:** the fight (decks, durations, reload, pulses, Overtime), energy and
  fizzling, the statuses of section 3.2, the conditions of section 3.3 and Echo, and how a run
  works (draft, map, one life, health carried over, floors and bosses, Rival nodes). Written from
  this document, with rules numbers filled from the rules file. It is data alongside the lessons.
- **Tips:** on or off, and "show the tips again".

## 10. Look and feel (Stage 8)

Placeholder art and motion, made so real art can replace it later without touching the rules or
the screens' logic.

### 10.1 Placeholder art

- **Art direction, set by the project owner: minimalist fantasy.**
  - Fantasy subjects: blades, shields, staves, runes, sigils, banners, towers, gates, beasts,
    hooded and helmed figures, flasks, bones, flame, storm. No modern or sci-fi imagery.
  - Minimalist treatment: flat shapes and bold silhouettes, two or three tones per picture plus one
    accent, generous empty space, no outlines-on-everything, no textures, no gradients beyond a
    single soft backdrop wash, no fine detail that disappears at small sizes. A picture should read
    at 32 px.
  - One muted, dark base palette for the whole game (ink, slate, parchment, bone) with the type
    and character accents as the only strong colours.
  - Lettering: the wordmark and screen headings may use a serif with a fantasy feel from the
    system font stack; body text and numbers stay in the current face for legibility.
- All art is drawn by the game itself as vector pictures; there are no image files and nothing is
  downloaded. Every picture comes from one place in the code, asked for by kind and id
  ("character", "kessa"), so real art can later be swapped in per id.
- A picture is fixed by its id: the same card, enemy or character always looks the same, on every
  machine.
- Art is decoration. It never carries information that is not also written, is hidden from screen
  readers, and never changes the size or position of text and controls enough to hide them.
- What gets art:
  - Characters: a portrait each (hand-composed emblem + palette). Shown on character select, the
    run bar, the fight (player side), the run summary and rival details.
  - Enemies, elites and bosses: a portrait generated from the enemy's id, with a frame that tells
    normal, elite and boss apart. Rivals use their character's portrait in a rival frame.
  - Cards: full-size cards (draft, reward, shop, rest, event picks, detail panel) get an
    illustration band generated from the card's id, type and owner. The thin tiles in deck rows
    get only a small type mark, since they have no room.
  - Map: an icon per node type next to its written label; a backdrop per floor.
  - Statuses and resources: an icon each for Block, Poison, Might, Thorns, Primed, Chain, health,
    energy and gold, always beside the written name or number.
  - Title: a wordmark and backdrop.
- Colour keeps its meaning: Attack orange, Guard blue, Skill green (section 8); each character has
  one accent colour used for their cards' owner mark and portrait.

### 10.2 UI pass

- One spacing scale, one type scale, one set of panel, button and focus styles, used everywhere.
- Every screen works at 360, 768, 1024, 1280 and 1366x768 without sideways scroll; the main
  action of each screen is visible without scrolling at 1280x800 and 1366x768.
- Text contrast meets WCAG AA; touch targets are at least 44 px on touch screens; every control
  shows focus.

### 10.3 Motion

- Motion follows the Effects setting (full, reduced, off) on every screen, not only in fights;
  off means no motion at all, reduced means short fades only.
- Motion never delays the player: a control works the moment it appears, and nothing waits for
  an animation to finish. Motion never changes what happens or when the game moves on.
- What moves (full): screens fade/slide in; offered cards are dealt in one after another; a picked
  card travels to the deck row; the map draws its paths, marks the current node and shows the step
  to the chosen node; health, gold and other figures count to their new value; an upgraded card
  turns from before to after; the recap and summary lines arrive in order; portraits react in a
  fight (hit, block, defeat).

### 10.4 Order

Two releases: first the placeholder art with the consistency pass, then motion outside fights.
The pictures come from a part of the code that only produces vector markup, with no browser in
it, so the Godot version (section 11.3) can use the same pictures as files.

## 11. The Godot and Steam version

### 11.1 Principles

- It is the same game. Same rules, same content files, same seeds, same results: a seed, a
  recorded deck and a run link mean exactly the same thing in the web version and the Godot
  version.
- The TypeScript rules stay the reference. The web version stays live and keeps getting the same
  content. A rules change is made in TypeScript first and the Godot rules follow; the parity tests
  (11.2) fail until they do.
- The Godot project lives in `godot/` in this repository. GDScript only: no C#, no custom engine
  build, no paid add-ons. One pinned Godot 4 version, written in one file that scripts and CI read.
- Steam is reached through the GodotSteam GDExtension. The game never needs Steam to run: without
  it, everything works except the features in 11.4 and 11.5, which say they are unavailable.

### 11.2 Rules port (Stage 9)

- `src/sim`, `src/run` and `src/tutorial` are ported to GDScript as plain scripts with no scene
  tree, no rendering, no wall clock and no floating-point time, so they run headless.
- Content: `godot/content/` is a copy of `content/` made by a script. CI fails if the copies
  differ. Nothing in the Godot project hard-codes a card, enemy, event or number that is content.
- **Parity.** A TypeScript script writes golden files from the reference rules; a headless Godot
  test run replays the same inputs through the GDScript rules and must produce identical output.
  Golden files are generated, never committed, so they always match the current content. Covered:
  - the random number generator and every seeded helper;
  - opening drafts and reward offers;
  - battles, compared event by event (thousands, across all six characters, scripted enemies and
    rival decks), plus `stateAt` and the forecast;
  - map generation, shops, events (every choice of every event), rest sites;
  - whole runs: recorded sequences of player choices replayed step by step, the run state identical
    after every step;
  - legality verdicts for every bundled rival deck and for illegal examples, rival planning, run
    link encoding and decoding in both directions;
  - the tutorial lessons.
- A battle must simulate fast enough that the deck ordering screen's forecast feels instant.
  Target: under 50 ms for one battle on an ordinary machine; measured and reported.
- Saves use the same JSON shape as the web version's.

### 11.3 Screens (Stage 10)

- Every screen of the web version exists in Godot with the same flow, wording and presentation
  rules (sections 8, 9 and 10): title, character select, opening draft, map, pre-fight, deck
  ordering with forecast, fight with effects and log, reward, shop, rest, event, summary, rivals,
  run links (copy to and paste from the clipboard), Training, tips, How to play, settings.
- Art: the Stage 8 placeholder pictures are written out as SVG files by a script from the web
  version's art registry, so both versions show the same pictures, and real art later replaces
  files one id at a time.
- Window: designed at 1280x720, scales to any size, works at 1280x800 (Steam Deck) and 1920x1080;
  fullscreen and windowed.
- Input: mouse, keyboard and gamepad on every screen. Everything, including reordering the deck,
  can be done with a gamepad alone.
- Saves: the run, settings and collected rivals are stored in the user data folder, written
  safely (a failed write never destroys the previous save). A damaged or outdated save is reported
  with the same wording as on the web, never a crash.
- Settings: Effects (full, reduced, off), fullscreen, display name, tips reset.

### 11.4 Steam (Stage 11)

- One service wraps every Steam call, with an offline stand-in used when Steam is not running.
- The app id is read from one config file. Until the owner has an app id it is 480 (Valve's test
  app), which is enough to develop against.
- Features:
  - the Steam name as the default display name;
  - Steam Cloud for the save files (Auto-Cloud; the paths to enter are documented);
  - achievements (a short list defined in a content file: first win, a win with each class, each
    boss, first rival beaten, Training finished, and a few for skill);
  - rich presence ("Floor 2 — Brakka");
  - the fight pauses while the Steam overlay is open.
- Builds: export presets for Windows and Linux. CI exports both and keeps them as downloadable
  build artifacts. A script and a written guide cover uploading a build to Steam with the owner's
  own login. macOS is left out (it needs Apple signing).
- Only the owner can do these, and the guide lists them: Steamworks account and app fee, app id,
  depots, Cloud settings, entering achievements, store page, uploading builds.

### 11.5 Asynchronous multiplayer over Steam (Stage 12)

Section 6 stays the rule: a Rival node's opponent is a deck another player was running at the
same depth; fights are simulated locally. What changes is where the decks come from.

- **Sharing.** With sharing on, the game uploads the player's shareable snapshots (rows 4 to 8 of
  each floor) as the run records them. The first time, the game asks; the setting can be changed
  at any time. What is shared: the Steam name and the snapshot. Nothing else.
- **Storage.** Steam leaderboards, one per floor and row. A player has one entry on each: their
  most recent snapshot at that depth. No server of our own.
- **Fetching.** At launch and when a run starts, the game downloads friends' entries first, then a
  random sample of everyone's. Every downloaded snapshot goes through the same legality check and
  danger yardstick as section 6.1 before it can be used; failures are dropped. Results are kept in
  a local cache with a size limit, so play continues offline with the cache and the bundled pool.
- **Choosing.** A Rival node prefers, in order: friends' decks, other players' decks, decks
  collected from run links, the bundled pool. As before, the choice is fixed when the run starts
  and stored with the run.
- **Showing.** The fight and the recap show the rival's Steam name (plain text, 20 characters). A
  rivals screen lists whose decks the player has met and how those fights went. A setting hides
  other players' names.
- **Limits, stated plainly.**
  - Entries are written by players' own machines, so they can be forged. The legality check and
    the danger yardstick bound what a forged entry can do, and nothing competitive rides on it:
    there is no ranking.
  - A player is not told how their own deck did against others; Steam leaderboards cannot carry
    that.
  - Shared-draft leagues (section 6.1) are not part of this stage: one finite pool that many
    players pick from needs a server that can settle who picked first, which Steam alone does not
    provide. Open question for the owner.
- Run links keep working, between the two versions as well.

### 11.6 What cannot be checked where the game is built

- Anything that needs a running Steam client or a real app id: the Steam layer is tested against
  the stand-in only until the owner runs it on a machine with Steam.
- Windows builds are exported but not run. Gamepad input is tested by simulated input only.
