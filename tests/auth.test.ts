import { afterAll, beforeAll, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { freshApp, origin, ownerCredentials, staffCredentials } from './helpers.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
const setup = { ...ownerCredentials, name: 'Owner', businessName: 'Dates' };
beforeAll(async () => { ctx = await freshApp(); });
afterAll(async () => { await ctx?.close(); });

it('rejects foreign, missing and non-JSON requests and sets headers even on errors', async () => {
  for (const [source,type,status] of [['https://other.test','application/json',403],['','application/json',403],
    [origin,'text/plain',415]] as const) {
    const res = await ctx.app.request(origin+'/api/setup',{ method: 'POST', headers: { origin: source,'content-type': type } });
    expect(res.status).toBe(status);
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  }
  expect((await ctx.client()('POST','/api/login',{ junk: 'a'.repeat(1024*1024) })).status).toBe(413);
});
it('requires a direct local connection or configured public setup token, then creates exactly one owner', async () => {
  const { app,config,client,db } = ctx;
  expect((await client()('GET','/api/session')).body).toEqual({ state: 'setup', needsSetupToken: false });
  const request = { method: 'POST',headers: { origin,'content-type': 'application/json' },body: JSON.stringify(setup) };
  expect((await app.request(origin+'/api/setup',request,{ incoming: { socket: { remoteAddress: '192.168.0.2' } } })).status).toBe(403);
  config.publicUrl = 'https://shop.test';
  config.setupToken = 'secret';
  const remote = { ...request,headers: { ...request.headers,origin: config.publicUrl } };
  expect((await app.request('/api/setup',remote)).status).toBe(403);
  config.publicUrl = null;
  config.setupToken = null;
  const results = await Promise.all([client()('POST','/api/setup',setup),client()('POST','/api/setup',setup)]);
  expect(results.map(r => r.status).sort()).toEqual([200,409]);
  const cookie = results.find(r => r.status === 200)!.res.headers.get('set-cookie')!;
  expect(cookie).toMatch(/^shop_4100=[a-f0-9]{64};/);
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('SameSite=Strict');
  const token = cookie.split(';')[0]!.split('=')[1]!;
  const [row] = await db.query('SELECT token_hash FROM sessions');
  expect(row?.token_hash).toBe(createHash('sha256').update(token).digest('hex'));
});
it('protects the last owner and revokes other sessions on password change', async () => {
  const first = ctx.client(), second = ctx.client();
  const login = await first('POST','/api/login',ownerCredentials);
  expect(login.body.user).not.toHaveProperty('password_hash');
  await second('POST','/api/login',ownerCredentials);
  const path = '/api/users/'+login.body.user.id;
  for (const patch of [{ active: false },{ role: 'staff' }]) expect((await first('PATCH',path,patch)).status).toBe(409);
  expect((await first('POST','/api/users',{ ...staffCredentials,name: 'Counter',role: 'staff' })).status).toBe(200);
  const staff = ctx.client();
  await staff('POST','/api/login',staffCredentials);
  for (const url of ['users','reports','backups']) expect((await staff('GET','/api/'+url)).status).toBe(403);
  expect((await staff('PUT','/api/settings',{})).status).toBe(403);
  expect((await first('POST','/api/password',{ current: ownerCredentials.password,next: 'changed-password' })).status).toBe(200);
  expect((await second('GET','/api/settings')).status).toBe(401);
  expect((await first('GET','/api/settings')).status).toBe(200);
  const logout = await first('POST','/api/logout');
  expect(logout.res.headers.getSetCookie()).toHaveLength(1);
  expect(logout.res.headers.get('set-cookie')).toContain('Max-Age=0');
  expect((await first('GET','/api/session')).body.state).toBe('signed_out');
});
it('rate limits failures even for an unknown username', async () => {
  const client = ctx.client();
  for (let i = 0; i < 6; i++) {
    expect((await client('POST','/api/login',{ username: 'nobody',password: 'incorrect' })).status).toBe(i < 5 ? 401 : 429);
  }
});
