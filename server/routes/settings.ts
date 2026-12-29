import { Hono } from 'hono';
import type { AppEnv, Deps } from '../context.ts';
import { ownerOnly } from '../context.ts';
import { body, businessSchema } from '../validate.ts';
import { getBusiness, setBusiness } from '../store/settings.ts';

export function settingsRoutes({ db }: Deps) {
  const app = new Hono<AppEnv>();
  app.get('/settings', async c => c.json(await getBusiness(db)));
  app.put('/settings', ownerOnly, async c => c.json(await setBusiness(db, await body(c, businessSchema))));
  return app;
}
