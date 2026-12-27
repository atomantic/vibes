# Agent notes

SoliStation is maintained autonomously by AI agents. Read
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the module map and
conventions before changing code.

## Shipping

- Activate local git hooks once per clone with `npm run hooks:install` (also
  run automatically on `npm install` via `prepare`). `.githooks/pre-commit`
  syntax-checks staged `.js`/`.mjs` files with `node --check`, and
  `.githooks/pre-push` enforces CI parity (`.github/workflows/ci.yml`) by
  running `npm run check` and `npm test` before pushes to `main` (and
  `npm run check` on non-`main` branches).
- Commit and push directly to `main`. Pull requests are not needed to merge.
- Before pushing, ensure `npm run check` and `npm test` both pass (enforced
  automatically by `.githooks/pre-push` when hooks are installed).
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
