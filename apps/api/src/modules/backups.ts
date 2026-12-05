import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { uuidv7 } from '@bw/domain';
import { many, one, type Database, type Sql } from '../db/database.js';
import type { Services } from '../http/route.js';
import { PHOTO_SIZES, type Storage } from '../platform/platform.js';
import { heartbeat } from './ops.js';
import { foreignKeys, ident, type Fk } from './test-data.js';

/**
 * Daily backups of real data (beta readiness, item 10). Once a day the worker writes one copy of every table to
 * storage (`backups/db/<date>-<id>.knbk`: JSON, gzipped, then AES-256-GCM with a key from BACKUP_KEY, or from
 * AUTH_SECRET when that is not set, so backups need no setup), and copies
 * each listing photo once to `backups/files/<key>`. Copies older than BACKUP_KEEP_DAYS go, as do photo copies that
 * many days after their photo was removed (so a deleted account's photos do not live on in backups). `restoreBackup`
 * loads a copy into an empty database of the same schema and puts the photos back.
 *
 * The copies live in the same private Blob store as the photos: they protect against a bad change, a bug or a
 * mistaken delete in the database, not against losing the Blob store itself.
 */
const MAGIC = Buffer.from('KNBK1');
/** Short-lived tables that are not worth restoring (and one-time codes, which must never come back). */
const SKIP = ['schema_migrations', 'rate_limit_windows', 'idempotency_keys', 'otp_codes', 'reset_doom'];
const DUMP_EVERY_HOURS = 20;
const KEEP_AT_LEAST = 3;

export interface BackupDoc {
  format: 'kolenest-backup';
  version: 1;
  createdAt: string;
  migrations: string[];
  sequences: { name: string; value: string | null }[];
  tables: Record<string, { columns: string[]; rows: Record<string, unknown>[] }>;
}

const keyOf = (secret: string) => createHash('sha256').update(`kolenest-backup:${secret}`).digest();

