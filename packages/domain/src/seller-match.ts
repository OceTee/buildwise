/**
 * The seller matcher (Phase 5): nearby sellers for one materials-list line, ranked by distance, price and rating.
 * Ranking reads only `SellerOffer`, which has no promotion or payment field, so paying never moves a score or place;
 * sponsored slots are a separate labelled list (`sponsoredPicks`) that never touches the organic one.
 */
import { r3 } from './num';

export interface SellerMatchConfig {
  /** Sum to 1. */
  weights: { distance: number; price: number; rating: number };
  /** The distance factor is 0 at or beyond this. */
  maxDistanceKm: number;
  /** Organic sellers shown per line. */
  shown: number;
  sponsoredSlots: number;
  /** Reviews a rating is shrunk toward the middle by (one five-star review is not a 5). */
  ratingPrior: number;
  /** How many sellers "Get quotes" asks at once. */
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
  /** Km from the buyer's town; null when unknown. */
  distanceKm: number | null;
  /** The whole line from this listing (whole packs); null when it needs a quote. */
  lineTotalMinor: number | null;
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

/** Each factor 0–1. Price against the typical line cost: half of it scores 1, the typical price 0.5, 1.5 times it 0. */
export function sellerFactors(o: SellerOffer, typicalLineMinor: number | null, cfg: SellerMatchConfig): RankedSeller<SellerOffer>['factors'] {
  const { distanceKm: km, lineTotalMinor: t, rating: r } = o;
  return {
    distance: km === null ? UNKNOWN : clamp01(1 - km / cfg.maxDistanceKm),
    price: t === null ? UNKNOWN : typicalLineMinor && typicalLineMinor > 0 ? clamp01(1.5 - t / typicalLineMinor) : 0.5,
    rating: r && r.count > 0 ? clamp01((r.count * ((r.average - 1) / 4) + cfg.ratingPrior * 0.5) / (r.count + cfg.ratingPrior)) : 0.5,
  };
}

/** Only the ranking fields, so nothing else on an offer can reach the score. */
const rankingView = (o: SellerOffer): SellerOffer => ({ listingId: o.listingId, sellerId: o.sellerId, distanceKm: o.distanceKm, lineTotalMinor: o.lineTotalMinor, rating: o.rating });

/** One entry per seller (cheapest whole-line offer, else the first), best score first; ties by line cost, distance, listing id. */
export function rankSellers<T extends SellerOffer>(offers: T[], typicalLineMinor: number | null, cfg: SellerMatchConfig): RankedSeller<T>[] {
  const best = new Map<string, T>();
  for (const o of offers) {
    const cur = best.get(o.sellerId);
    if (!cur || (o.lineTotalMinor !== null && (cur.lineTotalMinor === null || o.lineTotalMinor < cur.lineTotalMinor))) best.set(o.sellerId, o);
  }
  const w = cfg.weights, big = Number.MAX_SAFE_INTEGER;
  return [...best.values()].map((offer) => {
    const f = sellerFactors(rankingView(offer), typicalLineMinor, cfg);
    return { offer, score: r3(w.distance * f.distance + w.price * f.price + w.rating * f.rating), factors: f };
  }).sort((a, b) => b.score - a.score
    || (a.offer.lineTotalMinor ?? big) - (b.offer.lineTotalMinor ?? big)
    || (a.offer.distanceKm ?? big) - (b.offer.distanceKm ?? big)
    || (a.offer.listingId < b.offer.listingId ? -1 : a.offer.listingId > b.offer.listingId ? 1 : 0));
}

/** The best promoted sellers not already among the organic ones shown, at most `sponsoredSlots`, labelled "Sponsored". */
export function sponsoredPicks<T extends SellerOffer>(ranked: RankedSeller<T>[], isPromoted: (offer: T) => boolean, cfg: SellerMatchConfig): RankedSeller<T>[] {
  const shown = new Set(ranked.slice(0, cfg.shown).map((r) => r.offer.sellerId));
  return ranked.filter((r) => isPromoted(r.offer) && !shown.has(r.offer.sellerId)).slice(0, cfg.sponsoredSlots);
}

export const SPONSORED_LABEL = 'Sponsored';

/** Why "Get quotes" cannot go ahead with these sellers (3 to 5 different ones), or null. */
export function quotePickProblem(sellerIds: string[], cfg: SellerMatchConfig): string | null {
  const n = new Set(sellerIds).size, { min, max } = cfg.quotePick;
  return n !== sellerIds.length ? 'Pick each seller once.' : n < min ? `Pick at least ${min} sellers.` : n > max ? `Pick at most ${max} sellers.` : null;
}
