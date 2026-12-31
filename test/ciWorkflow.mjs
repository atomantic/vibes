import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const workflowPath = fileURLToPath(new URL('../.github/workflows/ci.yml', import.meta.url));
const freshnessScriptPath = fileURLToPath(new URL('../scripts/check-deploy-freshness.sh', import.meta.url));
const workflow = readFileSync(workflowPath, 'utf8');
const freshnessScript = readFileSync(freshnessScriptPath, 'utf8');

function extractJobBlock(source, jobName, nextJobName) {
  const start = source.indexOf(`\n  ${jobName}:\n`);
  assert.notEqual(start, -1, `missing job ${jobName}`);
  const end = nextJobName ? source.indexOf(`\n  ${nextJobName}:\n`, start + 1) : source.length;
  assert.notEqual(end, -1, `missing next job ${nextJobName}`);
  return source.slice(start + 1, end);
}

function assertSharedFreshnessGate(jobBlock, jobName, { sparse }) {
  const sparseCheckoutPattern =
    /- uses: actions\/checkout@[0-9a-f]{40}[^\n]*\n {8}with:\n {10}persist-credentials: false\n {10}fetch-depth: 1\n {10}sparse-checkout: \|\n {12}scripts\/check-deploy-freshness\.sh\n {12}\.github\/workflows\/ci\.yml\n {10}sparse-checkout-cone-mode: false\n/;
  const fullCheckoutPattern =
    /- uses: actions\/checkout@[0-9a-f]{40}[^\n]*\n {8}with:\n {10}persist-credentials: false\n {10}fetch-depth: 1\n(?= {6}- name: Check commit freshness)/;
  const freshnessStepPattern =
    /- name: Check commit freshness\n {8}id: freshness\n {8}shell: bash\n {8}env:\n {10}GH_TOKEN: \$\{\{ github\.token \}\}\n {8}run: bash scripts\/check-deploy-freshness\.sh\n/;

  const checkoutMatch = jobBlock.match(sparse ? sparseCheckoutPattern : fullCheckoutPattern);
  const freshnessMatch = jobBlock.match(freshnessStepPattern);
  assert.ok(checkoutMatch, `${jobName} missing ${sparse ? 'sparse' : 'full'} checkout for freshness gate`);
  assert.ok(freshnessMatch, `${jobName} missing Check commit freshness step invoking scripts/check-deploy-freshness.sh`);
  assert.ok(
    checkoutMatch.index < freshnessMatch.index,
    `${jobName} checkout must run before Check commit freshness`,
  );
}

// 1. Workflow structure, sparse checkout, and least-privilege gating
const checkJob = extractJobBlock(workflow, 'check-deploy-freshness', 'deploy');
const deployJob = extractJobBlock(workflow, 'deploy', null);

assert.match(workflow, /^permissions:\n  contents: read\n/m);
assert.match(checkJob, /^ {4}needs: \[unit, e2e-shards, e2e\]$/m);
assert.match(
  checkJob,
  /^ {4}if: github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| \(github\.event_name == 'workflow_dispatch' && inputs\.deploy == true\)\)$/m,
);
assert.match(checkJob, /^ {4}outputs:\n {6}should_deploy: \$\{\{ steps\.freshness\.outputs\.should_deploy \}\}$/m);
assert.doesNotMatch(checkJob, /^ {4}permissions:/m, 'check-deploy-freshness must inherit read-only workflow permissions');
assert.doesNotMatch(checkJob, /^ {4}environment:/m, 'check-deploy-freshness must not bind github-pages environment');
assert.doesNotMatch(checkJob, /^ {4}concurrency:/m, 'check-deploy-freshness must not enter pages-deploy concurrency queue');
assertSharedFreshnessGate(checkJob, 'check-deploy-freshness', { sparse: true });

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
assertSharedFreshnessGate(deployJob, 'deploy', { sparse: false });
assert.equal(deployJob.match(/uses: actions\/checkout@/g)?.length, 1, 'recheck and build must share one checkout');
assert.doesNotMatch(deployJob, /^\s*sparse-checkout/m, 'deploy must start with a complete working tree');
assert.match(
  deployJob,
  /- name: Build and verify site bundle\n {8}if: steps\.freshness\.outputs\.should_deploy == 'true'\n {8}run: npm run verify:site\n/,
  'build must remain conditional on the second freshness check',
);

