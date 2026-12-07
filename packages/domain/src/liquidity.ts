import { median } from './performance';
import { HOUR_MS, r1 } from './num';

/**
 * Marketplace liquidity, the R3 exit gate (spec §25): at least `targetPct` of RFQs get `minComparableResponses`
 * like-for-like responses within `windowHours` of publishing, by category, area and week. The API decides
 * like-for-like with the comparison page's `compareQuotes` rule.
 */

export interface LiquidityConfig {
  minComparableResponses: number;
  windowHours: number;
  /** Per cent of RFQs [Proposed, validate in R0]. */
  targetPct: number;
  /** Fewer decided RFQs in a cell and it shows a count, not a share. */
  minRfqsPerCell: number;
  /** How far back the dashboard looks. */
  weeks: number;
}
export const DEFAULT_LIQUIDITY_CONFIG: LiquidityConfig = { minComparableResponses: 3, windowHours: 72, targetPct: 80, minRfqsPerCell: 5, weeks: 12 };

export interface LiquidityResponse { providerOrgId: string; submittedAt: string; likeForLike: boolean }
export interface LiquidityRfq {
  id: string;
  categorySlug: string; categoryName: string;
  areaCode: string; areaLabel: string;
  publishedAt: string;
  responses: LiquidityResponse[];
}

export interface RfqLiquidity {
  id: string;
  /** Distinct providers with a like-for-like response inside the window. */
  comparable: number;
  /** Distinct providers with any response inside the window. */
  responses: number;
  /** null while the window is open and the target not reached yet. */
  met: boolean | null;
  windowEndsAt: string;
  /** From publishing to the response that reached the target. */
  hoursToTarget: number | null;
}

export function rfqLiquidity(r: LiquidityRfq, cfg: Pick<LiquidityConfig, 'minComparableResponses' | 'windowHours'>, now: Date): RfqLiquidity {
  const start = new Date(r.publishedAt).getTime();
  const end = start + cfg.windowHours * HOUR_MS;
  const inWindow = r.responses.filter((x) => { const t = new Date(x.submittedAt).getTime(); return t >= start && t <= end; });
  // Each provider's first like-for-like response, in time order.
  const first = new Map<string, number>();
  for (const x of inWindow) if (x.likeForLike) first.set(x.providerOrgId, Math.min(first.get(x.providerOrgId) ?? Infinity, new Date(x.submittedAt).getTime()));
  const times = [...first.values()].sort((a, b) => a - b);
  const reached = times.length >= cfg.minComparableResponses ? times[cfg.minComparableResponses - 1]! : null;
  return {
    id: r.id, comparable: times.length, responses: new Set(inWindow.map((x) => x.providerOrgId)).size, met: reached != null ? true : now.getTime() > end ? false : null,
    windowEndsAt: new Date(end).toISOString(), hoursToTarget: reached != null ? r1((reached - start) / HOUR_MS) : null,
  };
}

export interface LiquidityCell {
  key: string;
  label: string;
  /** Met, or window closed. */
  decided: number;
  met: number;
  pending: number;
  /** Per cent of decided RFQs that met the target; null below `minRfqsPerCell`. */
  sharePct: number | null;
  enough: boolean;
  medianComparable: number | null;
  meetsTarget: boolean | null;
}

export interface LiquidityReport {
  config: LiquidityConfig;
  overall: LiquidityCell;
  byCategory: LiquidityCell[];
  byArea: LiquidityCell[];
  byWeek: LiquidityCell[];
  gate: { met: boolean; text: string };
}

/** Monday (UTC) of an instant's week, YYYY-MM-DD. */
export function weekOf(at: string): string {
  const d = new Date(at);
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

function cell(key: string, label: string, items: { r: LiquidityRfq; l: RfqLiquidity }[], cfg: LiquidityConfig): LiquidityCell {
  const decided = items.filter((x) => x.l.met !== null);
  const met = decided.filter((x) => x.l.met).length;
  const enough = decided.length >= cfg.minRfqsPerCell;
  const sharePct = enough ? Math.round((met / decided.length) * 1000) / 10 : null;
  return {
    key, label, decided: decided.length, met, pending: items.length - decided.length, sharePct, enough,
    medianComparable: median(decided.map((x) => x.l.comparable)), meetsTarget: sharePct == null ? null : sharePct >= cfg.targetPct,
  };
}

function groupBy(items: { r: LiquidityRfq; l: RfqLiquidity }[], key: (r: LiquidityRfq) => [string, string], cfg: LiquidityConfig) {
  const groups = new Map<string, { label: string; items: typeof items }>();
  for (const x of items) {
    const [k, label] = key(x.r);
    (groups.get(k) ?? groups.set(k, { label, items: [] }).get(k)!).items.push(x);
  }
  return [...groups].map(([k, g]) => cell(k, g.label, g.items, cfg));
}

export function liquidityReport(rfqs: LiquidityRfq[], cfg: LiquidityConfig, now: Date): LiquidityReport {
  const items = rfqs.map((r) => ({ r, l: rfqLiquidity(r, cfg, now) }));
  const overall = cell('all', 'All requests for quotes', items, cfg);
  const byDecided = (a: LiquidityCell, b: LiquidityCell) => b.decided - a.decided || a.label.localeCompare(b.label);
  return {
    config: cfg, overall,
    byCategory: groupBy(items, (r) => [r.categorySlug, r.categoryName], cfg).sort(byDecided),
    byArea: groupBy(items, (r) => [r.areaCode, r.areaLabel], cfg).sort(byDecided),
    byWeek: groupBy(items, (r) => { const w = weekOf(r.publishedAt); return [w, `Week of ${w}`]; }, cfg).sort((a, b) => a.key.localeCompare(b.key)),
    gate: {
      met: overall.meetsTarget === true,
      text: overall.sharePct == null
        ? `Not enough decided requests yet (${overall.decided} of ${cfg.minRfqsPerCell} needed) to judge the exit gate.`
        : `${overall.sharePct}% of requests got ${cfg.minComparableResponses} or more comparable responses within ${cfg.windowHours} hours (target ${cfg.targetPct}%).`,
    },
  };
}
