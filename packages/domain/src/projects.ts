import type { MarketPack } from './market';
import { DAY_MS } from './num';

/**
 * Projects, intake, readiness, roles and indicative ranges (spec §7, §10.1; MVP spec §4.1, §4.3).
 * Everything market- or class-specific lives in `ProjectConfig` inside the market pack; values there are
 * [Proposed] and illustrative until validated in R0.
 */

export interface ProjectClassDef { code: string; label: string; maxFloors: number; enabled: boolean; requiresStructuralBeyondFloors?: number }
export interface Benchmark {
  classCode: string; regionCode: string; finishBand: string;
  lowPerM2Minor: number; highPerM2Minor: number; observedAt: string; source: string;
  includes: string[]; excludes: string[];
}
export interface WorkSection { code: string; label: string }

export interface ProjectConfig {
  classes: ProjectClassDef[];
  buildingUses: { code: string; label: string; classCodes: string[] }[];
  finishBands: { code: string; label: string }[];
  designStages: { code: string; label: string; measurable: boolean }[];
  siteStatuses: { code: string; label: string }[];
  disciplines: { code: string; label: string }[];
  documentTypes: { code: string; label: string }[];
  /** Status labels are attributed to whoever set them (§10.2). */
  documentStatuses: { code: string; label: string }[];
  benchmarks: Benchmark[];
  benchmarkMaxAgeDays: number;
  /** Contingency added to the indicative range, and shown as such. */
  indicativeContingencyPct: number;
  workSections: WorkSection[];
  /** Rate freshness by rate category (§11.3). */
  rateFreshnessDays: { volatile: number; general: number; labour: number };
  estimateValidityDays: number;
  review: { secondReviewAboveMinor: number; largeDeltaPct: number; minContingencyPct: number };
  /** Calibration: tolerance between the main and the check dimension (§11.2). */
  calibrationTolerancePct: number;
  maxUploadBytes: number;
  maxPdfPages: number;
  staffAccessHours: number;
}

