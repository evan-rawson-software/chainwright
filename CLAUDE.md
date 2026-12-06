# Chainwright — notes for Claude

Chainwright is a roguelite deckbuilder autobattler with asynchronous multiplayer. The player drafts
a deck, decides the order of its cards and watches it fight. Live web version:
https://evan-rawson-software.github.io/chainwright/

Read these before doing anything:

1. [docs/STATUS.md](docs/STATUS.md) — where the work stands, open pull requests and issues.
2. [docs/DESIGN.md](docs/DESIGN.md) — the agreed design. It is the source of truth for rules,
   content and stage plans. If code and design disagree, find out which is wrong; do not guess.
3. `src/sim/README.md`, `src/run/README.md`, `src/tutorial/README.md` — the rules modules' APIs.
4. [docs/SUBMISSIONS.md](docs/SUBMISSIONS.md) — how players' decks reach the bundled rivals.

## How the owner wants work done

- **Balance work is paused** (owner, 2026-12-06). Do not tune cards, healths or rival decks, and do
  not run tuning experiments, until the owner says so. See [issue 18](https://github.com/evan-rawson-software/chainwright/issues/18).
- The main session is the orchestrator: it owns `docs/DESIGN.md`, writes the briefs and checks
  results. Coding is delegated to sub-agents running the Opus model.
- Agree design changes with the owner first, write them into `docs/DESIGN.md`, then build.
- Work goes through pull requests, never direct pushes to `main`. For each pull request: an
  independent reviewer (read-only, writes its probes in a scratch folder) reviews it; sub-agents fix
  the findings; merge only when the reviewer approves and CI is green on the final commit. After
  merging, check the Pages deploy and the live site.
- Five sub-agents at once exhausted the 5-hour usage limit in under three hours. Three at a time
  held up.
- Report honestly: say what was not verified. Do not adjust a rule after the fact to make a
  measurement pass; change the content or take the question to the owner.
- Open questions that only the owner can answer are collected in [issue 25](https://github.com/evan-rawson-software/chainwright/issues/25).

## Decisions already made (do not reopen without the owner)

- Time is whole milliseconds. No floating-point time, no wall clock in the rules.
- A card triggers at the start of its duration. Energy regenerates with no cap.
- The player never sees the enemy's deck before a fight.
- One life per run. Rival nodes fight another player's recorded deck, simulated locally.
- The web version stays a static site (no server); it stays live alongside the Godot version.
- Art direction: minimalist fantasy (DESIGN.md 10.1).
- Godot: GDScript only, one pinned engine version, the TypeScript rules stay the reference.

## Commands

```
npm install
npm run dev          # local dev server
npm run typecheck    # app, plus src/sim, src/run and src/tutorial without DOM types
npm test             # Vitest
npm run build        # static site in dist/, served at /chainwright/
npm run balance      # single-fight report
npm run balance:run  # whole-run report with automated players (RUNS, SEED, CHARS, BOTS, THREADS)
npm run rivals:generate   # regenerate content/rivals.json (never the contributed file)
```

CI (`.github/workflows/ci.yml`) runs type check, tests and build on every push and pull request,
and deploys `main` to GitHub Pages.

## Layout

- `content/` — all game content as JSON: `cards.json`, `characters.json`, `enemies.json`,
  `events.json`, `rules.json`, `rivals.json` (generated), `rivals-contributed.json` (from players),
  `tutorial.json`.
- `src/sim/` — combat rules. `src/run/` — the run: map, rewards, shops, events, saves, rivals, run
  links. `src/tutorial/` — Training lessons. These three are pure: no DOM, no browser APIs, no
  wall clock, deterministic from a seed. Each has its own `tsconfig.json` without DOM types.
- `src/ui/` — the web screens: plain DOM and CSS, no framework. `src/ui/screens/` has one file per
  screen. The UI only replays what the rules produce.
- `scripts/` — balance reports, rival generation, the submission check and collection.
  `scripts/lib/bots.ts` holds the automated players.
- `dev/` — a development-only harness page that mounts the real app on test content.
- `tests/` — Vitest, mirroring `src/` and `scripts/`.
- `godot/` and `scripts/godot/` — the Godot version. Not on `main` yet ([pull request 16](https://github.com/evan-rawson-software/chainwright/pull/16)).
- `src/art/` — the placeholder art. Not on `main` yet ([pull request 17](https://github.com/evan-rawson-software/chainwright/pull/17)).

## Rules to keep

- No runtime dependencies, no UI framework, no jsdom. Pure parts are unit-tested; screens are
  checked in a real browser with Playwright and Chromium (pre-installed in cloud sessions; do not
  install another copy).
- Nothing in code hard-codes a card, enemy, event or number that is content.
- **Append new content; never reorder or renumber.** Seeds, saves, run links and recorded rival
  decks depend on the order. The first 135 entries of `content/rivals.json` are frozen and must
  stay byte-identical.
- Kessa, Orrin and Nettle are the reference classes. A change must leave their automated runs
  byte-identical unless the design says otherwise; `tests/balance/run.test.ts` pins this.
- Card and event text shown to the player must state the numbers the effects really use. Keep the
  tests that check this up to date when adding an effect.
- Accessibility is part of done: keyboard on every screen, visible focus, WCAG AA contrast,
  44 px touch targets, screen-reader names and announcements, the Effects setting (full, reduced,
  off) respected everywhere. Art is decoration and hidden from screen readers.
- Layouts must work at 360, 768, 1024, 1280 and 1366×768 without sideways scroll.
- CI is about 2.5 times slower than a development container. A test that takes over 2 seconds
  locally needs an explicit timeout.
- A rules change is made in TypeScript first. Once the Godot version is merged, its parity tests
  fail until the GDScript rules follow.

## GitHub specifics

- `rival-check.yml` treats any issue whose title starts with `[Rival]` or that carries the label
  `rival submission` as a player's submission. Never use either for a tracking issue.
- `rival-collect.yml` pushes branches named `rival-contributions/run-…` and opens a pull request;
  only the owner merges those.
- Pages deploys from `main` through CI. Check the live site after a merge.
- Never put a model name in commits, pull requests, comments or code, beyond the attribution
  lines the session is told to add.

## Measuring balance (for when the pause is lifted)

- `npm run balance:run` plays whole runs with automated players. Three seed sets are used:
  `SEED=1`, `SEED=500001`, `SEED=900001`, usually 1,000 runs each (`RUNS=1000`), pooled.
- One 1,000-run set gives a win rate to about ±2 points. Rules that compare two measurements
  (for example "removing any one card costs at most 5 points") need 2,000 runs or more.
- On the Stage 7 branch the players take a `HURT_PRACTICE` setting: `0` is the plain player,
  `all` is the careful player (also judges every deck at half health). With no setting, a frozen
  mode replays the three reference classes exactly as before. Compare like with like: the same
  player for every class. The history and findings are in [issue 18](https://github.com/evan-rawson-software/chainwright/issues/18).
