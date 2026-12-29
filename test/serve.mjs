// Pure-Node checks for the dev server's request confinement and compression (no browser).
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createHandler } from '../serve-handler.js';

const unhandled = [];
process.on('unhandledRejection', (err) => unhandled.push(err));

const base = mkdtempSync(join(tmpdir(), 'solistation-serve-'));
const root = join(base, 'site');
const sibling = join(base, 'site-sibling');
mkdirSync(join(root, 'src'), { recursive: true });
mkdirSync(join(root, '.git'));
mkdirSync(sibling);
writeFileSync(join(root, 'index.html'), 'hi');
const jsBody = 'export const banner = ' + JSON.stringify('solistation-'.repeat(40)) + ';\n';
writeFileSync(join(root, 'src', 'app.js'), jsBody);
const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3]);
writeFileSync(join(root, 'pixel.png'), pngBytes);
writeFileSync(join(root, '.git', 'config'), 'secret');
writeFileSync(join(sibling, 'secret.txt'), 'secret');
writeFileSync(join(base, 'outside.txt'), 'secret');
symlinkSync(join(base, 'outside.txt'), join(root, 'link.txt'));

const errors = [];
const srv = http.createServer(createHandler(root, {
  onError: (status, path) => errors.push([status, path]),
}));
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;

// Raw socket request so malformed targets reach the server unmodified.
const raw = (line, extraHeaders = '') => new Promise((resolve) => {
  const s = net.connect(port, '127.0.0.1', () => s.write(`${line}\r\nHost: x\r\n${extraHeaders}Connection: close\r\n\r\n`));
  let data = '';
  s.on('data', (d) => { data += d; });
  s.on('close', () => resolve(data));
});
const req = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  r.on('error', reject);
  r.end();
});
const status = (d) => Number(d.split(' ')[1]);

let failed = 0;
const check = (name, ok) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); };

check('serves index', status(await raw('GET / HTTP/1.1')) === 200);
check('sibling traversal 403', status(await raw('GET /..%2fsite-sibling/secret.txt HTTP/1.1')) === 403);
check('symlink escape 403', status(await raw('GET /link.txt HTTP/1.1')) === 403);
check('dotfile 403', status(await raw('GET /.git/config HTTP/1.1')) === 403);
const redir = await raw('GET /%2fevil.example%2f..%2fsrc HTTP/1.1');
check('no open redirect', status(redir) === 302 && /\r\nLocation: \/src\/\r\n/.test(redir));
check('bad percent-escape 400', status(await raw('GET /%E0%A4%A HTTP/1.1')) === 400);
check('bad authority 400', status(await raw('GET //[::1 HTTP/1.1')) === 400);
check('NUL byte 400', status(await raw('GET /%00 HTTP/1.1')) === 400);
check('POST 405', status(await raw('POST / HTTP/1.1')) === 405);
const head = await raw('HEAD / HTTP/1.1');
check('HEAD has no body', status(head) === 200 && head.endsWith('\r\n\r\n'));

// Gzip compression negotiation
const gz = await req('/src/app.js', { 'Accept-Encoding': 'gzip, deflate' });
check('gzip compresses JS', gz.status === 200 && gz.headers['content-encoding'] === 'gzip' && gz.headers['vary'] === 'Accept-Encoding' && gz.body.length < jsBody.length && gunzipSync(gz.body).toString('utf8') === jsBody);
const plain = await req('/src/app.js');
check('uncompressed JS keeps Vary', plain.status === 200 && !plain.headers['content-encoding'] && plain.headers['vary'] === 'Accept-Encoding' && plain.body.toString('utf8') === jsBody);
const qZero = await req('/src/app.js', { 'Accept-Encoding': 'gzip;q=0' });
check('respects gzip;q=0', qZero.status === 200 && !qZero.headers['content-encoding'] && qZero.body.toString('utf8') === jsBody);
const bin = await req('/pixel.png', { 'Accept-Encoding': 'gzip' });
check('binary PNG not gzipped', bin.status === 200 && !bin.headers['content-encoding'] && bin.body.equals(pngBytes));
const headGz = await raw('HEAD /src/app.js HTTP/1.1', 'Accept-Encoding: gzip\r\n');
check('HEAD with gzip has no body', status(headGz) === 200 && /\r\nContent-Encoding: gzip\r\n/i.test(headGz) && /\r\nVary: Accept-Encoding\r\n/i.test(headGz) && headGz.endsWith('\r\n\r\n'));

