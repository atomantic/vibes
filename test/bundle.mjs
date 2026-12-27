// Pure-Node checks for site packaging, pre-upload verification, and live smoke test.
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSite } from '../scripts/build-site.mjs';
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
  ok(built.cacheName === `solistation-${shortSha}`, `buildSite stamps cache (${built.cacheName})`);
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

  // 6. Live smoke test: immediate success, retry after transient stale CDN response, and bounded failure.
  let mode = 'ok';
  let swHits = 0;
  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    if (url === '/solistation/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<!doctype html><title>SoliStation</title>');
    }
    if (url === '/solistation/manifest.webmanifest') {
      res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' });
      return res.end('{"name":"SoliStation"}');
    }
    if (url === '/solistation/styles.css') {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
      return res.end('body{}');
    }
    if (url === '/solistation/sw.js') {
      swHits++;
      if (mode === 'transient' && swHits < 3) {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        return res.end("const CACHE = 'solistation-000000000000';");
      }
      if (mode === 'stale') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        return res.end("const CACHE = 'solistation-000000000000';");
      }
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return res.end(`const CACHE = 'solistation-${shortSha}';`);
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}/solistation`;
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
      /expected cache "solistation-a1b2c3d4e5f6"/,
      'smokeLive fails after bounded retries when live sw.js stays stale'
    );
  } finally {
    await new Promise((r) => server.close(r));
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (failed) process.exit(1);
console.log('bundle ok');
