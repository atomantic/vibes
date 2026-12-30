// Pure-Node checks for site packaging, pre-upload verification, and live smoke test.
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSite, REPO_ROOT } from '../scripts/build-site.mjs';
import { verifySite } from '../scripts/verify-site.mjs';
import { smokeLive } from '../scripts/smoke-live.mjs';

let failed = 0;
const ok = (cond, msg) => {
  if (!cond) {
    failed++;
    console.error('FAIL', msg);
  }
};

async function expectReject(fn, pattern, msg) {
  let err = null;
  try {
    await fn();
  } catch (e) {
    err = e;
  }
  ok(Boolean(err) && pattern.test(err.message), `${msg} (got: ${err ? err.message : 'resolved'})`);
}

const tmp = mkdtempSync(join(tmpdir(), 'solistation-bundle-test-'));
const testSha = 'a1b2c3d4e5f67890abcdef1234567890abcdef12';
const shortSha = testSha.slice(0, 12);

try {
  // 1. Clean build and verification succeed.
  const siteDir = join(tmp, '_site');
  const built = buildSite({ outDir: siteDir, sha: testSha });
  ok(built.cacheName === `vibes-${shortSha}`, `buildSite stamps cache (${built.cacheName})`);
  ok(
    built.modulePreloads.includes('./vendor/three/three.module.min.js') &&
      readFileSync(join(siteDir, 'index.html'), 'utf8').includes(
        'rel="modulepreload" href="./vendor/three/three.module.min.js"'
      ),
    'buildSite injects modulepreload hints into _site/index.html'
  );
  for (const expected of [
    './src/skyRun.js',
    './src/flight.js',
    './src/raceway.js',
    './src/sky.js',
    './src/kite.js',
    './src/flightScore.js',
    './src/canvasFilter.js',
  ]) {
    ok(built.modulePreloads.includes(expected), `buildSite preloads Sky Run module ${expected}`);
  }
  ok(
    !built.modulePreloads.includes('./src/outside.js') && !built.modulePreloads.includes('./src/expeditionModules.js'),
    'buildSite excludes expedition-only modules from title-first modulepreloads'
  );
  const verified = await verifySite({ siteDir, expectedSha: testSha });
  ok(verified.checkedAssets >= 5, `verifySite checked referenced assets (${verified.checkedAssets})`);

  // 2. Missing asset referenced in index.html fails verification.
  const missingHtmlDir = join(tmp, 'missing-html-asset');
  buildSite({ outDir: missingHtmlDir, sha: testSha });
  rmSync(join(missingHtmlDir, 'styles.css'));
  await expectReject(
    () => verifySite({ siteDir: missingHtmlDir, expectedSha: testSha }),
    /styles\.css/,
    'verifySite fails when index.html asset styles.css is omitted'
  );

  // 3. Missing asset referenced in manifest.webmanifest fails verification.
  const missingManifestDir = join(tmp, 'missing-manifest-asset');
  buildSite({ outDir: missingManifestDir, sha: testSha });
  rmSync(join(missingManifestDir, 'icon.svg'));
  await expectReject(
    () => verifySite({ siteDir: missingManifestDir, expectedSha: testSha }),
    /icon\.svg/,
    'verifySite fails when manifest.webmanifest asset icon.svg is omitted'
  );

  // 4. Root-absolute URL in index.html fails verification.
  const absHtmlDir = join(tmp, 'abs-html-url');
  buildSite({ outDir: absHtmlDir, sha: testSha });
  const htmlPath = join(absHtmlDir, 'index.html');
  writeFileSync(htmlPath, readFileSync(htmlPath, 'utf8').replace('./styles.css', '/styles.css'), 'utf8');
  await expectReject(
    () => verifySite({ siteDir: absHtmlDir, expectedSha: testSha }),
    /Root-absolute URL.*\/styles\.css/,
    'verifySite fails on root-absolute URL in index.html'
  );

  // 5. Root-absolute URL in manifest.webmanifest fails verification.
  const absManifestDir = join(tmp, 'abs-manifest-url');
  buildSite({ outDir: absManifestDir, sha: testSha });
  const manifestPath = join(absManifestDir, 'manifest.webmanifest');
  writeFileSync(manifestPath, readFileSync(manifestPath, 'utf8').replace('./icon.svg', '/icon.svg'), 'utf8');
  await expectReject(
    () => verifySite({ siteDir: absManifestDir, expectedSha: testSha }),
    /Root-absolute URL.*\/icon\.svg/,
    'verifySite fails on root-absolute URL in manifest.webmanifest'
  );

  // 6. Live smoke test: immediate success, retry after transient stale CDN response, and failure modes.
  let mode = 'ok';
  let swHits = 0;
  const validRootHtml =
    '<!doctype html><title>Vibes</title>' +
    '<script type="importmap">{"imports":{"three":"./vendor/three/three.module.min.js"}}</script>' +
    '<script type="module" src="./src/main.js"></script>';
  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    if (mode === 'slow-assets') {
      const timer = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(validRootHtml);
        }
      }, 150);
      req.on('close', () => clearTimeout(timer));
      return;
    }
    if (url === '/vibes/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (mode === 'missing-html-main') {
        return res.end(
          '<!doctype html><title>Vibes</title><script type="importmap">{"imports":{"three":"./vendor/three/three.module.min.js"}}</script>'
        );
      }
      if (mode === 'missing-html-three') {
        return res.end('<!doctype html><title>Vibes</title><script type="module" src="./src/main.js"></script>');
      }
      return res.end(validRootHtml);
    }
    if (url === '/vibes/manifest.webmanifest') {
      res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' });
      return res.end('{"name":"Vibes"}');
    }
    if (url === '/vibes/styles.css') {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
      return res.end('body{}');
    }
    if (url === '/vibes/sw.js') {
      swHits++;
      if (mode === 'transient' && swHits < 3) {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        return res.end("const CACHE = 'vibes-000000000000';");
      }
      if (mode === 'stale') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        return res.end("const CACHE = 'vibes-000000000000';");
      }
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return res.end(`const CACHE = 'vibes-${shortSha}';`);
    }
    if (url === '/vibes/src/main.js') {
      if (mode === 'missing-main-js') {
        res.writeHead(404);
        return res.end('Not found');
      }
      if (mode === 'wrong-main-js-type') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('<!doctype html><title>Fallback</title>');
      }
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return res.end('export const ok = true;\n');
    }
    if (url === '/vibes/vendor/three/three.module.min.js') {
      if (mode === 'empty-three-js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        return res.end('   ');
      }
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return res.end('export {};\n');
    }
    if (url === '/vibes/icon.svg') {
      if (mode === 'missing-icon') {
        res.writeHead(404);
        return res.end('Not found');
      }
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      return res.end('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}/vibes`;
  const silent = () => {};

  try {
    const res1 = await smokeLive({
      url: baseUrl,
      sha: testSha,
      maxAttempts: 3,
      initialDelayMs: 10,
      maxDelayMs: 20,
      requestTimeoutMs: 1000,
      totalTimeoutMs: 5000,
      log: silent,
    });
    ok(res1.attempts === 1, `smokeLive succeeds on first attempt (${res1.attempts})`);

    mode = 'transient';
    swHits = 0;
    const res2 = await smokeLive({
      url: baseUrl,
      sha: testSha,
      maxAttempts: 4,
      initialDelayMs: 10,
      maxDelayMs: 20,
      requestTimeoutMs: 1000,
      totalTimeoutMs: 5000,
      log: silent,
    });
    ok(res2.attempts === 3, `smokeLive retries until CDN propagates (${res2.attempts})`);

    mode = 'stale';
    swHits = 0;
    await expectReject(
      () => smokeLive({
        url: baseUrl,
        sha: testSha,
        maxAttempts: 3,
        initialDelayMs: 10,
        maxDelayMs: 20,
        requestTimeoutMs: 1000,
        totalTimeoutMs: 5000,
        log: silent,
      }),
      /expected cache "vibes-a1b2c3d4e5f6"/,
      'smokeLive fails after bounded retries when live sw.js stays stale'
    );

    const failureCases = [
      {
        caseMode: 'missing-main-js',
        pattern: /src\/main\.js.*expected HTTP 200, got 404/,
        label: 'smokeLive fails when src/main.js is missing',
      },
      {
        caseMode: 'empty-three-js',
        pattern: /vendor\/three\/three\.module\.min\.js.*empty response body/,
        label: 'smokeLive fails when vendor/three/three.module.min.js is empty',
      },
      {
        caseMode: 'wrong-main-js-type',
        pattern: /src\/main\.js.*unexpected Content-Type "text\/html/,
        label: 'smokeLive fails when src/main.js has wrong Content-Type',
      },
      {
        caseMode: 'missing-icon',
        pattern: /icon\.svg.*expected HTTP 200, got 404/,
        label: 'smokeLive fails when icon.svg is missing',
      },
      {
        caseMode: 'missing-html-main',
        pattern: /root page.*missing expected content "\.\/src\/main\.js"/,
        label: 'smokeLive fails when root HTML omits ./src/main.js',
      },
      {
        caseMode: 'missing-html-three',
        pattern: /root page.*missing expected content "\.\/vendor\/three\/three\.module\.min\.js"/,
        label: 'smokeLive fails when root HTML omits ./vendor/three/three.module.min.js',
      },
    ];
    for (const { caseMode, pattern, label } of failureCases) {
      mode = caseMode;
      await expectReject(
        () => smokeLive({
          url: baseUrl,
          sha: testSha,
          maxAttempts: 1,
          initialDelayMs: 10,
          maxDelayMs: 20,
          requestTimeoutMs: 1000,
          totalTimeoutMs: 5000,
          log: silent,
        }),
        pattern,
        label
      );
    }

    mode = 'slow-assets';
    const slowStart = Date.now();
    await expectReject(
      () => smokeLive({
        url: baseUrl,
        sha: testSha,
        maxAttempts: 2,
        initialDelayMs: 10,
        maxDelayMs: 20,
        requestTimeoutMs: 500,
        totalTimeoutMs: 220,
        log: silent,
      }),
      /total timeout exceeded/,
      'smokeLive enforces totalTimeoutMs across sequential per-asset checks'
    );
    const slowElapsed = Date.now() - slowStart;
    ok(slowElapsed < 750, `smokeLive stops promptly at totalTimeoutMs (${slowElapsed}ms)`);
  } finally {
    await new Promise((r) => server.close(r));
  }

  // 7. Disposable fixture data-safety tests for buildSite.
  const fixtureWorkspace = join(tmp, 'safety-workspace');
  const fixtureRoot = join(fixtureWorkspace, 'repo');
  const fixtureSibling = join(fixtureWorkspace, 'sibling-project');
  const allowedTmp = join(fixtureWorkspace, 'allowed-tmp');
  mkdirSync(join(fixtureRoot, 'src'), { recursive: true });
  mkdirSync(join(fixtureRoot, 'vendor', 'three'), { recursive: true });
  mkdirSync(join(fixtureRoot, 'docs'), { recursive: true });
  mkdirSync(join(fixtureRoot, '.git'), { recursive: true });
  mkdirSync(fixtureSibling, { recursive: true });
  mkdirSync(allowedTmp, { recursive: true });

  writeFileSync(join(fixtureRoot, 'index.html'), '<!doctype html><head><title>Fixture</title></head>', 'utf8');
  writeFileSync(join(fixtureRoot, 'styles.css'), 'body{}', 'utf8');
  writeFileSync(join(fixtureRoot, 'sw.js'), "const CACHE = 'vibes-dev';\n", 'utf8');
  writeFileSync(join(fixtureRoot, 'manifest.webmanifest'), '{"name":"Fixture"}', 'utf8');
  writeFileSync(join(fixtureRoot, 'icon.svg'), '<svg></svg>', 'utf8');
  writeFileSync(join(fixtureRoot, 'LICENSE'), 'MIT', 'utf8');
  writeFileSync(join(fixtureRoot, 'src', 'main.js'), 'export const ok = true;\n', 'utf8');
  writeFileSync(join(fixtureRoot, 'vendor', 'three', 'three.module.min.js'), 'export {};\n', 'utf8');
  writeFileSync(join(fixtureRoot, 'docs', 'notes.txt'), 'do not delete', 'utf8');
  writeFileSync(join(fixtureRoot, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
  writeFileSync(join(fixtureSibling, 'important.txt'), 'sibling project file', 'utf8');
  symlinkSync(join(fixtureRoot, 'docs'), join(fixtureRoot, 'out-link'));

  // 7a. Reject rootDir itself (--out .) and ancestor (--out ..).
  await expectReject(
    () => buildSite({ rootDir: fixtureRoot, outDir: fixtureRoot, sha: testSha }),
    /cannot be the repository root or an ancestor/,
    'buildSite rejects outDir equal to rootDir'
  );
  ok(existsSync(join(fixtureRoot, 'src', 'main.js')), 'fixture src/main.js survives rejected rootDir build');

  await expectReject(
    () => buildSite({ rootDir: fixtureRoot, outDir: fixtureWorkspace, sha: testSha }),
    /cannot be the repository root or an ancestor/,
    'buildSite rejects outDir ancestor of rootDir'
  );
  ok(existsSync(join(fixtureSibling, 'important.txt')), 'sibling project survives rejected ancestor build');

  // 7b. Reject output root outside rootDir and tmpDir, and allow output inside tmpDir.
  const outsideSibling = join(fixtureWorkspace, 'outside-sibling');
  await expectReject(
    () => buildSite({ rootDir: fixtureRoot, outDir: outsideSibling, sha: testSha, tmpDir: allowedTmp }),
    /must be strictly inside/,
    'buildSite rejects outDir outside allowed roots'
  );
  ok(!existsSync(outsideSibling), 'rejected outside sibling directory is not created');

  const allowedTmpOut = join(allowedTmp, 'site-out');
  const tmpBuild = buildSite({ rootDir: fixtureRoot, outDir: allowedTmpOut, sha: testSha, tmpDir: allowedTmp });
  ok(
    tmpBuild.cacheName === `vibes-${shortSha}` && existsSync(join(allowedTmpOut, 'index.html')),
    'buildSite accepts outDir strictly inside custom tmpDir'
  );

  // 7c. Reject source entry overlaps (--out src, --out src/nested) and .git overlap.
  await expectReject(
    () => buildSite({ rootDir: fixtureRoot, outDir: join(fixtureRoot, 'src'), sha: testSha }),
    /overlaps protected source path "src"/,
    'buildSite rejects outDir overlapping src'
  );
  await expectReject(
    () => buildSite({ rootDir: fixtureRoot, outDir: join(fixtureRoot, 'src', 'nested'), sha: testSha }),
    /overlaps protected source path "src"/,
    'buildSite rejects outDir nested inside src'
  );
  await expectReject(
    () => buildSite({ rootDir: fixtureRoot, outDir: join(fixtureRoot, '.git'), sha: testSha }),
    /overlaps protected source path "\.git"/,
    'buildSite rejects outDir overlapping .git'
  );
  ok(existsSync(join(fixtureRoot, 'src', 'main.js')), 'fixture src/main.js intact after overlap rejections');
  ok(existsSync(join(fixtureRoot, '.git', 'HEAD')), 'fixture .git/HEAD intact after overlap rejection');

  // 7d. Reject unrelated non-empty directories, symlinks, and regular files.
  await expectReject(
    () => buildSite({ rootDir: fixtureRoot, outDir: join(fixtureRoot, 'docs'), sha: testSha }),
    /unrelated non-empty directory/,
    'buildSite rejects unrelated non-empty directory inside rootDir'
  );
  await expectReject(
    () => buildSite({ rootDir: fixtureRoot, outDir: fixtureSibling, sha: testSha }),
    /unrelated non-empty directory/,
    'buildSite rejects unrelated non-empty sibling directory'
  );
  await expectReject(
    () => buildSite({ rootDir: fixtureRoot, outDir: join(fixtureRoot, 'out-link'), sha: testSha }),
    /symlinks are not allowed/,
    'buildSite rejects symlink output path'
  );
  await expectReject(
    () => buildSite({ rootDir: fixtureRoot, outDir: join(fixtureRoot, 'LICENSE'), sha: testSha }),
    /not a directory/,
    'buildSite rejects existing regular file as outDir'
  );
  ok(existsSync(join(fixtureRoot, 'docs', 'notes.txt')), 'docs/notes.txt survives unrelated dir & symlink rejections');
  ok(existsSync(join(fixtureSibling, 'important.txt')), 'sibling file survives unrelated dir rejection');

  // 7e. CLI --out ., --out src, --out .. fail non-zero without erasing fixture files.
  const buildScript = join(REPO_ROOT, 'scripts', 'build-site.mjs');
  for (const unsafeArg of ['.', 'src', '..']) {
    const cli = spawnSync(
      process.execPath,
      [buildScript, '--root', fixtureRoot, '--out', unsafeArg, '--sha', testSha],
      { cwd: fixtureRoot, encoding: 'utf8' }
    );
    ok(cli.status !== 0, `CLI build-site rejects --out ${unsafeArg} (exit=${cli.status})`);
  }
  ok(existsSync(join(fixtureRoot, 'src', 'main.js')), 'CLI rejections leave fixture src/main.js intact');
  ok(existsSync(join(fixtureSibling, 'important.txt')), 'CLI rejections leave sibling project intact');

  // 7f. Valid build and rebuild into _site succeed; pre-deletion validation preserves existing _site on failure.
  const fixtureOut = join(fixtureRoot, '_site');
  const firstBuild = buildSite({ rootDir: fixtureRoot, outDir: fixtureOut, sha: testSha });
  ok(firstBuild.cacheName === `vibes-${shortSha}`, 'fixture initial build succeeds');

  const testSha2 = 'fedcba0987654321fedcba0987654321fedcba09';
  const secondBuild = buildSite({ rootDir: fixtureRoot, outDir: fixtureOut, sha: testSha2 });
  ok(secondBuild.cacheName === `vibes-${testSha2.slice(0, 12)}`, 'fixture rebuild into existing _site succeeds');

  // Missing entry must fail before deleting existing _site.
  rmSync(join(fixtureRoot, 'styles.css'));
  await expectReject(
    () => buildSite({ rootDir: fixtureRoot, outDir: fixtureOut, sha: testSha }),
    /Missing required site entry: styles\.css/,
    'buildSite fails when a required entry is missing'
  );
  ok(
    existsSync(join(fixtureOut, 'index.html')) &&
      readFileSync(join(fixtureOut, 'sw.js'), 'utf8').includes(`vibes-${testSha2.slice(0, 12)}`),
    'existing _site is preserved when source entry validation fails'
  );

  // Invalid sw.js must also fail before deleting existing _site.
  writeFileSync(join(fixtureRoot, 'styles.css'), 'body{}', 'utf8');
  writeFileSync(join(fixtureRoot, 'sw.js'), "const CACHE = 'unexpected';\n", 'utf8');
  await expectReject(
    () => buildSite({ rootDir: fixtureRoot, outDir: fixtureOut, sha: testSha }),
    /Expected exactly 1 occurrence/,
    'buildSite fails when sw.js lacks dev cache line'
  );
  ok(
    existsSync(join(fixtureOut, 'index.html')) &&
      readFileSync(join(fixtureOut, 'sw.js'), 'utf8').includes(`vibes-${testSha2.slice(0, 12)}`),
    'existing _site is preserved when sw.js validation fails'
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (failed) process.exit(1);
console.log('bundle ok');
