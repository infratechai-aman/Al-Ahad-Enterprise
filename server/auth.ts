import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { generateCookie, getCookie } from 'hono/cookie';
import type { User } from '../shared/types.ts';
import type { Config, Tx } from './context.ts';
import { HttpError } from './context.ts';

export const columns = 'u.id,u.name,u.username,u.role,u.active,u.created_at AS "createdAt"';
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (err, key) => err ? reject(err) : resolve(key));
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return 'scrypt:' + salt + ':' + (await derive(password, salt)).toString('hex');
}

export async function verifyPassword(password: string, stored: string) {
  const [scheme, salt, hash] = stored.split(':');
  const actual = await derive(password, salt || '0'.repeat(32));
  const expected = Buffer.from(hash || '0'.repeat(128), 'hex');
  return expected.length === actual.length && timingSafeEqual(actual, expected) && scheme === 'scrypt';
}

export function remote(c: Context): string {
  return c.env?.incoming?.socket?.remoteAddress ?? 'unknown';
}
const local = (host: string) => ['localhost', '127.0.0.1', '[::1]', '::1', '::ffff:127.0.0.1'].includes(host);
export function needsToken(config: Config) {
  return !!config.publicUrl && !local(new URL(config.publicUrl).hostname);
}
export function checkSetup(c: Context, config: Config, token?: string) {
  if (needsToken(config)) {
    if (token && config.setupToken && timingSafeEqual(Buffer.from(digest(token)), Buffer.from(digest(config.setupToken)))) return;
    throw new HttpError(403, 'setup_token', 'Check the setup token configured on the server.');
  }
  if (!local(remote(c)) || !local(new URL(c.req.url).hostname) || c.req.header('forwarded') ||
    c.req.header('x-forwarded-for') || c.req.header('x-real-ip')) {
    throw new HttpError(403, 'local_only', 'Complete setup on the server computer using localhost.');
  }
}

export function loginLimiter() {
  const attempts = new Map<string, { count: number; until: number }>();
  const windowMs = 15 * 60 * 1000;
  let nextCleanup = 0;
  return (c: Context, username: string) => {
    const now = Date.now();
    if (now >= nextCleanup) {
      for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
      nextCleanup = now + 60000;
    }
    function reserve(key: string, limit: number) {
      let entry = attempts.get(key);
      if (!entry || entry.until <= now) {
        entry = { count: 0, until: now + windowMs };
        attempts.set(key, entry);
      }
      if (entry.count >= limit) throw new HttpError(429, 'login_limit', 'Too many sign-in attempts. Try again in 15 minutes.');
      entry.count++;
      return entry;
    }
    const address = reserve('ip:' + remote(c), 30);
    const account = reserve('user:' + username, 5);
    return () => { address.count--; account.count--; };
  };
}

const lifetime = 30 * 86400;
// Cookies ignore the port, so the demo and the real shop on one computer need different names.
const cookieName = (config: Config) => 'shop_' + config.port;
export function sessionHash(c: Context, config: Config) {
  const token = getCookie(c, cookieName(config));
  return token ? digest(token) : null;
}
export function cookie(c: Context, config: Config, token: string) {
  // Logout or restore must replace the sliding renewal in this same response.
  c.header('Set-Cookie', generateCookie(cookieName(config), token, {
    path: '/', httpOnly: true, sameSite: 'Strict', maxAge: token ? lifetime : 0,
    secure: c.req.url.startsWith('https:') || !!config.publicUrl?.startsWith('https:'),
  }));
}
export async function newSession(tx: Tx, user: User) {
  const token = randomBytes(32).toString('hex');
  await tx.query('DELETE FROM sessions WHERE expires_at <= now()');
  await tx.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '30 days')",
    [digest(token), user.id]);
  return token;
}
export async function authenticate(c: Context, tx: Tx, config: Config) {
  const token = getCookie(c, cookieName(config));
  if (!token) return;
  const [user] = await tx.query<User>(`UPDATE sessions s SET expires_at=now()+interval '30 days'
    FROM users u WHERE s.user_id=u.id AND u.active AND s.token_hash=$1 AND s.expires_at>now()
    RETURNING ${columns}`, [digest(token)]);
  if (user) cookie(c, config, token);
  return user;
}
