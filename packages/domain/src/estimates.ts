import { defineMachine } from './core';
import { divRound, formatDec, max0, parseDec, pctOf, SCALE, sumMinor } from './decimal';
import { DAY_MS, failing } from './num';
import type { ProjectConfig } from './projects';
import { isKnownUnit } from './units';

// Estimation (spec §9.1, §10.3, §11.1, §11.3, §11.6; MVP §5). Maturity and labels (§11.1).
export const MATURITY = {
  indicative: { label: 'Indicative range', notice: 'Not a bill of quantities or a supplier quote.', canFeedRfq: false },
  client_specified: { label: 'Client-specified scope', notice: 'Client-specified scope — not platform-reviewed.', canFeedRfq: true },
  draft_takeoff: { label: 'Draft takeoff', notice: 'Requires review.', canFeedRfq: false },
  reviewed_cost_plan: { label: 'Professionally reviewed', notice: 'A named, qualified reviewer checked the stated scope and basis.', canFeedRfq: true },
} as const;
export type Maturity = keyof typeof MATURITY;

// Reviewed estimate version lifecycle (§9.1).
export const ESTIMATE_STATES = ['draft', 'submitted', 'under_review', 'information_required', 'changes_requested', 'reviewed', 'issued', 'accepted', 'expired', 'superseded', 'withdrawn'] as const;
export type EstimateState = (typeof ESTIMATE_STATES)[number];
export type EstimateCommand = 'submit' | 'assign' | 'request_information' | 'request_changes' | 'resume' | 'complete_review' | 'issue' | 'accept' | 'expire' | 'supersede' | 'withdraw';

export const estimateMachine = defineMachine<EstimateState, EstimateCommand>('EstimateVersion', ESTIMATE_STATES, [
  ['submit', 'draft', 'submitted'],
  ['assign', 'submitted', 'under_review'],
  ['request_information', 'under_review', 'information_required'],
  ['request_changes', 'under_review', 'changes_requested'],
  ['resume', ['information_required', 'changes_requested'], 'under_review'],
  ['complete_review', 'under_review', 'reviewed'],
  ['issue', 'reviewed', 'issued'],
  ['accept', 'issued', 'accepted'],
  ['expire', 'issued', 'expired'],
  ['supersede', ['issued', 'accepted', 'expired'], 'superseded'],
  ['withdraw', ['draft', 'submitted', 'under_review', 'information_required', 'changes_requested', 'reviewed', 'issued'], 'withdrawn'],
]);
export const ESTIMATE_ACTOR: Record<EstimateCommand, 'client' | 'reviewer' | 'system'> = {
  submit: 'client', assign: 'system', request_information: 'reviewer', request_changes: 'reviewer', resume: 'reviewer',
  complete_review: 'reviewer', issue: 'reviewer', accept: 'client', expire: 'system', supersede: 'system', withdraw: 'client',
};

// Lines and arithmetic (§8.4, §8.5).
export const RATE_COMPONENTS = ['labour', 'material', 'plant', 'logistics', 'other'] as const;
export type RateComponent = (typeof RATE_COMPONENTS)[number];

export const SOURCE_CLASSES = ['supplier_confirmed_quote', 'recent_marketplace_offer', 'historical_project_actual', 'professional_rate_book', 'published_dataset', 'advertised_listing_price', 'modelled_benchmark', 'manual_estimate'] as const;
export type SourceClass = (typeof SOURCE_CLASSES)[number];
export const SOURCE_LABELS: Record<SourceClass, string> = {
  supplier_confirmed_quote: 'Supplier-confirmed quote', recent_marketplace_offer: 'Recent marketplace offer', historical_project_actual: 'Historical project actual',
  professional_rate_book: 'Professional rate book', published_dataset: 'Published dataset', advertised_listing_price: 'Advertised listing price',
  modelled_benchmark: 'Modelled benchmark', manual_estimate: 'Manual estimate',
};

export type QuantitySource = 'measurement' | 'client_entered' | 'imported' | 'provisional_sum';
export type LineStatus = 'measured' | 'provisional' | 'excluded' | 'clarification_required';

export interface LineInput {
  id: string;
  section: string;
  description: string;
  specification?: string | null;
  unit: string;
  /** Scaled decimals (×10^6). */
  gross: bigint; deductions: bigint; wastePct: number;
  /** Unit rate by component, scaled minor units. */
  rates: Partial<Record<RateComponent, bigint>>;
  taxRatePct: number;
  status: LineStatus;
  quantitySource: QuantitySource | null;
  measurementIds: string[];
  rate?: { sourceClass: SourceClass; reference: string; observedAt: string; validUntil: string | null; reconfirmedAt?: string | null } | null;
}

