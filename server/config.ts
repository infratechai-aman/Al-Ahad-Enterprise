import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Config } from './context.ts';

export function loadConfig(): Config {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const env = process.env;
  const port = Number(env.PORT || 4100);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const url = env.PUBLIC_URL ? new URL(env.PUBLIC_URL) : null;
  if (url && (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
    url.pathname !== '/' || url.search || url.hash)) throw new Error('Invalid PUBLIC_URL');
  return {
    port, host: env.HOST || '127.0.0.1', databaseUrl: env.DATABASE_URL || null,
    databaseCaFile: env.DATABASE_CA_FILE || null, dataDir: resolve(env.DATA_DIR || 'data'),
    backupDir: resolve(env.BACKUP_DIR || 'backups'), publicUrl: url?.origin ?? null,
    setupToken: env.SETUP_TOKEN || null,
  };
}
