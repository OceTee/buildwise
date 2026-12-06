import type { Sql } from '../db/database.js';
import { audit, PHOTO_SIZES } from '../platform/platform.js';
import type { Services } from '../http/route.js';

/**
 * The only reset in the code (beta readiness, item 10). It removes test data and nothing else: the accounts,
 * businesses and listings marked `is_test`, and every row that hangs off them (found by walking the database's own
 * foreign keys, so a new table is covered without a change here), plus the test listings' photo files.
 *
 * Before deleting it checks that nothing real would go: a real account, business or listing caught by the walk, or a
 * row that also belongs to a real account, business or listing (a real buyer's chat with a test seller, say), stops
 * the whole reset and nothing is deleted. Staff accounts acting on test data (a moderator approving a test listing)
 * do not count as real owners. The audit log is never touched; the reset itself is audited.
 */
export const TEST_ROOTS = ['users', 'organizations', 'listings'] as const;

export interface ResetReport {
  ok: boolean;
  /** Rows found (dry run) or deleted, by table. */
  rows: Record<string, number>;
  photos: number;
  /** Why it refused; empty when it ran (or would run). */
  problems: string[];
  deleted: boolean;
}

export interface Fk { child: string; parent: string; childCols: string[]; parentCols: string[] }

export const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unexpected identifier ${name}`);
  return `"${name}"`;
};

export async function foreignKeys(sql: Sql): Promise<Fk[]> {
  const rows = (await sql.query(`
    select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent,
      (select array_agg(a.attname::text order by k.n) from unnest(c.conkey) with ordinality k(attnum, n) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as child_cols,
      (select array_agg(a.attname::text order by k.n) from unnest(c.confkey) with ordinality k(attnum, n) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum) as parent_cols
    from pg_constraint c where c.contype = 'f' and c.connamespace = 'public'::regnamespace`)).rows as Record<string, any>[];
  return rows.map((r) => ({ child: r.child, parent: r.parent, childCols: r.child_cols, parentCols: r.parent_cols }));
}

/** The child's and the parent's columns of a reference, as `c.` and `p.` column lists. */
const joinCols = (fk: Fk) => ({ cc: fk.childCols.map((c) => `c.${ident(c)}`).join(', '), pc: fk.parentCols.map((c) => `p.${ident(c)}`).join(', ') });
const count = async (sql: Sql, q: string, p: unknown[] = []) => Number(((await sql.query(q, p)).rows[0] as { n: number | string }).n);

export async function resetTestData(s: Pick<Services, 'db' | 'storage'>, opts: { dryRun?: boolean; approvedBy?: string } = {}): Promise<ResetReport> {
  let photoIds: string[] = [];
  const report = await s.db.tx({ kind: 'system' }, async (sql): Promise<ResetReport> => {
    const fks = await foreignKeys(sql);
    await sql.query(`create temp table if not exists reset_doom (tbl text not null, rid tid not null, primary key (tbl, rid))`);
    await sql.query(`delete from reset_doom`);
    for (const t of TEST_ROOTS) await sql.query(`insert into reset_doom select '${t}', ctid from ${ident(t)} where is_test`);
    // Everything that hangs off a doomed row is doomed too, until nothing new is found.
    for (let round = 0; round < 50; round++) {
      const before = await count(sql, `select count(*) as n from reset_doom`);
      for (const fk of fks) {
        const { cc, pc } = joinCols(fk);
        await sql.query(`insert into reset_doom select '${fk.child}', c.ctid from ${ident(fk.child)} c
          where (${cc}) in (select ${pc} from ${ident(fk.parent)} p where p.ctid in (select rid from reset_doom where tbl = '${fk.parent}'))
          on conflict do nothing`);
      }
      if (await count(sql, `select count(*) as n from reset_doom`) === before) break;
    }
    const rows: Record<string, number> = {};
    for (const r of (await sql.query(`select tbl, count(*)::int as n from reset_doom group by tbl order by tbl`)).rows as { tbl: string; n: number }[]) rows[r.tbl] = r.n;

    const problems: string[] = [];
    for (const t of TEST_ROOTS) {
      const n = await count(sql, `select count(*) as n from ${ident(t)} x where not x.is_test and x.ctid in (select rid from reset_doom where tbl = '${t}')`);
      if (n) problems.push(`${n} real ${t} row${n === 1 ? '' : 's'} would go (they belong to test data)`);
    }
    for (const fk of fks.filter((f) => (TEST_ROOTS as readonly string[]).includes(f.parent) && f.child !== f.parent)) {
      const { cc, pc } = joinCols(fk);
      const realOwner = `not p.is_test${fk.parent === 'users' ? ' and not p.is_staff' : ''}`;
      const n = await count(sql, `select count(*) as n from ${ident(fk.child)} c
        where c.ctid in (select rid from reset_doom where tbl = '${fk.child}') and (${cc}) in (select ${pc} from ${ident(fk.parent)} p where ${realOwner})`);
      if (n) problems.push(`${n} ${fk.child} row${n === 1 ? '' : 's'} also belong${n === 1 ? 's' : ''} to a real ${fk.parent.replace(/s$/, '')} (${fk.childCols.join(', ')})`);
    }
    photoIds = ((await sql.query(`select id from listing_photos where ctid in (select rid from reset_doom where tbl = 'listing_photos')`)).rows as { id: string }[]).map((r) => r.id);
    if (problems.length || opts.dryRun) {
      await sql.query(`delete from reset_doom`);
      return { ok: !problems.length, rows, photos: photoIds.length, problems, deleted: false };
    }
    // Children before parents: a table goes once no other doomed table still points at it.
    const left = new Set(Object.keys(rows));
    while (left.size) {
      const ready = [...left].filter((t) => !fks.some((f) => f.parent === t && f.child !== t && left.has(f.child)));
      if (!ready.length) throw new Error(`Test data has a loop of references the reset cannot order: ${[...left].join(', ')}`);
      for (const t of ready) {
        await sql.query(`delete from ${ident(t)} where ctid in (select rid from reset_doom where tbl = '${t}')`);
        left.delete(t);
      }
    }
    await sql.query(`delete from reset_doom`);
    await audit(sql, { actorUserId: null, action: 'test_data.reset', targetType: 'database', targetId: 'test-data', reason: opts.approvedBy ?? null, metadata: { rows, photos: photoIds.length } });
    return { ok: true, rows, photos: photoIds.length, problems, deleted: true };
  });
  if (report.deleted) for (const id of photoIds) for (const size of Object.keys(PHOTO_SIZES)) await s.storage.remove(`photos/${id}/${size}.webp`);
  return report;
}
