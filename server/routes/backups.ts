import { Hono } from 'hono';
import { z } from 'zod';
import { cookie, sessionHash, verifyPassword } from '../auth.ts';
import { backupStatus, createBackup, importBackup, readBackup, restoreBackup } from '../backup.ts';
import { currentUser, HttpError, ownerOnly } from '../context.ts';
import type { AppEnv, Deps } from '../context.ts';
import { body } from '../validate.ts';

export function backupRoutes(deps: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { config } = deps;
  app.get('/backups', ownerOnly, async c => c.json(await backupStatus(deps)));
  app.post('/backups', ownerOnly, async c => {
    await createBackup(deps, 'manual');
    return c.json(await backupStatus(deps));
  });
  app.get('/backups/:name/download', ownerOnly, async c => {
    const name = c.req.param('name');
    const file = await readBackup(config.backupDir, name);
    return c.body(new Uint8Array(file), 200, {
      'Content-Type': 'application/gzip',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'private, no-store',
    });
  });
  app.post('/backups/import', ownerOnly, async c => {
    await importBackup(config.backupDir, Buffer.from(await c.req.arrayBuffer()));
    return c.json(await backupStatus(deps));
  });
  app.post('/backups/:name/restore', ownerOnly, async c => {
    const { password } = await body(c, z.object({ password: z.string().min(1).max(256) }));
    await restoreBackup(deps, c.req.param('name'), async tx => {
      const [owner] = await tx.query<{ password_hash: string }>(`
        select password_hash from users u join sessions s on s.user_id=u.id
        where u.id=$1 and active and role='owner' and s.token_hash=$2 and s.expires_at>now()`,
      [currentUser(c).id, sessionHash(c, config)]);
      if (!owner || !await verifyPassword(password, owner.password_hash)) {
        throw new HttpError(403, 'wrong_password', 'Check your owner password and try again.');
      }
    });
    cookie(c, config, '');
    return c.json({ ok: true });
  });
  return app;
}
