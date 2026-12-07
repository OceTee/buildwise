/**
 * Provider performance, R3 slice 3 (spec §13.1.2, §26.4), from procurement and fulfilment records. A figure with fewer
 * than `minSample` records shows as a count, never a score, and ranking does not use it.
 */
import { HOUR_MS, plural, r1, r3, sumOf } from './num';

export interface PerformanceConfig {
  /** Older records are not counted. */
  windowDays: number;
  minSample: number;
  /** Local time for "arrived on the booked day" (a fixed offset keeps the rule pure). */
  utcOffsetMinutes: number;
  /** A response within this many hours counts as prompt. */
  promptResponseHours: number;
}

export const DEFAULT_PERFORMANCE_CONFIG: PerformanceConfig = { windowDays: 365, minSample: 5, utcOffsetMinutes: 60, promptResponseHours: 48 };

export interface PerfDelivery {
  /** YYYY-MM-DD, after any reschedule. */
  scheduledDate: string;
  state: string;
  arrivedAt: string | null;
  inspected: boolean;
  /** Raised at inspection. */
  discrepancies: number;
}
export interface PerfInvoice { state: string; matchStatus: 'matched' | 'variance' }
export interface PerfInvitation { invitedAt: string; respondedAt: string | null; state: string }
export interface PerfQuote {
  /** Of the newest submitted version. */
  state: string;
  /** Withdrawn after submitting and not replaced. */
  withdrawn: boolean;
  validUntil: string | null;
  rfqDeadline: string;
}
export interface PerformanceInputs { deliveries: PerfDelivery[]; invoices: PerfInvoice[]; invitations: PerfInvitation[]; quotes: PerfQuote[] }

export type MetricKey = 'onTimeDelivery' | 'discrepancyRate' | 'invoiceMatch' | 'quoteResponseTime' | 'quoteReliability';
export interface Metric {
  key: MetricKey;
  label: string;
  sample: number;
  /** Records meeting the rule (for rates). */
  count: number;
  /** 0–1 for rates, hours for response time; null when too few records. */
  value: number | null;
  enough: boolean;
  /** The score, or the raw count when the sample is small. */
  display: string;
  higherIsBetter: boolean;
}
export interface ProviderPerformance {
  windowDays: number;
  minSample: number;
  metrics: Metric[];
  /** What ranking reads; null where the sample is small. */
  summary: PerformanceSummary;
}
export interface PerformanceSummary {
  onTimeRate: number | null;
  discrepancyRate: number | null;
  invoiceMatchRate: number | null;
  quoteReliability: number | null;
  medianResponseHours: number | null;
  /** Deliveries that arrived (the delivery-record sample). */
  deliveries: number;
}