export interface LineCalc { net: bigint; waste: bigint; unitRate: bigint; amountMinor: bigint; taxMinor: bigint }

export const CALCULATION_VERSION = 'calc-2026.1';

/** Line amount at full precision, rounded once to minor units (§8.4). Excluded lines are zero. */
export function calcLine(l: LineInput): LineCalc {
  const base = max0(l.gross - l.deductions);
  const waste = pctOf(base, l.wastePct);
  const net = base + waste;
  const unitRate = sumMinor(RATE_COMPONENTS, (k) => l.rates[k] ?? 0n);
  if (l.status === 'excluded') return { net, waste, unitRate, amountMinor: 0n, taxMinor: 0n };
  const amountMinor = divRound(net * unitRate, SCALE * SCALE);
  return { net, waste, unitRate, amountMinor, taxMinor: pctOf(amountMinor, l.taxRatePct) };
}

export interface Totals { netMinor: bigint; contingencyMinor: bigint; taxMinor: bigint; grossMinor: bigint; bySection: Record<string, bigint>; calculationVersion: string }

/** Totals are the sum of rounded lines; contingency is its own component and is never blended into lines. */
export function totals(lines: LineInput[], contingencyPct: number): Totals {
  let net = 0n, tax = 0n;
  const bySection: Record<string, bigint> = {};
  for (const l of lines) {
    const c = calcLine(l);
    net += c.amountMinor; tax += c.taxMinor;
    bySection[l.section] = (bySection[l.section] ?? 0n) + c.amountMinor;
  }
  const contingency = pctOf(net, contingencyPct);
  return { netMinor: net, contingencyMinor: contingency, taxMinor: tax, grossMinor: net + contingency + tax, bySection, calculationVersion: CALCULATION_VERSION };
}

// Rates (§11.3).
export interface RateObservation {
  id: string; catalogItemId: string; regionCode: string; unit: string; sourceClass: SourceClass;
  rateMinor: bigint; observedAt: string; validUntil: string | null; rateCategory: 'volatile' | 'general' | 'labour';
  includesDelivery: boolean; includesTax: boolean; reference: string;
}

export function rateExpiry(o: Pick<RateObservation, 'observedAt' | 'validUntil' | 'rateCategory'>, cfg: Pick<ProjectConfig, 'rateFreshnessDays'>): Date {
  const fresh = new Date(new Date(o.observedAt).getTime() + cfg.rateFreshnessDays[o.rateCategory] * DAY_MS);
  const v = o.validUntil && new Date(o.validUntil);
  return v && v < fresh ? v : fresh;
}

/** The best valid rate for an item, region and unit: highest source class, then newest; expired ones only as `stale`. */
export function pickRate(obs: RateObservation[], q: { catalogItemId: string; regionCode: string; unit: string }, now: Date, cfg: Pick<ProjectConfig, 'rateFreshnessDays'>): { best: RateObservation | null; stale: RateObservation[] } {
  const match = obs.filter((o) => o.catalogItemId === q.catalogItemId && o.regionCode === q.regionCode && o.unit === q.unit);
  const valid = match.filter((o) => rateExpiry(o, cfg) > now);
  const rank = (o: RateObservation) => SOURCE_CLASSES.indexOf(o.sourceClass);
  valid.sort((a, b) => rank(a) - rank(b) || new Date(b.observedAt).getTime() - new Date(a.observedAt).getTime());
  return { best: valid[0] ?? null, stale: match.filter((o) => !valid.includes(o)) };
}

export function rateIsStale(rate: LineInput['rate'], category: 'volatile' | 'general' | 'labour', now: Date, cfg: Pick<ProjectConfig, 'rateFreshnessDays'>): boolean {
  return !!rate && rateExpiry({ observedAt: rate.reconfirmedAt ?? rate.observedAt, validUntil: rate.reconfirmedAt ? null : rate.validUntil, rateCategory: category }, cfg) <= now;
}

/** QA (§11.6). `key` (code plus line or subject) lets each warning be acknowledged separately. */
export interface QaFinding { key: string; code: string; severity: 'warning' | 'blocker'; lineId: string | null; message: string }
export interface QaContext {
  lines: (LineInput & { rateCategory: 'volatile' | 'general' | 'labour' })[];
  contingencyPct: number;
  assumptions: string[]; exclusions: string[];
  /** Measurement ids whose document revision has been superseded. */
  supersededMeasurementIds: Set<string>;
  previousGrossMinor: bigint | null; changeReason: string | null;
  requiredSections: string[];
  secondReviewDone: boolean;
  now: Date;
  cfg: Pick<ProjectConfig, 'rateFreshnessDays' | 'review'>;
}

