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