// 2. Shared freshness script is executable, valid bash, and masks basic_auth before git
if (process.platform !== 'win32') {
  assert.notEqual(
    statSync(freshnessScriptPath).mode & 0o111,
    0,
    'scripts/check-deploy-freshness.sh must be executable',
  );
}
execFileSync('bash', ['-n', freshnessScriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
const authIdx = freshnessScript.indexOf('basic_auth="');
const maskIdx = freshnessScript.indexOf("printf '::add-mask::%s\\n' \"$basic_auth\"");
const gitIdx = freshnessScript.indexOf('git init --bare');
assert.ok(authIdx !== -1, 'scripts/check-deploy-freshness.sh missing basic_auth computation');
assert.ok(maskIdx > authIdx, 'scripts/check-deploy-freshness.sh must mask basic_auth immediately after computing it');
assert.ok(gitIdx > maskIdx, 'scripts/check-deploy-freshness.sh must mask basic_auth before running git');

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

  const c2Docs = commitFile('docs/sub/notes.md', 'docs update\n', 'nested docs only');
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

  const runFreshness = (githubSha, mockHeadSha, extraEnv = {}) => {
    const outFile = join(workDir, `out-${Math.random().toString(36).slice(2)}`);
    const sumFile = join(workDir, `sum-${Math.random().toString(36).slice(2)}`);
    writeFileSync(outFile, '');
    writeFileSync(sumFile, '');
    const token = 'ghs_test_secret_token_12345';
    const expectedMask = Buffer.from(`x-access-token:${token}`).toString('base64');
    const res = spawnSync('bash', [freshnessScriptPath], {
      cwd: repoRoot,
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
        ...extraEnv,
      },
      encoding: 'utf8',
    });
    const output = readFileSync(outFile, 'utf8').trim();
    const summary = readFileSync(sumFile, 'utf8').trim();
    return { status: res.status, stdout: res.stdout, stderr: res.stderr, output, summary, expectedMask };
  };

  // Exact match -> should_deploy=true
  const exact = runFreshness(c3Code, c3Code);
  assert.equal(exact.status, 0, exact.stderr || exact.stdout);
  assert.equal(exact.output, 'should_deploy=true', 'exact SHA match');

  // Newer docs-only commit (including nested docs/**) -> should_deploy=true + basic_auth masked
  const docsOnly = runFreshness(c1, c2Docs);
  assert.equal(docsOnly.status, 0, docsOnly.stderr || docsOnly.stdout);
  assert.equal(docsOnly.output, 'should_deploy=true', 'docs-only advance');
  assert.ok(docsOnly.stdout.includes(`::add-mask::${docsOnly.expectedMask}`), 'must emit ::add-mask::');

  // Newer deploy-relevant commit -> should_deploy=false + basic_auth masked
  const stale = runFreshness(c1, c3Code);
  assert.equal(stale.status, 0, stale.stderr || stale.stdout);
  assert.equal(stale.output, 'should_deploy=false', 'deploy-relevant advance');
  assert.ok(stale.stdout.includes(`::add-mask::${stale.expectedMask}`), 'must emit ::add-mask::');
  assert.match(stale.summary, /src\/eva\.js/);

  // Non-ancestor commit -> should_deploy=false
  const nonAncestor = runFreshness(cDiverged, c3Code);
  assert.equal(nonAncestor.status, 0, nonAncestor.stderr || nonAncestor.stdout);
  assert.equal(nonAncestor.output, 'should_deploy=false', 'non-ancestor commit');
  assert.match(nonAncestor.summary, /not an ancestor/);

  // Unparseable or missing on.push.paths-ignore -> fail closed with clear error
  const badWorkflowPath = join(workDir, 'bad-ci.yml');
  writeFileSync(badWorkflowPath, 'name: CI\non:\n  push:\n    branches: [main]\njobs: {}\n');
  const badParse = runFreshness(c1, c2Docs, { WORKFLOW_FILE: badWorkflowPath });
  assert.notEqual(badParse.status, 0, 'unparseable paths-ignore must exit non-zero');
  assert.match(badParse.stdout, /::error::Failed to parse on\.push\.paths-ignore/);
  assert.equal(badParse.output, '', 'failed parse must not emit should_deploy');

  // Nested single-star glob (`docs/*.md` with `docs/sub/notes.md`) -> fail closed (never treat `*` as crossing `/`)
  const singleStarWorkflowPath = join(workDir, 'single-star-ci.yml');
  writeFileSync(
    singleStarWorkflowPath,
    "name: CI\non:\n  push:\n    branches: [main]\n    paths-ignore:\n      - 'docs/*.md'\njobs: {}\n",
  );
  const singleStar = runFreshness(c1, c2Docs, { WORKFLOW_FILE: singleStarWorkflowPath });
  assert.notEqual(singleStar.status, 0, 'single-star glob docs/*.md must fail closed');
  assert.match(singleStar.stdout, /::error::Unsupported on\.push\.paths-ignore pattern 'docs\/\*\.md'/);
  assert.equal(singleStar.output, '', 'unsupported single-star glob must not emit should_deploy');

  // Flow sequence (`paths-ignore: ['docs/*.md']`) -> fail closed
  const flowSeqWorkflowPath = join(workDir, 'flow-seq-ci.yml');
  writeFileSync(
    flowSeqWorkflowPath,
    "name: CI\non:\n  push:\n    branches: [main]\n    paths-ignore: ['docs/*.md']\njobs: {}\n",
  );
  const flowSeq = runFreshness(c1, c2Docs, { WORKFLOW_FILE: flowSeqWorkflowPath });
  assert.notEqual(flowSeq.status, 0, 'inline flow-sequence paths-ignore must fail closed');
  assert.match(flowSeq.stdout, /::error::Unsupported inline on\.push\.paths-ignore syntax/);
  assert.equal(flowSeq.output, '', 'inline flow-sequence paths-ignore must not emit should_deploy');

  // Partial list containing a valid literal followed by an unsupported glob or YAML entry -> fail closed
  const partialGlobWorkflowPath = join(workDir, 'partial-glob-ci.yml');
  writeFileSync(
    partialGlobWorkflowPath,
    "name: CI\non:\n  push:\n    branches: [main]\n    paths-ignore:\n      - 'README.md'\n      - 'docs/*.md'\njobs: {}\n",
  );
  const partialGlob = runFreshness(c1, c2Docs, { WORKFLOW_FILE: partialGlobWorkflowPath });
  assert.notEqual(partialGlob.status, 0, 'partial list with unsupported glob must fail closed');
  assert.match(partialGlob.stdout, /::error::Unsupported on\.push\.paths-ignore pattern 'docs\/\*\.md'/);
  assert.equal(partialGlob.output, '', 'partial list with unsupported glob must not emit should_deploy');

  const partialYamlWorkflowPath = join(workDir, 'partial-yaml-ci.yml');
  writeFileSync(
    partialYamlWorkflowPath,
    "name: CI\non:\n  push:\n    branches: [main]\n    paths-ignore:\n      - 'README.md'\n      - |\n        docs/**\njobs: {}\n",
  );
  const partialYaml = runFreshness(c1, c2Docs, { WORKFLOW_FILE: partialYamlWorkflowPath });
  assert.notEqual(partialYaml.status, 0, 'partial list with unsupported YAML block scalar must fail closed');
  assert.match(partialYaml.stdout, /::error::Unsupported YAML scalar in on\.push\.paths-ignore/);
  assert.equal(partialYaml.output, '', 'partial list with unsupported YAML entry must not emit should_deploy');

  // Other unsupported GitHub glob metacharacters (negation, ?, [], middle **) -> fail closed
  for (const unsupportedPat of ['!docs/keep.md', 'docs/?.md', 'docs/[ab].md', 'docs/**/notes.md']) {
    const p = join(workDir, `unsupported-${Math.random().toString(36).slice(2)}.yml`);
    writeFileSync(
      p,
      `name: CI\non:\n  push:\n    branches: [main]\n    paths-ignore:\n      - '${unsupportedPat}'\njobs: {}\n`,
    );
    const res = runFreshness(c1, c2Docs, { WORKFLOW_FILE: p });
    assert.notEqual(res.status, 0, `unsupported pattern ${unsupportedPat} must fail closed`);
    assert.match(res.stdout, /::error::Unsupported on\.push\.paths-ignore pattern/);
    assert.equal(res.output, '', `unsupported pattern ${unsupportedPat} must not emit should_deploy`);
  }

  const missingWorkflow = runFreshness(c1, c2Docs, { WORKFLOW_FILE: join(workDir, 'missing.yml') });
  assert.notEqual(missingWorkflow.status, 0, 'missing workflow file must exit non-zero');
  assert.match(missingWorkflow.stdout, /::error::Workflow file not found/);
  assert.equal(missingWorkflow.output, '', 'missing workflow file must not emit should_deploy');

  console.log('PASS: CI workflow deploy freshness gate (all checks passed)');
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