export const EMPTY_PERFORMANCE: PerformanceSummary = { onTimeRate: null, discrepancyRate: null, invoiceMatchRate: null, quoteReliability: null, medianResponseHours: null, deliveries: 0 };

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function localDate(at: string | Date, utcOffsetMinutes: number): string {
  return new Date(new Date(at).getTime() + utcOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function rate(key: MetricKey, label: string, count: number, sample: number, cfg: PerformanceConfig, text: (c: number, n: number) => string, higherIsBetter = true): Metric {
  const enough = sample >= cfg.minSample;
  return {
    key, label, sample, count, value: enough ? count / sample : null, enough,
    display: sample === 0 ? 'No records yet' : enough ? `${pct(count / sample)} (${text(count, sample)})` : `${text(count, sample)}: too few to score`, higherIsBetter,
  };
}

const fmtHours = (h: number) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${r1(h)} h` : `${r1(h / 24)} days`);

export function providerPerformance(inp: PerformanceInputs, cfg: PerformanceConfig): ProviderPerformance {
  // On time: arrived on or before the booked day (local time); only deliveries that arrived count.
  const arrived = inp.deliveries.filter((d) => d.arrivedAt && d.state !== 'cancelled');
  const inspected = inp.deliveries.filter((d) => d.inspected);
  const invoices = inp.invoices.filter((i) => i.state !== 'withdrawn');
  // Response time: invitation to quote or decline.
  const answered = inp.invitations.filter((i) => i.respondedAt && (i.state === 'quoted' || i.state === 'declined'));
  const hours = answered.map((i) => Math.max(0, (new Date(i.respondedAt!).getTime() - new Date(i.invitedAt).getTime()) / HOUR_MS));
  const med = median(hours);
  const prompt = hours.filter((h) => h <= cfg.promptResponseHours).length;
  const enoughTime = answered.length >= cfg.minSample;
  const of = (one: string, many?: string, end = '') => (c: number, n: number) => `${c} of ${plural(n, one, many)}${end}`;
  const metrics: Metric[] = [
    rate('onTimeDelivery', 'On-time delivery', arrived.filter((d) => localDate(d.arrivedAt!, cfg.utcOffsetMinutes) <= d.scheduledDate).length, arrived.length, cfg,
      of('delivery', 'deliveries', ' on the booked day')),
    // Inspected deliveries with at least one discrepancy.
    rate('discrepancyRate', 'Deliveries with a discrepancy', inspected.filter((d) => d.discrepancies > 0).length, inspected.length, cfg,
      of('inspected delivery', 'inspected deliveries'), false),
    // Invoices whose three-way match found no variance.
    rate('invoiceMatch', 'Invoices matching order and receipt', invoices.filter((i) => i.matchStatus === 'matched').length, invoices.length, cfg, of('invoice')),
    {
      key: 'quoteResponseTime', label: 'Quote response time', sample: answered.length, count: prompt, value: enoughTime ? med : null, enough: enoughTime, higherIsBetter: false,
      display: answered.length === 0 ? 'No records yet' : enoughTime ? `Median ${fmtHours(med!)} (${prompt} of ${answered.length} within ${cfg.promptResponseHours} h)` : `${plural(answered.length, 'response')}: too few to score`,
    },
    // Submitted quotes kept open to the deadline: not withdrawn, not left to lapse before it.
    rate('quoteReliability', 'Quotes kept to the deadline', inp.quotes.filter((q) => !q.withdrawn && !(q.validUntil && q.validUntil < q.rfqDeadline.slice(0, 10))).length,
      inp.quotes.length, cfg, of('quote')),
  ];
  const v = (i: number) => metrics[i]!.value;
  return {
    windowDays: cfg.windowDays, minSample: cfg.minSample, metrics,
    summary: { onTimeRate: v(0), discrepancyRate: v(1), invoiceMatchRate: v(2), quoteReliability: v(4), medianResponseHours: v(3), deliveries: arrived.length },
  };
}

/** The delivery-record ranking factor (0–1): neutral (0.5) until there are enough deliveries, so no history is neither rewarded nor punished. */
export function deliveryRecordScore(p: PerformanceSummary | null | undefined): { value: number; detail: string } {
  const parts = !p ? [] : [
    p.onTimeRate != null && { v: p.onTimeRate, text: `${pct(p.onTimeRate)} on time` },
    p.discrepancyRate != null && { v: 1 - p.discrepancyRate, text: `${pct(p.discrepancyRate)} with a discrepancy` },
    p.invoiceMatchRate != null && { v: p.invoiceMatchRate, text: `${pct(p.invoiceMatchRate)} of invoices matched` },
  ].filter((x) => !!x);
  if (!parts.length) return { value: 0.5, detail: p?.deliveries ? `${plural(p.deliveries, 'delivery', 'deliveries')} so far: too few to score (neutral)` : 'No completed deliveries yet (neutral score)' };
  return { value: r3(sumOf(parts, (x) => x.v) / parts.length), detail: `Deliveries: ${parts.map((x) => x.text).join(', ')}` };
}