// Conditional caching (ETag, Last-Modified, Cache-Control: no-cache, HTTP 304) and gzip buffer cache
check(
  '200 emits Cache-Control: no-cache, weak ETag, Last-Modified, and gzip Content-Length',
  gz.headers['cache-control'] === 'no-cache'
    && /^W\/"[0-9a-f]+-[0-9a-f]+"$/.test(gz.headers['etag'] || '')
    && Boolean(gz.headers['last-modified'])
    && Number(gz.headers['content-length']) === gz.body.length,
);
const gzRepeat = await req('/src/app.js', { 'Accept-Encoding': 'gzip' });
check(
  'gzip buffer cache reuses compressed payload with Content-Length',
  gzRepeat.status === 200
    && gzRepeat.headers['content-encoding'] === 'gzip'
    && Number(gzRepeat.headers['content-length']) === gzRepeat.body.length
    && gzRepeat.body.equals(gz.body),
);
// Regression guard: unchanged conditional GET must return HTTP 304, never 200.
const notMod = await req('/src/app.js', { 'If-None-Match': gz.headers['etag'], 'Accept-Encoding': 'gzip' });
check(
  'matching If-None-Match returns 304 with empty body and required headers',
  notMod.status === 304
    && notMod.body.length === 0
    && notMod.headers['etag'] === gz.headers['etag']
    && notMod.headers['last-modified'] === gz.headers['last-modified']
    && notMod.headers['cache-control'] === 'no-cache'
    && notMod.headers['vary'] === 'Accept-Encoding',
);
const binNotMod = await req('/pixel.png', { 'If-None-Match': bin.headers['etag'] });
check(
  'non-compressible 304 omits Vary header',
  binNotMod.status === 304 && binNotMod.body.length === 0 && !binNotMod.headers['vary'] && binNotMod.headers['etag'] === bin.headers['etag'],
);
const imsNotMod = await req('/src/app.js', { 'If-Modified-Since': gz.headers['last-modified'] });
check('matching If-Modified-Since returns 304', imsNotMod.status === 304 && imsNotMod.body.length === 0);
const inmOverridesIms = await req('/src/app.js', { 'If-None-Match': 'W/"0-0"', 'If-Modified-Since': gz.headers['last-modified'] });
check('If-None-Match takes precedence over If-Modified-Since', inmOverridesIms.status === 200 && inmOverridesIms.body.toString('utf8') === jsBody);

// Editing a file returns HTTP 200 with updated ETag and fresh gzipped content.
const updatedJs = jsBody + 'export const edited = true;\n';
writeFileSync(join(root, 'src', 'app.js'), updatedJs);
const afterEdit = await req('/src/app.js', { 'If-None-Match': gz.headers['etag'], 'Accept-Encoding': 'gzip' });
check(
  'file edit invalidates ETag and gzip cache',
  afterEdit.status === 200
    && afterEdit.headers['etag'] !== gz.headers['etag']
    && gunzipSync(afterEdit.body).toString('utf8') === updatedJs,
);

// Large files above gzipCacheMaxFileBytes still stream gzipped cleanly.
const streamSrv = http.createServer(createHandler(root, { gzipCacheMaxFileBytes: 16 }));
await new Promise((r) => streamSrv.listen(0, '127.0.0.1', r));
const streamPort = streamSrv.address().port;
const streamedGz = await new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port: streamPort, path: '/src/app.js', headers: { 'Accept-Encoding': 'gzip' } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  r.on('error', reject);
  r.end();
});
check(
  'oversized compressible file streams gzipped cleanly',
  streamedGz.status === 200
    && streamedGz.headers['content-encoding'] === 'gzip'
    && !streamedGz.headers['content-length']
    && gunzipSync(streamedGz.body).toString('utf8') === updatedJs,
);
streamSrv.close();

check('still alive', status(await raw('GET / HTTP/1.1')) === 200);
check('missing file 404', status(await raw('GET /missing.js HTTP/1.1')) === 404);

