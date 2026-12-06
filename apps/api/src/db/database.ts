import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import pg from 'pg';
import { MIGRATIONS } from './migrations.generated.js';

/**
 * Database access. Every request runs in one transaction; signed-in requests switch to the restricted `app_user`
 * role and set `app.user_id`, so row-level security protects private data (chats, quote requests, reveals,
 * saved items, notifications, sessions) as a second layer behind the handlers (spec §7.5).
 */
export interface Sql {
  query<R = Record<string, any>>(text: string, params?: unknown[]): Promise<{ rows: R[] }>;
}

/** `staff`: the signed-in person is staff and their session passed the second factor, so `app_is_staff()` holds. */
export type TxContext = { kind: 'system' } | { kind: 'user'; userId: string; staff?: boolean };

export interface Database {
  driver: 'pglite' | 'pg';
  tx<T>(ctx: TxContext, fn: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export async function one<R = Record<string, any>>(sql: Sql, text: string, params: unknown[] = []): Promise<R | null> {
  return ((await sql.query<R>(text, params)).rows[0] as R | undefined) ?? null;
}

export async function many<R = Record<string, any>>(sql: Sql, text: string, params: unknown[] = []): Promise<R[]> {
  return (await sql.query<R>(text, params)).rows;
}

/** The `n` a counting query selects (0 when it returns no row). */
export async function count(sql: Sql, text: string, params: unknown[] = []): Promise<number> {
  return (await one<{ n: number }>(sql, text, params))?.n ?? 0;
}

export const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
export const str = (v: unknown): string | null => (v == null ? null : String(v));

async function begin(sql: Sql, ctx: TxContext) {
  if (ctx.kind === 'user') {
    await sql.query(`set local role app_user`);
    await sql.query(`select set_config('app.user_id', $1, true)`, [ctx.userId]);
    if (ctx.staff) await sql.query(`select set_config('app.staff_verified', 'on', true)`);
  }
}

export async function createPgliteDatabase(dir: string | null): Promise<Database> {
  if (dir) mkdirSync(dirname(dir), { recursive: true });
  // Loaded only when used, so deployments on Postgres never load the embedded database.
  const { PGlite } = await import('@electric-sql/pglite');
  // pg_trgm ships with PGlite: with it, local search uses the same similarity() and trigram index as Postgres in
  // production (ensureTrigram falls back to plain SQL only where the extension cannot load).
  const trgm = await import('@electric-sql/pglite/contrib/pg_trgm').then((m) => m.pg_trgm).catch(() => null);
  const db = await PGlite.create({ ...(dir ? { dataDir: dir } : {}), ...(trgm ? { extensions: { pg_trgm: trgm } } : {}) });
  let chain = Promise.resolve();
  return {
    driver: 'pglite',
    // PGlite is single-connection: serialize transactions.
    tx<T>(ctx: TxContext, fn: (sql: Sql) => Promise<T>) {
      const run = chain.then(() => db.transaction(async (t) => {
        const sql: Sql = { query: (text, params) => t.query(text, params as any[]) as any };
        await begin(sql, ctx);
        return fn(sql);
      }));
      chain = run.then(() => undefined, () => undefined);
      return run as Promise<T>;
    },
    close: () => db.close(),
  };
}

export async function createPgDatabase(url: string): Promise<Database> {
  // Serverless functions each hold a small pool; use the provider's pooled connection string in production.
  const pool = new pg.Pool({ connectionString: url, max: process.env.VERCEL ? 3 : 10, idleTimeoutMillis: 10_000 });
  return {
    driver: 'pg',
    async tx<T>(ctx: TxContext, fn: (sql: Sql) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const sql: Sql = { query: (text, params) => client.query(text, params as any[]) as any };
        await begin(sql, ctx);
        const out = await fn(sql);
        await client.query('commit');
        return out;
      } catch (e) {
        await client.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

// Migrations are embedded at build time (scripts/embed-migrations.mjs) so bundled deployments carry them.

/**
 * Fuzzy title matching uses pg_trgm's similarity() where the extension exists (managed Postgres). Embedded
 * PGlite builds cannot always load contrib extensions, so an equivalent pure-SQL similarity() is installed
 * instead: same trigram rules (lower-case words padded with two leading and one trailing space), no index.
 */
async function ensureTrigram(db: Database): Promise<'pg_trgm' | 'sql-fallback'> {
  try {
    await db.tx({ kind: 'system' }, (sql) => sql.query(`create extension if not exists pg_trgm`));
    await db.tx({ kind: 'system' }, (sql) => sql.query(`create index if not exists listings_title_trgm on listings using gin (title gin_trgm_ops)`).catch(() => undefined));
    return 'pg_trgm';
  } catch {
    await db.tx({ kind: 'system' }, async (sql) => {
      await sql.query(`create or replace function bw_trigrams(s text) returns setof text language sql immutable as $$
        select distinct substr(w, i, 3)
          from (select '  ' || word || ' ' as w from regexp_split_to_table(lower(coalesce(s, '')), '[^[:alnum:]]+') as word where word <> '') x,
               generate_series(1, greatest(length(w) - 2, 0)) as i
      $$`);
      await sql.query(`create or replace function similarity(a text, b text) returns real language sql immutable as $$
        select case when u.n = 0 then 0::real else (i.n::real / u.n::real) end
          from (select count(*) as n from (select bw_trigrams(a) union select bw_trigrams(b)) x) u,
               (select count(*) as n from (select bw_trigrams(a) intersect select bw_trigrams(b)) y) i
      $$`);
    });
    return 'sql-fallback';
  }
}

/**
 * A cold start's quick check: one statement answers whether every embedded migration is recorded and title search is
 * set up (pg_trgm and its index, or the plain-SQL fallback). Anything missing, or no schema_migrations table yet,
 * takes the full path below.
 */
async function alreadyCurrent(db: Database): Promise<boolean> {
  try {
    const row = await db.tx({ kind: 'system' }, (sql) => one<{ names: string[] | null; trgm: boolean; fallback: boolean }>(sql,
      `select (select array_agg(name) from schema_migrations) as names,
              exists (select 1 from pg_extension where extname = 'pg_trgm') and exists (select 1 from pg_class where relname = 'listings_title_trgm') as trgm,
              exists (select 1 from pg_proc where proname = 'bw_trigrams') as fallback`));
    if (!row || !(row.trgm || row.fallback)) return false;
    const done = new Set(row.names ?? []);
    return MIGRATIONS.every((m) => done.has(m.name));
  } catch {
    return false;
  }
}

/** Forward-only SQL migrations, each in its own transaction, recorded in schema_migrations. */
export async function migrate(db: Database): Promise<string[]> {
  if (await alreadyCurrent(db)) return [];
  await db.tx({ kind: 'system' }, (sql) => sql.query(`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`));
  const done = new Set((await db.tx({ kind: 'system' }, (sql) => many<{ name: string }>(sql, 'select name from schema_migrations'))).map((r) => r.name));
  const applied: string[] = [];
  for (const { name: f, sql: text } of MIGRATIONS) {
    if (done.has(f)) continue;
    // Several cold starts can migrate at once: take a lock, then re-check before applying.
    const did = await db.tx({ kind: 'system' }, async (sql) => {
      await sql.query('select pg_advisory_xact_lock(424242)');
      if ((await sql.query('select 1 from schema_migrations where name = $1', [f])).rows.length) return false;
      for (const stmt of splitSql(text)) await sql.query(stmt);
      await sql.query('insert into schema_migrations (name) values ($1)', [f]);
      return true;
    });
    if (did) applied.push(f);
  }
  await ensureTrigram(db);
  return applied;
}

/** Splits on semicolons outside $$-quoted bodies and strings. */
function splitSql(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let dollar = false;
  let quote = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (!quote && text.startsWith('$$', i)) { dollar = !dollar; cur += '$$'; i++; continue; }
    if (!dollar && c === "'") quote = !quote;
    if (!dollar && !quote && c === '-' && text[i + 1] === '-') { while (i < text.length && text[i] !== '\n') i++; cur += '\n'; continue; }
    if (c === ';' && !dollar && !quote) { if (cur.trim()) out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
