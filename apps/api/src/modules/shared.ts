import type { FastifyInstance } from 'fastify';
import { z, type ZodType } from 'zod';
import { formatMoney, orderMachine, type OrderCommand, type StaffRole } from '@bw/domain';
import { count, iso, many, one, type Sql } from '../db/database.js';
import { idParams, route, type RouteDef, type Services } from '../http/route.js';
import { audit, badRequest, conflict, notFound, publish } from '../platform/platform.js';
import { day, json, q3, type Row } from './rows.js';

/** Small helpers shared by the project, estimate, procurement, fulfilment and trust modules. */

type Auth = 'public' | 'user' | 'staff';
type Schema = ZodType | undefined;
/**
 * `route()` with the method and URL up front: `auth` defaults to `'user'`, and a URL with `:id` and no `params`
 * schema takes `idParams`.
 */
export const routes = (app: FastifyInstance, s: Services) =>
  <B extends Schema = undefined, Q extends Schema = undefined, P extends Schema = typeof idParams, A extends Auth = 'user'>(
    method: RouteDef<B, Q, P, A>['method'], url: string, opts: Omit<RouteDef<B, Q, P, A>, 'method' | 'url' | 'auth' | 'handler'> & { auth?: A },
    handler: RouteDef<B, Q, P, A>['handler'],
  ) => route(app, s, { method, url, auth: 'user' as A, params: (url.includes(':id') ? idParams : undefined) as P, ...opts, handler });

/** A trimmed string of at most `max` characters (and at least `min`). */
export const trimmed = (max: number, min?: number) => (min == null ? z.string().trim() : z.string().trim().min(min)).max(max);
/** A string of at most `max` characters. */
export const chars = (max: number) => z.string().max(max);
/** The version the caller read (optimistic concurrency). */
export const expected = { expectedVersion: z.number().int() };
/** Options of a POST that answers 200 rather than 201. */
export const OK = { successStatus: 200 } as const;

/** Options of a staff route: who may call it, in system context. */
export const staff = (staffRoles: readonly StaffRole[]) => ({ auth: 'staff' as const, staffRoles, systemContext: true });

/** An audit entry by `actor` on one target. */
export const act = (sql: Sql, actor: string | null, action: string, targetType: string, targetId: string, more: { reason?: string | null; metadata?: Record<string, unknown> } = {}) =>
  audit(sql, { actorUserId: actor, action, targetType, targetId, ...more });

const AS: Record<string, (v: any) => unknown> = { iso, day, json, q3, num: Number, str: String, big: BigInt };
/**
 * Row columns under camelCase keys, in order: `pick(r, 'id created_at:iso note?')` is
 * `{ id: r.id, createdAt: iso(r.created_at), note: r.note ?? null }`.
 */
export const pick = (r: Row, cols: string): any => Object.fromEntries(cols.split(' ').map((c) => {
  const [spec, as] = c.split(':') as [string, string?];
  const col = spec.replace(/\?$/, '');
  return [col.replace(/_(\w)/g, (_, x: string) => x.toUpperCase()), as ? AS[as]!(r[col]) : col === spec ? r[col] : r[col] ?? null];
}));

/** `insert into table (…) values (…)` from a column → value map; a `::type` suffix on a column casts its parameter; undefined is null. */
export async function insert(sql: Sql, table: string, row: Record<string, unknown>) {
  const cols = Object.keys(row).map((k) => k.split('::'));
  const values = cols.map(([, cast], i) => `$${i + 1}${cast ? `::${cast}` : ''}`);
  await sql.query(`insert into ${table} (${cols.map(([c]) => c).join(', ')}) values (${values.join(', ')})`, Object.values(row).map((v) => v ?? null));
}

/** The first column of every row. */
export const column = async (sql: Sql, text: string, params: unknown[]) => (await many(sql, text, params)).map((r) => Object.values(r)[0] as string);

