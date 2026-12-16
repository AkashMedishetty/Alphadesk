import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

const MISSING_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Orbit hub</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#0b0d12;color:#e8eaf0;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px}
main{max-width:34rem}code{background:#1a1e27;padding:2px 6px;border-radius:4px}</style></head>
<body><main><h1>Orbit hub is running</h1><p>The client has not been built yet. Run:</p>
<p><code>cd client &amp;&amp; npm run build</code></p><p>then reload this page. The API is live at <code>/api/health</code>.</p></main></body></html>`;

const NON_SPA = /^\/(api|ws|webhooks)(\/|$)/;

/** Serves client/dist with SPA fallback (or a hint page when the client is not built). */
export async function registerStatic(app: FastifyInstance, distDir: string): Promise<void> {
  const hasDist = existsSync(join(distDir, 'index.html'));
  if (hasDist) {
    await app.register(fastifyStatic, {
      root: distDir,
      wildcard: true,
      index: ['index.html'],
      setHeaders(reply, filePath) {
        if (/[\\/]assets[\\/]/.test(filePath)) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
        else reply.header('Cache-Control', 'no-cache');
      },
    });
  }

  app.setNotFoundHandler((req, reply) => {
    const path = req.url.split('?')[0];
    if (NON_SPA.test(path) || (req.method !== 'GET' && req.method !== 'HEAD')) {
      return reply.code(404).send({ error: 'Not found' });
    }
    // Missing files with an extension are real 404s, not routes.
    if (/\.[a-z0-9]{1,8}$/i.test(path)) return reply.code(404).send({ error: 'Not found' });
    if (!hasDist) return reply.code(200).type('text/html; charset=utf-8').send(MISSING_PAGE);
    return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
  });
}
