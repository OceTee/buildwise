/**
 * Kọ́léNest's own paid products (Phase 5 payment hooks). Everything here is switched off in the public beta: a product
 * can be bought only when payments are on (`PAYMENTS_ENABLED`), its own flag is on (`PAID_PRODUCTS`) and the owner has
 * approved its price (`approved: true`). The numbers below are the owner's WORKING numbers, not final prices: while a
 * product is unapproved no number is shown, only `PRICE_PENDING_LABEL`.
 *
 * Kọ́léNest never takes payment for goods or services between buyers and sellers; these products are separate.
 */

export type PaidProductCode = 'materials_list' | 'seller_boost' | 'quotes_pool' | 'verified_profile' | 'lead_fee';
export const PAID_PRODUCT_CODES: readonly PaidProductCode[] = ['materials_list', 'seller_boost', 'quotes_pool', 'verified_profile', 'lead_fee'];
export const isPaidProductCode = (x: string): x is PaidProductCode => (PAID_PRODUCT_CODES as readonly string[]).includes(x);

export type Billing = 'once_per_project' | 'week' | 'month' | 'per_lead';
export type PriceLevel = 'a' | 'b';

export interface ProductPrice {
  key: string;
  label: string;
  billing: Billing;
  /** Two price levels for the price experiment, minor units. `b: null` means no second level yet: everyone pays `a`. */
  levels: { a: number; b: number | null };
  /** The price is a starting price ("from"). */
  from?: boolean;
}

export interface PaidProductDef {
  code: PaidProductCode;
  name: string;
  buyer: 'customer' | 'seller' | 'professional';
  summary: string;
  prices: ProductPrice[];
  /** False until the owner signs the price off; while false nothing can be bought and no number is shown. */
  approved: boolean;
  /** How long a purchase entitles its buyer; null when the product is used up (a lead) or runs elsewhere (promotions). */
  entitlementDays: number | null;
}

export interface MonetisationConfig {
  /** Name of the running price experiment, stored with every purchase. */
  experimentId: string;
  /** Lines of the materials list priced for free when the materials-list product is on and not bought. */
  previewLines: number;
  products: Record<PaidProductCode, PaidProductDef>;
}

const naira = (n: number) => n * 100;

/** The owner's working numbers (2026-12), every product `approved: false`. */
export const DEFAULT_MONETISATION_CONFIG: MonetisationConfig = {
  experimentId: 'launch-prices-1',
  previewLines: 5,
  products: {
    materials_list: {
      code: 'materials_list', name: 'Full materials list', buyer: 'customer',
      summary: 'The full priced materials list and drawings for one project, with re-estimates for 3 months.',
      prices: [
        { key: 'bungalow', label: 'Bungalow', billing: 'once_per_project', levels: { a: naira(10_000), b: null } },
        { key: 'duplex', label: 'Duplex or terrace', billing: 'once_per_project', levels: { a: naira(20_000), b: null } },
        { key: 'commercial', label: 'Flats, commercial and other buildings', billing: 'once_per_project', levels: { a: naira(40_000), b: null }, from: true },
      ],
      approved: false, entitlementDays: 90,
    },
    seller_boost: {
      code: 'seller_boost', name: 'Seller boost', buyer: 'seller',
      summary: 'Promoted placement for a listing, always labelled.',
      prices: [
        { key: 'week', label: 'One week', billing: 'week', levels: { a: naira(3_000), b: null } },
        { key: 'month', label: 'One month', billing: 'month', levels: { a: naira(10_000), b: null } },
      ],
      approved: false, entitlementDays: null,
    },
    quotes_pool: {
      code: 'quotes_pool', name: '"Get quotes" pool', buyer: 'seller',
      summary: 'Receive "Get quotes" requests from customers in one area, monthly.',
      prices: [{ key: 'area-month', label: 'Per area, per month', billing: 'month', levels: { a: naira(15_000), b: naira(25_000) } }],
      approved: false, entitlementDays: 30,
    },
    verified_profile: {
      code: 'verified_profile', name: 'Verified profile', buyer: 'professional',
      summary: 'A verified profile for tradespeople, engineers and architects, monthly.',
      prices: [{ key: 'month', label: 'Per month', billing: 'month', levels: { a: naira(10_000), b: null } }],
      approved: false, entitlementDays: 30,
    },
    lead_fee: {
      code: 'lead_fee', name: 'Per-lead fee', buyer: 'professional',
      summary: 'A fee for each quote request a tradesperson, engineer or architect receives.',
      prices: [
        { key: 'trade', label: 'Tradespeople', billing: 'per_lead', levels: { a: naira(5_000), b: null } },
        { key: 'professional', label: 'Architects and engineers', billing: 'per_lead', levels: { a: naira(15_000), b: null } },
      ],
      approved: false, entitlementDays: null,
    },
  },
};

