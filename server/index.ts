import { serve } from '@hono/node-server';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createApp } from './app.ts';
import { startBackupSchedule } from './backup.ts';
import { loadConfig } from './config.ts';
import type { Config, Db } from './context.ts';
import { openDb } from './db.ts';

export async function startServer(config: Config, db: Db) {
  const deps = { db, config };
  const app = createApp(deps);
  const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port });
  await new Promise<void>((resolve,reject) => {
    server.once('error',reject);
    server.once('listening',() => {
      server.off('error',reject);
      resolve();
    });
  });
  if (!existsSync('./dist/index.html')) console.log('The interface is not built yet. Run: npm run build');
  const stopBackups = startBackupSchedule(deps);
  const host = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;
  console.log('Open http://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + config.port);
  if (config.host === '0.0.0.0') {
    for (const addresses of Object.values(networkInterfaces())) {
      for (const address of addresses ?? []) {
        if (address.family === 'IPv4' && !address.internal) console.log('On your phone: http://' + address.address + ':' + config.port);
      }
    }
  }
  console.log('Data stored in ' + (db.storage === 'cloud' ? 'cloud PostgreSQL' : config.dataDir));
  let closing: Promise<void> | undefined;
  function shutdown() {
    closing ??= new Promise<void>(resolve => server.close(() => resolve())).then(async () => {
      stopBackups();
      await db.close();
      process.off('SIGINT',onSignal);
      process.off('SIGTERM',onSignal);
      process.off('SIGHUP',onSignal);
    });
    return closing;
  }
  function onSignal() {
    void shutdown().catch(() => {
      console.error('The database could not close cleanly.');
      process.exitCode = 1;
    });
  }
  process.on('SIGINT',onSignal);
  process.on('SIGTERM',onSignal);
  process.on('SIGHUP',onSignal); // Windows sends this when the window is closed.
  return shutdown;
}

/** Starts the real shop from .env. Returns false, with the reason printed, when it cannot. */
export async function run() {
  try {
    const config = loadConfig();
    const db = await openDb(config);
    try { await startServer(config,db); }
    catch (error) { await db.close(); throw error; }
    return true;
  } catch (error) {
    console.error(error instanceof Error && error.message === 'Database folder already in use'
      ? 'The database is open in another process. Close it first.'
      : 'Could not start the shop. ' + (error instanceof Error ? error.message : 'Check the port, database settings and folder permissions.'));
    process.exitCode = 1;
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
