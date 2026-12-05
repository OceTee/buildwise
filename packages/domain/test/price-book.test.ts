import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MONETISATION_CONFIG, DEFAULT_PRICE_BOOK_CONFIG, DEFAULT_SELLER_MATCH_CONFIG, DEMO_MARKET, PRICE_PENDING_LABEL, RANKING_FIELDS,
  entitlementActive, experimentArm, isStale, leadPriceKey, lineEstimate, materialsTier, priceBook, priceFor, priceLabel, pricePerLineUnit, productState,
  projectKey, quantile, quotePickProblem, rankSellers, samplesFor, sponsoredPicks, type PriceSample, type SellerOffer,
} from '../src/index';

const now = new Date('2026-12-05T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();
const cfg = DEFAULT_PRICE_BOOK_CONFIG;

describe('price book', () => {
  it('compares per the line unit: a 25 kg bag at 4,800 is 9,600 per 50 kg bag, a 20 t trip is per tonne', () => {
    const cement = { unit: 'bag', pack: { value: 50, unit: 'kg' } };
    expect(pricePerLineUnit(cement, { unit: 'bag', pack: { value: 25, unit: 'kg' } }, 480_000)).toBe(960_000);
    expect(pricePerLineUnit(cement, { unit: 'tonne' }, 18_000_000)).toBe(900_000);
    expect(pricePerLineUnit(cement, { unit: 'bag' }, 900_000)).toBeNull();
    expect(pricePerLineUnit({ unit: 'tonne' }, { unit: 'trip', pack: { value: 20, unit: 'tonne' } }, 30_000_000)).toBe(1_500_000);
    expect(pricePerLineUnit({ unit: 'piece' }, { unit: 'piece' }, 65_000)).toBe(65_000);
  });

  it('gives the median, the lower and upper quartile, the sample size and the dates', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    const samples: PriceSample[] = [900, 950, 1000, 1100, 1300].map((p, i) => ({ source: 'listing', perUnitMinor: p, at: daysAgo(i), areaCode: 'hilltop', regionCode: 'north' }));
    const b = priceBook(samples, {}, cfg, now)!;
    expect(b).toMatchObject({ scope: 'market', medianMinor: 1000, lowMinor: 950, highMinor: 1100, sampleSize: 5, listings: 5, checks: 0, staleCount: 0, stale: false, enough: true });
    expect(b.oldest).toBe(daysAgo(4));
    expect(b.newest).toBe(daysAgo(0));
    expect(lineEstimate(b, 10)).toEqual({ medianMinor: 10_000, lowMinor: 9500, highMinor: 11_000 });
    expect(priceBook([], {}, cfg, now)).toBeNull();
  });

  it('flags prices older than 14 days, and a book that leans on them', () => {
    expect(cfg.staleAfterDays).toBe(14);
    expect(isStale(daysAgo(15), now, cfg)).toBe(true);
    expect(isStale(daysAgo(13), now, cfg)).toBe(false);
    const samples: PriceSample[] = [
      { source: 'listing', perUnitMinor: 100, at: daysAgo(30) },
      { source: 'check', perUnitMinor: 110, at: daysAgo(20) },
      { source: 'listing', perUnitMinor: 120, at: daysAgo(2) },
    ];
    const b = priceBook(samples, {}, cfg, now)!;
    expect(b.staleCount).toBe(2);
    expect(b.stale).toBe(true);
    expect(b.checks).toBe(1);
  });

  it('uses the town when it has enough prices, else its region, else the market', () => {
    const at = daysAgo(1);
    const s = (areaCode: string, regionCode: string, p: number, source: 'listing' | 'check' = 'listing'): PriceSample => ({ source, perUnitMinor: p, at, areaCode, regionCode });
    const samples = [s('hilltop', 'north', 100), s('hilltop', 'north', 110), s('', 'north', 120, 'check'), s('harbour', 'south', 500), s('harbour', 'south', 600)];
    expect(priceBook(samples, { areaCode: 'hilltop', regionCode: 'north' }, cfg, now)!).toMatchObject({ scope: 'town', sampleSize: 3, medianMinor: 110 });
    expect(priceBook(samples, { areaCode: 'old-town', regionCode: 'north' }, cfg, now)!).toMatchObject({ scope: 'region', sampleSize: 3 });
    expect(priceBook(samples, { areaCode: 'harbour', regionCode: 'south' }, cfg, now)!).toMatchObject({ scope: 'market', sampleSize: 5 });
  });

  it('turns raw listing and check prices into samples and leaves out what cannot be compared', () => {
    const line = { unit: 'bag', pack: { value: 50, unit: 'kg' } };
    const raw = samplesFor(line, [
      { source: 'listing', priceMinor: 900_000, unit: 'bag', pack: { value: 50, unit: 'kg' }, at: daysAgo(1) },
      { source: 'listing', priceMinor: 480_000, unit: 'bag', pack: { value: 25, unit: 'kg' }, at: daysAgo(1) },
      { source: 'listing', priceMinor: 700_000, unit: 'bag', at: daysAgo(1) },
      { source: 'check', priceMinor: 940_000, unit: 'bag', pack: { value: 50, unit: 'kg' }, at: daysAgo(3) },
    ]);
    expect(raw.map((x) => x.perUnitMinor)).toEqual([900_000, 960_000, 940_000]);
  });

  it('is the same whichever of its sellers pay: a sample carries no promotion, and extra fields are ignored', () => {
    const base: PriceSample[] = [100, 200, 300, 400].map((p) => ({ source: 'listing', perUnitMinor: p, at: daysAgo(1) }));
    const paid = base.map((x, i) => ({ ...x, promoted: i % 2 === 0, sponsored: true, feeMinor: 999 }) as PriceSample);
    expect(priceBook(paid, {}, cfg, now)).toEqual(priceBook(base, {}, cfg, now));
  });
});

