#!/usr/bin/env node
// Post-deploy HTTP smoke test for the live GitHub Pages deployment.
// Verifies HTTP 200 responses, expected Content-Type headers, non-empty bodies,
// root HTML bootstrap markers, and the commit-stamped service-worker cache name
// with bounded retries and timeouts.
import { isMainEntry, parseFlagArgs } from './cli.mjs';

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
  return `vibes-${shortSha}`;
}

async function runSingleCheck(baseUrl, expectedCache, requestTimeoutMs, deadline) {
  const checks = [
    {
      path: '',
      label: 'root page',
      typePattern: /text\/html/i,
      requiredSnippets: ['./src/main.js', './vendor/three/three.module.min.js'],
    },
    { path: 'manifest.webmanifest', label: 'manifest.webmanifest', typePattern: /(?:manifest|json)/i },
    { path: 'styles.css', label: 'styles.css', typePattern: /text\/css/i },
    { path: 'sw.js', label: 'sw.js', typePattern: /javascript/i, expectCache: expectedCache },
    { path: 'src/main.js', label: 'src/main.js', typePattern: /javascript/i },
    { path: 'vendor/three/three.module.min.js', label: 'vendor/three/three.module.min.js', typePattern: /javascript/i },
    { path: 'icon.svg', label: 'icon.svg', typePattern: /image\/svg\+xml/i },
  ];

  const failures = [];
  for (const check of checks) {
    const url = new URL(check.path, baseUrl).toString();
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      failures.push(`${check.label} (${url}): total timeout exceeded`);
      break;
    }

    const perRequestTimeout = Math.max(1, Math.min(requestTimeoutMs, remaining));
    let res;
    try {
      res = await fetch(url, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' },
        signal: AbortSignal.timeout(perRequestTimeout),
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

    let body;
    try {
      body = await res.text();
    } catch (err) {
      failures.push(`${check.label} (${url}): body read error: ${err.message}`);
      continue;
    }

    if (!body.trim()) {
      failures.push(`${check.label} (${url}): empty response body`);
      continue;
    }

    if (check.requiredSnippets) {
      for (const snippet of check.requiredSnippets) {
        if (!body.includes(snippet)) {
          failures.push(`${check.label} (${url}): missing expected content "${snippet}"`);
        }
      }
    }

    if (check.expectCache) {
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

    lastFailures = await runSingleCheck(baseUrl, expectedCache, requestTimeoutMs, deadline);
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

const CLI_FLAGS = {
  '--url': 'url',
  '--sha': 'sha',
  '--max-attempts': { key: 'maxAttempts', parse: Number },
  '--initial-delay-ms': { key: 'initialDelayMs', parse: Number },
  '--max-delay-ms': { key: 'maxDelayMs', parse: Number },
  '--request-timeout-ms': { key: 'requestTimeoutMs', parse: Number },
  '--total-timeout-ms': { key: 'totalTimeoutMs', parse: Number },
};

if (isMainEntry(process.argv[1], import.meta.url)) {
  try {
    await smokeLive(parseFlagArgs(process.argv.slice(2), CLI_FLAGS));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
