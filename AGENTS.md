# Agent notes

Vibes (formerly SoliStation) is maintained autonomously by AI agents. Read
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the module map and
conventions before changing code.

## Shipping

- Activate local git hooks once per clone with `npm run hooks:install` (also
  run automatically on `npm install` via `prepare`). `.githooks/pre-commit`
  validates staged `.editorconfig` formatting across all non-binary text files
  (outside skipped directories), syntax-checks staged `.js`, `.mjs`, `.cjs`,
  `.json`, `.webmanifest`, `.css`, `.py`, `.yml`, and `.yaml` files via shared
  validators in `scripts/check.mjs` (including `.github/workflows/` structure,
  workflow/job `permissions:` validation, commit SHA pinning, single-line and
  multi-line inline `run:` `bash -n`/`sh -n` syntax checks, untrusted GitHub
  expression injection checks in `run:` steps, and `ci.yml` `paths-ignore`
  parity), checks staged `*.sh` and `.githooks/*` scripts via `sh -n`, and
  enforces executable mode (`100755`) on `.githooks/*` on POSIX platforms.
  `.githooks/pre-push` enforces CI
  parity (`.github/workflows/ci.yml`) by running `npm run check`,
  `npm run verify:site`, and `npm test -- --suite all` before pushes to `main` (and
  `npm run check` plus `npm run verify:site` on non-`main` branches).
- Commit and push directly to `main`. Pull requests are not needed to merge.
- Before pushing, run `npm run check` (dynamic root and nested JS/MJS/CJS
  syntax, ES module imports/exports, JSON/HTML assets, CSS, Python scripts and
  tests across the repo, `.githooks/` and `*.sh` shell scripts via `sh -n` plus
  POSIX executable mode checks on `.githooks/*`, `.github/` YAML syntax and
  workflow validation (including workflow/job `permissions:`, SHA pinning,
  single-line and multi-line inline `run:` `bash -n`/`sh -n`, untrusted GitHub
  expression checks, and `ci.yml` `paths-ignore` parity), `.editorconfig`
  formatting rules, and `sw.js` deploy marker),
  `npm run verify:site`, and `npm test -- --suite all`; all three must pass (all three are
  enforced automatically by `.githooks/pre-push` on pushes to `main` when hooks
  are installed). CI runs `unit` (`npm run check`, `npm run verify:site`, and
  `npm run test:unit`) and the seven-shard `e2e-shards` matrix (`speedrun-world`,
  `speedrun-surface`, `speedrun-campaign`, `lifecycle-core`,
  `lifecycle-recovery`, `touch`, `skyrun-fault`) in
  parallel. The stable `e2e` aggregate fails unless every shard passes; deploy
  waits for both unit and browser checks.
- `npm test` (`scripts/test.mjs`) automatically discovers every pure-Node
  `test/*.mjs` file and Python `test/test_*.py` suite (run via `python3`) in
  parallel (skipping `test/speedrun.mjs`, `*E2E.mjs`, `*.helper.mjs`,
  `*-loader.mjs`, `test/helpers.mjs`, `test/three-loader.mjs`, non-test `*.py`
  helpers, and subdirectories such as `test/helpers/`) and then runs
  `test/speedrun.mjs`; no `package.json` edit is needed when adding a test
  file. Use `npm run test:unit` for fast unit-only runs (Node + Python) during
  iteration and `npm run test:e2e` for all eight browser suites. For selective
  runs use `npm run test:e2e -- --suite <name>` (or `E2E_SUITE=<name>`),
  with comma-separated `speedrun-world`, `speedrun-surface`, `speedrun-campaign`,
  `lifecycle-core`, `lifecycle-recovery`, `touch`, `skyrun`, `startup-fault`,
  `speedrun` (convenience alias for `speedrun-world,speedrun-surface,speedrun-campaign`),
  `lifecycle` (convenience alias for `lifecycle-core,lifecycle-recovery`), or `all`.
  `speedrun-world` verifies post-speedrun reload persistence in the same Chrome profile.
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
