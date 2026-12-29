import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { z } from 'zod';
import type { Backup, BackupStatus } from '../shared/types.ts';
import { HttpError } from './context.ts';
import type { Db, Deps, Tx } from './context.ts';
import { businessSchema } from './validate.ts';

const compress = promisify(gzip);
const decompress = promisify(gunzip);
const day = 86400000;
const hour = 3600000;
const maxFileSize = 100 * 1024 * 1024;
const maxJsonSize = 256 * 1024 * 1024;
const tables = ['schema_migrations', 'users', 'settings', 'counters', 'products', 'batches', 'customers',
  'invoices', 'invoice_lines', 'invoice_line_batches', 'stock_movements', 'payments', 'payment_allocations', 'expenses'] as const;
const table = z.enum(tables);
const archive = z.strictObject({
  version: z.literal(1),
  createdAt: z.iso.datetime(),
  counts: z.record(table, z.int().nonnegative()),
  tables: z.record(table, z.array(z.record(z.string(), z.unknown()))),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
type Content = Omit<z.infer<typeof archive>, 'sha256'>;
const checksum = (data: Content) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const invalid = () => new HttpError(400, 'invalid_backup', 'This backup is damaged or incompatible. Choose another file.');
const tooLarge = () => new HttpError(413, 'backup_too_large', 'This backup exceeds the supported size.');

async function verify(file: Buffer) {
  if (file.length > maxFileSize) throw tooLarge();
  try {
    const json = await decompress(file, { maxOutputLength: maxJsonSize });
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
    const { sha256, ...content } = parsed;
    if (checksum(content) !== sha256) throw invalid();
    const data = archive.parse(parsed);
    for (const key of tables) {
      if (data.counts[key] !== data.tables[key].length) throw invalid();
    }
    const { schema_migrations, users, settings } = data.tables;
    if (schema_migrations.length !== 1 || schema_migrations[0]?.version !== 1) throw invalid();
    if (users.length && (!users.some(u => u.role === 'owner' && u.active === true &&
        typeof u.password_hash === 'string' && /^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/.test(u.password_hash))
      || settings.length !== 1 || !businessSchema.safeParse(settings[0]?.business).success)) throw invalid();
    return data;
  } catch {
    throw invalid();
  }
}

// Keep list and retention scans independent of database size.
const pattern = /^aae-(auto|manual|before-restore|imported)-(\d{13})-(\d{1,10})-([a-f0-9]{32})\.json\.gz$/;
const validName = z.string().regex(pattern);

async function save(folder: string, kind: Backup['kind'], data: Content, file: Buffer): Promise<Backup> {
  if (file.length > maxFileSize) throw tooLarge();
  const rows = Object.values(data.counts).reduce((sum, n) => sum + n, 0);
  const name = `aae-${kind}-${Date.parse(data.createdAt)}-${rows}-${randomUUID().replaceAll('-', '')}.json.gz`;
  if (!validName.safeParse(name).success) throw invalid();
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, name);
  const temp = path + '.tmp';
  try {
    await writeFile(temp, file, { flag: 'wx', mode: 0o600, flush: true });
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
  return { name, kind, createdAt: data.createdAt, rows, size: file.length };
}

async function list(folder: string): Promise<Backup[]> {
  const files: Backup[] = [];
  await mkdir(folder, { recursive: true, mode: 0o700 });
  for (const name of await readdir(folder)) {
    const match = pattern.exec(name);
    if (!match) continue;
    const info = await lstat(join(folder, name)).catch(() => null);
    if (!info?.isFile()) continue;
    files.push({ name, size: info.size, kind: match[1] as Backup['kind'],
      createdAt: new Date(Number(match[2])).toISOString(), rows: Number(match[3]) });
  }
  return files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function readBackup(folder: string, name: string) {
  if (!validName.safeParse(name).success) throw new HttpError(400, 'invalid_name', 'Choose a backup from the list.');
  const path = join(folder, name);
  const info = await lstat(path).catch(() => null);
  if (!info?.isFile()) throw new HttpError(404, 'missing_backup', 'This backup could not be found.');
  if (info.size > maxFileSize) throw tooLarge();
  return readFile(path);
}

export async function importBackup(folder: string, file: Buffer) {
  return save(folder, 'imported', await verify(file), file);
}

async function snapshot(tx: Tx, folder: string, kind: Backup['kind']) {
  const data: Content = { version: 1, createdAt: new Date().toISOString(),
    counts: {} as Content['counts'], tables: {} as Content['tables'] };
  for (const key of tables) {
    // PostgreSQL's JSON encoder preserves microseconds lost through JS Date.
    const rows = await tx.query<{ value: Record<string, unknown> }>(`select row_to_json(t) as value from ${key} t`);
    data.tables[key] = rows.map(row => row.value);
    data.counts[key] = rows.length;
  }
  const json = JSON.stringify({ ...data, sha256: checksum(data) });
  if (Buffer.byteLength(json) > maxJsonSize) throw tooLarge();
  return save(folder, kind, data, await compress(json));
}

export async function createBackup({ db, config }: Deps, kind: Backup['kind']): Promise<Backup> {
  const file = await db.transaction(tx => snapshot(tx, config.backupDir, kind), { isolation: 'repeatable read' });
  if (kind === 'auto') {
    const automatic = (await list(config.backupDir)).filter(b => b.kind === 'auto');
    for (const old of automatic.slice(30)) await unlink(join(config.backupDir, old.name));
  }
  return file;
}

const restoring = new WeakSet<Db>();

export async function restoreBackup({ db, config }: Deps, name: string, authorize: (tx: Tx) => Promise<void>) {
  if (restoring.has(db)) throw new HttpError(409, 'restoring', 'A restore is already underway.');
  restoring.add(db);
  try {
    const data = await verify(await readBackup(config.backupDir, name));
    await db.transaction(async tx => {
      // Lock before the first snapshot read, closing the gap between the safety copy and replacement.
      await tx.query(`lock table sessions, ${tables.join(', ')} in exclusive mode`);
      await authorize(tx);
      await snapshot(tx, config.backupDir, 'before-restore');
      try {
        await tx.query('delete from sessions');
        for (const key of tables.toReversed()) await tx.query(`delete from ${key}`);
        for (const key of tables) {
          const rows = data.tables[key];
          if (!rows.length) continue;
          await tx.query(`insert into ${key} select * from json_populate_recordset(null::${key}, $1::json)`,
            [JSON.stringify(rows)]);
        }
        // ALTER ... RESTART rolls back with the transaction, unlike setval.
        for (const key of ['stock_movements', 'payment_allocations']) {
          const [row] = await tx.query<{ next: number }>(`select coalesce(max(id),0)+1 as next from ${key}`);
          if (!row || !Number.isSafeInteger(row.next) || row.next < 1) throw invalid();
          await tx.query(`alter table ${key} alter column id restart with ${row.next}`);
        }
      } catch {
        throw invalid();
      }
    }, { isolation: 'repeatable read' });
  } finally {
    restoring.delete(db);
  }
}

type Schedule = { nextAt: number; lastError: string | null };
const schedules = new WeakMap<Db, Schedule>();
const failure = 'Automatic backup failed. Check the backup folder and free disk space. The next try is within an hour.';

export async function backupStatus({ db, config }: Deps): Promise<BackupStatus> {
  const folder = config.backupDir;
  const schedule = schedules.get(db);
  let backups: Backup[];
  try { backups = await list(folder); }
  catch {
    if (!schedule?.lastError) throw new HttpError(500, 'backup_folder', 'Cannot open the backup folder.');
    backups = [];
  }
  const lastAt = backups.find(b => b.kind !== 'imported')?.createdAt ?? null;
  return { folder, backups, lastAt, lastError: schedule?.lastError ?? null,
    nextAt: new Date(schedule?.nextAt ?? Date.now() + day).toISOString() };
}

export function startBackupSchedule(deps: Deps): () => void {
  const state: Schedule = { nextAt: Date.now(), lastError: null };
  schedules.set(deps.db, state);
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  async function run(startup: boolean) {
    try {
      if (startup) {
        const last = (await list(deps.config.backupDir)).find(b => b.kind === 'auto');
        if (last) state.nextAt = Math.min(Date.now(), Date.parse(last.createdAt)) + day;
      }
      if (!stopped && state.nextAt <= Date.now()) {
        await createBackup(deps, 'auto');
        state.lastError = null;
        state.nextAt = Date.now() + day;
      }
    } catch {
      state.lastError = failure;
      state.nextAt = Date.now() + hour;
    }
    if (!stopped) timer = setTimeout(() => void run(false), Math.max(1, state.nextAt - Date.now())).unref();
  }
  void run(true);
  return () => { stopped = true; clearTimeout(timer); };
}
