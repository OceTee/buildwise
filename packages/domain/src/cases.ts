import { defineMachine } from './core';
import { DAY_MS } from './num';
import type { DiscrepancyKind } from './fulfilment';

/**
 * Trust and safety cases, R3 slice 3 (spec §9.10, §13.3): a contested discrepancy or disputed order becomes a case with
 * a type, severity (S1–S4), response target, evidence, messages, a decision and one appeal decided by different staff.
 * Safety cases (S1) skip triage and page the safety owner; whoever raised one sees the emergency message at once.
 * Staff never give engineering diagnoses: they route to emergency services or building control.
 */

export const SEVERITIES = ['S1', 'S2', 'S3', 'S4'] as const;
export type Severity = (typeof SEVERITIES)[number];

export interface CasesConfig {
  /** First-response targets (§13.3 [Proposed]): S1 1 h 24/7, S2 4 business hours, S3 1 business day, S4 3. */
  responseTargets: Record<Severity, { minutes: number; businessHours: boolean }>;
  /** Local time; a fixed UTC offset keeps the rule pure. */
  businessHours: { utcOffsetMinutes: number; days: number[]; start: string; end: string };
  /** One appeal within this many days, then the decision is final. */
  appealWindowDays: number;
  /** A party asked for information is reminded once after this long. */
  partyReminderHours: number;
  /** Shown at once to whoever raises a safety case. */
  emergencyMessage: string;
  /** Paged for S1 cases. */
  safetyOwnerRole: string;
}

export const DEFAULT_CASES_CONFIG: CasesConfig = {
  responseTargets: {
    S1: { minutes: 60, businessHours: false },
    S2: { minutes: 4 * 60, businessHours: true },
    // A business day is the 9-hour span below.
    S3: { minutes: 9 * 60, businessHours: true },
    S4: { minutes: 3 * 9 * 60, businessHours: true },
  },
  businessHours: { utcOffsetMinutes: 60, days: [1, 2, 3, 4, 5], start: '08:00', end: '17:00' },
  appealWindowDays: 14,
  partyReminderHours: 48,
  emergencyMessage: 'If anyone is hurt or in danger, or a structure may collapse, leave the area and call 112 (emergency services) now. Then tell your local building control office. Kọ́léNest cannot assess structural safety.',
  safetyOwnerRole: 'ops_admin',
};

// ---- case types (§13.3)
export const CASE_TYPES = {
  identity_fraud: { label: 'Identity fraud', severity: 'S2' },
  substandard_product: { label: 'Counterfeit, substandard or wrong product', severity: 'S3' },
  non_delivery: { label: 'Non-delivery or short delivery', severity: 'S3' },
  damage: { label: 'Damaged goods or property', severity: 'S3' },
  unsafe_work: { label: 'Unsafe work or product (safety)', severity: 'S1' },
  workmanship_defect: { label: 'Workmanship or defect', severity: 'S3' },
  non_payment: { label: 'Non-payment', severity: 'S3' },
  harassment: { label: 'Harassment', severity: 'S2' },
  platform_abuse: { label: 'Platform abuse', severity: 'S4' },
  review_manipulation: { label: 'Review manipulation', severity: 'S4' },
  data_privacy: { label: 'Data or privacy incident', severity: 'S2' },
} as const satisfies Record<string, { label: string; severity: Severity }>;
export type CaseType = keyof typeof CASE_TYPES;
export const CASE_TYPE_KEYS = Object.keys(CASE_TYPES) as CaseType[];
export const caseTypeLabel = (t: CaseType) => CASE_TYPES[t]?.label ?? t;
export const defaultSeverity = (t: CaseType): Severity => CASE_TYPES[t]?.severity ?? 'S3';
export const isSafetyCase = (t: CaseType, severity?: Severity) => t === 'unsafe_work' || severity === 'S1';

export const SEVERITY_LABEL: Record<Severity, string> = { S1: 'S1 · Safety', S2: 'S2 · High', S3: 'S3 · Standard', S4: 'S4 · Low' };

/** The case a contested discrepancy opens as (staff may reclassify it). */
export function caseTypeForDiscrepancy(kind: DiscrepancyKind): CaseType {
  return kind === 'shortage' ? 'non_delivery' : kind === 'damaged' ? 'damage' : 'substandard_product';
}