export const PRICE_PENDING_LABEL = 'Price published before launch';

/** Site copy (materials list, selling help): payments for goods never go through Kọ́léNest. */
export const GOODS_PAYMENT_NOTE = 'Kọ́léNest never takes payment for goods or services between buyers and sellers: you pay the seller directly, after you have agreed terms and inspected the goods. Kọ́léNest\'s own products (the full materials list and seller plans) are separate and paid to Kọ́léNest.';

/** FNV-1a, 32 bit: a stable hash with no dependencies. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** Which price level a user sees: half the users each, decided by their id alone (the same answer every time). */
export function experimentArm(userId: string, experimentId: string): PriceLevel {
  return fnv1a(`${experimentId}:${userId}`) % 2 === 0 ? 'a' : 'b';
}

/** The price a user would pay, and the level recorded with the purchase (`a` whenever the product has no second level). */
export function priceFor(def: PaidProductDef, key: string, arm: PriceLevel): { price: ProductPrice; minor: number; level: PriceLevel } | null {
  const price = def.prices.find((p) => p.key === key);
  if (!price) return null;
  const level: PriceLevel = arm === 'b' && price.levels.b !== null ? 'b' : 'a';
  return { price, minor: level === 'b' ? price.levels.b! : price.levels.a, level };
}

export type ProductState = 'payments_off' | 'off' | 'price_pending' | 'open';

/** Whether a product can be bought: payments on, its own flag on, and its price approved by the owner. */
export function productState(code: PaidProductCode, cfg: MonetisationConfig, switches: { paymentsOn: boolean; enabled: readonly string[]; approvedForTesting?: readonly string[] }): ProductState {
  if (!switches.paymentsOn) return 'payments_off';
  if (!switches.enabled.includes(code)) return 'off';
  if (!cfg.products[code].approved && !(switches.approvedForTesting ?? []).includes(code)) return 'price_pending';
  return 'open';
}

/** What a price shows: the number only once approved, otherwise "Price published before launch". */
export function priceLabel(def: PaidProductDef, price: ProductPrice, minor: number, format: (minor: number) => string): string {
  if (!def.approved) return PRICE_PENDING_LABEL;
  return `${price.from ? 'From ' : ''}${format(minor)}`;
}

/** The materials-list price for a building type: bungalows, duplexes and terraces, then everything else. */
export function materialsTier(type: string | undefined): 'bungalow' | 'duplex' | 'commercial' {
  if (!type || type === 'bungalow') return 'bungalow';
  if (type === 'duplex' || type === 'terrace') return 'duplex';
  return 'commercial';
}

export interface EntitlementRow { product: PaidProductCode; subject: string; startsAt: string; endsAt: string | null }

/** An entitlement for this product and subject (a project, an area, an organization) that is running now. */
export function entitlementActive(rows: EntitlementRow[], want: { product: PaidProductCode; subject: string }, now: Date): boolean {
  return rows.some((r) => r.product === want.product && r.subject === want.subject && new Date(r.startsAt).getTime() <= now.getTime() && (r.endsAt === null || new Date(r.endsAt).getTime() > now.getTime()));
}

/** The lead-fee price for a listing type, or null for listings that are not trades or professionals. */
export function leadPriceKey(listingType: string): 'trade' | 'professional' | null {
  return listingType === 'professional' ? 'professional' : listingType === 'service' ? 'trade' : null;
}

/** A short, stable key for a project's design (the browser's `designKey` text), used as the materials-list entitlement subject. */
export function projectKey(designKeyText: string): string {
  return `proj-${fnv1a(designKeyText).toString(16).padStart(8, '0')}${fnv1a(`kn:${designKeyText}`).toString(16).padStart(8, '0')}`;
}
