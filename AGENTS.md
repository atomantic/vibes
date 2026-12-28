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
- Before pushing, run `npm run check` (syntax, ES module imports, JSON/HTML
  assets, CSS, Python scripts, and `sw.js` deploy marker), `npm test`, and
  `npm run verify:site`; all three must pass (the first two are enforced
  automatically by `.githooks/pre-push` on pushes to `main` when hooks are
  installed). CI runs `unit` (`npm run check`, `npm run verify:site`, and
  `npm run test:unit`) in parallel with a `fail-fast: false` `e2e` matrix
  across four shards (`speedrun`, `lifecycle`, `touch`, and `skyrun-fault`
  running `skyrun,startup-fault`) before `deploy` runs (`needs: [unit, e2e]`).
- `npm test` (`scripts/test.mjs`) automatically discovers every pure-Node
  `test/*.mjs` file in parallel (skipping `test/speedrun.mjs`, `*E2E.mjs`,
  `*.helper.mjs`, `*-loader.mjs`, `test/helpers.mjs`, `test/three-loader.mjs`,
  and subdirectories such as `test/helpers/`) and then runs `test/speedrun.mjs`
  across all five browser suites by default; no `package.json` edit is needed
  when adding a test file. Use `npm run test:unit` for fast unit-only runs
  during iteration, `npm run test:e2e` to run all five browser suites locally,
  or `npm run test:e2e -- --suite <name>` (or `E2E_SUITE=<name>`) to run one
  or more comma-separated suites (`speedrun`, `lifecycle`, `touch`, `skyrun`,
  `startup-fault`, or `all`).
- To capture a failure screenshot (`failure.png`) and structured JSON report (`diagnostics.json`) on E2E failures or timeouts locally (matching CI), set `SPEEDRUN_DIAGNOSTICS_DIR=<dir>` when running `npm test`.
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
