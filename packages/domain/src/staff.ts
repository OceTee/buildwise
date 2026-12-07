/** Staff roles and the areas each may use (spec §7.6, §19.1): the one source for the API's `route()` and the web's staff nav. */
export const STAFF_ROLES = ['moderator', 'ops_admin', 'qs_reviewer', 'support'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

/** Roles an operations admin can grant from the staff screen. */
export const GRANTABLE_STAFF_ROLES = ['moderator', 'ops_admin', 'qs_reviewer'] as const satisfies readonly StaffRole[];
export type GrantableStaffRole = (typeof GRANTABLE_STAFF_ROLES)[number];

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = { moderator: 'Moderator', ops_admin: 'Operations admin', qs_reviewer: 'QS reviewer', support: 'Support' };

export const STAFF_ACCESS = {
  /** Listings, reports, restrictions, appeals, held content, seller checks. */
  moderation: ['moderator', 'ops_admin'],
  cases: ['moderator', 'ops_admin', 'support'],
  assistant: ['moderator', 'ops_admin'],
  feedback: ['moderator', 'ops_admin', 'support'],
  marketplace: ['moderator', 'ops_admin'],
  estimateReview: ['qs_reviewer', 'ops_admin'],
  /** Reason-coded, time-boxed (§7.6). */
  projectAccess: ['moderator', 'ops_admin', 'qs_reviewer', 'support'],
  audit: ['moderator', 'ops_admin', 'qs_reviewer', 'support'],
  /** Categories, catalog, reviewer qualifications, staff roles. */
  admin: ['ops_admin'],
  /** The launch gate (waitlist targets, unverified config, QS check, analytics, costs). Owner-only. */
  launch: ['ops_admin'],
} as const satisfies Record<string, readonly StaffRole[]>;
export type StaffArea = keyof typeof STAFF_ACCESS;

export const isStaffRole = (r: unknown): r is StaffRole => typeof r === 'string' && (STAFF_ROLES as readonly string[]).includes(r);

export const staffCan = (role: string | null | undefined, area: StaffArea) => isStaffRole(role) && (STAFF_ACCESS[area] as readonly string[]).includes(role);

/** Granting this role needs a second operations admin to approve (dual control, §7.6 "role elevation to admin"). */
export const needsSecondApprover = (role: StaffRole) => role === 'ops_admin';
