import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';
import { openMemoryDb } from '../server/db.ts';
import type { Config } from '../server/context.ts';
import { randomUUID } from 'node:crypto';
import { addDays, todayIST } from '../shared/format.ts';
import type { InvoiceInput, ProductInput } from '../shared/types.ts';

export const origin = 'http://localhost';
export const ownerCredentials = { username: 'owner', password: 'owner-password' };
export const staffCredentials = { username: 'staff', password: 'staff-password' };

export const variety: ProductInput = {
  name: 'Ajwa', unit: 'kg', hsn: '080410', variety: 'Madinah', price: 50000, gstRate: 500, lowStockQty: 1000, notes: '',
};
export const buyer = {
  name: 'Rafi', phone: '9000000000', address: '', gstin: '', stateCode: '07', notes: '', openingBalance: 0,
};
export const batch = {
  batchNo: '', receivedOn: addDays(todayIST(),-60), expiryOn: null, cost: 25000, qty: 1000, supplier: 'Wholesale',
};
export function sale(productId: string, customerId: string | null = null): InvoiceInput {
  return {
    idempotencyKey: randomUUID(), date: todayIST(), customerId, walkInName: '', walkInPhone: '',
    discount: null, dueOn: null, notes: '',
    lines: [{ productId, qty: 1000, price: variety.price, discount: null, batchId: null }],
    payments: customerId ? [] : [{ mode: 'cash', amount: variety.price, reference: '' }],
  };
}

export async function freshApp() {
  const db = await openMemoryDb();
  const backupDir = await mkdtemp(join(tmpdir(), 'ahad-test-'));
  const config: Config = { host: '127.0.0.1', port: 4100, dataDir: ':memory:', backupDir,
    databaseUrl: null, databaseCaFile: null, publicUrl: null, setupToken: null };
  const app = createApp({ db, config });
  const close = async () => {
    try { await db.close(); } finally { await rm(backupDir, { recursive: true, force: true }); }
  };
  function client() {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(origin + path, {
        method, headers: { origin, cookie, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }, { incoming: { socket: { remoteAddress: '127.0.0.1' } } });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0]!;
      const json = res.headers.get('content-type')?.includes('application/json');
      return { status: res.status, body: json ? await res.clone().json() : null, res };
    };
  }
  return { app, db, config, close, client };
}

export async function testApp() {
  const ctx = await freshApp();
  const owner = ctx.client();
  const staff = ctx.client();
  try {
    const results = [
      await owner('POST', '/api/setup', { ...ownerCredentials, name: 'Owner', businessName: 'Al-Ahad Enterprise' }),
      await owner('POST', '/api/users', { ...staffCredentials, name: 'Staff', role: 'staff' }),
      await staff('POST', '/api/login', staffCredentials),
    ];
    for (const result of results) if (!result.res.ok) throw new Error(JSON.stringify(result.body));
    return { ...ctx, owner, staff };
  } catch (error) {
    await ctx.close();
    throw error;
  }
}
