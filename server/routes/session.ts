import { Hono } from 'hono';
import type { User, Session } from '../../shared/types.ts';
import { authenticate, checkSetup, columns, cookie, hashPassword, loginLimiter, needsToken,
  newSession, sessionHash, verifyPassword } from '../auth.ts';
import type { AppEnv, Deps } from '../context.ts';
import { currentUser, HttpError } from '../context.ts';
import { body, loginSchema, passwordSchema, setupSchema } from '../validate.ts';
import { getBusiness } from '../store/settings.ts';
import { setup } from '../store/users.ts';

export function sessionRoutes({ db, config }: Deps) {
  const app = new Hono<AppEnv>();
  const limit = loginLimiter();
  const signedIn = async (user: User): Promise<Session> => ({
    state: 'signed_in', user, business: await getBusiness(db), storage: db.storage, publicUrl: config.publicUrl,
  });
  app.get('/session', async c => {
    const user = await authenticate(c, db, config);
    if (user) return c.json(await signedIn(user));
    if (!(await db.query('SELECT 1 FROM users LIMIT 1')).length)
      return c.json({ state: 'setup', needsSetupToken: needsToken(config) });
    return c.json({ state: 'signed_out', businessName: (await getBusiness(db)).name });
  });
  app.post('/setup', async c => {
    const input = await body(c, setupSchema);
    checkSetup(c, config, input.setupToken);
    const result = await db.transaction(async tx => {
      const user = await setup(tx, { ...input, role: 'owner' }, input.businessName);
      return { user, token: await newSession(tx, user) };
    });
    cookie(c, config, result.token);
    return c.json(await signedIn(result.user));
  });
  app.post('/login', async c => {
    const input = await body(c, loginSchema);
    const success = limit(c, input.username);
    const [record] = await db.query<{ id: string; password_hash: string }>(
      'SELECT id,password_hash FROM users WHERE username=$1 AND active', [input.username]);
    const denied = () => new HttpError(401, 'invalid_credentials', 'Check your username and password.');
    if (!await verifyPassword(input.password, record?.password_hash ?? '') || !record) throw denied();
    const result = await db.transaction(async tx => {
      const [user] = await tx.query<User>(`SELECT ${columns} FROM users u
        WHERE id=$1 AND active AND password_hash=$2 FOR SHARE`, [record.id, record.password_hash]);
      if (!user) throw denied();
      return { user, token: await newSession(tx, user) };
    });
    success();
    cookie(c, config, result.token);
    return c.json(await signedIn(result.user));
  });
  app.post('/logout', async c => {
    await db.query('DELETE FROM sessions WHERE token_hash=$1', [sessionHash(c, config)]);
    cookie(c, config, '');
    return c.json({ ok: true });
  });
  app.post('/password', async c => {
    const input = await body(c, passwordSchema);
    const user = currentUser(c);
    const success = limit(c, user.username);
    await db.transaction(async tx => {
      const [row] = await tx.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id=$1 FOR UPDATE', [user.id]);
      if (!row || !await verifyPassword(input.current, row.password_hash))
        throw new HttpError(400, 'incorrect_password', 'Check your current password.', { current: 'Incorrect password.' });
      await tx.query('UPDATE users SET password_hash=$2 WHERE id=$1', [user.id, await hashPassword(input.next)]);
      await tx.query('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2', [user.id, sessionHash(c, config)]);
    });
    success();
    return c.json({ ok: true });
  });
  return app;
}
