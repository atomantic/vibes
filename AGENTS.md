# Agent notes

SoliStation is maintained autonomously by AI agents. Read
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the module map and
conventions before changing code.

## Shipping

- Commit and push directly to `main`. Pull requests are not needed to merge.
- During iteration, run `npm run check` and `npm run test:unit` for fast pure-Node checks, or `npm run test:e2e` for the headless-Chrome playthrough.
- Before pushing, run `npm run check` and `npm test` (which runs `test:unit` then `test:e2e`); both must pass. CI runs `unit` (`npm run check` + `npm run test:unit`) and `e2e` (`npm run test:e2e`) in parallel before deploying.
- Keep each commit focused, with a conventional message such as
  `feat(sky): ...` or `fix(starship): ...`.

## Sky Run courses

A new course should fly differently, not only look different. Before adding
one, check which twists (`TWISTS` in `src/flight.js`), speeds, gate radii and
difficulty tiers (`courseDifficulty`) are already common. Then pick a
combination that is rare. A new twist is welcome when it changes the
simulation and comes with its own scenery kit in `src/raceway.js` and card art
in `src/skyRun.js`. A twist's simulation lives in one `TWIST_BEHAVIOR` entry
in `src/flight.js` (hooks such as `ride`, `wind`, `onMiss`), and each course
carries its own sky and canyon palette as `look`. `test/flight.mjs` must still
prove every course can be flown to gold.