export const CASE_SOURCES = ['discrepancy', 'order'] as const;
export type CaseSource = (typeof CASE_SOURCES)[number];

// ---- state machine (§9.10)
export const CASE_STATES = ['open', 'triaged', 'awaiting_party', 'under_investigation', 'proposed_resolution', 'resolved', 'appealed', 'under_appeal_review', 'final'] as const;
export type CaseState = (typeof CASE_STATES)[number];
export type CaseCommand = 'triage' | 'request_info' | 'party_reply' | 'investigate' | 'propose' | 'revise' | 'decide' | 'appeal' | 'take_appeal' | 'decide_appeal' | 'close';

export const caseMachine = defineMachine<CaseState, CaseCommand>('Case', CASE_STATES, [
  ['triage', 'open', 'triaged'],
  ['request_info', ['triaged', 'under_investigation', 'proposed_resolution'], 'awaiting_party'],
  ['party_reply', 'awaiting_party', 'under_investigation'],
  ['investigate', ['triaged', 'awaiting_party'], 'under_investigation'],
  ['propose', ['triaged', 'under_investigation'], 'proposed_resolution'],
  // A party objects to the proposal with something new: back to investigation.
  ['revise', 'proposed_resolution', 'under_investigation'],
  ['decide', 'proposed_resolution', 'resolved'],
  ['appeal', 'resolved', 'appealed'],
  ['take_appeal', 'appealed', 'under_appeal_review'],
  ['decide_appeal', 'under_appeal_review', 'final'],
  // No appeal within the window: the decision is final.
  ['close', 'resolved', 'final'],
]);

export type CaseActor = 'staff' | 'party' | 'system' | 'staff_or_system';
export const CASE_ACTOR: Record<CaseCommand, CaseActor> = {
  triage: 'staff_or_system', request_info: 'staff', party_reply: 'system', investigate: 'staff', propose: 'staff', revise: 'staff',
  decide: 'staff', appeal: 'party', take_appeal: 'staff', decide_appeal: 'staff', close: 'system',
};
/** Run from the case page; the rest come from party messages, appeals or the worker. */
export const STAFF_CASE_COMMANDS: readonly CaseCommand[] = ['triage', 'request_info', 'investigate', 'propose', 'revise', 'decide', 'take_appeal', 'decide_appeal'];
export const OPEN_CASE_STATES: readonly CaseState[] = ['open', 'triaged', 'awaiting_party', 'under_investigation', 'proposed_resolution'];
export const CASE_STATE_LABEL: Record<CaseState, string> = {
  open: 'Waiting for triage', triaged: 'Triaged', awaiting_party: 'Waiting for a reply', under_investigation: 'Under investigation',
  proposed_resolution: 'Resolution proposed', resolved: 'Decided', appealed: 'Appealed', under_appeal_review: 'Appeal under review', final: 'Final',
};

export const CASE_OUTCOMES = {
  client_upheld: "Upheld in the client's favour",
  provider_upheld: "Upheld in the supplier's favour",
  shared: 'Shared responsibility',
  no_finding: 'No finding: not enough evidence either way',
  referred: 'Referred to emergency services or building control',
} as const;
export type CaseOutcome = keyof typeof CASE_OUTCOMES;
export const CASE_OUTCOME_KEYS = Object.keys(CASE_OUTCOMES) as CaseOutcome[];
export type AppealOutcome = 'upheld' | 'overturned';

export type CaseSide = 'client' | 'provider';

// ---- response targets (§13.3)
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h! * 60 + (m ?? 0); };

