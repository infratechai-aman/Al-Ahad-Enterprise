import { createBackup } from '../server/backup.ts';
import { loadConfig } from '../server/config.ts';
import { openDb } from '../server/db.ts';
import { join } from 'node:path';

try {
  const config = loadConfig();
  const db = await openDb(config);
  try {
    const backup = await createBackup({ db,config },'manual');
    console.log('Backup saved to ' + join(config.backupDir,backup.name));
  } finally { await db.close(); }
} catch {
  console.error('Backup failed. Check folder permissions and database access. For an open local shop, use Backups in Settings.');
  process.exitCode = 1;
}
