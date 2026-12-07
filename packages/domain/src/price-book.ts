/**
 * The price book (Phase 5): what an item typically costs in a town, from every live listing and dated price check.
 * Tested rules: a sample carries no promotion or payment data, so a paid placement can never move a typical price;
 * prices older than `staleAfterDays` are flagged, never mixed in as fresh.
 */
import { pricePerLineUnit, type PackSize } from './units';
import { DAY_MS, plural } from './num';

export interface PriceCheckItem {
  /** `catalog_items.code` whose price checks price this kind of line. */
  catalogCode: string;
  /** The line's shop query and category (`MaterialLine.shop`). */
  q: string;
  category?: string;
  /** What one of the check's units holds. */
  pack?: PackSize;
}

export interface PriceBookConfig {
  staleAfterDays: number;
  /** Below this a town's book widens to the region, then the market. */
  minSample: number;
  checksLookbackDays: number;
  checkItems: PriceCheckItem[];
}

export const DEFAULT_PRICE_BOOK_CONFIG: PriceBookConfig = {
  staleAfterDays: 14,
  minSample: 3,
  checksLookbackDays: 180,
  checkItems: [{ catalogCode: 'cement-42-5-50kg', q: 'cement', category: 'cement', pack: { value: 50, unit: 'kg' } }],
};

export type PriceSource = 'listing' | 'check';

/** One price in the line's own unit. Deliberately has no promotion, fee or seller-payment field. */
export interface PriceSample {
  source: PriceSource;
  perUnitMinor: number;
  /** Last confirmed (listing) or observed (check), ISO. */
  at: string;
  /** Town (listings) and region (both). */
  areaCode?: string | null;
  regionCode?: string | null;
}

export interface RawPrice {
  source: PriceSource;
  priceMinor: number;
  unit: string;
  pack?: PackSize | null;
  at: string;
  areaCode?: string | null;
  regionCode?: string | null;
}

/** Raw prices as samples in the line's unit, leaving out what cannot be compared. */
export function samplesFor(line: { unit: string; pack?: PackSize | null }, prices: RawPrice[]): PriceSample[] {
  return prices.flatMap((p) => {
    const per = pricePerLineUnit(line, { unit: p.unit, pack: p.pack ?? null }, p.priceMinor);
    return per === null || !Number.isFinite(per) ? [] : [{ source: p.source, perUnitMinor: per, at: p.at, areaCode: p.areaCode ?? null, regionCode: p.regionCode ?? null }];
  });
}

/** The q-th quantile (0–1) of sorted values, linear between neighbours. */
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export const ageDays = (at: string, now: Date) => (now.getTime() - new Date(at).getTime()) / DAY_MS;
export const isStale = (at: string, now: Date, cfg: Pick<PriceBookConfig, 'staleAfterDays'>) => ageDays(at, now) > cfg.staleAfterDays;

export type PriceScope = 'town' | 'region' | 'market';

export interface PriceBookEntry {
  scope: PriceScope;
  /** Median and quartiles per line unit, minor units, rounded. */
  medianMinor: number;
  lowMinor: number;
  highMinor: number;
  sampleSize: number;
  listings: number;
  checks: number;
  oldest: string;
  newest: string;
  staleCount: number;
  /** Fewer than `minSample` fresh prices: the typical price leans on old prices. */
  stale: boolean;
  enough: boolean;
}

/** The narrowest scope with enough samples: the town (its listings, its region's checks), the region, or everything. */
export function scopeSamples(samples: PriceSample[], where: { areaCode?: string | null; regionCode?: string | null }, cfg: Pick<PriceBookConfig, 'minSample'>): { scope: PriceScope; samples: PriceSample[] } {
  if (where.areaCode) {
    const town = samples.filter((x) => (x.source === 'listing' ? x.areaCode === where.areaCode : x.regionCode === where.regionCode));
    if (town.length >= cfg.minSample) return { scope: 'town', samples: town };
  }
  if (where.regionCode) {
    const region = samples.filter((x) => x.regionCode === where.regionCode);
    if (region.length >= cfg.minSample) return { scope: 'region', samples: region };
  }
  return { scope: 'market', samples };
}

/** The typical price for one line over all the samples given (narrowed only by place); null when there are none. */
export function priceBook(samples: PriceSample[], where: { areaCode?: string | null; regionCode?: string | null }, cfg: Pick<PriceBookConfig, 'minSample' | 'staleAfterDays'>, now: Date): PriceBookEntry | null {
  const usable = samples.filter((x) => Number.isFinite(x.perUnitMinor) && x.perUnitMinor >= 0 && !Number.isNaN(new Date(x.at).getTime()));
  if (!usable.length) return null;
  const { scope, samples: used } = scopeSamples(usable, where, cfg);
  const values = used.map((x) => x.perUnitMinor).sort((a, b) => a - b);
  const dates = used.map((x) => x.at).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  const staleCount = used.filter((x) => isStale(x.at, now, cfg)).length;
  const count = (source: PriceSource) => used.filter((x) => x.source === source).length;
  return {
    scope,
    medianMinor: Math.round(quantile(values, 0.5)),
    lowMinor: Math.round(quantile(values, 0.25)),
    highMinor: Math.round(quantile(values, 0.75)),
    sampleSize: used.length,
    listings: count('listing'),
    checks: count('check'),
    oldest: dates[0]!,
    newest: dates.at(-1)!,
    staleCount,
    stale: used.length - staleCount < cfg.minSample,
    enough: used.length >= cfg.minSample,
  };
}

/** Typical, low and high for the whole quantity, in minor units. */
export function lineEstimate(entry: PriceBookEntry, quantity: number): { medianMinor: number; lowMinor: number; highMinor: number } {
  const of = (v: number) => Math.round(v * Math.max(0, quantity));
  return { medianMinor: of(entry.medianMinor), lowMinor: of(entry.lowMinor), highMinor: of(entry.highMinor) };
}

/** Plain words for a book entry's basis: "Typical of 7 prices (5 listings, 2 checks) in Hilltop, 2 older than 14 days". */
export function priceBasis(entry: PriceBookEntry, placeLabel: string | null, cfg: Pick<PriceBookConfig, 'staleAfterDays'>): string {
  const parts = [entry.listings ? plural(entry.listings, 'listing') : '', entry.checks ? plural(entry.checks, 'price check') : ''].filter(Boolean).join(', ');
  const where = entry.scope === 'town' && placeLabel ? ` in ${placeLabel}` : entry.scope === 'region' && placeLabel ? ` in ${placeLabel}'s region` : ' across the market';
  const old = entry.staleCount ? `, ${entry.staleCount} older than ${cfg.staleAfterDays} days` : '';
  return `Typical of ${plural(entry.sampleSize, 'price')} (${parts})${where}${old}`;
}
