/**
 * Removes test data only (beta readiness, item 10): the accounts, businesses and listings marked as test, what hangs
 * off them, and the test listings' photo files. Real sellers' listings, accounts and photos are never touched; if
 * the reset would remove anything real it refuses and deletes nothing.
 *
 *   pnpm --filter @bw/api test-data:reset            # dry run: shows what would go
 *   pnpm --filter @bw/api test-data:reset --yes      # deletes
 *
 * Point DATABASE_URL at the database to change (without it, the local development database is used). In production
 * it also needs the owner's written go-ahead, recorded in the audit log: --owner-approved "<name, date, where>".
 */
import { parseArgs } from 'node:util';
import { loadConfig } from '../config.js';
import { createPgDatabase, createPgliteDatabase } from '../db/database.js';
import { createBlobStorage, createLocalStorage } from '../platform/platform.js';
import { resetTestData } from '../modules/test-data.js';

async function main() {
  const { values } = parseArgs({ options: { yes: { type: 'boolean', default: false }, 'owner-approved': { type: 'string' } } });
  const config = loadConfig();
  const dryRun = !values.yes;
  if (!dryRun && config.env === 'production' && !(values['owner-approved'] ?? '').trim()) {
    console.error('Refused: a reset in production needs the owner\'s written go-ahead: --owner-approved "<name, date, where>".');
    process.exit(2);
  }
  const db = config.databaseUrl ? await createPgDatabase(config.databaseUrl) : await createPgliteDatabase(config.pgliteDir);
  console.log(`Database: ${config.databaseUrl ? 'Postgres (DATABASE_URL)' : 'local development database'} (${config.env})`);
  try {
    const r = await resetTestData({ db, storage: config.storage === 'blob' ? await createBlobStorage() : createLocalStorage(config.storageDir) }, { dryRun, approvedBy: values['owner-approved'] });
    const tables = Object.entries(r.rows).map(([t, n]) => `  ${t}: ${n}`).join('\n') || '  (no test data)';
    if (!r.ok) {
      console.error(`Refused, nothing deleted:\n${r.problems.map((p) => `  - ${p}`).join('\n')}`);
      process.exitCode = 1;
    } else {
      console.log(`${r.deleted ? 'Deleted' : 'Dry run, would delete'}:\n${tables}\n  photos: ${r.photos}${r.deleted ? '' : '\nRun again with --yes to delete.'}`);
    }
  } finally {
    await db.close();
  }
}

await main();
