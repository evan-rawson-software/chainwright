# chainwright
Roguelite deckbuilder autobattler with asynchronous multiplayer

Play it: https://evan-rawson-software.github.io/chainwright/

Draft a deck, decide the order of its cards, and watch it fight. Cards always play in the same
order, so the game is about building a sequence that works: a chain. Six classes, three floors,
one life, and Rival fights against decks other players were running at the same depth.

- Design: [docs/DESIGN.md](docs/DESIGN.md)
- Where the work stands, and what is next: [docs/STATUS.md](docs/STATUS.md)
- Working conventions (for Claude and for people): [CLAUDE.md](CLAUDE.md)
- Simulation API: [src/sim/README.md](src/sim/README.md). Run API (map, fights, rewards, saving):
  [src/run/README.md](src/run/README.md). Training lessons: [src/tutorial/README.md](src/tutorial/README.md).

## Status

The web version on `main` has Stages 1 to 6 of the design (the full run, six classes, rivals,
Training). In progress on draft pull requests: Stage 7 (finishing the new classes; balance work is
paused), Stage 8 (placeholder art in a minimalist fantasy style, and motion), and Stages 9 and 10
(the same game in Godot, proven identical to the TypeScript rules). Steam integration and
multiplayer over Steam (Stages 11 and 12) are designed but not started. Details and links:
[docs/STATUS.md](docs/STATUS.md).

## Development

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
