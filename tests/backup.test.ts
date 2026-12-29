import { createHash, randomUUID } from 'node:crypto';
import { copyFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { backupStatus, createBackup, restoreBackup, startBackupSchedule } from '../server/backup.ts';
import type { Db } from '../server/context.ts';
import { todayIST } from '../shared/format.ts';
import type { Backup } from '../shared/types.ts';
import { origin, ownerCredentials, testApp } from './helpers.ts';

async function snapshot(db: Db) {
  const tables = await db.query<{ tablename: string }>(
    "select tablename from pg_tables where schemaname='public' and tablename <> 'sessions' order by tablename");
  const data: Record<string, unknown[]> = {};
  for (const { tablename } of tables) {
    data[tablename] = await db.query(`select row_to_json(t)::text row from ${tablename} t order by 1`);
  }
  return data;
}

it('moves a populated shop to another installation and restores every table, counters and identities', async () => {
  const source = await testApp();
  const date = todayIST();
  const password = { password: ownerCredentials.password };
  let expected: Record<string, unknown[]>;
  let file: Buffer;
  let invoice: Record<string, unknown>;
  try {
    async function post(path: string, input: unknown) {
      const result = await source.owner('POST', '/api/' + path, input);
      expect(result.res.ok, JSON.stringify(result.body)).toBe(true);
      return result.body;
    }
    const product = await post('products', { name: 'Medjool', variety: '', unit: 'kg', hsn: '080410',
      gstRate: 0, price: 10000, lowStockQty: 0, notes: '' });
    await post('products/' + product.id + '/batches', { batchNo: '01', receivedOn: date,
      expiryOn: null, qty: 10000, cost: 2500, supplier: 'Wholesale' });
    const customer = await post('customers', { name: 'Buyer', phone: '', address: '', notes: '',
      stateCode: '', gstin: '', openingBalance: 125 });
    invoice = { date, customerId: customer.id, walkInName: '', walkInPhone: '', dueOn: null, notes: '',
      lines: [{ productId: product.id, qty: 1000, price: 10000, batchId: null, discount: null }],
      discount: null, payments: [{ amount: 6000, mode: 'cash', reference: '' }] };
    for (let i = 0; i < 2; i++) await post('invoices', { ...invoice, idempotencyKey: randomUUID() });
    await post('expenses', { date, category: 'Other', paidTo: 'A', note: 'Packing', mode: 'cash', amount: 333 });
    expected = await snapshot(source.db);
    expect(Object.values(expected).every(rows => rows.length > 0)).toBe(true);
    const backup: Backup = (await post('backups', {})).backups[0];
    const download = await source.owner('GET', '/api/backups/' + backup.name + '/download');
    expect(download.res.headers.get('content-type')).toContain('application/gzip');
    file = Buffer.from(await download.res.arrayBuffer());
    const data = JSON.parse(gunzipSync(file).toString());
    expect(Object.keys(data.tables).sort()).toEqual(Object.keys(expected));
    for (const [key, rows] of Object.entries(expected)) expect(data.counts[key]).toBe(rows.length);
    await post('invoices', { ...invoice, idempotencyKey: randomUUID() });
    expect(await snapshot(source.db)).not.toEqual(expected);
    await post('backups/' + backup.name + '/restore', password);
    expect(await snapshot(source.db)).toEqual(expected);
    expect(await source.db.query('select * from sessions')).toEqual([]);
    expect((await source.staff('GET', '/api/products')).status).toBe(401);
    expect((await source.owner('GET', '/api/products')).status).toBe(401);
    const safety = (await backupStatus(source)).backups.find(b => b.kind === 'before-restore');
    expect(safety!.rows).toBeGreaterThan(backup.rows);
  } finally { await source.close(); }

  const target = await testApp();
  try {
    const login = await target.owner('POST', '/api/login', ownerCredentials);
    const cookie = login.res.headers.get('set-cookie')!.split(';')[0]!;
    const upload = (bytes: Buffer) => target.app.request(origin + '/api/backups/import', {
      method: 'POST', headers: { origin, cookie, 'content-type': 'application/gzip' }, body: new Uint8Array(bytes),
    });
    const data = JSON.parse(gunzipSync(file).toString());
    const encode = (obj: object) => gzipSync(JSON.stringify(obj));
    const signed = (obj: object) => encode({ ...obj, sha256: createHash('sha256').update(JSON.stringify(obj)).digest('hex') });
    const { sha256, ...content } = data;
    expect(sha256).toHaveLength(64);
    for (const bad of [Buffer.from('not gzip'), file.subarray(0, 50), encode({ ...data, sha256: '0'.repeat(64) }),
      signed({ ...content, version: 2 }), signed({ ...content, counts: { ...data.counts, users: 99 } })]) {
      expect((await upload(bad)).status).toBe(400);
    }
    expect(await readdir(target.config.backupDir)).toEqual([]);
    const imported = await upload(file);
    expect(imported.status).toBe(200);
    const backup: Backup = (await imported.json()).backups[0];
    expect(backup.kind).toBe('imported');
    const path = '/api/backups/' + backup.name + '/restore';
    const before = await snapshot(target.db);
    expect((await target.owner('POST', path, { password: 'incorrect' })).status).toBe(403);
    expect((await backupStatus(target)).backups).toHaveLength(1);

    // Force an FK failure after earlier tables have already been replaced.
    const disk = join(target.config.backupDir, backup.name);
    content.tables.expenses[0].created_by = randomUUID();
    await writeFile(disk, signed(content));
    expect((await target.owner('POST', path, password)).status).toBe(400);
    expect(await snapshot(target.db)).toEqual(before);
    expect((await target.staff('GET', '/api/products')).status).toBe(200);
    await writeFile(disk, file);
    expect((await target.owner('POST', path, password)).status).toBe(200);
    expect(await snapshot(target.db)).toEqual(expected);
    expect(await target.db.query('select * from sessions')).toEqual([]);
    expect((await target.owner('POST', '/api/login', ownerCredentials)).status).toBe(200);
    const next = await target.owner('POST', '/api/invoices', { ...invoice, idempotencyKey: randomUUID() });
    expect(next.body.number).toMatch(/0003$/);
    for (const table of ['stock_movements','payment_allocations']) {
      expect(await target.db.query(`select max(id) as id from ${table}`)).toEqual([{ id: expected[table]!.length + 1 }]);
    }
  } finally { await target.close(); }
});

it('restricts backup access, rejects path tricks, retains only 30 automatic files and records scheduler failures', async () => {
  const ctx = await testApp();
  const { config, owner, staff } = ctx;
  let stop: (() => void) | undefined;
  try {
    for (const method of ['GET','POST']) expect((await staff(method, '/api/backups')).status).toBe(403);
    for (const name of ['..%2Fschema.sql','C%3A%5Cdata','a%00b','a.json.gz','%252e%252e%255c']) {
      expect((await owner('GET', '/api/backups/' + name + '/download')).status).toBe(400);
      expect((await owner('POST', '/api/backups/' + name + '/restore', ownerCredentials)).status).toBe(400);
    }
    const manual = await createBackup(ctx, 'manual');
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const restoring = restoreBackup(ctx, manual.name, async () => {
      entered.resolve();
      await release.promise;
    });
    await Promise.race([entered.promise, restoring]);
    const pending = staff('GET', '/api/products');
    try {
      await expect(restoreBackup(ctx, manual.name, async () => {})).rejects.toMatchObject({ status: 409 });
    } finally {
      release.resolve();
      await restoring;
    }
    expect((await pending).status).toBe(401);
    const file = join(config.backupDir, manual.name);
    const old = Date.now() - 100000000;
    for (let i = 0; i < 31; i++) {
      const name = manual.name.replace(/manual-\d+/, 'auto-' + (old - i));
      await copyFile(file, join(config.backupDir, name));
    }
    stop = startBackupSchedule(ctx);
    await vi.waitFor(async () => {
      const { backups } = await backupStatus(ctx);
      expect(backups.filter(b => b.kind === 'auto')).toHaveLength(30);
      expect(backups).toContainEqual(manual);
    }, { timeout: 3000 });
    stop();
    const broken = { ...ctx, config: { ...config, backupDir: file } };
    stop = startBackupSchedule(broken);
    await vi.waitFor(async () => expect((await backupStatus(broken)).lastError).toBeTruthy());
    expect((await owner('GET', '/api/health')).status).toBe(200);
  } finally { stop?.(); await ctx.close(); }
});
