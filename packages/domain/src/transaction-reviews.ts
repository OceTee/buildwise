import type { OrderState } from './procurement';
import { DAY_MS, r1 } from './num';

/**
 * Transaction reviews, R3 slice 3 (spec §13.4): the two parties to a completed or terminated order review each other
 * once, within a window; the reviewed side may reply once. A review stays hidden from the other side until both have
 * reviewed or the window closes, so neither answers the other's. Removal needs a policy reason (a provider asking is
 * not one). Ratings never replace a case and never imply structural safety.
 */

export interface ReviewsConfig {
  /** Days after the order completes or is terminated. */
  windowDays: number;
  minBodyChars: number;
  maxBodyChars: number;
  maxReplyChars: number;
}
export const DEFAULT_REVIEWS_CONFIG: ReviewsConfig = { windowDays: 30, minBodyChars: 10, maxBodyChars: 2000, maxReplyChars: 1000 };

export type ReviewSide = 'client' | 'provider';

/** What each side rates the other on (§13.4). */
export const REVIEW_DIMENSIONS: Record<ReviewSide, readonly { key: string; label: string }[]> = {
  client: [
    { key: 'quality', label: 'Quality of goods or work' },
    { key: 'timeliness', label: 'Timeliness' },
    { key: 'communication', label: 'Communication' },
    { key: 'accuracy', label: 'Accuracy against the quote' },
  ],
  provider: [
    { key: 'communication', label: 'Communication' },
    { key: 'timeliness', label: 'Site access and payment on time' },
    { key: 'accuracy', label: 'Order matched the request' },
  ],
};

export const REVIEW_REMOVAL_REASONS = {
  abuse: 'Abusive, threatening or discriminatory',
  personal_data: 'Contains personal data (phone numbers, addresses, names of private people)',
  not_about_transaction: 'Not about this transaction',
  conflict_of_interest: 'Written by someone with a conflict of interest',
  manipulation: 'Review manipulation (offered reward, coordinated or fake)',
} as const;
export type ReviewRemovalReason = keyof typeof REVIEW_REMOVAL_REASONS;
export const REVIEW_REMOVAL_KEYS = Object.keys(REVIEW_REMOVAL_REASONS) as ReviewRemovalReason[];

export const TRANSACTION_REVIEW_NOTICE = 'From a completed Kọ́léNest order. Ratings describe the transaction, not structural safety, and do not replace a case.';

/** When the order counts as completed or terminated for reviews; null when it is neither yet. */
export function reviewableSince(o: { state: OrderState; confirmedAt: string | null; fulfilledAt: string | null; closedAt: string | null; updatedAt: string }): string | null {
  // Terminated = cancelled after the supplier confirmed it; a placed order never confirmed is not a transaction.
  return o.state === 'fulfilled' || o.state === 'closed' ? o.fulfilledAt ?? o.closedAt ?? o.updatedAt : o.state === 'cancelled' && o.confirmedAt ? o.updatedAt : null;
}

export function reviewEligibilityFor(
  o: Parameters<typeof reviewableSince>[0],
  already: boolean,
  now: Date,
  cfg: Pick<ReviewsConfig, 'windowDays'>,
): { ok: true; closesAt: string } | { ok: false; reason: string; closesAt: string | null } {
  const since = reviewableSince(o);
  if (!since) return { ok: false, reason: 'You can review once the order is delivered in full, closed or cancelled after confirmation.', closesAt: null };
  const closesAt = new Date(new Date(since).getTime() + cfg.windowDays * DAY_MS).toISOString();
  if (already) return { ok: false, reason: 'You have already reviewed this order. Each side reviews once.', closesAt };
  return now.getTime() > new Date(closesAt).getTime() ? { ok: false, reason: `Reviews close ${cfg.windowDays} days after the order completes.`, closesAt } : { ok: true, closesAt };
}

/** Ratings must cover exactly the side's dimensions, each a whole number 1–5. */
export function ratingProblems(side: ReviewSide, ratings: Record<string, number>): string[] {
  const dims = REVIEW_DIMENSIONS[side];
  return [
    ...dims.flatMap((d) => {
      const v = ratings[d.key];
      return v == null ? [`Rate ${d.label.toLowerCase()}.`] : !Number.isInteger(v) || v < 1 || v > 5 ? [`${d.label}: choose 1 to 5.`] : [];
    }),
    ...Object.keys(ratings).filter((k) => !dims.some((d) => d.key === k)).map((k) => `Unknown rating "${k}".`),
  ];
}

const avg = (xs: number[]) => (xs.length ? r1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
export const overallRating = (ratings: Record<string, number>) => avg(Object.values(ratings)) ?? 0;

/** The other side's review shows once both have reviewed or the window has closed. */
export function counterpartVisible(bothSubmitted: boolean, closesAt: string | null, now: Date): boolean {
  return bothSubmitted || (!!closesAt && now.getTime() > new Date(closesAt).getTime());
}

export interface ReviewSummary {
  count: number;
  overall: number | null;
  dimensions: { key: string; label: string; average: number | null }[];
  /** Below the minimum: show the count, not an average. */
  enough: boolean;
}

/** Client-side dimension averages over a provider's published reviews. */
export function reviewSummary(reviews: { ratings: Record<string, number> }[], minSample: number): ReviewSummary {
  const enough = reviews.length >= minSample;
  return {
    count: reviews.length, enough,
    overall: enough ? avg(reviews.map((r) => overallRating(r.ratings))) : null,
    dimensions: REVIEW_DIMENSIONS.client.map((d) => ({ key: d.key, label: d.label, average: enough ? avg(reviews.map((r) => r.ratings[d.key]).filter((x): x is number => typeof x === 'number')) : null })),
  };
}