// ---------------------------------------------------------------- roles and policy (§7.2, §7.5)
export const PROJECT_ROLES = ['owner', 'manager', 'collaborator', 'viewer', 'reviewer'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export type ProjectAction =
  | 'project.read' | 'project.edit' | 'members.read' | 'members.manage'
  | 'documents.read' | 'documents.upload' | 'documents.set_status'
  | 'rfi.read' | 'rfi.create' | 'rfi.respond'
  | 'estimate.read' | 'estimate.edit_client' | 'estimate.request_review' | 'estimate.accept' | 'estimate.review'
  | 'payments.read' | 'payments.record'
  | 'rfq.read' | 'rfq.manage' | 'rfq.award'
  // R3 fulfilment: book deliveries, record proof of delivery, inspect, return; approve invoice variances (§10.4 steps 8–9).
  | 'order.manage' | 'invoice.approve'
  // R3 last slice: approve a priced variation, keep the client's supplier lists (§9.6, §13.1.5).
  | 'variation.approve' | 'suppliers.manage';

const MATRIX: Record<ProjectRole, ProjectAction[]> = {
  owner: ['project.read', 'project.edit', 'members.read', 'members.manage', 'documents.read', 'documents.upload', 'documents.set_status', 'rfi.read', 'rfi.create', 'rfi.respond', 'estimate.read', 'estimate.edit_client', 'estimate.request_review', 'estimate.accept', 'payments.read', 'payments.record', 'rfq.read', 'rfq.manage', 'rfq.award', 'order.manage', 'invoice.approve', 'variation.approve', 'suppliers.manage'],
  manager: ['project.read', 'project.edit', 'members.read', 'members.manage', 'documents.read', 'documents.upload', 'documents.set_status', 'rfi.read', 'rfi.create', 'rfi.respond', 'estimate.read', 'estimate.edit_client', 'estimate.request_review', 'payments.read', 'payments.record', 'rfq.read', 'rfq.manage', 'order.manage', 'suppliers.manage'],
  collaborator: ['project.read', 'members.read', 'documents.read', 'documents.upload', 'rfi.read', 'rfi.create', 'rfi.respond', 'estimate.read', 'estimate.edit_client', 'payments.read', 'rfq.read'],
  viewer: ['project.read', 'members.read', 'documents.read', 'rfi.read', 'estimate.read', 'rfq.read'],
  // Reviewers see the documents and estimate scope they need, not payments or membership management (§7.3).
  reviewer: ['project.read', 'documents.read', 'rfi.read', 'rfi.create', 'rfi.respond', 'estimate.read', 'estimate.review', 'rfq.read'],
};

/** The central policy decision point for project resources. Callers return 404 on false (§7.5). */
export function can(role: ProjectRole | null | undefined, action: ProjectAction): boolean {
  return !!role && MATRIX[role].includes(action);
}
export const roleActions = (role: ProjectRole) => [...MATRIX[role]];
/** Roles a member with `members.manage` may grant. Only the owner can make another manager. */
export function grantableRoles(by: ProjectRole): ProjectRole[] {
  if (by === 'owner') return ['manager', 'collaborator', 'viewer'];
  if (by === 'manager') return ['collaborator', 'viewer'];
  return [];
}

// ---------------------------------------------------------------- intake (§10.1, MVP §10 "Project intake")
export interface Brief {
  name?: string | null;
  buildingUse?: string | null;
  classCode?: string | null;
  regionCode?: string | null;
  areaCode?: string | null;
  floors?: number | null;
  grossFloorAreaM2?: string | null;     // decimal string
  finishBand?: string | null;
  siteStatus?: string | null;
  designStage?: string | null;
  hasSurvey?: boolean | null;
  hasGeotechnical?: boolean | null;
  targetStart?: string | null;
  budgetMinor?: string | null;
  constraints?: string | null;
}

type RequiredFor = 'project' | 'indicative' | 'review';
const INTAKE: [keyof Brief, string, RequiredFor][] = [
  ['name', 'Project name', 'project'], ['buildingUse', 'Building use', 'project'], ['areaCode', 'Location', 'project'],
  ['floors', 'Number of floors', 'indicative'], ['grossFloorAreaM2', 'Approximate floor area', 'indicative'], ['finishBand', 'Finish level', 'indicative'],
  ['siteStatus', 'Site status', 'review'], ['designStage', 'Design stage', 'review'],
];

/** Fields still missing, in the order the client should answer them. "Not sure" answers count as missing but are allowed. */
export function intakeMissing(b: Brief): { field: keyof Brief; label: string; requiredFor: RequiredFor }[] {
  return INTAKE.filter(([field]) => !b[field]).map(([field, label, requiredFor]) => ({ field, label, requiredFor }));
}

export function classFor(b: Brief, cfg: ProjectConfig): ProjectClassDef | null {
  const use = cfg.buildingUses.find((u) => u.code === b.buildingUse);
  if (!use) return null;
  const floors = b.floors ?? 1;
  return cfg.classes.find((c) => use.classCodes.includes(c.code) && c.enabled && floors <= c.maxFloors) ?? null;
}

export type ReadinessOutcome = 'can_proceed' | 'needs_professional' | 'cannot_estimate';
export interface ReadinessItem { code: string; label: string; status: 'ok' | 'missing' | 'attention'; detail: string }

/**
 * The readiness checklist and its outcome (§10.1 steps 4–5). It never verifies title, permits or engineering;
 * it only says whether an estimate can responsibly be prepared and who should be involved.
 */
export function readiness(b: Brief, docs: { drawingCount: number; disciplines: string[] }, cfg: ProjectConfig): { outcome: ReadinessOutcome; items: ReadinessItem[]; explanation: string } {
  const items: ReadinessItem[] = [];
  const add = (code: string, label: string, status: ReadinessItem['status'], detail: string) => items.push({ code, label, status, detail });
  const cls = classFor(b, cfg);
  add('class', 'Supported project type', cls ? 'ok' : 'missing', cls?.label ?? 'This building use or number of floors is not supported yet.');
  const site = cfg.siteStatuses.find((s) => s.code === b.siteStatus);
  add('site', 'Site status', !site ? 'missing' : site.code === 'unknown' ? 'attention' : 'ok', site?.label ?? 'Tell us whether you have a site and access to it.');
  const stage = cfg.designStages.find((s) => s.code === b.designStage);
  if (!stage) add('design', 'Design stage', 'missing', 'Tell us how far the design has got.');
  else add('design', 'Design stage', stage.measurable ? 'ok' : 'attention', stage.measurable ? stage.label : `${stage.label}: drawings are not yet detailed enough to measure.`);
  const drawn = docs.drawingCount > 0;
  add('drawings', 'Drawings uploaded', drawn ? 'ok' : 'missing', drawn ? `${docs.drawingCount} drawing(s)` : 'A reviewed estimate needs drawings to measure.');
  if (cls?.requiresStructuralBeyondFloors && (b.floors ?? 0) > cls.requiresStructuralBeyondFloors) {
    const has = docs.disciplines.includes('structural');
    add('structural', 'Structural drawings', has ? 'ok' : 'missing', has ? 'Provided' : `Buildings over ${cls.requiresStructuralBeyondFloors} floor(s) need structural design by a qualified engineer.`);
  }
  if (b.hasGeotechnical) add('ground', 'Ground investigation', 'ok', 'Available');
  else add('ground', 'Ground investigation', 'attention', 'Foundations are priced as a provisional sum until a ground investigation is available.');

  if (!cls) return { outcome: 'cannot_estimate', items, explanation: 'We cannot estimate this type of project responsibly yet.' };
  if (items.some((i) => i.status === 'missing' && ['design', 'drawings', 'structural'].includes(i.code)) || stage?.measurable === false) {
    return { outcome: 'needs_professional', items, explanation: 'An indicative range is available, but a reviewed estimate needs measurable drawings. A designer or engineer may need to complete them first.' };
  }
  return { outcome: 'can_proceed', items, explanation: 'You can request a professionally reviewed estimate.' };
}

// ---------------------------------------------------------------- indicative range (§10.1 step 3, MVP §4.3)
export type IndicativeResult =
  | { ok: true; lowMinor: bigint; highMinor: bigint; perM2: { lowMinor: number; highMinor: number }; contingencyPct: number; benchmark: Benchmark; areaM2: string; classLabel: string }
  | { ok: false; reason: 'missing_inputs' | 'unsupported_class' | 'not_enough_local_data'; message: string; missing?: string[] };

export function indicativeRange(b: Brief, pack: Pick<MarketPack, 'projects'>, now: Date): IndicativeResult {
  const cfg = pack.projects;
  const missing = intakeMissing(b).filter((m) => m.requiredFor !== 'review').map((m) => m.label);
  if (missing.length) return { ok: false, reason: 'missing_inputs', message: 'Answer these to see a range.', missing };
  const cls = classFor(b, cfg);
  if (!cls) return { ok: false, reason: 'unsupported_class', message: 'We do not have benchmarks for this type of building.' };
  const maxAge = cfg.benchmarkMaxAgeDays * DAY_MS;
  const bm = cfg.benchmarks.find((x) => x.classCode === cls.code && x.regionCode === b.regionCode && x.finishBand === b.finishBand && now.getTime() - new Date(x.observedAt).getTime() <= maxAge);
  if (!bm) return { ok: false, reason: 'not_enough_local_data', message: 'Not enough local data to give a range for this location and finish level. You can still request a reviewed estimate.' };
  const area = Number(b.grossFloorAreaM2);
  if (!(area > 0)) return { ok: false, reason: 'missing_inputs', message: 'Enter the approximate floor area.', missing: ['Approximate floor area'] };
  const c = 1 + cfg.indicativeContingencyPct / 100;
  // Rounded to a coarse step so the range never looks more precise than it is.
  const step = 100_000n * 100n;
  const round = (v: number) => (BigInt(Math.round(v)) / step) * step;
  return {
    ok: true,
    lowMinor: round(bm.lowPerM2Minor * area),
    highMinor: round(bm.highPerM2Minor * area * c) + step,
    perM2: { lowMinor: bm.lowPerM2Minor, highMinor: bm.highPerM2Minor },
    contingencyPct: cfg.indicativeContingencyPct, benchmark: bm, areaM2: String(area), classLabel: cls.label,
  };
}
