/**
 * Cold start: how long a fresh process takes to import the app and build it against an already-migrated database,
 * and how many SQL statements start-up sends (each one a round trip on Neon). Run it twice against the same data
 * directory: the first run creates and migrates it, the second is the cold start every deployed instance pays.
 *
 *   DATA_DIR=/tmp/bw-cold pnpm --filter @bw/api exec tsx bench/cold-start.bench.ts
 */
const t0 = performance.now();
const { buildApp } = await import('../src/app.js');
const imported = performance.now() - t0;
const db = await import('../src/db/database.js');
let statements = 0;
// Count statements by wrapping the PGlite factory's transactions.
const create = db.createPgliteDatabase;
const dir = `${process.env.DATA_DIR ?? '/tmp/bw-cold'}/pglite`;
const t1 = performance.now();
const raw = await create(dir);
const opened = performance.now() - t1;
const counted: typeof raw = { ...raw, tx: (ctx, fn) => raw.tx(ctx, (sql) => fn({ query: (text, params) => { statements++; return sql.query(text, params); } })) };
const t2 = performance.now();
await db.migrate(counted);
const migrated = performance.now() - t2;
const migrateStatements = statements;
await raw.close();
const t3 = performance.now();
const { app } = await buildApp({ env: 'test', pgliteDir: dir, storageDir: `${dir}-objects`, outboxDir: `${dir}-outbox` });
const built = performance.now() - t3;
await app.close();
console.log(JSON.stringify({ importMs: Math.round(imported), openDbMs: Math.round(opened), migrateMs: Math.round(migrated), migrateStatements, buildAppMs: Math.round(built) }));
