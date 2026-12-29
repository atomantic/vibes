// Request handler for the dev server (kept separate so tests can import it).
import { createReadStream, realpathSync } from 'node:fs';
import { access, readFile, realpath, stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { createGzip, gzip } from 'node:zlib';
import { collectModuleGraph, injectModulePreloads, parseImportMap } from './scripts/inject-modulepreload.mjs';

const gzipAsync = promisify(gzip);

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
export function createHandler(root = process.cwd(), options = {}) {
  const ROOT = resolve(root);
  const REAL_ROOT = realpathSync(ROOT);
  const { onError, cacheTtlMs = 0, cacheMax = 512 } = options || {};
  const inflight = new Map();
  const metaCache = new Map();

  const reportError = (status, path) => {
    if (typeof onError === 'function' && (status === 403 || status === 404 || status === 500)) {
      onError(status, path);
    }
  };

  const send = (res, status, body, headers = {}) => {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(status, headers);
    res.end(body);
  };

  const sendError = (res, status, body, path) => {
    reportError(status, path);
    send(res, status, body);
  };

  const lookup = (file) => {
    if (cacheTtlMs > 0) {
      const cached = metaCache.get(file);
      if (cached) {
        if (cached.expiresAt > Date.now()) return Promise.resolve(cached.value);
        metaCache.delete(file);
      }
    }
    let pending = inflight.get(file);
    if (!pending) {
      pending = (async () => {
        try {
          const real = await realpath(file);
          const st = await stat(real);
          const value = { real, st };
          if (cacheTtlMs > 0) {
            if (metaCache.size >= cacheMax) metaCache.delete(metaCache.keys().next().value);
            metaCache.set(file, { value, expiresAt: Date.now() + cacheTtlMs });
          }
          return value;
        } finally {
          inflight.delete(file);
        }
      })();
      inflight.set(file, pending);
    }
    return pending;
  };

  const handle = async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return send(res, 400, 'Bad request'); }
    if (path.includes('\0')) return send(res, 400, 'Bad request');
    if (path.endsWith('/')) path += 'index.html';
    const file = resolve(ROOT, '.' + path);
    if (!inside(ROOT, file)) return sendError(res, 403, 'Forbidden', path);
    const rel = relative(ROOT, file);
    if (rel.split(sep).some((seg) => seg.startsWith('.'))) return sendError(res, 403, 'Forbidden', path);

    let real, st;
    try {
      ({ real, st } = await lookup(file));
    } catch {
      if (res.destroyed || res.writableEnded || req.aborted) return;
      return sendError(res, 404, 'Not found', path);
    }

    if (res.destroyed || res.writableEnded || req.aborted) return;
    if (!inside(REAL_ROOT, real)) return sendError(res, 403, 'Forbidden', path);
    if (relative(REAL_ROOT, real).split(sep).some((seg) => seg.startsWith('.'))) return sendError(res, 403, 'Forbidden', path);
    if (st.isDirectory()) {
      const loc = rel ? '/' + rel.split(sep).map(encodeURIComponent).join('/') + '/' : '/';
      return send(res, 302, '', { Location: loc });
    }
    if (!st.isFile()) return sendError(res, 403, 'Forbidden', path);
    const contentType = MIME[extname(file).toLowerCase()] || 'application/octet-stream';
    const compressible = COMPRESSIBLE.has(contentType);
    const useGzip = compressible && acceptsGzip(req.headers['accept-encoding']);

    const headers = {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    };
    if (compressible) headers['Vary'] = 'Accept-Encoding';

    if (path === '/index.html') {
      let injected = null;
      try {
        await access(resolve(REAL_ROOT, 'src/main.js'));
        const html = await readFile(real, 'utf8');
        if (!html.includes('<!-- modulepreload:start -->')) {
          const importMap = parseImportMap(html);
          const hrefs = collectModuleGraph(REAL_ROOT, 'src/main.js', importMap);
          injected = injectModulePreloads(html, hrefs);
        }
      } catch {
        injected = null;
      }
      if (injected !== null) {
        if (res.destroyed || res.writableEnded || req.aborted) return;
        const bodyBuf = Buffer.from(injected, 'utf8');
        if (useGzip) {
          headers['Content-Encoding'] = 'gzip';
          if (req.method === 'HEAD') { res.writeHead(200, headers); return res.end(); }
          const gzBuf = await gzipAsync(bodyBuf);
          if (res.destroyed || res.writableEnded || req.aborted) return;
          headers['Content-Length'] = gzBuf.length;
          res.writeHead(200, headers);
          return res.end(gzBuf);
        }
        headers['Content-Length'] = bodyBuf.length;
        if (req.method === 'HEAD') { res.writeHead(200, headers); return res.end(); }
        res.writeHead(200, headers);
        return res.end(bodyBuf);
      }
    }

    if (useGzip) headers['Content-Encoding'] = 'gzip';
    else headers['Content-Length'] = st.size;

    if (req.method === 'HEAD') { res.writeHead(200, headers); return res.end(); }

    const stream = createReadStream(real);
    let gz = null;
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      stream.destroy();
      if (gz) gz.destroy();
    };
    const onStreamError = () => {
      cleanup();
      if (!res.headersSent && !res.destroyed && !res.writableEnded) {
        sendError(res, 500, 'Server error', path);
      } else {
        reportError(500, path);
        if (!res.destroyed) res.destroy();
      }
    };
    stream.on('error', onStreamError);
    stream.once('open', () => {
      if (res.destroyed || res.writableEnded || req.aborted) return cleanup();
      res.writeHead(200, headers);
      if (useGzip) {
        gz = createGzip();
        gz.on('error', onStreamError);
        stream.pipe(gz).pipe(res);
      } else {
        stream.pipe(res);
      }
    });
    res.once('close', cleanup);
  };

  return (req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent && !res.destroyed && !res.writableEnded) {
        sendError(res, 500, 'Server error', req.url || '/');
      } else {
        reportError(500, req.url || '/');
        if (!res.destroyed) res.destroy();
      }
    });
  };
}
