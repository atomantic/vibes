// Request handler for the dev server (kept separate so tests can import it).
import { createReadStream, realpathSync, statSync } from 'node:fs';
import { extname, relative, resolve, sep } from 'node:path';
import { createGzip } from 'node:zlib';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const COMPRESSIBLE = new Set([
  'text/html; charset=utf-8',
  'text/javascript; charset=utf-8',
  'text/css; charset=utf-8',
  'application/json; charset=utf-8',
  'application/manifest+json; charset=utf-8',
  'image/svg+xml',
  'model/gltf-binary',
  'text/plain; charset=utf-8',
  'text/markdown; charset=utf-8',
]);

function acceptsGzip(header) {
  if (!header) return false;
  for (const part of String(header).split(',')) {
    const [rawEnc, ...params] = part.trim().split(';');
    if (rawEnc.trim().toLowerCase() !== 'gzip') continue;
    let q = 1;
    for (const p of params) {
      const m = p.trim().match(/^q\s*=\s*([0-9.]+)$/i);
      if (m) q = Number(m[1]);
    }
    if (q > 0) return true;
  }
  return false;
}

const inside = (root, p) => p === root || p.startsWith(root + sep);

// Request handler confined to `root`: GET/HEAD only, no dotfiles, no symlink
// or sibling-directory escapes, and no crash on malformed URLs.
export function createHandler(root = process.cwd()) {
  const ROOT = resolve(root);
  const REAL_ROOT = realpathSync(ROOT);
  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, headers);
    res.end(body);
  };
  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return send(res, 400, 'Bad request'); }
    if (path.includes('\0')) return send(res, 400, 'Bad request');
    if (path.endsWith('/')) path += 'index.html';
    const file = resolve(ROOT, '.' + path);
    if (!inside(ROOT, file)) return send(res, 403, 'Forbidden');
    const rel = relative(ROOT, file);
    if (rel.split(sep).some((seg) => seg.startsWith('.'))) return send(res, 403, 'Forbidden');
    let real, st;
    try { real = realpathSync(file); st = statSync(real); } catch { return send(res, 404, 'Not found'); }
    if (!inside(REAL_ROOT, real)) return send(res, 403, 'Forbidden');
    if (relative(REAL_ROOT, real).split(sep).some((seg) => seg.startsWith('.'))) return send(res, 403, 'Forbidden');
    if (st.isDirectory()) {
      const loc = rel ? '/' + rel.split(sep).map(encodeURIComponent).join('/') + '/' : '/';
      return send(res, 302, '', { Location: loc });
    }
    if (!st.isFile()) return send(res, 403, 'Forbidden');
    const contentType = MIME[extname(file).toLowerCase()] || 'application/octet-stream';
    const compressible = COMPRESSIBLE.has(contentType);
    const useGzip = compressible && acceptsGzip(req.headers['accept-encoding']);
    const headers = {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    };
    if (compressible) headers['Vary'] = 'Accept-Encoding';
    if (useGzip) headers['Content-Encoding'] = 'gzip';
    else headers['Content-Length'] = st.size;

    if (req.method === 'HEAD') { res.writeHead(200, headers); return res.end(); }
    const stream = createReadStream(real);
    let gz = null;
    const onError = () => {
      if (!res.headersSent) send(res, 500, 'Server error');
      else res.destroy();
    };
    stream.on('error', onError);
    stream.once('open', () => {
      res.writeHead(200, headers);
      if (useGzip) {
        gz = createGzip();
        gz.on('error', onError);
        stream.pipe(gz).pipe(res);
      } else {
        stream.pipe(res);
      }
    });
    res.on('close', () => {
      stream.destroy();
      if (gz) gz.destroy();
    });
  };
}