/** The query's first row, or a 404 naming `what`. */
export async function oneOr404(sql: Sql, text: string, params: unknown[], what: string): Promise<Row> {
  const r = await one(sql, text, params);
  if (!r) throw notFound(what);
  return r;
}
/** The row with this id, or a 404 naming `what`. */
export const rowOr404 = (sql: Sql, table: string, id: string, what: string) => oneOr404(sql, `select * from ${table} where id = $1`, [id], what);

/** A 409 INVALID_TRANSITION unless the state machine allows `command` from `state`. */
export function allow(machine: { can(state: never, command: never): boolean }, state: string, command: string, message: string) {
  if (!machine.can(state as never, command as never)) throw conflict('INVALID_TRANSITION', message);
}

/** The next number of a sequence kept per parent (RFQ-001, DEL-002, …). */
export async function nextNumber(sql: Sql, table: string, parentColumn: string, parentId: string) {
  return await count(sql, `select coalesce(max(number), 0)::int + 1 as n from ${table} where ${parentColumn} = $1`, [parentId]);
}

export const ref = (prefix: string, n: number, width = 3) => `${prefix}-${String(n).padStart(width, '0')}`;
export const orderRef = (o: Row) => ref(o.kind === 'contract' ? 'CT' : 'PO', o.number);

export const moneyOf = (s: Services) => (minor: bigint | string | number, currency = s.pack.currency) =>
  ({ amountMinor: String(minor), currency, display: formatMoney({ amountMinor: String(minor), currency }, s.pack.locale) });

const TOTALS = ['linesMinor', 'deliveryMinor', 'taxMinor', 'grossMinor'] as const;
type Totals = Record<(typeof TOTALS)[number], bigint | string | number>;
/** Line, delivery, tax and gross totals as minor-unit strings (their stored form). */
export const totalStrings = (t: Totals) => Object.fromEntries(TOTALS.map((k) => [k, String(t[k])])) as Record<(typeof TOTALS)[number], string>;
/** The same totals as money shown to people. */
export const totalDisplays = (s: Services, t: Totals, currency: string) => {
  const money = moneyOf(s);
  return { lines: money(t.linesMinor, currency).display, delivery: money(t.deliveryMinor, currency).display, tax: money(t.taxMinor, currency).display, gross: money(t.grossMinor, currency).display };
};

/** Optimistic concurrency: 409 STALE when the row changed since the caller read it. */
export function fresh(row: Row, expected: number, message: string) {
  if (row.version !== expected) throw conflict('STALE', message);
}

/** A 400 VALIDATION_FAILED naming the field at fault. */
export const invalid = (message: string, path: string, detail = message) => badRequest('VALIDATION_FAILED', message, [{ path, message: detail }]);
/** A 400 for a field the action needs. */
export const required = (path: string, message = 'Give a reason.') => invalid(message, path, 'Required.');

export { idParams };

/** Owners and managers run a project's procurement; staff on an access session only read. */
export const manages = (a: { role: string; viaStaffSession: boolean }) => !a.viaStaffSession && ['owner', 'manager'].includes(a.role);

/** Moves an order on by a system command (`fulfil_part` / `fulfil`) with its event and audit entry; returns the new state. */
export async function fulfilOrder(sql: Sql, o: Row, cmd: OrderCommand, metadata: Record<string, unknown> = {}) {
  const to = orderMachine.next(o.state, cmd);
  await sql.query(`update orders set state = $2, fulfilled_at = case when $3 then now() else fulfilled_at end, version = version + 1, updated_at = now() where id = $1`, [o.id, to, cmd === 'fulfil']);
  await publish(sql, cmd === 'fulfil' ? 'OrderFulfilled' : 'OrderPartiallyFulfilled', { orderId: o.id, orgId: o.provider_org_id });
  await audit(sql, { actorUserId: null, action: `order.${cmd}`, targetType: 'Order', targetId: o.id, metadata: { from: o.state, to, ...metadata } });
  return to;
}