describe('seller matcher', () => {
  const m = DEFAULT_SELLER_MATCH_CONFIG;
  const offer = (id: string, seller: string, km: number | null, total: number | null, rating: SellerOffer['rating'] = null): SellerOffer & { promoted?: boolean } => ({ listingId: id, sellerId: seller, distanceKm: km, lineTotalMinor: total, rating });

  it('ranks by distance, price against the typical cost and rating, one entry per seller', () => {
    const r = rankSellers([
      offer('l1', 'near-cheap', 2, 9000),
      offer('l2', 'far-cheap', 45, 9000),
      offer('l3', 'near-dear', 2, 14_000),
      offer('l4', 'near-cheap', 2, 9500),
      offer('l5', 'rated', 2, 9000, { average: 5, count: 20 }),
    ], 10_000, m);
    expect(r.map((x) => x.offer.sellerId)).toEqual(['rated', 'near-cheap', 'near-dear', 'far-cheap']);
    expect(r.find((x) => x.offer.sellerId === 'near-cheap')!.offer.listingId).toBe('l1');
    expect(m.weights.distance + m.weights.price + m.weights.rating).toBeCloseTo(1);
  });

  it('never lets a paid placement change anyone’s score or place; sponsored slots are separate and labelled', () => {
    const offers = [offer('a', 'A', 5, 10_000), offer('b', 'B', 10, 11_000), offer('c', 'C', 40, 15_000), offer('d', 'D', 3, 9000), offer('e', 'E', 30, 12_000), offer('f', 'F', 49, 30_000)];
    const plain = rankSellers(offers, 10_000, m);
    const paying = rankSellers(offers.map((o) => ({ ...o, promoted: o.sellerId === 'F' || o.sellerId === 'B' })), 10_000, m);
    expect(paying.map((x) => [x.offer.sellerId, x.score])).toEqual(plain.map((x) => [x.offer.sellerId, x.score]));
    const sponsored = sponsoredPicks(paying, (o) => !!o.promoted, m);
    // B is already shown on merit; F gets the one sponsored slot, apart from the organic list.
    expect(sponsored.map((x) => x.offer.sellerId)).toEqual(['F']);
    expect(RANKING_FIELDS).not.toContain('promoted');
  });

  it('"Get quotes" asks 3 to 5 different sellers, no more', () => {
    expect(m.quotePick).toEqual({ min: 3, max: 5 });
    expect(quotePickProblem(['a', 'b'], m)).toMatch(/at least 3/);
    expect(quotePickProblem(['a', 'b', 'c'], m)).toBeNull();
    expect(quotePickProblem(['a', 'b', 'c', 'd', 'e'], m)).toBeNull();
    expect(quotePickProblem(['a', 'b', 'c', 'd', 'e', 'f'], m)).toMatch(/at most 5/);
    expect(quotePickProblem(['a', 'a', 'b', 'c'], m)).toMatch(/once/);
  });
});

