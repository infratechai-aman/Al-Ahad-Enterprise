import { existsSync } from 'node:fs';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { serveStatic } from '@hono/node-server/serve-static';
import { authenticate } from './auth.ts';
import { HttpError } from './context.ts';
import type { AppEnv, Deps } from './context.ts';
import { sessionRoutes } from './routes/session.ts';
import { backupRoutes } from './routes/backups.ts';
import { publicRoutes } from './routes/documents.ts';
import { onError, shopRoutes } from './shop.ts';

const anonymous = new Set(['/api/login', '/api/setup', '/api/health', '/api/session']);
const limit = (maxSize: number) => bodyLimit({ maxSize, onError: () => {
  throw new HttpError(413, 'too_large', 'This request is too large. Reduce its size and try again.');
} });
const jsonLimit = limit(1024 * 1024);
const backupLimit = limit(100 * 1024 * 1024);

export function createApp(deps: Deps): Hono {
  const { db, config } = deps;
  const app = new Hono();
  const api = new Hono<AppEnv>();
  app.use('*', secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:'], frameSrc: ["'self'", 'blob:'], frameAncestors: ["'none'"], baseUri: ["'none'"],
      formAction: ["'self'"], objectSrc: ["'none'"],
    },
    xFrameOptions: 'DENY', referrerPolicy: 'no-referrer',
  }));
  app.onError(onError);
  api.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const write = !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method);
    const upload = c.req.path === '/api/backups/import';
    if (write) {
      // The shop computer keeps using localhost while customers and staff use PUBLIC_URL.
      const origin = c.req.header('origin');
      if (!origin || (origin !== config.publicUrl && origin !== new URL(c.req.url).origin))
        throw new HttpError(403, 'origin', 'Open the app from its own address and try again.');
      const type = c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase();
      if (type !== (upload ? 'application/gzip' : 'application/json'))
        throw new HttpError(415, 'content_type', upload ? 'Choose a gzip backup file.' : 'Send the details as JSON.');
    }
    if (!anonymous.has(c.req.path)) {
      const user = await authenticate(c, db, config);
      if (!user) throw new HttpError(401, 'signed_out', 'Sign in to continue.');
      c.set('user', user);
    }
    if (write) return (upload ? backupLimit : jsonLimit)(c, next);
    await next();
  });
  api.get('/health', async c => {
    await db.query('SELECT 1');
    return c.json({ ok: true, db: db.storage });
  });
  for (const routes of [sessionRoutes, shopRoutes, backupRoutes]) api.route('/', routes(deps));
  app.route('/api', api);
  app.route('/', publicRoutes(deps));
  app.all('/api/*', () => { throw new HttpError(404, 'not_found', 'This page could not be found.'); });
  if (existsSync('./dist/index.html')) {
    app.use('*', async (c, next) => {
      await next();
      // Built files carry a hash in their name; the page that lists them must always be fresh.
      const hashed = c.req.path.startsWith('/assets/') && c.res.ok;
      if (c.req.method === 'GET') c.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    });
    app.get('*', serveStatic({ root: './dist' }));
    app.get('/assets/*', c => c.text('Not found', 404));
    app.get('*', serveStatic({ path: './dist/index.html' }));
  }
  return app;
}
