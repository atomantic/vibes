#!/usr/bin/env node
// Configures git core.hooksPath to .githooks with zero external dependencies.
// Exits cleanly (code 0) in CI or outside a git working tree.
// Preserves an existing different core.hooksPath unless --force / -f is passed.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

function isTruthy(val) {
  return Boolean(val) && val !== '0' && val.toLowerCase() !== 'false';
}

const args = new Set(process.argv.slice(2));
const force = args.has('--force') || args.has('-f');

if (isTruthy(process.env.CI) || isTruthy(process.env.GITHUB_ACTIONS)) {
  console.log('Skipping git hooks install in CI.');
  process.exit(0);
}

const top = spawnSync('git', ['rev-parse', '--show-toplevel'], {
  cwd: process.cwd(),
  encoding: 'utf8',
});

if (top.error || top.status !== 0) {
  console.log('Not inside a git repository; skipping git hooks install.');
  process.exit(0);
}

const repoRoot = top.stdout.trim();
const hooksDir = join(repoRoot, '.githooks');
if (!existsSync(hooksDir)) {
  console.log('No .githooks directory found; skipping git hooks install.');
  process.exit(0);
}

const existing = spawnSync('git', ['config', '--get', 'core.hooksPath'], {
  cwd: repoRoot,
  encoding: 'utf8',
});
const existingPath = existing.status === 0 ? existing.stdout.trim() : '';
const alreadyConfigured =
  Boolean(existingPath) && resolve(repoRoot, existingPath) === resolve(hooksDir);

if (existingPath && !alreadyConfigured && !force) {
  console.warn(
    `Existing git core.hooksPath (${existingPath}) detected; leaving it unchanged.\n` +
      'Run `npm run hooks:install -- --force` to replace it with .githooks.'
  );
  process.exit(0);
}

if (process.platform !== 'win32') {
  for (const name of readdirSync(hooksDir)) {
    if (name.startsWith('.')) continue;
    const hookPath = join(hooksDir, name);
    const st = statSync(hookPath);
    if (st.isFile()) {
      chmodSync(hookPath, (st.mode | 0o755) & 0o777);
    }
  }
}

if (alreadyConfigured) {
  console.log(`Git hooks already configured (core.hooksPath = ${existingPath}).`);
  process.exit(0);
}

const cfg = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], {
  cwd: repoRoot,
  stdio: 'inherit',
});

if (cfg.error) {
  console.error(`Failed to configure git hooks: ${cfg.error.message}`);
  process.exit(1);
}
if (cfg.status !== 0) {
  process.exit(cfg.status ?? 1);
}

console.log(
  existingPath
    ? `Replaced git core.hooksPath (${existingPath}) with .githooks.`
    : 'Installed git hooks (core.hooksPath = .githooks).'
);
