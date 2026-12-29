import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { build } from 'vite';
import { todayIST } from '../shared/format.ts';
import { openMemoryDb } from '../server/db.ts';
import { embedded, parsers } from '../server/engine.ts';
import { seedDemo } from './demo.ts';

// Builds the interface with sample data that runs entirely in the browser. It needs no server and no database.
const pack = (data: Uint8Array) => promisify(gzip)(data, { level: 9 });
const tables = ['schema_migrations', 'users', 'settings', 'counters', 'products', 'batches', 'customers', 'invoices',
  'invoice_lines', 'invoice_line_batches', 'stock_movements', 'payments', 'payment_allocations', 'expenses'];

async function sampleShop() {
  const seeded = await openMemoryDb();
  await seedDemo(seeded, async () => {});
  // Copy the finished rows into a clean database: the history of making them would triple the download.
  const engine = new PGlite({ parsers });
  const db = embedded(engine);
  await engine.exec(await readFile(new URL('../server/schema.sql', import.meta.url), 'utf8') +
    ';CREATE TABLE schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  for (const table of tables) {
    const rows = await seeded.query<{ row: unknown }>(`SELECT row_to_json(t) AS row FROM ${table} t`);
    await db.query(`INSERT INTO ${table} SELECT * FROM json_populate_recordset(null::${table}, $1::json)`,
      [JSON.stringify(rows.map(r => r.row))]);
  }
  for (const table of ['stock_movements', 'payment_allocations'])
    await db.query(`SELECT setval(pg_get_serial_sequence('${table}','id'), (SELECT max(id) FROM ${table}))`);
  await seeded.close();
  await engine.exec("UPDATE pg_database SET datistemplate=false WHERE datname LIKE 'template%'");
  await engine.exec('DROP DATABASE template0');
  await engine.exec('DROP DATABASE template1');
  await engine.exec('SELECT pg_switch_wal()');
  await engine.exec('CHECKPOINT');
  const [log] = await db.query<{ current: string }>('SELECT pg_walfile_name(pg_current_wal_lsn()) AS current');
  for (const { name } of await db.query<{ name: string }>('SELECT name FROM pg_ls_waldir()'))
    if (name !== log!.current) engine.Module.FS.unlink('/pglite/data/pg_wal/' + name); // Old log kept for reuse.
  const dump = await engine.dumpDataDir('none');
  await engine.close();
  return pack(new Uint8Array(await dump.arrayBuffer()));
}

const day = todayIST();
const [shop, system] = await Promise.all([sampleShop(),
  readFile(fileURLToPath(import.meta.resolve('@electric-sql/pglite')).replace(/index\.js$/, 'pglite.data')).then(pack)]);
const name = (label: string, data: Uint8Array) => `/assets/${label}-${createHash('sha256').update(data).digest('hex').slice(0, 10)}.bin`;
const files = { shop: name('shop', shop), system: name('system', system) };
await build({ mode: 'demo', define: { DEMO: JSON.stringify({ ...files, day }) } });
await writeFile('dist-demo' + files.shop, shop);
await writeFile('dist-demo' + files.system, system);
for (const [label, data] of Object.entries({ shop, system })) console.log(`${label}: ${(data.length / 1e6).toFixed(1)} MB`);
