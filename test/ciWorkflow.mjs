import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workflowPath = new URL('../.github/workflows/ci.yml', import.meta.url);
const workflow = readFileSync(workflowPath, 'utf8');

function extractJobBlock(source, jobName, nextJobName) {
  const start = source.indexOf(`\n  ${jobName}:\n`);
  assert.notEqual(start, -1, `missing job ${jobName}`);
  const end = nextJobName ? source.indexOf(`\n  ${nextJobName}:\n`, start + 1) : source.length;
  assert.notEqual(end, -1, `missing next job ${nextJobName}`);
  return source.slice(start + 1, end);
}

function extractFreshnessScript(jobBlock, jobName) {
  const match = jobBlock.match(
    /- name: Check commit freshness\n(?:[ \t]+[^\n]+\n)*?[ \t]+run: \|\n((?:[ \t]{10}[^\n]*\n|\n)+)/
  );
  assert.ok(match, `${jobName} missing Check commit freshness run block`);
  return match[1].replace(/^ {10}/gm, '');
}

function extractIgnoredPatterns(source) {
  const match = source.match(/paths-ignore:\n((?: {6}- '[^']+'\n)+)/);
  assert.ok(match, 'missing on.push.paths-ignore list');
  return [...match[1].matchAll(/ {6}- '([^']+)'/g)].map((m) => m[1].replace(/\/\*\*$/, '/*'));
}

function extractCasePatterns(script, label) {
  const match = script.match(/case "\$changed_path" in\n\s+([^\n]+)\)/);
  assert.ok(match, `${label} missing case pattern`);
  return match[1].split('|');
}

// 1. Workflow structure and least-privilege gating
const checkJob = extractJobBlock(workflow, 'check-deploy-freshness', 'deploy');
const deployJob = extractJobBlock(workflow, 'deploy', null);

assert.match(workflow, /^permissions:\n  contents: read\n/m);
assert.match(checkJob, /^ {4}needs: \[unit, e2e-shards, e2e\]$/m);
assert.match(
  checkJob,
  /^ {4}if: github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| \(github\.event_name == 'workflow_dispatch' && inputs\.deploy == true\)\)$/m
);
assert.match(checkJob, /^ {4}outputs:\n {6}should_deploy: \$\{\{ steps\.freshness\.outputs\.should_deploy \}\}$/m);
assert.doesNotMatch(checkJob, /^ {4}permissions:/m, 'check-deploy-freshness must inherit read-only workflow permissions');
assert.doesNotMatch(checkJob, /^ {4}environment:/m, 'check-deploy-freshness must not bind github-pages environment');
assert.doesNotMatch(checkJob, /^ {4}concurrency:/m, 'check-deploy-freshness must not enter pages-deploy concurrency queue');

assert.match(deployJob, /^ {4}needs: \[unit, e2e-shards, e2e, check-deploy-freshness\]$/m);
assert.match(deployJob, /^ {4}if: needs\.check-deploy-freshness\.outputs\.should_deploy == 'true'$/m);
assert.match(deployJob, /^ {4}concurrency:\n {6}group: pages-deploy\n {6}cancel-in-progress: false\n {6}queue: max$/m);
assert.match(deployJob, /^ {4}environment:\n {6}name: github-pages$/m);
assert.match(deployJob, /name: pages-sha256sums-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
assert.match(deployJob, /name: github-pages-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
assert.match(deployJob, /uses: actions\/attest-build-provenance@/);
assert.match(deployJob, /uses: actions\/upload-pages-artifact@/);
assert.match(deployJob, /uses: actions\/deploy-pages@/);
assert.match(deployJob, /run: node scripts\/smoke-live\.mjs/);

// 2. Both freshness scripts are valid bash, mask basic_auth before git, and match paths-ignore
const checkScript = extractFreshnessScript(checkJob, 'check-deploy-freshness');
const deployScript = extractFreshnessScript(deployJob, 'deploy');
const expectedIgnored = extractIgnoredPatterns(workflow).sort();

for (const [label, script] of [
  ['check-deploy-freshness', checkScript],
  ['deploy', deployScript],
]) {
  execFileSync('bash', ['-n'], { input: script, stdio: ['pipe', 'pipe', 'pipe'] });
  const authIdx = script.indexOf('basic_auth="');
  const maskIdx = script.indexOf("printf '::add-mask::%s\\n' \"$basic_auth\"");
  const gitIdx = script.indexOf('git init --bare');
  assert.ok(authIdx !== -1, `${label} missing basic_auth computation`);
  assert.ok(maskIdx > authIdx, `${label} must mask basic_auth immediately after computing it`);
  assert.ok(gitIdx > maskIdx, `${label} must mask basic_auth before running git`);
  assert.deepEqual(extractCasePatterns(script, label).sort(), expectedIgnored, `${label} paths-ignore drift`);
}

// 3. Functional execution against a temporary git repository
const workDir = mkdtempSync(join(tmpdir(), 'solistation-ci-freshness-'));
try {
  const bareDir = join(workDir, 'repo.git');
  const cloneDir = join(workDir, 'work');
  const binDir = join(workDir, 'bin');
  mkdirSync(binDir, { recursive: true });

  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };

  execFileSync('git', ['init', '--bare', '-q', bareDir], { env: gitEnv });
  execFileSync('git', ['-C', bareDir, 'config', 'uploadpack.allowFilter', 'true'], { env: gitEnv });
  execFileSync('git', ['-C', bareDir, 'config', 'uploadpack.allowAnySHA1InWant', 'true'], { env: gitEnv });
  execFileSync('git', ['clone', '-q', bareDir, cloneDir], { env: gitEnv });

  const commitFile = (relPath, content, message) => {
    const abs = join(cloneDir, relPath);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content);
    execFileSync('git', ['-C', cloneDir, 'add', relPath], { env: gitEnv });
    execFileSync('git', ['-C', cloneDir, 'commit', '-q', '-m', message], { env: gitEnv });
    return execFileSync('git', ['-C', cloneDir, 'rev-parse', 'HEAD'], { env: gitEnv, encoding: 'utf8' }).trim();
  };

  const c1 = commitFile('src/app.js', 'export const v = 1;\n', 'initial code');
  execFileSync('git', ['-C', cloneDir, 'push', '-q', 'origin', 'HEAD:refs/heads/main'], { env: gitEnv });

  const c2Docs = commitFile('docs/notes.md', 'docs update\n', 'docs only');
  execFileSync('git', ['-C', cloneDir, 'push', '-q', 'origin', 'HEAD:refs/heads/main'], { env: gitEnv });

  const c3Code = commitFile('src/eva.js', 'export const eva = 2;\n', 'code change');
  execFileSync('git', ['-C', cloneDir, 'push', '-q', 'origin', 'HEAD:refs/heads/main'], { env: gitEnv });

  // Detached non-ancestor commit pushed to a separate ref
  execFileSync('git', ['-C', cloneDir, 'checkout', '-q', '--orphan', 'diverged'], { env: gitEnv });
  const cDiverged = commitFile('src/diverged.js', 'export const d = 1;\n', 'diverged');

  // Fake `gh` CLI that returns MOCK_HEAD_SHA
  const ghPath = join(binDir, 'gh');
  writeFileSync(ghPath, '#!/usr/bin/env bash\nprintf "%s\\n" "$MOCK_HEAD_SHA"\n');
  chmodSync(ghPath, 0o755);

  const runFreshness = (script, githubSha, mockHeadSha) => {
    const outFile = join(workDir, `out-${Math.random().toString(36).slice(2)}`);
    const sumFile = join(workDir, `sum-${Math.random().toString(36).slice(2)}`);
    writeFileSync(outFile, '');
    writeFileSync(sumFile, '');
    const token = 'ghs_test_secret_token_12345';
    const expectedMask = Buffer.from(`x-access-token:${token}`).toString('base64');
    const stdout = execFileSync('bash', ['-c', script], {
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH}`,
        GH_TOKEN: token,
        GITHUB_SHA: githubSha,
        GITHUB_REPOSITORY: 'repo',
        GITHUB_SERVER_URL: `file://${workDir}`,
        GITHUB_OUTPUT: outFile,
        GITHUB_STEP_SUMMARY: sumFile,
        MOCK_HEAD_SHA: mockHeadSha,
      },
      encoding: 'utf8',
    });
    const output = readFileSync(outFile, 'utf8').trim();
    const summary = readFileSync(sumFile, 'utf8').trim();
    return { stdout, output, summary, expectedMask };
  };

  for (const [label, script] of [
    ['check-deploy-freshness', checkScript],
    ['deploy', deployScript],
  ]) {
    // Exact match -> should_deploy=true
    const exact = runFreshness(script, c3Code, c3Code);
    assert.equal(exact.output, 'should_deploy=true', `${label}: exact SHA match`);

    // Newer docs-only commit -> should_deploy=true + basic_auth masked
    const docsOnly = runFreshness(script, c1, c2Docs);
    assert.equal(docsOnly.output, 'should_deploy=true', `${label}: docs-only advance`);
    assert.ok(docsOnly.stdout.includes(`::add-mask::${docsOnly.expectedMask}`), `${label}: must emit ::add-mask::`);

    // Newer deploy-relevant commit -> should_deploy=false + basic_auth masked
    const stale = runFreshness(script, c1, c3Code);
    assert.equal(stale.output, 'should_deploy=false', `${label}: deploy-relevant advance`);
    assert.ok(stale.stdout.includes(`::add-mask::${stale.expectedMask}`), `${label}: must emit ::add-mask::`);
    assert.match(stale.summary, /src\/eva\.js/);

    // Non-ancestor commit -> should_deploy=false
    const nonAncestor = runFreshness(script, cDiverged, c3Code);
    assert.equal(nonAncestor.output, 'should_deploy=false', `${label}: non-ancestor commit`);
    assert.match(nonAncestor.summary, /not an ancestor/);
  }

  console.log('PASS: CI workflow deploy freshness gate (all checks passed)');
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
