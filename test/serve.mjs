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
  check(
    'source index.html on disk stays unmodified',
    readFileSync(join(preloadRoot, 'index.html'), 'utf8') === rawHtml,
  );
  pSrv.close();
}

await new Promise((r) => setTimeout(r, 10));
check('no unhandled rejections', unhandled.length === 0);

srv.close();
rmSync(base, { recursive: true, force: true });
if (failed) { console.error(`${failed} serve check(s) failed`); process.exit(1); }
