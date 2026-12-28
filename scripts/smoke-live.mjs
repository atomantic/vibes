#!/usr/bin/env node
// Post-deploy HTTP smoke test for the live GitHub Pages deployment.
// Verifies HTTP 200 responses, expected Content-Type headers, and the
// commit-stamped service-worker cache name with bounded retries and timeouts.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function normalizeBaseUrl(rawUrl) {
  if (!rawUrl) throw new Error('Missing target page URL (pass --url or set PAGE_URL)');
  const parsed = new URL(rawUrl);
  if (!parsed.pathname.endsWith('/')) parsed.pathname += '/';
  return parsed.toString();
}

function resolveExpectedCache(rawSha) {
  const shortSha = (rawSha || '').trim().slice(0, 12).toLowerCase();
  if (!/^[0-9a-f]{12}$/.test(shortSha)) {
    throw new Error(`Invalid commit SHA "${rawSha}": expected at least 12 hexadecimal characters`);
  }
  return `solistation-${shortSha}`;
}

async function runSingleCheck(baseUrl, expectedCache, requestTimeoutMs) {
  const checks = [
    { path: '', label: 'root page', typePattern: /text\/html/i },
    { path: 'manifest.webmanifest', label: 'manifest.webmanifest', typePattern: /(?:manifest|json)/i },
    { path: 'styles.css', label: 'styles.css', typePattern: /text\/css/i },
    { path: 'sw.js', label: 'sw.js', typePattern: /javascript/i, expectCache: expectedCache },
  ];

  const failures = [];
  for (const check of checks) {
    const url = new URL(check.path, baseUrl).toString();
    let res;
    try {
      res = await fetch(url, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' },
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
    } catch (err) {
      failures.push(`${check.label} (${url}): request error: ${err.message}`);
      continue;
    }

    if (res.status !== 200) {
      failures.push(`${check.label} (${url}): expected HTTP 200, got ${res.status}`);
      continue;
    }

    const contentType = res.headers.get('content-type') || '';
    if (!check.typePattern.test(contentType)) {
      failures.push(`${check.label} (${url}): unexpected Content-Type "${contentType}"`);
      continue;
    }

    if (check.expectCache) {
      const body = await res.text();
      const expectedLine = `const CACHE = '${check.expectCache}';`;
      if (!body.includes(expectedLine)) {
        const found = body.match(/const CACHE = '([^']+)';/)?.[1] || '<missing>';
        failures.push(`${check.label} (${url}): expected cache "${check.expectCache}", found "${found}"`);
      }
    }
  }

  return failures;
}

export async function smokeLive({
  url = process.env.PAGE_URL || '',
  sha = process.env.EXPECTED_SHA || process.env.GITHUB_SHA || '',
  maxAttempts = 8,
  initialDelayMs = 2000,
  maxDelayMs = 15000,
  requestTimeoutMs = 10000,
  totalTimeoutMs = 90000,
  log = console.log,
} = {}) {
  const baseUrl = normalizeBaseUrl(url);
  const expectedCache = resolveExpectedCache(sha);
  const deadline = Date.now() + totalTimeoutMs;

  let delayMs = initialDelayMs;
  let lastFailures = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;

    const perRequestTimeout = Math.max(100, Math.min(requestTimeoutMs, remaining));
    lastFailures = await runSingleCheck(baseUrl, expectedCache, perRequestTimeout);
    if (lastFailures.length === 0) {
      log(`smoke-live ok on attempt ${attempt}/${maxAttempts} (${baseUrl}, cache=${expectedCache})`);
      return { baseUrl, expectedCache, attempts: attempt };
    }

    if (attempt < maxAttempts) {
      const waitMs = Math.min(delayMs, Math.max(0, deadline - Date.now()));
      if (waitMs <= 0) break;
      log(`smoke-live attempt ${attempt}/${maxAttempts} failed (${lastFailures.join('; ')}); retrying in ${waitMs}ms`);
      await sleep(waitMs);
      delayMs = Math.min(delayMs * 2, maxDelayMs);
    }
  }

  throw new Error(
    `Live smoke test failed for ${baseUrl} (expected cache=${expectedCache}):\n${lastFailures.join('\n')}`
  );
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--url' && i + 1 < argv.length) opts.url = argv[++i];
    else if (arg === '--sha' && i + 1 < argv.length) opts.sha = argv[++i];
    else if (arg === '--max-attempts' && i + 1 < argv.length) opts.maxAttempts = Number(argv[++i]);
    else if (arg === '--initial-delay-ms' && i + 1 < argv.length) opts.initialDelayMs = Number(argv[++i]);
    else if (arg === '--max-delay-ms' && i + 1 < argv.length) opts.maxDelayMs = Number(argv[++i]);
    else if (arg === '--request-timeout-ms' && i + 1 < argv.length) opts.requestTimeoutMs = Number(argv[++i]);
    else if (arg === '--total-timeout-ms' && i + 1 < argv.length) opts.totalTimeoutMs = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

const isMainEntry = (argv1, metaUrl) => {
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  try {
    return realpathSync(argv1) === realpathSync(selfPath);
  } catch {
    return resolve(argv1) === selfPath;
  }
};

if (isMainEntry(process.argv[1], import.meta.url)) {
  try {
    await smokeLive(parseArgs(process.argv.slice(2)));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