export function sealBackup(data: Buffer, secret: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const body = Buffer.concat([c.update(gzipSync(data)), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
}

export function openBackup(sealed: Buffer, secret: string): BackupDoc {
  if (!sealed.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not a Kọ́léNest backup file');
  const iv = sealed.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = sealed.subarray(MAGIC.length + 12, MAGIC.length + 28);
  const d = createDecipheriv('aes-256-gcm', keyOf(secret), iv);
  d.setAuthTag(tag);
  const plain = Buffer.concat([d.update(sealed.subarray(MAGIC.length + 28)), d.final()]);
  const doc = JSON.parse(gunzipSync(plain).toString('utf8')) as BackupDoc;
  if (doc.format !== 'kolenest-backup' || doc.version !== 1) throw new Error('Unknown backup format');
  return doc;
}

async function tablesOf(sql: Sql): Promise<string[]> {
  return (await many<{ t: string }>(sql, `select c.relname::text as t from pg_class c where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and c.relname <> all($1::text[]) order by 1`, [SKIP])).map((r) => r.t);
}

async function columnsOf(sql: Sql, table: string) {
  return many<{ name: string; notnull: boolean; identity: string }>(sql,
    `select attname::text as name, attnotnull as notnull, attidentity::text as identity from pg_attribute
      where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = '' order by attnum`, [`public.${table}`]);
}

/** Every table (but the short-lived ones) as JSON, read in one transaction. */
export async function dumpDatabase(db: Database): Promise<BackupDoc> {
  return db.tx({ kind: 'system' }, async (sql) => {
    await sql.query(`set transaction isolation level repeatable read`).catch(() => undefined);
    const tables: BackupDoc['tables'] = {};
    for (const t of await tablesOf(sql)) {
      const columns = (await columnsOf(sql, t)).map((c) => c.name);
      const r = await one<{ rows: unknown }>(sql, `select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as rows from ${ident(t)} x`);
      const rows = (typeof r?.rows === 'string' ? JSON.parse(r.rows) : r?.rows ?? []) as Record<string, unknown>[];
      tables[t] = { columns, rows };
    }
    const sequences = (await many<{ name: string; value: string | null }>(sql, `select sequencename::text as name, last_value::text as value from pg_sequences where schemaname = 'public' order by 1`));
    const migrations = (await many<{ name: string }>(sql, `select name from schema_migrations order by name`)).map((r) => r.name);
    return { format: 'kolenest-backup', version: 1, createdAt: new Date().toISOString(), migrations, sequences, tables };
  });
}

const photoKeys = (id: string) => Object.keys(PHOTO_SIZES).map((size) => `photos/${id}/${size}.webp`);

/** Copies listing photos not yet copied (a few hundred a run), and removes copies of photos gone for keepDays. */
export async function copyPhotos(s: Pick<Services, 'db' | 'storage' | 'config'>, opts: { maxPhotos?: number; maxMs?: number } = {}) {
  const started = Date.now();
  const todo = await s.db.tx({ kind: 'system' }, (sql) => many<{ id: string }>(sql,
    `select p.id from listing_photos p where p.status = 'ready' and not exists (select 1 from backup_files b where b.key = 'photos/' || p.id || '/full.webp') order by p.created_at limit $1`, [opts.maxPhotos ?? 300]));
  let copied = 0;
  for (const { id } of todo) {
    if (Date.now() - started > (opts.maxMs ?? 60_000)) break;
    const done: string[] = [];
    for (const key of photoKeys(id)) {
      const data = await s.storage.read(key);
      if (!data) continue;
      await s.storage.put(`backups/files/${key}`, data, 'image/webp');
      done.push(key);
    }
    if (done.length) await s.db.tx({ kind: 'system' }, (sql) => sql.query(`insert into backup_files (key) select unnest($1::text[]) on conflict (key) do update set gone_at = null`, [done]));
    copied++;
  }
  const expired = await s.db.tx({ kind: 'system' }, async (sql) => {
    await sql.query(`update backup_files b set gone_at = now() where gone_at is null
      and not exists (select 1 from listing_photos p where p.status = 'ready' and b.key like 'photos/' || p.id || '/%')`);
    return many<{ key: string }>(sql, `delete from backup_files where gone_at < now() - make_interval(days => $1) returning key`, [s.config.backups.keepDays]);
  });
  for (const { key } of expired) await s.storage.remove(`backups/files/${key}`);
  return { copied, removed: expired.length };
}

/**
 * The daily backup, run by the worker cycle (and the serverless catch-up): photo copies every run, then a database
 * copy at most every 20 hours. Off in development and tests unless `force`; with backups on but no BACKUP_KEY it records
 * a failed run, which /health/details shows as an alert.
 */
export async function runBackup(s: Pick<Services, 'db' | 'storage' | 'config'>, opts: { force?: boolean } = {}) {
  const cfg = s.config.backups;
  if (!cfg.on && !opts.force) return { skipped: 'off' as const };
  if (!cfg.secret) {
    await s.db.tx({ kind: 'system' }, (sql) => heartbeat(sql, 'backup', { ok: false, error: 'BACKUP_KEY is not set, so nothing is backed up' }));
    return { skipped: 'no-key' as const };
  }
  const recent = await s.db.tx({ kind: 'system' }, (sql) => one<{ id: string }>(sql,
    `select id from backups where ok and started_at > now() - make_interval(hours => $1) limit 1`, [DUMP_EVERY_HOURS]));
  // Photos first, so the database copy lists every photo copy it can bring back.
  const photos = await copyPhotos(s);
  let dump: { key: string; bytes: number; tables: number; rows: number } | null = null;
  if (!recent || opts.force) {
    const id = uuidv7();
    await s.db.tx({ kind: 'system' }, (sql) => sql.query(`insert into backups (id) values ($1)`, [id]));
    try {
      const doc = await dumpDatabase(s.db);
      const sealed = sealBackup(Buffer.from(JSON.stringify(doc)), cfg.secret);
      const key = `backups/db/${doc.createdAt.slice(0, 10)}-${id}.knbk`;
      await s.storage.put(key, sealed, 'application/octet-stream');
      const rows = Object.values(doc.tables).reduce((n, t) => n + t.rows.length, 0);
      dump = { key, bytes: sealed.length, tables: Object.keys(doc.tables).length, rows };
      await s.db.tx({ kind: 'system' }, (sql) => sql.query(`update backups set finished_at = now(), ok = true, storage_key = $2, bytes = $3, tables = $4, row_count = $5 where id = $1`,
        [id, key, dump!.bytes, dump!.tables, dump!.rows]));
    } catch (e) {
      const error = String(e).slice(0, 300);
      await s.db.tx({ kind: 'system' }, async (sql) => {
        await sql.query(`update backups set finished_at = now(), ok = false, error = $2 where id = $1`, [id, error]);
        await heartbeat(sql, 'backup', { ok: false, error });
      });
      throw e;
    }
    // Old copies go, but the newest few good ones always stay.
    const old = await s.db.tx({ kind: 'system' }, (sql) => many<{ id: string; storage_key: string | null }>(sql,
      `select id, storage_key from backups where removed_at is null and started_at < now() - make_interval(days => $1)
         and id not in (select id from backups where ok order by started_at desc limit $2)`, [cfg.keepDays, KEEP_AT_LEAST]));
    for (const b of old) {
      if (b.storage_key) await s.storage.remove(b.storage_key);
      await s.db.tx({ kind: 'system' }, (sql) => sql.query(`update backups set removed_at = now() where id = $1`, [b.id]));
    }
  }
  const last = await s.db.tx({ kind: 'system' }, (sql) => one<{ storage_key: string; finished_at: unknown }>(sql, `select storage_key, finished_at from backups where ok order by started_at desc limit 1`));
  await s.db.tx({ kind: 'system' }, (sql) => heartbeat(sql, 'backup', { ok: true, lastKey: last?.storage_key ?? null, lastAt: last?.finished_at ?? null, ...(dump ?? {}), photosCopied: photos.copied, photoCopiesRemoved: photos.removed }));
  return { dump, photos };
}

/**
 * Loads a backup into a database with no accounts that has the backup's migrations (the restore script migrates it
 * first; anything a fresh start wrote, such as categories, is replaced), then copies the photos back from `from`
 * storage to `to` storage.
 */
export async function restoreBackup(args: { db: Database; from: Storage; to: Storage; secret: string; key: string; files?: boolean }) {
  const sealed = await args.from.read(args.key);
  if (!sealed) throw new Error(`No backup at ${args.key}`);
  const doc = openBackup(sealed, args.secret);
  const counts = await args.db.tx({ kind: 'system' }, async (sql) => {
    const users = await one<{ n: number }>(sql, `select count(*)::int as n from users`);
    if ((users?.n ?? 0) > 0) throw new Error('Refused: the target database already has accounts. Restore only into an empty database.');
    const have = new Set((await many<{ name: string }>(sql, `select name from schema_migrations`)).map((r) => r.name));
    const missing = doc.migrations.filter((m) => !have.has(m));
    if (missing.length) throw new Error(`Refused: the target database lacks migrations ${missing.join(', ')}. Migrate it first.`);
    const present = new Set(await tablesOf(sql));
    const tables = Object.keys(doc.tables).filter((t) => present.has(t));
    const fks = (await foreignKeys(sql)).filter((f) => tables.includes(f.child) && tables.includes(f.parent) && f.child !== f.parent);
    const cols = new Map<string, Awaited<ReturnType<typeof columnsOf>>>();
    for (const t of tables) cols.set(t, await columnsOf(sql, t));
    // Parents before children. A loop between tables is broken at a reference whose columns may be empty: those
    // columns go in empty and are filled in once every table is loaded.
    const order: string[] = [];
    const deferred: Fk[] = [];
    let live = [...fks];
    const left = new Set(tables);
    while (left.size) {
      const ready = [...left].filter((t) => !live.some((f) => f.child === t && left.has(f.parent)));
      if (ready.length) { for (const t of ready) { order.push(t); left.delete(t); } continue; }
      const cut = live.find((f) => left.has(f.child) && left.has(f.parent) && f.childCols.every((c) => !cols.get(f.child)!.find((x) => x.name === c)?.notnull));
      if (!cut) throw new Error(`Cannot order tables for restore: ${[...left].join(', ')}`);
      deferred.push(cut);
      live = live.filter((f) => f !== cut);
    }
    // Rows a fresh start writes by itself (categories from the market pack, heartbeats) give way to the backup's.
    await sql.query(`truncate table ${tables.map(ident).join(', ')} cascade`);
    for (const t of tables) await sql.query(`alter table ${ident(t)} disable trigger user`);
    const rowsIn: Record<string, number> = {};
    for (const t of order) {
      const rows = doc.tables[t]!.rows;
      rowsIn[t] = rows.length;
      if (!rows.length) continue;
      const tc = cols.get(t)!.filter((c) => doc.tables[t]!.columns.includes(c.name));
      const nulled = new Set(deferred.filter((f) => f.child === t).flatMap((f) => f.childCols));
      const list = tc.map((c) => ident(c.name)).join(', ');
      const values = tc.map((c) => (nulled.has(c.name) ? 'null' : `r.${ident(c.name)}`)).join(', ');
      const overriding = tc.some((c) => c.identity === 'a') ? ' overriding system value' : '';
      for (let i = 0; i < rows.length; i += 1000) {
        await sql.query(`insert into ${ident(t)} (${list})${overriding} select ${values} from jsonb_populate_recordset(null::${ident(t)}, $1::jsonb) r`, [JSON.stringify(rows.slice(i, i + 1000))]);
      }
    }
    for (const f of deferred) {
      const pk = (await many<{ name: string }>(sql, `select a.attname::text as name from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = $1::regclass and i.indisprimary`, [`public.${f.child}`])).map((r) => r.name);
      if (!pk.length) throw new Error(`${f.child} has no primary key to fill in ${f.childCols.join(', ')}`);
      const set = f.childCols.map((c) => `${ident(c)} = r.${ident(c)}`).join(', ');
      const on = pk.map((c) => `x.${ident(c)} = r.${ident(c)}`).join(' and ');
      await sql.query(`update ${ident(f.child)} x set ${set} from jsonb_populate_recordset(null::${ident(f.child)}, $1::jsonb) r where ${on}`, [JSON.stringify(doc.tables[f.child]!.rows)]);
    }
    for (const t of tables) await sql.query(`alter table ${ident(t)} enable trigger user`);
    for (const q of doc.sequences) if (q.value != null) await sql.query(`select setval($1::regclass, $2::bigint, true)`, [`public.${q.name}`, q.value]);
    return rowsIn;
  });
  let files = 0;
  if (args.files !== false) {
    for (const row of (doc.tables.backup_files?.rows ?? []) as { key: string; gone_at: string | null }[]) {
      if (row.gone_at || await args.to.exists(row.key)) continue;
      const data = await args.from.read(`backups/files/${row.key}`);
      if (!data) continue;
      await args.to.put(row.key, data, 'image/webp');
      files++;
    }
  }
  return { createdAt: doc.createdAt, rows: counts, files };
}