/** When the first staff response is due: S1 on the clock, the others in local business minutes. */
export function responseDueAt(openedAt: Date, severity: Severity, cfg: Pick<CasesConfig, 'responseTargets' | 'businessHours'>): Date {
  const t = cfg.responseTargets[severity];
  const bh = cfg.businessHours;
  const start = toMin(bh.start); const end = toMin(bh.end);
  if (!t.businessHours || end <= start || !bh.days.length) return new Date(openedAt.getTime() + t.minutes * 60_000);
  // Work in "local" milliseconds (UTC shifted by the offset) so getUTC* gives local fields.
  const off = bh.utcOffsetMinutes * 60_000;
  let local = openedAt.getTime() + off;
  let left = t.minutes;
  for (let guard = 0; guard < 3700 && left > 0; guard++) {
    const d = new Date(local);
    const dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    const minute = Math.floor((local - dayStart) / 60_000);
    if (minute < start && bh.days.includes(d.getUTCDay())) { local = dayStart + start * 60_000; continue; }
    // Before closing on a business day: finish today, or use the rest of it and carry on.
    if (bh.days.includes(d.getUTCDay()) && minute < end) {
      if (left <= end - minute) return new Date(local + left * 60_000 - off);
      left -= end - minute;
    }
    local = dayStart + DAY_MS + start * 60_000;
  }
  return new Date(local - off);
}

export interface CaseTimes {
  state: CaseState;
  severity: Severity;
  openedAt: string;
  responseDueAt: string | null;
  firstResponseAt: string | null;
  decidedAt: string | null;
  appealedAt: string | null;
}

/** Where a case stands against its targets. */
export function caseClock(c: CaseTimes, now: Date, cfg: Pick<CasesConfig, 'appealWindowDays'>) {
  const due = c.responseDueAt ? new Date(c.responseDueAt) : null;
  const responded = c.firstResponseAt ? new Date(c.firstResponseAt) : null;
  const until = c.decidedAt ? new Date(new Date(c.decidedAt).getTime() + cfg.appealWindowDays * DAY_MS) : null;
  return {
    responseOverdue: !!due && !responded && now > due, respondedLate: !!due && !!responded && responded > due, responded: !!responded,
    appealOpenUntil: until?.toISOString() ?? null, appealOpen: c.state === 'resolved' && !c.appealedAt && !!until && now <= until,
  };
}

/** Why a party cannot appeal now; one appeal per case (§13.3). */
export function appealProblems(c: CaseTimes & { appealedBy: string | null }, isParty: boolean, now: Date, cfg: Pick<CasesConfig, 'appealWindowDays'>): string[] {
  if (!isParty) return ['Only the client or the supplier on this order can appeal.'];
  if (c.appealedAt || c.appealedBy) return ['This decision has already been appealed. Each case can be appealed once.'];
  if (c.state !== 'resolved') return [c.state === 'final' ? 'This decision is final.' : 'There is no decision to appeal yet.'];
  return caseClock(c, now, cfg).appealOpen ? [] : [`Appeals must be made within ${cfg.appealWindowDays} days of the decision.`];
}

/** Independent review: whoever decided the case never takes or decides its appeal. */
export function staffConflict(command: CaseCommand, staffId: string, c: { decidedBy: string | null; appealReviewer: string | null }): string | null {
  if ((command === 'take_appeal' || command === 'decide_appeal') && c.decidedBy === staffId) return 'You decided this case, so a different staff member must review the appeal.';
  if (command === 'decide_appeal' && c.appealReviewer && c.appealReviewer !== staffId) return 'Another staff member has taken this appeal.';
  return null;
}

/** Staff queue order: safety first, then overdue responses, then the soonest due, then the oldest. */
export function caseQueueOrder<T extends CaseTimes & { id: string }>(cases: T[], now: Date): T[] {
  const rank = (c: T) => SEVERITIES.indexOf(c.severity);
  const due = (c: T) => (c.responseDueAt && !c.firstResponseAt ? new Date(c.responseDueAt).getTime() : Number.MAX_SAFE_INTEGER);
  const overdue = (c: T) => (due(c) < now.getTime() ? 0 : 1);
  return [...cases].sort((a, b) => rank(a) - rank(b) || overdue(a) - overdue(b) || due(a) - due(b) || a.openedAt.localeCompare(b.openedAt) || a.id.localeCompare(b.id));
}

/** The decision that stands: the appeal's when it overturned the original. */
export function standingOutcome(c: { outcome: CaseOutcome | null; appealOutcome: AppealOutcome | null; appealNewOutcome: CaseOutcome | null }): CaseOutcome | null {
  return c.appealOutcome === 'overturned' && c.appealNewOutcome ? c.appealNewOutcome : c.outcome;
}
