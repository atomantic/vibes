// Request handler for the dev server (kept separate so tests can import it).
import { createReadStream, realpathSync } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { createGzip, gzip } from 'node:zlib';
import {
  TITLE_PRELOAD_ENTRIES,
  collectModuleGraphAsync,
  injectModulePreloads,
  parseImportMap,
} from './scripts/inject-modulepreload.mjs';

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

function makeEtag(st) {
  return `W/"${st.size.toString(16)}-${Math.trunc(st.mtimeMs).toString(16)}"`;
}

function stripWeak(tag) {
  return tag.startsWith('W/') ? tag.slice(2) : tag;
}

function matchesIfNoneMatch(header, etag) {
  if (!header) return false;
  const target = stripWeak(etag);
  for (const raw of String(header).split(',')) {
    const tag = raw.trim();
    if (tag === '*' || stripWeak(tag) === target) return true;
  }
  return false;
}

function isNotModified(req, st, etag) {
  const inm = req.headers['if-none-match'];
  if (inm !== undefined) return matchesIfNoneMatch(inm, etag);
  const ims = req.headers['if-modified-since'];
  if (ims !== undefined) {
    const parsed = Date.parse(ims);
    if (!Number.isNaN(parsed)) return Math.floor(st.mtimeMs / 1000) * 1000 <= parsed;
  }
  return false;
}

