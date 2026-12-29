import type { PGlite } from '@electric-sql/pglite';
import type { Db } from './context.ts';

function int8(value: string) {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new RangeError('Integer exceeds safe range');
  return n;
}
export const parsers = {
  20: int8,
  1082: (value: string) => value,
  1184: (value: string) => new Date(value).toISOString(),
};

/** Wraps the embedded PostgreSQL. Used on the shop computer, and inside the browser for the demo. */
export function embedded(engine: PGlite, unlock?: () => Promise<void>): Db {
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
