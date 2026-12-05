# chainwright
Roguelite deckbuilder autobattler with asynchronous multiplayer

Design: [docs/DESIGN.md](docs/DESIGN.md). Simulation API: [src/sim/README.md](src/sim/README.md).
Run API (map, fights, rewards, saving): [src/run/README.md](src/run/README.md).

```
npm install
npm run dev        # local dev server
npm test           # unit tests (Vitest)
npm run typecheck  # app + pure simulation, run and tutorial (src/sim, src/run and src/tutorial have no DOM types)
npm run build      # static site in dist/ (served at /chainwright/)
npm run balance    # single-fight report: seeded drafts against every enemy
npm run balance:run # whole-run report: bot players clear the floor (RUNS=400 per character per bot)
npm run rivals:generate # regenerate the generated rival pool (content/rivals.json; never the contributed file)
npm run rivals:check-issue -- --dry-run scripts/submissions/samples/form-valid.md  # what the submission check would comment and label
npm run rivals:collect -- --dry-run  # merge the sample submissions into a temporary copy of content/rivals-contributed.json
```

Run submissions through GitHub (the "Submit my run on GitHub" button, the issue form, the check and
collection workflows): [docs/SUBMISSIONS.md](docs/SUBMISSIONS.md).

Content (cards, characters, enemies, tunable rules) is plain JSON in `content/`.

## Godot port of the rules

`godot/` is a Godot 4 project (the version is pinned in `godot/.godot-version`; no C#, no add-ons)
holding a GDScript port of the game rules: `godot/rules/sim`, `run` and `tutorial` mirror
`src/sim`, `src/run` and `src/tutorial` file by file, with shared JavaScript-semantics helpers in
`godot/rules/core`. The TypeScript rules stay the reference; parity tests compare the two value by
value.

```
npm run godot:sync     # copy content/*.json into godot/content/ (commit the copies; `-- --check` only checks)
npm run godot:golden   # write goldens from the TypeScript rules into godot/golden/ (git-ignored; never committed)
npm run godot:test     # replay them in headless Godot: one line per suite, exit 1 on any difference
npm run godot:check    # run the main scene headless: a one-line self-check of the ported rules
npm run godot:open     # open the project in the Godot editor
```

Godot is the `GODOT` environment variable when set (it must be the pinned version); otherwise
`scripts/godot/godot.mjs` downloads the official build of the pinned version into `.cache/godot/`
(git-ignored). Each platform's zip has its SHA-512 pinned in `godot/.godot-sha512` (the lines of the
release's SHA512-SUMS.txt): a download must match it, and a cached build is used only while its zip
still matches and the binary is the one inside it. To change versions, edit `godot/.godot-version`
and `godot/.godot-sha512` (and `config/features` in `godot/project.godot`); every script and CI read
them.

- **Goldens.** `scripts/godot/make-golden.ts` runs the TypeScript rules over seeded inputs: the
  generator and seeded helpers, drafts and offers, maps, about 3,700 battles (every character's
  drafted, bot-built and changed decks against every enemy, mirrors, the bundled rivals) with
  `stateAt` samples, forecasts and the engine's options, content and event validation, rival legality
  and pools, `planRivals`, run links, saves, the tutorial, every choice of every event, and over 300
  whole runs played by `scripts/lib/bots.ts` and a random driver, recorded call by call (the state
  and every run query after each action). `npm run godot:golden -- --large` (or `GOLDEN_SET=large`)
  writes a set about four times larger; the default is what CI runs.
- **A difference** prints the suite, the case, the step (for runs: the action), the path of the
  first differing value and both values; the whole expected and actual values go to
  `godot/golden/report/`. `-- --suite battles,runs` replays only some suites.
- **Hostile input.** Saves and stored rivals are read by a strict JSON parser of the port's own
  (`JS.parse_strict`) that takes any nesting depth without recursion (past 128 levels a container
  is checked to its end but kept empty: nothing in the rules looks that deep, and Godot frees deep
  values recursively). Godot reads numbers below about 2.2e-308 as 0, so the parser rebuilds such a
  number by arithmetic, as JavaScript keeps it (5e-324 is refused as a seed or an index, as on the
  web). A byte-order mark at the start of a file is kept, so the save is refused as `JSON.parse`
  refuses it. The goldens (`saves`, "hostile" and "json name" cases) and the play-through check all
  of this.
- **GDScript warnings.** `godot/project.godot` makes these warnings errors, so a script with one
  does not load and every check fails: integer division (each one left is marked
  `@warning_ignore("integer_division")` where both sides are known not to be negative, or the
  division is exact; `JS.fdiv` is JavaScript's `Math.floor` division), narrowing conversions, unused
  variables, constants and parameters, unreachable code, a local shadowing a member, and a static
  function called on an instance. Off: the untyped and `unsafe_*` warnings (the rules handle the
  same untyped JSON data as the TypeScript, as Variants: about 3,300 places), shadowing a global
  name or a base class member (the rules keep the TypeScript names: `seed`, `floor`, `range`, `log`,
  `sign`, and `tr` for a trace), and a variable named like one declared later in an outer block
  (the TypeScript's block structure is kept).
- **Known differences.** A Godot string cannot hold a lone UTF-16 surrogate or U+0000. The strict
  parser reads a lone surrogate escape as one of 2048 private-use characters (U+F0000 plus its
  offset), which the name sanitiser drops as JavaScript drops the lone surrogate, every id check
  refuses, and `JS.stringify` writes back as the same `\ud800` escape; what still differs is that a
  genuine U+F0000–U+F07FF character in a message is written as that escape too, and a lone
  surrogate counts as two UTF-16 units instead of one when a name is cut at 800 units. U+0000 is
  read as U+0001 (another control character, which names drop and ids refuse the same way), so an
  error message naming such a field shows `\u0001`. Raw lone surrogates in a file's UTF-8 (rather
  than as JSON escapes) are read as U+FFFD; the web version never meets those, as it stores text as
  UTF-16. The Unicode classes of the name sanitiser and the tutorial's number
  check come from `godot/rules/core/unicode_classes.gd`, generated from Node's own tables by
  `node scripts/godot/unicode-classes.mjs` (Godot's regex library has an older Unicode).
