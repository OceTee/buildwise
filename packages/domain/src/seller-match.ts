/**
 * The seller matcher (Phase 5): for one materials-list line, the nearby sellers who stock it, ranked by distance,
 * price against the typical price and rating. Pure functions; the API gathers the offers.
 *
 * Paid placements: an organic ranking is worked out from `SellerOffer` alone, which has no promotion or payment field,
 * so paying never moves anyone's score or place. Sponsored slots are a separate, labelled list drawn from the
 * promoted offers (`sponsoredPicks`); they never remove, reorder or rescore an organic entry.
 */
import { r3 } from './num';

// ---------------------------------------------------------------- configuration (market pack, [Proposed])
export interface SellerMatchConfig {
  /** How much each factor counts (they sum to 1). */
  weights: { distance: number; price: number; rating: number };
  /** At or beyond this distance the distance factor is 0. */
  maxDistanceKm: number;
  /** Organic sellers shown per line. */
  shown: number;
  /** Most sponsored (labelled) slots per line. */
  sponsoredSlots: number;
  /** Reviews a rating is shrunk toward the neutral middle by (a seller with 1 five-star review is not a 5). */
  ratingPrior: number;
  /** How many sellers "Get quotes" asks at once: at least `min`, never more than `max`. */
  quotePick: { min: number; max: number };
}

export const DEFAULT_SELLER_MATCH_CONFIG: SellerMatchConfig = {
  weights: { distance: 0.4, price: 0.4, rating: 0.2 },
  maxDistanceKm: 50,
  shown: 5,
  sponsoredSlots: 1,
  ratingPrior: 3,
  quotePick: { min: 3, max: 5 },
};

/** The fields ranking may read. Nothing about promotions, fees or payments. */
export interface SellerOffer {
  listingId: string;
  sellerId: string;
  /** Km from the buyer's town, or null when either is unknown. */
  distanceKm: number | null;
  /** What the whole line costs from this listing (whole packs), or null when it needs a quote. */
  lineTotalMinor: number | null;
  /** Published reviews of the seller. */
  rating: { average: number; count: number } | null;
}

export const RANKING_FIELDS: readonly (keyof SellerOffer)[] = ['listingId', 'sellerId', 'distanceKm', 'lineTotalMinor', 'rating'];

export interface RankedSeller<T> {
  offer: T;
  score: number;
  factors: { distance: number; price: number; rating: number };
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const UNKNOWN = 0.3;

/** Each factor 0–1. Price is against the typical whole-line cost: half the typical price scores 1, the typical price 0.5, half as much again 0. */
export function sellerFactors(o: SellerOffer, typicalLineMinor: number | null, cfg: SellerMatchConfig): RankedSeller<SellerOffer>['factors'] {
  const distance = o.distanceKm === null ? UNKNOWN : clamp01(1 - o.distanceKm / cfg.maxDistanceKm);
  const price = o.lineTotalMinor === null ? UNKNOWN : typicalLineMinor && typicalLineMinor > 0 ? clamp01(1.5 - o.lineTotalMinor / typicalLineMinor) : 0.5;
  const rating = o.rating && o.rating.count > 0
    ? clamp01((o.rating.count * ((o.rating.average - 1) / 4) + cfg.ratingPrior * 0.5) / (o.rating.count + cfg.ratingPrior))
    : 0.5;
  return { distance, price, rating };
}

/** Only the ranking fields, so nothing else on an offer can reach the score. */
const rankingView = (o: SellerOffer): SellerOffer => ({ listingId: o.listingId, sellerId: o.sellerId, distanceKm: o.distanceKm, lineTotalMinor: o.lineTotalMinor, rating: o.rating });

/**
 * Every seller's best offer for the line, ranked: one entry per seller (their cheapest whole-line offer, else their
 * first), highest score first, ties by lower line cost, then nearer, then listing id (stable).
 */
export function rankSellers<T extends SellerOffer>(offers: T[], typicalLineMinor: number | null, cfg: SellerMatchConfig): RankedSeller<T>[] {
  const best = new Map<string, T>();
  for (const o of offers) {
    const cur = best.get(o.sellerId);
    if (!cur || (o.lineTotalMinor !== null && (cur.lineTotalMinor === null || o.lineTotalMinor < cur.lineTotalMinor))) best.set(o.sellerId, o);
  }
  const w = cfg.weights;
  const ranked = [...best.values()].map((offer) => {
    const factors = sellerFactors(rankingView(offer), typicalLineMinor, cfg);
    const score = r3(w.distance * factors.distance + w.price * factors.price + w.rating * factors.rating);
    return { offer, score, factors };
  });
  const big = Number.MAX_SAFE_INTEGER;
  ranked.sort((a, b) => b.score - a.score
    || (a.offer.lineTotalMinor ?? big) - (b.offer.lineTotalMinor ?? big)
    || (a.offer.distanceKm ?? big) - (b.offer.distanceKm ?? big)
    || (a.offer.listingId < b.offer.listingId ? -1 : a.offer.listingId > b.offer.listingId ? 1 : 0));
  return ranked;
}

/**
 * Sponsored slots: the best-scoring promoted sellers not already among the organic sellers shown, at most
 * `sponsoredSlots`. Shown apart, labelled "Sponsored"; the organic list is untouched.
 */
export function sponsoredPicks<T extends SellerOffer>(ranked: RankedSeller<T>[], isPromoted: (offer: T) => boolean, cfg: SellerMatchConfig): RankedSeller<T>[] {
  const shown = new Set(ranked.slice(0, cfg.shown).map((r) => r.offer.sellerId));
  return ranked.filter((r) => isPromoted(r.offer) && !shown.has(r.offer.sellerId)).slice(0, cfg.sponsoredSlots);
}

export const SPONSORED_LABEL = 'Sponsored';

/** Why "Get quotes" cannot go ahead with these sellers, or null: 3 to 5 different sellers. */
export function quotePickProblem(sellerIds: string[], cfg: SellerMatchConfig): string | null {
  const distinct = new Set(sellerIds);
  if (distinct.size !== sellerIds.length) return 'Pick each seller once.';
  if (distinct.size < cfg.quotePick.min) return `Pick at least ${cfg.quotePick.min} sellers.`;
  if (distinct.size > cfg.quotePick.max) return `Pick at most ${cfg.quotePick.max} sellers.`;
  return null;
}
