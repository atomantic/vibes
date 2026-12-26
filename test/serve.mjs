// Pure-Node checks for the dev server's request confinement and compression (no browser).
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createHandler } from '../serve-handler.js';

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

const srv = http.createServer(createHandler(root));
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

srv.close();
rmSync(base, { recursive: true, force: true });
if (failed) { console.error(`${failed} serve check(s) failed`); process.exit(1); }
