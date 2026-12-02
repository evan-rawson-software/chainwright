# chainwright
Roguelite deckbuilder autobattler with asynchronous multiplayer

Design: [docs/DESIGN.md](docs/DESIGN.md). Simulation API: [src/sim/README.md](src/sim/README.md).
Run API (map, fights, rewards, saving): [src/run/README.md](src/run/README.md).

```
npm install
npm run dev        # local dev server
npm test           # unit tests (Vitest)
npm run typecheck  # app + pure simulation and run (src/sim and src/run have no DOM types)
npm run build      # static site in dist/ (served at /chainwright/)
npm run balance    # draft/fight simulation report used to tune enemies
```

Content (cards, characters, enemies, tunable rules) is plain JSON in `content/`.
