/**
 * Kọ́léNest's own paid products (Phase 5), never payment for goods between buyers and sellers. Buyable only with payments
 * on, the product's flag on and its price approved; until approved, its WORKING numbers show only `PRICE_PENDING_LABEL`.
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
  /** Price experiment levels, minor units; `b: null`: everyone pays `a`. */
  levels: { a: number; b: number | null };
  /** A starting price ("from"). */
  from?: boolean;
}

export interface PaidProductDef {
  code: PaidProductCode;
  name: string;
  buyer: 'customer' | 'seller' | 'professional';
  summary: string;
  prices: ProductPrice[];
  /** Until the owner signs the price off, nothing can be bought and no number is shown. */
  approved: boolean;
  /** How long a purchase entitles its buyer; null when the product is used up (a lead) or runs elsewhere (promotions). */
  entitlementDays: number | null;
}

export interface MonetisationConfig {
  /** Name of the running price experiment, stored with every purchase. */
  experimentId: string;
  /** Materials-list lines priced free while that product is on and not bought. */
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

export const GOODS_PAYMENT_NOTE = 'Kọ́léNest never takes payment for goods or services between buyers and sellers: you pay the seller directly, after you have agreed terms and inspected the goods. Kọ́léNest\'s own products (the full materials list and seller plans) are separate and paid to Kọ́léNest.';

/** FNV-1a, 32 bit: a stable hash with no dependencies. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}

/** Which price level a user sees: half the users each, the same answer every time. */
export const experimentArm = (userId: string, experimentId: string): PriceLevel => (fnv1a(`${experimentId}:${userId}`) % 2 === 0 ? 'a' : 'b');

/** The price a user would pay and the level recorded with the purchase. */
export function priceFor(def: PaidProductDef, key: string, arm: PriceLevel): { price: ProductPrice; minor: number; level: PriceLevel } | null {
  const price = def.prices.find((p) => p.key === key);
  if (!price) return null;
  const level: PriceLevel = arm === 'b' && price.levels.b !== null ? 'b' : 'a';
  return { price, minor: level === 'b' ? price.levels.b! : price.levels.a, level };
}

export type ProductState = 'payments_off' | 'off' | 'price_pending' | 'open';

export function productState(code: PaidProductCode, cfg: MonetisationConfig, switches: { paymentsOn: boolean; enabled: readonly string[]; approvedForTesting?: readonly string[] }): ProductState {
  if (!switches.paymentsOn) return 'payments_off';
  if (!switches.enabled.includes(code)) return 'off';
  if (!cfg.products[code].approved && !(switches.approvedForTesting ?? []).includes(code)) return 'price_pending';
  return 'open';
}

export const priceLabel = (def: PaidProductDef, price: ProductPrice, minor: number, format: (minor: number) => string) =>
  (def.approved ? `${price.from ? 'From ' : ''}${format(minor)}` : PRICE_PENDING_LABEL);

export const materialsTier = (type: string | undefined): 'bungalow' | 'duplex' | 'commercial' =>
  (!type || type === 'bungalow' ? 'bungalow' : type === 'duplex' || type === 'terrace' ? 'duplex' : 'commercial');

export interface EntitlementRow { product: PaidProductCode; subject: string; startsAt: string; endsAt: string | null }

/** An entitlement for this product and subject (a project, an area, an organization) running now. */
export const entitlementActive = (rows: EntitlementRow[], want: { product: PaidProductCode; subject: string }, now: Date) =>
  rows.some((r) => r.product === want.product && r.subject === want.subject && new Date(r.startsAt).getTime() <= now.getTime()
    && (r.endsAt === null || new Date(r.endsAt).getTime() > now.getTime()));

export const leadPriceKey = (listingType: string): 'trade' | 'professional' | null =>
  (listingType === 'professional' ? 'professional' : listingType === 'service' ? 'trade' : null);

/** A stable key for a project's design (`designKey` text): the materials-list entitlement subject. */
export const projectKey = (designKeyText: string) =>
  `proj-${fnv1a(designKeyText).toString(16).padStart(8, '0')}${fnv1a(`kn:${designKeyText}`).toString(16).padStart(8, '0')}`;
