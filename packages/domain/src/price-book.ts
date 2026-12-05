/**
 * The price book (Phase 5): what an item typically costs in a town, from every live marketplace listing and every
 * dated price check (`rate_observations`), compared per comparable unit. Pure functions; the API gathers the samples.
 *
 * Two rules hold here and are tested:
 *  - A typical price is worked out from all the samples it is given. A sample carries no promotion or payment data
 *    (`PriceSample` has no such field), so a paid placement can never move it; the API feeds it every live listing
 *    and price check, never only paying sellers' (`apps/api/test/price-book.test.ts`).
 *  - Prices older than `staleAfterDays` are flagged, never silently mixed in as fresh.
 */
import { pricePerLineUnit, type PackSize } from './units';

// ---------------------------------------------------------------- configuration (market pack, [Proposed])
export interface PriceCheckItem {
  /** `catalog_items.code` whose price checks price this kind of line. */
  catalogCode: string;
  /** The line's shop query and category it prices (`MaterialLine.shop`). */
  q: string;
  category?: string;
  /** What one of the check's units holds (a check per "bag" of 50 kg cement). */
  pack?: PackSize;
}

export interface PriceBookConfig {
  /** A price confirmed (listing) or observed (price check) longer ago than this is stale. */
  staleAfterDays: number;
  /** Fewer samples than this and a town's book widens to the region, then the whole market; below it a line says "few prices". */
  minSample: number;
  /** Price checks older than this are not read at all. */
  checksLookbackDays: number;
  /** Which price checks stand for which materials-list lines. */
  checkItems: PriceCheckItem[];
}

export const DEFAULT_PRICE_BOOK_CONFIG: PriceBookConfig = {
  staleAfterDays: 14,
  minSample: 3,
  checksLookbackDays: 180,
  checkItems: [{ catalogCode: 'cement-42-5-50kg', q: 'cement', category: 'cement', pack: { value: 50, unit: 'kg' } }],
};

// ---------------------------------------------------------------- samples
export type PriceSource = 'listing' | 'check';

/** One price, already turned into the line's own unit. Deliberately has no promotion, fee or seller-payment field. */
export interface PriceSample {
  source: PriceSource;
  /** Minor units per one of the line's units. */
  perUnitMinor: number;
  /** When the price was last confirmed (listing) or observed (check), ISO. */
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

/** Turns raw listing and check prices into samples in the line's unit; prices that cannot be compared are left out. */
export function samplesFor(line: { unit: string; pack?: PackSize | null }, prices: RawPrice[]): PriceSample[] {
  const out: PriceSample[] = [];
  for (const p of prices) {
    const per = pricePerLineUnit(line, { unit: p.unit, pack: p.pack ?? null }, p.priceMinor);
    if (per === null || !Number.isFinite(per)) continue;
    out.push({ source: p.source, perUnitMinor: per, at: p.at, areaCode: p.areaCode ?? null, regionCode: p.regionCode ?? null });
  }
  return out;
}

// ---------------------------------------------------------------- statistics
/** The q-th quantile (0–1) of sorted values, linear between neighbours. */
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos); const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export const ageDays = (at: string, now: Date) => (now.getTime() - new Date(at).getTime()) / 86_400_000;
export const isStale = (at: string, now: Date, cfg: Pick<PriceBookConfig, 'staleAfterDays'>) => ageDays(at, now) > cfg.staleAfterDays;

export type PriceScope = 'town' | 'region' | 'market';

export interface PriceBookEntry {
  /** Where the samples come from: the town when it has enough, else its region, else the whole market. */
  scope: PriceScope;
  /** Typical (median) price per line unit, with the lower and upper quartile. Minor units, rounded. */
  medianMinor: number;
  lowMinor: number;
  highMinor: number;
  sampleSize: number;
  listings: number;
  checks: number;
  /** Oldest and newest price dates (ISO). */
  oldest: string;
  newest: string;
  /** Samples older than `staleAfterDays`. */
  staleCount: number;
  /** Fewer than `minSample` fresh prices: the typical price leans on old prices. */
  stale: boolean;
  /** At least `minSample` prices in all. */
  enough: boolean;
}

/** The samples for the narrowest scope that has enough: the town (its listings and its region's checks), the region, or everything. */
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

/**
 * The typical price for one line: median, interquartile range, sample size, dates and freshness, over all the samples
 * given (narrowed only by place). Null when there are none.
 */
export function priceBook(samples: PriceSample[], where: { areaCode?: string | null; regionCode?: string | null }, cfg: Pick<PriceBookConfig, 'minSample' | 'staleAfterDays'>, now: Date): PriceBookEntry | null {
  const usable = samples.filter((x) => Number.isFinite(x.perUnitMinor) && x.perUnitMinor >= 0 && !Number.isNaN(new Date(x.at).getTime()));
  if (!usable.length) return null;
  const { scope, samples: used } = scopeSamples(usable, where, cfg);
  const values = used.map((x) => x.perUnitMinor).sort((a, b) => a - b);
  const dates = used.map((x) => x.at).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  const staleCount = used.filter((x) => isStale(x.at, now, cfg)).length;
  return {
    scope,
    medianMinor: Math.round(quantile(values, 0.5)),
    lowMinor: Math.round(quantile(values, 0.25)),
    highMinor: Math.round(quantile(values, 0.75)),
    sampleSize: used.length,
    listings: used.filter((x) => x.source === 'listing').length,
    checks: used.filter((x) => x.source === 'check').length,
    oldest: dates[0]!,
    newest: dates.at(-1)!,
    staleCount,
    stale: used.length - staleCount < cfg.minSample,
    enough: used.length >= cfg.minSample,
  };
}

/** A line's estimate from its book entry: typical, low and high for the whole quantity, in minor units. */
export function lineEstimate(entry: PriceBookEntry, quantity: number): { medianMinor: number; lowMinor: number; highMinor: number } {
  const q = Math.max(0, quantity);
  return { medianMinor: Math.round(entry.medianMinor * q), lowMinor: Math.round(entry.lowMinor * q), highMinor: Math.round(entry.highMinor * q) };
}

/** Plain words for a book entry's basis: "Typical of 7 prices (5 listings, 2 checks) in Hilltop, 2 older than 14 days". */
export function priceBasis(entry: PriceBookEntry, placeLabel: string | null, cfg: Pick<PriceBookConfig, 'staleAfterDays'>): string {
  const parts = [entry.listings ? `${entry.listings} listing${entry.listings === 1 ? '' : 's'}` : '', entry.checks ? `${entry.checks} price check${entry.checks === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');
  const where = entry.scope === 'town' && placeLabel ? ` in ${placeLabel}` : entry.scope === 'region' && placeLabel ? ` in ${placeLabel}'s region` : ' across the market';
  const old = entry.staleCount ? `, ${entry.staleCount} older than ${cfg.staleAfterDays} days` : '';
  return `Typical of ${entry.sampleSize} price${entry.sampleSize === 1 ? '' : 's'} (${parts})${where}${old}`;
}
