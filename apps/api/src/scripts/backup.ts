/**
 * Backups by hand (the worker makes one a day by itself when deployed).
 *
 *   pnpm --filter @bw/api backup:run                                   # make a backup now
 *   pnpm --filter @bw/api backup:restore --key backups/db/<file>.knbk  # dry check of a backup: opens it, shows counts
 *   pnpm --filter @bw/api backup:restore --key … --yes                 # load it into the EMPTY database at DATABASE_URL
 *
 * The backup is read from the configured storage (the same Blob store when BLOB_* is set) and decrypted with
 * BACKUP_KEY. A restore only goes into a database with no accounts: create a fresh Neon branch or database, point
 * DATABASE_URL at it, and run this; it migrates the database first. Photos are copied back into the same storage.
 */
import { parseArgs } from 'node:util';
import { loadConfig } from '../config.js';
import { createPgDatabase, createPgliteDatabase, migrate } from '../db/database.js';
import { createBlobStorage, createLocalStorage } from '../platform/platform.js';
import { openBackup, restoreBackup, runBackup } from '../modules/backups.js';

async function main() {
  const command = process.argv[2];
  const { values } = parseArgs({ args: process.argv.slice(3), options: { key: { type: 'string' }, yes: { type: 'boolean', default: false } } });
  const config = loadConfig();
  if (!config.backups.secret) { console.error('Set BACKUP_KEY first.'); process.exit(2); }
  const storage = config.storage === 'blob' ? await createBlobStorage() : createLocalStorage(config.storageDir);
  const db = config.databaseUrl ? await createPgDatabase(config.databaseUrl) : await createPgliteDatabase(config.pgliteDir);
  console.log(`Database: ${config.databaseUrl ? 'Postgres (DATABASE_URL)' : 'local development database'} (${config.env}); storage: ${storage.kind}`);
  try {
    if (command === 'run') {
      await migrate(db);
      const r = await runBackup({ db, storage, config }, { force: true });
      console.log('dump' in r && r.dump ? `Backed up ${r.dump.rows} rows from ${r.dump.tables} tables to ${r.dump.key} (${r.dump.bytes} bytes); copied ${r.photos.copied} photos.` : JSON.stringify(r));
    } else if (command === 'restore') {
      if (!values.key) { console.error('Give --key backups/db/<file>.knbk'); process.exitCode = 2; return; }
      if (!values.yes) {
        const sealed = await storage.read(values.key);
        if (!sealed) { console.error(`No backup at ${values.key}`); process.exitCode = 1; return; }
        const doc = openBackup(sealed, config.backups.secret);
        const rows = Object.entries(doc.tables).filter(([, t]) => t.rows.length).map(([n, t]) => `  ${n}: ${t.rows.length}`).join('\n');
        console.log(`Backup of ${doc.createdAt}, ${doc.migrations.length} migrations:\n${rows}\nRun again with --yes to load it into the empty database.`);
        return;
      }
      await migrate(db);
      const r = await restoreBackup({ db, from: storage, to: storage, secret: config.backups.secret, key: values.key });
      const total = Object.values(r.rows).reduce((a, b) => a + b, 0);
      console.log(`Restored ${total} rows (backup of ${r.createdAt}) and ${r.files} photo files.`);
    } else {
      console.error('Usage: backup.ts run | restore --key <key> [--yes]');
      process.exitCode = 2;
    }
  } finally {
    await db.close();
  }
}

await main();
