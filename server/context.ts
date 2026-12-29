import type { Context, MiddlewareHandler } from 'hono';
import type { User } from '../shared/types.ts';

export interface Tx {
  /** int8 comes back as number, date as 'YYYY-MM-DD', timestamptz as an ISO string, on both drivers. */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Tx {
  storage: 'cloud' | 'local';
  transaction<T>(fn: (tx: Tx) => Promise<T>, options?: { isolation?: 'repeatable read' }): Promise<T>;
  close(): Promise<void>;
}
export interface Config {
  port: number; host: string; databaseUrl: string | null; databaseCaFile: string | null;
  dataDir: string; backupDir: string; publicUrl: string | null; setupToken: string | null;
}
export interface Deps { db: Db; config: Config }
export type AppEnv = { Variables: { user: User } };

export class HttpError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 500;
  readonly code: string;
  readonly fields: Record<string, string> | undefined;
  constructor(status: HttpError['status'], code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

/** app.ts puts the signed-in user on the context before any /api route except session, setup, login and health. */
export const currentUser = (c: Context<AppEnv>): User => c.get('user');
export const ownerOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get('user').role !== 'owner') throw new HttpError(403, 'owner_only', 'Only the owner can do this.');
  await next();
};