export function runQa(c: QaContext): QaFinding[] {
  const f: QaFinding[] = [];
  const add = (code: string, severity: 'warning' | 'blocker', lineId: string | null, message: string, subject?: string) => f.push({ key: `${code}:${lineId ?? subject ?? '-'}`, code, severity, lineId, message });
  if (!c.lines.length) add('no_lines', 'blocker', null, 'The estimate has no lines.');
  const seen = new Map<string, string>();
  for (const l of c.lines) {
    const on = (code: string, message: string, severity: 'warning' | 'blocker' = 'blocker') => add(code, severity, l.id, message);
    if (!isKnownUnit(l.unit)) on('unit_invalid', `Unknown unit "${l.unit}".`);
    if (l.status !== 'excluded' && !l.quantitySource) on('quantity_source_missing', 'This line has no quantity source.');
    if (l.quantitySource === 'measurement' && !l.measurementIds.length) on('measurement_missing', 'This line says it is measured but has no measurements.');
    if (l.measurementIds.some((m) => c.supersededMeasurementIds.has(m))) on('superseded_revision', 'A measurement is on a drawing revision that has been superseded. Re-measure or confirm it on the new revision.');
    if (l.status !== 'excluded' && l.status !== 'clarification_required' && !l.rate) on('rate_source_missing', 'This line has no rate source.');
    if (l.rate && rateIsStale(l.rate, l.rateCategory, c.now, c.cfg)) on('rate_stale', 'The rate is past its freshness window. Reconfirm it or use a current rate.');
    if (l.status === 'clarification_required') on('clarification_open', 'A line still needs clarification. Resolve it, mark it provisional or exclude it.');
    if (l.gross < l.deductions) on('negative_quantity', 'Deductions are larger than the gross quantity.');
    const key = `${l.section}|${l.description.trim().toLowerCase()}|${l.unit}|${l.specification ?? ''}`;
    if (seen.has(key)) on('duplicate_line', 'This looks like a duplicate of another line.', 'warning');
    else seen.set(key, l.id);
    if (l.status !== 'excluded' && calcLine(l).unitRate === 0n && l.rate) on('zero_rate', 'The rate is zero.', 'warning');
  }
  for (const s of c.requiredSections) if (!c.lines.some((l) => l.section === s)) add('section_missing', 'warning', null, `No lines in the "${s}" work section. Add them, or record it as an exclusion.`, s);
  if (c.contingencyPct < c.cfg.review.minContingencyPct) add('contingency_low', 'warning', null, `Contingency is below ${c.cfg.review.minContingencyPct}%.`);
  if (!c.exclusions.length) add('exclusions_missing', 'warning', null, 'No exclusions are recorded.');
  if (!c.assumptions.length) add('assumptions_missing', 'warning', null, 'No assumptions are recorded (for example site access, logistics, taxes).');
  const t = totals(c.lines.filter((l) => l.status !== 'excluded'), c.contingencyPct);
  if (c.previousGrossMinor && c.previousGrossMinor > 0n && !c.changeReason) {
    const delta = Number((t.grossMinor - c.previousGrossMinor) * 10_000n / c.previousGrossMinor) / 100;
    if (Math.abs(delta) > c.cfg.review.largeDeltaPct) add('large_delta', 'warning', null, `The total changed by ${delta.toFixed(1)}% from the previous version. Record the reason.`);
  }
  if (t.grossMinor > BigInt(c.cfg.review.secondReviewAboveMinor) && !c.secondReviewDone) add('second_review_required', 'blocker', null, 'This estimate is above the value that needs a second reviewer.');
  return f;
}

// Version delta (§10.3 step 7).
export interface DeltaRow { key: string; description: string; change: 'added' | 'removed' | 'changed'; before: { qty: string; rate: string; amountMinor: string } | null; after: { qty: string; rate: string; amountMinor: string } | null; reasons: string[] }

