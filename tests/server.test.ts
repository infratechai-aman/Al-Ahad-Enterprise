import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.ts';
import type { Config } from '../server/context.ts';
import { openDb } from '../server/db.ts';
import { todayIST } from '../shared/format.ts';
import { testApp } from './helpers.ts';

describe('database folder lock', () => {
  it('refuses a second server and is free again after closing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aae-lock-'));
    const config = { databaseUrl: null, databaseCaFile: null, dataDir: join(dir, 'data') } as Config;
    try {
      const first = await openDb(config);
      await expect(openDb(config)).rejects.toThrow('Database folder already in use');
      await first.close();
      const again = await openDb(config);
      expect(await again.query('SELECT version FROM schema_migrations')).toEqual([{ version: 1 }]);
      await again.close();
    } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5 }); }
  });
});

describe('requests', () => {
  let ctx: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => { ctx = await testApp(); });
  afterAll(async () => { await ctx?.close(); });

  it('accepts the shop computer and PUBLIC_URL, and nothing else', async () => {
    const app = createApp({ db: ctx.db, config: { ...ctx.config, publicUrl: 'https://shop.example.com' } });
    const login = async (origin?: string) => (await app.request('http://localhost:4100/api/login', {
      method: 'POST', body: JSON.stringify({ username: 'nobody', password: 'wrong-password' }),
      headers: { 'content-type': 'application/json', ...(origin && { origin }) },
    })).status;
    expect(await login('http://localhost:4100')).toBe(401);
    expect(await login('https://shop.example.com')).toBe(401);
    expect(await login('https://evil.example.com')).toBe(403);
    expect(await login('null')).toBe(403);
    expect(await login()).toBe(403);
  });

  it('does not count stock returned to the supplier as a loss', async () => {
    const today = todayIST();
    const product = (await ctx.owner('POST', '/api/products', { name: 'Return test', variety: '', unit: 'kg', hsn: '',
      gstRate: 0, price: 1000, lowStockQty: 0, notes: '' })).body;
    const path = '/api/products/' + product.id;
    const { batches } = (await ctx.owner('POST', path + '/batches', { batchNo: 'R1', receivedOn: today, expiryOn: null,
      qty: 5000, cost: 40000, supplier: '' })).body;
    const adjust = (reason: string) => ctx.owner('POST', path + '/adjust', { batchId: batches[0].id, qtyDelta: -1000, reason, note: 'x' });
    const loss = async () => (await ctx.owner('GET', `/api/reports?from=${today}&to=${today}`)).body.stockLoss;
    const before = await loss();
    expect((await adjust('Returned to supplier')).status).toBe(200);
    expect(await loss()).toBe(before);
    expect((await adjust('Damaged')).status).toBe(200);
    expect(await loss()).toBe(before + 40000);
  });
});
