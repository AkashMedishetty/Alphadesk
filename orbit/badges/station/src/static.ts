/**
 * Static file serving for the kiosk PWA (badges/kiosk/dist) with SPA fallback:
 * hashed assets → `immutable` for a year; index.html / service worker / manifest → `no-cache`;
 * ETag + 304; gzip (cached per file version) when the client accepts it.
 */
import { createReadStream, type Stats, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { acceptsGzip } from './http.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.map', '.svg', '.txt', '.ttf', '.otf', '.wasm', '.ico']);
const NO_CACHE = /(^|\/)(index\.html|sw\.js|service-worker\.js|registerSW\.js|manifest\.webmanifest|manifest\.json)$/;
/** Vite-style content hash in the file name: name-AbCd1234.js / name.abcdef12.css */
const HASHED = /[.-][A-Za-z0-9_-]{8,}\.[a-z0-9]+$/;

export function contentType(file: string): string {
  return TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
}

export function cacheControlFor(relPath: string): string {
  if (NO_CACHE.test(relPath)) return 'no-cache';
  if (relPath.startsWith('assets/') || HASHED.test(relPath)) return 'public, max-age=31536000, immutable';
  return 'public, max-age=3600';
}

interface GzEntry {
  key: string;
  body: Buffer;
}

const PLACEHOLDER = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Orbit Badge Station</title><style>body{font:16px system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#0b0d12;color:#e8eaf0}
main{max-width:34rem;padding:24px}code{background:#1c2130;padding:2px 6px;border-radius:4px}</style></head>
<body><main><h1>Orbit Badge Station is running</h1><p>The kiosk app has not been built yet. Build it with
<code>cd badges/kiosk &amp;&amp; npm run build</code> and reload. The REST API is live at <code>/api</code>.</p></main></body></html>`;

export class StaticFiles {
  readonly root: string;
  private gz = new Map<string, GzEntry>();

  constructor(root: string) {
    this.root = resolve(root);
  }

  private stat(rel: string): { abs: string; st: Stats } | null {
    const abs = normalize(join(this.root, rel));
    if (abs !== this.root && !abs.startsWith(this.root + sep)) return null; // traversal
    try {
      const st = statSync(abs);
      if (st.isFile()) return { abs, st };
      if (st.isDirectory()) {
        const idx = join(abs, 'index.html');
        const st2 = statSync(idx);
        if (st2.isFile()) return { abs: idx, st: st2 };
      }
    } catch {
      /* not found */
    }
    return null;
  }

  /**
   * Serve `pathname`. Unknown paths without a file extension fall back to index.html (SPA routes like
   * /staff/printers); unknown asset-looking paths 404. Returns false when nothing was sent.
   */
  serve(req: IncomingMessage, res: ServerResponse, pathname: string): boolean {
    let rel: string;
    try {
      rel = decodeURIComponent(pathname).replace(/^\/+/, '');
    } catch {
      return false;
    }
    if (rel.includes('\0')) return false;
    let hit = this.stat(rel || 'index.html');
    let isFallback = false;
    if (!hit) {
      const wantsHtml = !extname(rel) || String(req.headers.accept ?? '').includes('text/html');
      if (!wantsHtml || rel.startsWith('assets/')) return false;
      hit = this.stat('index.html');
      isFallback = true;
      if (!hit) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
        res.end(req.method === 'HEAD' ? undefined : PLACEHOLDER);
        return true;
      }
    }
    const relServed = isFallback ? 'index.html' : hit.abs.slice(this.root.length + 1).split(sep).join('/');
    const etag = `W/"${hit.st.size.toString(16)}-${Math.floor(hit.st.mtimeMs).toString(16)}"`;
    const headers: Record<string, string> = {
      'content-type': contentType(hit.abs),
      'cache-control': cacheControlFor(relServed),
      etag,
      'x-content-type-options': 'nosniff',
    };
    if (relServed === 'index.html') headers['x-frame-options'] = 'SAMEORIGIN';
    const ext = extname(hit.abs).toLowerCase();
    const gzip = COMPRESSIBLE.has(ext) && hit.st.size >= 512 && acceptsGzip(req);
    if (COMPRESSIBLE.has(ext)) headers.vary = 'Accept-Encoding';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      res.end();
      return true;
    }
    if (gzip) {
      const key = `${hit.abs}|${etag}`;
      let e = this.gz.get(hit.abs);
      if (!e || e.key !== key) {
        e = { key, body: gzipSync(readFileSync(hit.abs), { level: 9 }) };
        this.gz.set(hit.abs, e);
      }
      headers['content-encoding'] = 'gzip';
      headers['content-length'] = String(e.body.length);
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : e.body);
      return true;
    }
    headers['content-length'] = String(hit.st.size);
    res.writeHead(200, headers);
    if (req.method === 'HEAD') res.end();
    else createReadStream(hit.abs).pipe(res);
    return true;
  }
}