describe('payment hooks', () => {
  const mc = DEFAULT_MONETISATION_CONFIG;

  it('stores the working numbers unapproved, and shows no number until approved', () => {
    for (const p of Object.values(mc.products)) expect(p.approved).toBe(false);
    expect(DEMO_MARKET.monetisation).toBe(mc);
    const ml = mc.products.materials_list;
    expect(ml.prices.map((p) => [p.key, p.levels.a])).toEqual([['bungalow', 1_000_000], ['duplex', 2_000_000], ['commercial', 4_000_000]]);
    expect(mc.products.quotes_pool.prices[0]!.levels).toEqual({ a: 1_500_000, b: 2_500_000 });
    expect(priceLabel(ml, ml.prices[0]!, 1_000_000, String)).toBe(PRICE_PENDING_LABEL);
    expect(priceLabel({ ...ml, approved: true }, ml.prices[2]!, 4_000_000, (n) => `N${n / 100}`)).toBe('From N40000');
  });

  it('can be bought only with payments on, the product flag on and the price approved', () => {
    expect(productState('materials_list', mc, { paymentsOn: false, enabled: ['materials_list'] })).toBe('payments_off');
    expect(productState('materials_list', mc, { paymentsOn: true, enabled: [] })).toBe('off');
    expect(productState('materials_list', mc, { paymentsOn: true, enabled: ['materials_list'] })).toBe('price_pending');
    expect(productState('materials_list', mc, { paymentsOn: true, enabled: ['materials_list'], approvedForTesting: ['materials_list'] })).toBe('open');
  });

  it('splits users half and half by id, the same way every time, and records the level paid', () => {
    const ids = Array.from({ length: 4000 }, (_, i) => `0190${i.toString(16).padStart(4, '0')}-7c2a-7000-8000-${(i * 7919).toString(16).padStart(12, '0')}`);
    const b = ids.filter((id) => experimentArm(id, mc.experimentId) === 'b').length;
    expect(b / ids.length).toBeGreaterThan(0.45);
    expect(b / ids.length).toBeLessThan(0.55);
    expect(ids.slice(0, 50).map((id) => experimentArm(id, mc.experimentId))).toEqual(ids.slice(0, 50).map((id) => experimentArm(id, mc.experimentId)));
    expect(priceFor(mc.products.quotes_pool, 'area-month', 'b')).toMatchObject({ minor: 2_500_000, level: 'b' });
    // No second level yet: everyone pays level a, and a is what is recorded.
    expect(priceFor(mc.products.materials_list, 'bungalow', 'b')).toMatchObject({ minor: 1_000_000, level: 'a' });
    expect(priceFor(mc.products.materials_list, 'castle', 'a')).toBeNull();
  });

  it('prices the materials list by building, entitles for 3 months, and charges leads to trades and professionals only', () => {
    expect(materialsTier('bungalow')).toBe('bungalow');
    expect(materialsTier('duplex')).toBe('duplex');
    expect(materialsTier('terrace')).toBe('duplex');
    expect(materialsTier('office')).toBe('commercial');
    expect(mc.products.materials_list.entitlementDays).toBe(90);
    const rows = [{ product: 'materials_list' as const, subject: 'p1', startsAt: daysAgo(10), endsAt: new Date(now.getTime() + 80 * 86_400_000).toISOString() }];
    expect(entitlementActive(rows, { product: 'materials_list', subject: 'p1' }, now)).toBe(true);
    expect(entitlementActive(rows, { product: 'materials_list', subject: 'p2' }, now)).toBe(false);
    expect(entitlementActive(rows, { product: 'materials_list', subject: 'p1' }, new Date(now.getTime() + 81 * 86_400_000))).toBe(false);
    expect(leadPriceKey('professional')).toBe('professional');
    expect(leadPriceKey('service')).toBe('trade');
    expect(leadPriceKey('product')).toBeNull();
    // The browser's project key for the entitlement: short, stable, and accepted by the API.
    const k = projectKey('{"w":15,"d":30,"b":{"bedrooms":3},"id":"free-1"}');
    expect(k).toMatch(/^proj-[0-9a-f]{16}$/);
    expect(projectKey('{"w":15,"d":30,"b":{"bedrooms":3},"id":"free-1"}')).toBe(k);
    expect(projectKey('{"w":15,"d":30,"b":{"bedrooms":4},"id":"free-1"}')).not.toBe(k);
  });
});