// onError captures 403 and 404 responses without firing for 200/302/400/405.
check(
  'onError captures 403 and 404',
  errors.length === 4
    && errors.some(([s, p]) => s === 403 && p === '/../site-sibling/secret.txt')
    && errors.some(([s, p]) => s === 403 && p === '/link.txt')
    && errors.some(([s, p]) => s === 403 && p === '/.git/config')
    && errors.some(([s, p]) => s === 404 && p === '/missing.js'),
);

// Concurrent burst resolves cleanly with async fs lookups (no per-request sync fs calls).
const burst = await Promise.all(
  Array.from({ length: 40 }, (_, i) => raw(i % 2 === 0 ? 'GET / HTTP/1.1' : 'GET /index.html HTTP/1.1')),
);
check('concurrent burst serves all 200s', burst.every((d) => status(d) === 200 && d.endsWith('\r\n\r\nhi')));

const handlerSrc = readFileSync(new URL('../serve-handler.js', import.meta.url), 'utf8');
check(
  'no per-request sync fs calls',
  !handlerSrc.includes('statSync') && (handlerSrc.match(/\brealpathSync\s*\(/g) || []).length === 1,
);
check('no deprecated req.aborted usage', !handlerSrc.includes('req.aborted'));

// Client disconnect before response completion leaves server healthy with no unhandled rejections.
await new Promise((resolve) => {
  const s = net.connect(port, '127.0.0.1', () => {
    s.write('GET /src/app.js HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
    s.destroy();
  });
  s.on('error', () => {});
  s.on('close', resolve);
});
await new Promise((resolve) => {
  const r = http.request({ host: '127.0.0.1', port, path: '/src/app.js', method: 'GET' });
  r.on('error', () => {});
  r.on('close', resolve);
  r.end();
  r.destroy();
});
await new Promise((r) => setTimeout(r, 20));
check('survives client disconnect', status(await raw('GET / HTTP/1.1')) === 200);

// Deterministic req.destroyed guards across lookup catch, post-lookup, gzip await, and stream open.
const guardErrors = [];
const guardHandler = createHandler(root, {
  onError: (s, p) => guardErrors.push([s, p]),
});
const makeMockRes = (onCloseHook) => {
  let wroteHead = false;
  return {
    destroyed: false,
    writableEnded: false,
    headersSent: false,
    writeHead() { wroteHead = true; this.headersSent = true; },
    end() { this.writableEnded = true; },
    destroy() { this.destroyed = true; },
    once(ev, fn) { if (ev === 'close' && onCloseHook) onCloseHook(fn); },
    get wroteHead() { return wroteHead; },
  };
};
const resMissing = makeMockRes();
guardHandler({ method: 'GET', url: '/missing-aborted.js', headers: {}, destroyed: true }, resMissing);
const resFound = makeMockRes();
guardHandler({ method: 'GET', url: '/index.html', headers: {}, destroyed: true }, resFound);
let gzipChecks = 0;
const resGzipDestroyed = makeMockRes();
guardHandler(
  {
    method: 'GET',
    url: '/src/app.js',
    headers: { 'accept-encoding': 'gzip' },
    get destroyed() { return ++gzipChecks >= 2; },
  },
  resGzipDestroyed,
);
let openDestroyed = false;
const resOpen = makeMockRes(() => { openDestroyed = true; });
guardHandler(
  { method: 'GET', url: '/index.html', headers: {}, get destroyed() { return openDestroyed; } },
  resOpen,
);
await new Promise((r) => setTimeout(r, 40));
check(
  'req.destroyed skips response and error reporting across lookup, gzip await, and stream open',
  !resMissing.wroteHead && !resFound.wroteHead && !resGzipDestroyed.wroteHead && !resOpen.wroteHead && guardErrors.length === 0,
);

// Default signature createHandler(root) without options still works.
const defaultSrv = http.createServer(createHandler(root));
await new Promise((r) => defaultSrv.listen(0, '127.0.0.1', r));
const defaultPort = defaultSrv.address().port;
const defaultRes = await new Promise((resolve) => {
  http.get(`http://127.0.0.1:${defaultPort}/`, (res) => {
    res.resume();
    res.on('end', () => resolve(res.statusCode));
  });
});
check('default signature works', defaultRes === 200);
defaultSrv.close();

// Dynamic <link rel="modulepreload"> injection when serving index.html with src/main.js
{
  const preloadRoot = join(base, 'preload-site');
  mkdirSync(join(preloadRoot, 'src'), { recursive: true });
  mkdirSync(join(preloadRoot, 'vendor', 'three'), { recursive: true });
  const rawHtml = [
    '<!doctype html><html><head>',
    '  <script type="importmap">{"imports":{"three":"./vendor/three/three.module.min.js"}}</script>',
    '</head><body></body></html>',
  ].join('\n');
  writeFileSync(join(preloadRoot, 'index.html'), rawHtml);
  writeFileSync(join(preloadRoot, 'vendor', 'three', 'three.module.min.js'), 'export const REVISION = 1;\n');
  writeFileSync(join(preloadRoot, 'src', 'main.js'), "import * as THREE from 'three';\nimport { dep } from './dep.js';\nconsole.log(THREE, dep);\n");
  writeFileSync(join(preloadRoot, 'src', 'dep.js'), 'export const dep = 1;\n');

  const pSrv = http.createServer(createHandler(preloadRoot));
  await new Promise((r) => pSrv.listen(0, '127.0.0.1', r));
  const pPort = pSrv.address().port;
  const pReq = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: pPort, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    r.end();
  });

  const plainIdx = await pReq('/');
  const plainText = plainIdx.body.toString('utf8');
  check(
    'injects modulepreload hints into dev index.html',
    plainIdx.status === 200
      && Number(plainIdx.headers['content-length']) === plainIdx.body.length
      && plainText.includes('<link rel="modulepreload" href="./vendor/three/three.module.min.js" />')
      && plainText.includes('<link rel="modulepreload" href="./src/main.js" />')
      && plainText.includes('<link rel="modulepreload" href="./src/dep.js" />'),
  );
  const gzIdx = await pReq('/index.html', { 'Accept-Encoding': 'gzip' });
  const gzText = gunzipSync(gzIdx.body).toString('utf8');
  check(
    'gzipped dev index.html preserves modulepreload hints',
    gzIdx.status === 200
      && gzIdx.headers['content-encoding'] === 'gzip'
      && gzText === plainText,
  );
  const headIdx = await pReq('/', {}, 'HEAD');
  check(
    'HEAD on dev index.html reports injected Content-Length with empty body',
    headIdx.status === 200
      && Number(headIdx.headers['content-length']) === plainIdx.body.length
      && headIdx.body.length === 0,
  );
  const headGzIdx = await pReq('/', { 'Accept-Encoding': 'gzip' }, 'HEAD');
  check(
    'HEAD gzip on dev index.html reports injected gzip Content-Length with empty body',
    headGzIdx.status === 200
      && headGzIdx.headers['content-encoding'] === 'gzip'
      && Number(headGzIdx.headers['content-length']) === gzIdx.body.length
      && headGzIdx.body.length === 0,
  );
  const notModIdx = await pReq('/', { 'If-None-Match': plainIdx.headers['etag'] });
  check(
    'conditional GET on dev index.html returns 304 Not Modified when graph unchanged',
    notModIdx.status === 304 && notModIdx.body.length === 0 && notModIdx.headers['etag'] === plainIdx.headers['etag'],
  );
  // Editing a depth-2 module invalidates the cached preload graph & ETag.
  writeFileSync(join(preloadRoot, 'src', 'dep2.js'), 'export const dep2 = 2;\n');
  writeFileSync(join(preloadRoot, 'src', 'dep.js'), "import { dep2 } from './dep2.js';\nexport const dep = dep2;\n");
  const updatedIdx = await pReq('/', { 'If-None-Match': plainIdx.headers['etag'] });
  const updatedText = updatedIdx.body.toString('utf8');
  check(
    'editing module graph invalidates dev preload cache and ETag',
    updatedIdx.status === 200
      && updatedIdx.headers['etag'] !== plainIdx.headers['etag']
      && updatedText.includes('<link rel="modulepreload" href="./src/dep2.js" />'),
  );
  check(
    'source index.html on disk stays unmodified',
    readFileSync(join(preloadRoot, 'index.html'), 'utf8') === rawHtml,
  );
  check(
    'serve-handler uses async module graph collection (no sync collectModuleGraph call)',
    handlerSrc.includes('collectModuleGraphAsync') && !/\bcollectModuleGraph\s*\(/.test(handlerSrc),
  );
  pSrv.close();

  // Security: root realpath boundary blocks relative traversal, symlink escapes, and unsafe URLs/attributes.
  const { collectModuleGraph, collectModuleGraphAsync, injectModulePreloads } = await import('../scripts/inject-modulepreload.mjs');
  const secRoot = join(base, 'sec-site');
  mkdirSync(join(secRoot, 'src'), { recursive: true });
  writeFileSync(join(base, 'escape.js'), 'export const leaked = true;\n');

  // Relative traversal out of root
  writeFileSync(join(secRoot, 'src', 'main.js'), "import '../outside.js';\n");
  let blockedRel = false;
  try { await collectModuleGraphAsync(secRoot, 'src/main.js', {}); } catch { blockedRel = true; }
  let blockedRelSync = false;
  try { collectModuleGraph(secRoot, 'src/main.js', {}); } catch { blockedRelSync = true; }
  check('module graph rejects relative traversal outside root', blockedRel && blockedRelSync);

  // Symlink inside src/ pointing outside root
  symlinkSync(join(base, 'escape.js'), join(secRoot, 'src', 'sym.js'));
  writeFileSync(join(secRoot, 'src', 'main.js'), "import './sym.js';\n");
  let blockedSym = false;
  try { await collectModuleGraphAsync(secRoot, 'src/main.js', {}); } catch { blockedSym = true; }
  let blockedSymSync = false;
  try { collectModuleGraph(secRoot, 'src/main.js', {}); } catch { blockedSymSync = true; }
  check('module graph rejects symlink escaping root realpath', blockedSym && blockedSymSync);

  // Import map traversal / protocol scheme rejection
  writeFileSync(join(secRoot, 'src', 'main.js'), "import 'evil';\n");
  let blockedMapTraverse = false;
  try { await collectModuleGraphAsync(secRoot, 'src/main.js', { evil: '../escape.js' }); } catch { blockedMapTraverse = true; }
  let blockedMapScheme = false;
  try { await collectModuleGraphAsync(secRoot, 'src/main.js', { evil: 'javascript:alert(1)' }); } catch { blockedMapScheme = true; }
  check('module graph rejects unsafe importmap targets', blockedMapTraverse && blockedMapScheme);

  // Special characters in module filename are URL-encoded and safely escaped; raw unsafe hrefs rejected.
  writeFileSync(join(secRoot, 'src', 'weird & <y>.js'), 'export const w = 1;\n');
  writeFileSync(join(secRoot, 'src', 'main.js'), "import './weird & <y>.js';\n");
  const { hrefs: encodedHrefs } = await collectModuleGraphAsync(secRoot, 'src/main.js', {});
  const injectedWeird = injectModulePreloads('<!doctype html><html><head></head><body></body></html>', encodedHrefs);
  check(
    'special filename characters are percent-encoded into safe preload href',
    encodedHrefs.some((h) => h === './src/weird%20%26%20%3Cy%3E.js')
      && injectedWeird.includes('href="./src/weird%20%26%20%3Cy%3E.js"'),
  );
  let rejectedUnsafeAttr = false;
  try { injectModulePreloads('<html><head></head></html>', ['./ok.js" onload="alert(1)']); } catch { rejectedUnsafeAttr = true; }
  let rejectedJsScheme = false;
  try { injectModulePreloads('<html><head></head></html>', ['javascript:alert(1)']); } catch { rejectedJsScheme = true; }
  check('injectModulePreloads rejects unsafe attribute/scheme hrefs', rejectedUnsafeAttr && rejectedJsScheme);
}

await new Promise((r) => setTimeout(r, 10));
check('no unhandled rejections', unhandled.length === 0);

srv.close();
rmSync(base, { recursive: true, force: true });
if (failed) { console.error(`${failed} serve check(s) failed`); process.exit(1); }
