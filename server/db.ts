import { createHash } from 'node:crypto';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { rootCertificates } from 'node:tls';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import type { Config, Db, Tx } from './context.ts';

function int8(value: string) {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new RangeError('Integer exceeds safe range');
  return n;
}
const parsers = {
  20: int8,
  1082: (value: string) => value,
  1184: (value: string) => new Date(value).toISOString(),
};
for (const [oid, parse] of Object.entries(parsers)) pg.types.setTypeParser(Number(oid), parse);

async function migrate(db: Db) {
  try {
    const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
    await db.transaction(async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(4100, 1)');
      await tx.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
      if (!(await tx.query('SELECT version FROM schema_migrations WHERE version = 1')).length) {
        // Migration one consists of plain table and index definitions.
        for (const statement of sql.replace(/--.*$/gm, '').split(';')) {
          if (statement.trim()) await tx.query(statement);
        }
        await tx.query('INSERT INTO schema_migrations(version) VALUES (1)');
      }
    });
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

function embedded(engine: PGlite, unlock?: () => Promise<void>): Db {
  return {
    storage: 'local',
    async query<T>(sql: string, params?: unknown[]) {
      return (await engine.query<T>(sql, params)).rows;
    },
    transaction(fn, options) {
      return engine.transaction(async client => {
        if (options?.isolation) await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        return fn({ async query<T>(sql: string, params?: unknown[]) {
          return (await client.query<T>(sql, params)).rows;
        } });
      });
    },
    async close() {
      try { await engine.close(); } finally { await unlock?.(); }
    },
  };
}

export function openMemoryDb(): Promise<Db> {
  return migrate(embedded(new PGlite('memory://', { parsers })));
}

/**
 * Stops two servers opening one database folder. The operating system owns the lock (a named pipe, or a socket
 * outside Windows), so it goes away with the process however that ends: a crash or power cut never blocks the next start.
 */
async function acquire(dir: string): Promise<() => Promise<void>> {
  const windows = process.platform === 'win32';
  const key = createHash('sha256').update(windows ? dir.toLowerCase() : dir).digest('hex').slice(0, 24);
  const path = windows ? `\\\\.\\pipe\\al-ahad-${key}` : join(tmpdir(), `al-ahad-${key}.sock`);
  for (let retried = false; ; retried = true) {
    const server = createServer(socket => socket.destroy());
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(path, resolve);
      });
      server.unref();
      return () => new Promise(resolve => server.close(() => resolve()));
    } catch (error) {
      if (!['EADDRINUSE', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      if (windows || retried || await answers(path)) throw new Error('Database folder already in use');
      await unlink(path).catch(() => {});
    }
  }
}

const answers = (path: string) => new Promise<boolean>(resolve => {
  const socket = connect(path, () => { socket.destroy(); resolve(true); });
  socket.once('error', () => resolve(false));
});

async function cloud(url: string, caFile: string | null): Promise<Db> {
  const connection = new URL(url);
  // pg connection-string SSL options can override the entire ssl object.
  for (const key of [...connection.searchParams.keys()]) {
    if (/^(ssl|uselibpqcompat)/i.test(key)) connection.searchParams.delete(key);
  }
  const ca = caFile ? [...rootCertificates, await readFile(caFile, 'utf8')] : undefined;
  const pool = new pg.Pool({
    connectionString: connection.href, ssl: { rejectUnauthorized: true, ca },
    max: 10, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000,
    statement_timeout: 60000, idle_in_transaction_session_timeout: 60000,
  });
  pool.on('error', () => console.error('A database connection was lost.'));
  const executor = (client: pg.Pool | pg.PoolClient): Tx => ({
    async query<T>(sql: string, params?: unknown[]) {
      return (await client.query(sql, params)).rows as T[];
    },
  });
  return migrate({
    storage: 'cloud', ...executor(pool), close: () => pool.end(),
    async transaction(fn, options) {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query(options?.isolation ? 'BEGIN ISOLATION LEVEL REPEATABLE READ' : 'BEGIN');
        const result = await fn(executor(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch { broken = true; }
        throw error;
      } finally { client.release(broken); }
    },
  });
}

export async function openDb(config: Config): Promise<Db> {
  if (config.databaseUrl) return cloud(config.databaseUrl, config.databaseCaFile);
  const dir = resolve(config.dataDir);
  await mkdir(dir, { recursive: true });
  const unlock = await acquire(dir);
  let engine: PGlite;
  try { engine = new PGlite(dir, { parsers }); }
  catch (error) { await unlock(); throw error; }
  return migrate(embedded(engine, unlock));
}