/** Line-by-line changes between two versions, matched by a line key carried across versions. */
export function versionDelta(prev: (LineInput & { key: string })[], next: (LineInput & { key: string })[]): { rows: DeltaRow[]; beforeMinor: bigint; afterMinor: bigint } {
  const view = (l: LineInput) => { const c = calcLine(l); return { qty: formatDec(c.net, 3), rate: formatDec(c.unitRate, 2), amountMinor: String(c.amountMinor) }; };
  const pm = new Map(prev.map((l) => [l.key, l]));
  const rows: DeltaRow[] = [];
  for (const l of next) {
    const p = pm.get(l.key);
    if (!p) { rows.push({ key: l.key, description: l.description, change: 'added', before: null, after: view(l), reasons: [] }); continue; }
    const a = view(p), b = view(l);
    const reasons = failing([
      [a.qty !== b.qty, 'quantity'], [a.rate !== b.rate, 'rate'], [p.status !== l.status, `status: ${p.status} → ${l.status}`],
      [(p.specification ?? '') !== (l.specification ?? ''), 'specification'], [p.unit !== l.unit, 'unit'],
    ]);
    if (reasons.length) rows.push({ key: l.key, description: l.description, change: 'changed', before: a, after: b, reasons });
  }
  for (const p of prev) if (!next.some((l) => l.key === p.key)) rows.push({ key: p.key, description: p.description, change: 'removed', before: view(p), after: null, reasons: [] });
  const sum = (ls: LineInput[]) => sumMinor(ls, (l) => calcLine(l).amountMinor);
  return { rows, beforeMinor: sum(prev), afterMinor: sum(next) };
}

// Quantity list import (§12.1).
const UNIT_ALIASES: Record<string, string> = {
  'm²': 'm2', sqm: 'm2', 'sq m': 'm2', 'sq.m': 'm2', m2: 'm2', 'm³': 'm3', cum: 'm3', 'cu m': 'm3', m3: 'm3',
  lm: 'm', 'lin m': 'm', metre: 'm', metres: 'm', meter: 'm', meters: 'm', m: 'm',
  nr: 'piece', no: 'piece', 'no.': 'piece', pcs: 'piece', pc: 'piece', each: 'piece', ea: 'piece', piece: 'piece', pieces: 'piece',
  kg: 'kg', t: 'tonne', ton: 'tonne', tons: 'tonne', tonne: 'tonne', tonnes: 'tonne', bag: 'bag', bags: 'bag', trip: 'trip', trips: 'trip',
  l: 'litre', litre: 'litre', litres: 'litre', item: 'job', sum: 'job', ls: 'job', 'l.s.': 'job', job: 'job', day: 'day', days: 'day', hr: 'hour', hour: 'hour', hours: 'hour',
};
export const normalizeUnit = (u: string) => {
  const k = u.trim().toLowerCase(), v = UNIT_ALIASES[k] ?? k;
  return isKnownUnit(v) ? v : null;
};

function splitCsvLine(line: string): string[] {
  const out: string[] = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

export interface ImportedRow { row: number; section: string; description: string; specification: string | null; quantity: bigint; unit: string; originalUnit: string; notes: string | null }

/** Parses a quantity list (CSV with a header row), keeping the original unit beside the normalized one (§8.5). */
export function parseQuantityCsv(text: string, defaultSection: string, maxRows = 2000): { rows: ImportedRow[]; errors: { row: number; message: string }[] } {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const errors: { row: number; message: string }[] = [];
  if (!lines.length) return { rows: [], errors: [{ row: 0, message: 'The file is empty.' }] };
  const header = splitCsvLine(lines[0]!).map((h) => h.toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const ci = { d: col('description', 'item', 'item description'), q: col('quantity', 'qty'), u: col('unit', 'units', 'uom'), s: col('section', 'work section', 'trade'), sp: col('specification', 'spec'), n: col('notes', 'note', 'remarks') };
  if (ci.d < 0 || ci.q < 0 || ci.u < 0) return { rows: [], errors: [{ row: 1, message: 'The first row must name the columns, including description, quantity and unit.' }] };
  const rows: ImportedRow[] = [];
  for (let i = 1; i < lines.length && rows.length < maxRows; i++) {
    const c = splitCsvLine(lines[i]!), row = i + 1;
    const description = c[ci.d] ?? '';
    const qty = parseDec(c[ci.q] ?? '');
    const unitRaw = c[ci.u] ?? '';
    const unit = normalizeUnit(unitRaw);
    const message = !description ? 'Description is empty.' : qty == null || qty < 0n ? `Quantity "${c[ci.q] ?? ''}" is not a number.` : !unit ? `Unit "${unitRaw}" is not recognised.` : null;
    if (message) errors.push({ row, message });
    else rows.push({ row, section: (ci.s >= 0 && c[ci.s]) || defaultSection, description: description.slice(0, 300), specification: ci.sp >= 0 ? c[ci.sp] || null : null, quantity: qty!, unit: unit!, originalUnit: unitRaw, notes: ci.n >= 0 ? c[ci.n] || null : null });
  }
  if (lines.length - 1 > maxRows) errors.push({ row: maxRows + 2, message: `Only the first ${maxRows} rows were imported.` });
  return { rows, errors };
}

/** Canonical JSON (sorted keys, bigint as string) so a snapshot hash is stable (§8.6). */
export function canonicalJson(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'bigint') return JSON.stringify(v.toString());
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  if (typeof v === 'object') return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

