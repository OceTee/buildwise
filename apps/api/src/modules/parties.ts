import { can } from '@bw/domain';
import { many, one, type Sql } from '../db/database.js';
import type { Actor } from '../http/route.js';
import { forbidden, notFound, notify } from '../platform/platform.js';
import { projectAccess, type ProjectAccess } from './projects.js';
import { type Row } from './rows.js';

/** Who acts on a procurement object: the client's project members or the provider organization (R3). */

const ACTING = `role in ('owner', 'admin', 'member')`;

/** The orgs the user acts for as a provider (owner, admin or member). */
export async function myOrgIds(sql: Sql, user: Actor): Promise<string[]> {
  return (await many<{ org_id: string }>(sql, `select org_id from org_members where user_id = $1 and ${ACTING}`, [user.id])).map((r) => r.org_id);
}

export async function providerOrg(sql: Sql, user: Actor, orgId: string) {
  if (!(await myOrgIds(sql, user)).includes(orgId)) throw forbidden('You do not act for this business.');
}

export async function orgUsers(sql: Sql, orgId: string) {
  return (await many<{ user_id: string }>(sql, `select user_id from org_members where org_id = $1 and ${ACTING}`, [orgId])).map((r) => r.user_id);
}

/** Notifies everyone who acts for an organization. */
export async function notifyOrg(sql: Sql, orgId: string, n: Parameters<typeof notify>[2]) {
  await notify(sql, await orgUsers(sql, orgId), n);
}

/** Project access for a member of the project (or staff) on the client side; null for anyone else. */
export async function clientAccess(sql: Sql, user: Actor, projectId: string): Promise<ProjectAccess | null> {
  const member = await one(sql, `select 1 from project_members where project_id = $1 and user_id = $2`, [projectId, user.id]);
  return member || user.isStaff ? projectAccess(sql, user, projectId, 'rfq.read').catch(() => null) : null;
}

export type OrderSide =
  | { o: Row; side: 'client'; access: ProjectAccess; canManage: boolean; canApprove: boolean }
  | { o: Row; side: 'provider'; access: null; canManage: false; canApprove: false };

/** A member of the order's project (client side), or a member of the awarded organization. Anyone else gets a 404. */
export async function orderSide(sql: Sql, user: Actor, id: string): Promise<OrderSide> {
  const o = await one<Row>(sql, `select * from orders where id = $1`, [id]);
  if (!o) throw notFound('Order');
  const access = await clientAccess(sql, user, o.project_id);
  if (access) {
    const live = !access.viaStaffSession;
    return { o, side: 'client', access, canManage: live && can(access.role, 'order.manage'), canApprove: live && can(access.role, 'invoice.approve') };
  }
  if ((await myOrgIds(sql, user)).includes(o.provider_org_id)) return { o, side: 'provider', access: null, canManage: false, canApprove: false };
  throw notFound('Order');
}

/** The order side for a row that belongs to an order (delivery, case, invoice, …); a 404 naming `what` otherwise. */
export const sideFor = (sql: Sql, user: Actor, orderId: string, what: string) => orderSide(sql, user, orderId).catch(() => { throw notFound(what); });
