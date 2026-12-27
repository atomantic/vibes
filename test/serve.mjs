// Pure-Node checks for the dev server's request confinement (no browser).
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
const raw = (line) => new Promise((resolve) => {
  const s = net.connect(port, '127.0.0.1', () => s.write(`${line}\r\nHost: x\r\nConnection: close\r\n\r\n`));
  let data = '';
  s.on('data', (d) => { data += d; });
  s.on('close', () => resolve(data));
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

await new Promise((r) => setTimeout(r, 10));
check('no unhandled rejections', unhandled.length === 0);

srv.close();
rmSync(base, { recursive: true, force: true });
if (failed) { console.error(`${failed} serve check(s) failed`); process.exit(1); }