// Request handler confined to `root`: GET/HEAD only, no dotfiles, no symlink
// or sibling-directory escapes, and no crash on malformed URLs.
export function createHandler(root = process.cwd(), options = {}) {
  const ROOT = resolve(root);
  const REAL_ROOT = realpathSync(ROOT);
  const {
    onError,
    cacheTtlMs = 0,
    cacheMax = 512,
    gzipCacheMaxEntries = 256,
    gzipCacheMaxBytes = 16 * 1024 * 1024,
    gzipCacheMaxFileBytes = 2 * 1024 * 1024,
  } = options || {};
  const inflight = new Map();
  const metaCache = new Map();
  const gzipCache = new Map();
  const gzipInflight = new Map();
  let gzipCacheBytes = 0;
  let preloadCache = null;
  let preloadInflight = null;

  const isPreloadEntryFresh = async (entry, real, st) => {
    if (!entry || entry.real !== real || entry.indexSize !== st.size || entry.indexMtimeMs !== st.mtimeMs) {
      return false;
    }
    if (!entry.injected) return true;
    try {
      const checks = await Promise.all(entry.files.map(async (f) => {
        const current = await stat(f.real);
        return current.size === f.size && current.mtimeMs === f.mtimeMs;
      }));
      return checks.every(Boolean);
    } catch {
      return false;
    }
  };

  const getPreloadedIndex = async (real, st) => {
    if (await isPreloadEntryFresh(preloadCache, real, st)) return preloadCache;
    if (!preloadInflight) {
      preloadInflight = (async () => {
        try {
          const html = await readFile(real, 'utf8');
          if (html.includes('<!-- modulepreload:start -->')) {
            const entry = { real, indexSize: st.size, indexMtimeMs: st.mtimeMs, injected: false, files: [] };
            preloadCache = entry;
            return entry;
          }
          const importMap = parseImportMap(html);
          const { hrefs, files } = await collectModuleGraphAsync(
            REAL_ROOT,
            'src/main.js',
            importMap,
            { extraEntries: TITLE_PRELOAD_ENTRIES },
          );
          const injectedHtml = injectModulePreloads(html, hrefs);
          const bodyBuf = Buffer.from(injectedHtml, 'utf8');
          const gzBuf = await gzipAsync(bodyBuf);
          let maxMtimeMs = st.mtimeMs;
          for (const f of files) {
            if (f.mtimeMs > maxMtimeMs) maxMtimeMs = f.mtimeMs;
          }
          const etag = makeEtag({ size: bodyBuf.length, mtimeMs: maxMtimeMs });
          const lastModified = new Date(maxMtimeMs).toUTCString();
          const entry = {
            real,
            indexSize: st.size,
            indexMtimeMs: st.mtimeMs,
            injected: true,
            files,
            bodyBuf,
            gzBuf,
            etag,
            lastModified,
            mtimeMs: maxMtimeMs,
          };
          preloadCache = entry;
          return entry;
        } catch {
          return null;
        } finally {
          preloadInflight = null;
        }
      })();
    }
    return preloadInflight;
  };

  const getCachedGzip = (real, st) => {
    const entry = gzipCache.get(real);
    if (!entry) return null;
    if (entry.size !== st.size || entry.mtimeMs !== st.mtimeMs) {
      gzipCacheBytes -= entry.buf.length;
      gzipCache.delete(real);
      return null;
    }
    gzipCache.delete(real);
    gzipCache.set(real, entry);
    return entry.buf;
  };

  const setCachedGzip = (real, st, buf) => {
    if (gzipCacheMaxEntries <= 0 || gzipCacheMaxBytes <= 0 || buf.length > gzipCacheMaxBytes) return;
    const prev = gzipCache.get(real);
    if (prev) {
      gzipCacheBytes -= prev.buf.length;
      gzipCache.delete(real);
    }
    while (gzipCache.size >= gzipCacheMaxEntries || gzipCacheBytes + buf.length > gzipCacheMaxBytes) {
      const oldestKey = gzipCache.keys().next().value;
      if (oldestKey === undefined) break;
      gzipCacheBytes -= gzipCache.get(oldestKey).buf.length;
      gzipCache.delete(oldestKey);
    }
    gzipCache.set(real, { size: st.size, mtimeMs: st.mtimeMs, buf });
    gzipCacheBytes += buf.length;
  };

  const getOrBuildGzip = (real, st) => {
    const hit = getCachedGzip(real, st);
    if (hit) return Promise.resolve(hit);
    const key = `${real}\0${st.size}\0${st.mtimeMs}`;
    let pending = gzipInflight.get(key);
    if (!pending) {
      pending = (async () => {
        try {
          const rawBuf = await readFile(real);
          const gzBuf = await gzipAsync(rawBuf);
          setCachedGzip(real, st, gzBuf);
          return gzBuf;
        } finally {
          gzipInflight.delete(key);
        }
      })();
      gzipInflight.set(key, pending);
    }
    return pending;
  };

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
      if (res.destroyed || res.writableEnded || req.destroyed) return;
      return sendError(res, 404, 'Not found', path);
    }

    if (res.destroyed || res.writableEnded || req.destroyed) return;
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

    if (path === '/index.html') {
      const preloaded = await getPreloadedIndex(real, st);
      if (res.destroyed || res.writableEnded || req.destroyed) return;
      if (preloaded?.injected) {
        if (isNotModified(req, { mtimeMs: preloaded.mtimeMs }, preloaded.etag)) {
          const notModifiedHeaders = {
            'Cache-Control': 'no-cache',
            'ETag': preloaded.etag,
            'Last-Modified': preloaded.lastModified,
          };
          if (compressible) notModifiedHeaders['Vary'] = 'Accept-Encoding';
          return send(res, 304, '', notModifiedHeaders);
        }
        const preloadHeaders = {
          'Content-Type': contentType,
          'Cache-Control': 'no-cache',
          'ETag': preloaded.etag,
          'Last-Modified': preloaded.lastModified,
        };
        if (compressible) preloadHeaders['Vary'] = 'Accept-Encoding';
        const payload = useGzip ? preloaded.gzBuf : preloaded.bodyBuf;
        if (useGzip) preloadHeaders['Content-Encoding'] = 'gzip';
        preloadHeaders['Content-Length'] = payload.length;
        if (req.method === 'HEAD') return send(res, 200, '', preloadHeaders);
        return send(res, 200, payload, preloadHeaders);
      }
    }

    const etag = makeEtag(st);
    const lastModified = st.mtime.toUTCString();

    if (isNotModified(req, st, etag)) {
      const notModifiedHeaders = {
        'Cache-Control': 'no-cache',
        'ETag': etag,
        'Last-Modified': lastModified,
      };
      if (compressible) notModifiedHeaders['Vary'] = 'Accept-Encoding';
      return send(res, 304, '', notModifiedHeaders);
    }

    const headers = {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
      'ETag': etag,
      'Last-Modified': lastModified,
    };
    if (compressible) headers['Vary'] = 'Accept-Encoding';

    if (useGzip) headers['Content-Encoding'] = 'gzip';
    else headers['Content-Length'] = st.size;

    if (req.method === 'HEAD') {
      if (useGzip) {
        const cachedGz = getCachedGzip(real, st);
        if (cachedGz) headers['Content-Length'] = cachedGz.length;
      }
      res.writeHead(200, headers);
      return res.end();
    }

    if (useGzip && gzipCacheMaxEntries > 0 && gzipCacheMaxBytes > 0 && st.size <= gzipCacheMaxFileBytes) {
      try {
        const gzBuf = await getOrBuildGzip(real, st);
        if (res.destroyed || res.writableEnded || req.destroyed) return;
        headers['Content-Length'] = gzBuf.length;
        return send(res, 200, gzBuf, headers);
      } catch {
        if (!res.headersSent && !res.destroyed && !res.writableEnded) {
          return sendError(res, 500, 'Server error', path);
        }
        reportError(500, path);
        if (!res.destroyed) res.destroy();
        return;
      }
    }

    if (!useGzip && st.size === 0) return send(res, 200, '', headers);
    const stream = !useGzip
      ? createReadStream(real, { start: 0, end: st.size - 1 })
      : createReadStream(real);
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
      if (res.destroyed || res.writableEnded || req.destroyed) return cleanup();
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

  // Precompute the dev modulepreload graph asynchronously in the background.
  void lookup(resolve(ROOT, 'index.html'))
    .then(({ real, st }) => {
      if (inside(REAL_ROOT, real) && st.isFile()) return getPreloadedIndex(real, st);
      return null;
    })
    .catch(() => null);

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
