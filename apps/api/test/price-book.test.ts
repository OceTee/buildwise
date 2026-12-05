import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRICE_PENDING_LABEL, experimentArm, uuidv7 } from '@bw/domain';
import { harness, type Json } from './helpers.js';

/**
 * Phase 5: the price book, the seller matcher and "Get quotes", and the two rules that must never break:
 *  1. cost estimates use typical market prices (every live listing and price check), never only paying sellers';
 *  2. a customer's phone number reaches sellers only when they choose "Get quotes", and only the 3 to 5 they pick.
 */
let h: Awaited<ReturnType<typeof harness>>;
type U = { token: string; id: string; orgId: string; phone: string };
let mod: U; const sellers: U[] = [];
const listings: Json[] = [];

const cementLine = { key: 'cement', name: 'Cement (50 kg bags)', unit: 'bag', quantity: 10, shop: { category: 'cement', q: 'cement', pack: { value: 50, unit: 'kg' } } };
const sourcing = (body: Json, token: string | null = null) => h.ok(token, 'POST', '/v1/build/sourcing', body);
const lineOf = (r: Json) => r.lines.find((l: Json) => l.key === 'cement');

beforeAll(async () => {
  h = await harness();
  mod = await h.signIn('Mod PB', { staff: 'moderator' }) as U;
  // Five sellers: two in Hilltop (north), one in Old Town (north), one in Harbour (south), one with 25 kg bags.
  const stock: [string, string, Json][] = [
    ['hilltop', '9000', {}], ['hilltop', '9500', {}], ['old-town', '10000', {}], ['harbour', '12000', {}],
    ['airport-road', '4800', { attributes: { brand: 'Demo', grade: '32.5', pack_size: { value: 25, unit: 'kg' } } }],
  ];
  for (const [i, [areaCode, price, over]] of stock.entries()) {
    const s = await h.veteranBusiness(await h.signIn(`Seller PB${i}`), `Cement Depot ${i}`) as U;
    sellers.push(s);
    listings.push(await h.liveListing(s, mod, { areaCode, price, title: `Cement 50 kg bags depot ${i}`, ...over }));
  }
  // A price check for cement in the north, 20 days old (stale), as staff record them.
  await h.services.db.tx({ kind: 'system' }, async (sql) => {
    const item = uuidv7();
    await sql.query(`insert into catalog_items (id, code, name, section, unit, rate_category) values ($1, 'cement-42-5-50kg', 'Cement 42.5, 50 kg bag', 'substructure', 'bag', 'volatile')`, [item]);
    await sql.query(`insert into rate_observations (id, catalog_item_id, region_code, unit, source_class, rate_minor, currency, observed_at, reference) values ($1, $2, 'north', 'bag', 'supplier_confirmed_quote', 940000, 'NGN', now() - interval '20 days', 'Test quote')`, [uuidv7(), item]);
    // A copy of a listing price as a check is not counted twice.
    await sql.query(`insert into rate_observations (id, catalog_item_id, region_code, unit, source_class, rate_minor, currency, observed_at, reference) values ($1, $2, 'north', 'bag', 'advertised_listing_price', 100, 'NGN', now(), 'listing copy')`, [uuidv7(), item]);
  });
}, 240_000);
afterAll(() => h?.close());

describe('price book', () => {
  it('gives the typical price, the range, the sample size and dates from every listing and price check, per comparable unit', async () => {
    const r = await sourcing({ items: [cementLine] });
    const e = lineOf(r).estimate;
    // Per 50 kg bag: 9,000, 9,400 (check), 9,500, 9,600 (25 kg at 4,800), 10,000 and 12,000.
    expect(e).toMatchObject({ scope: 'market', sampleSize: 6, listings: 5, checks: 1, staleCount: 1, stale: false, enough: true });
    expect(e.perUnit.median.amountMinor).toBe('955000');
    expect(e.perUnit.low.amountMinor).toBe('942500');
    expect(e.perUnit.high.amountMinor).toBe('990000');
    expect(e.line.median.amountMinor).toBe('9550000');
    expect(new Date(e.oldest).getTime()).toBeLessThan(new Date(e.newest).getTime());
    expect(e.basis).toMatch(/older than 14 days/);
    expect(r.estimate.median.amountMinor).toBe('9550000');
    expect(r.illustrative).toBe(true);
    expect(r.notice).toMatch(/Concept for planning only/);
    expect(r.goodsNote).toMatch(/never takes payment for goods/);
  });

  it('prices by town when the town has enough, and flags a town book that leans on old prices', async () => {
    const r = await sourcing({ area: 'hilltop', items: [cementLine] });
    const e = lineOf(r).estimate;
    // Hilltop's two listings and the north region's check: three prices, one of them 20 days old.
    expect(e).toMatchObject({ scope: 'town', sampleSize: 3, checks: 1, staleCount: 1, stale: true });
    expect(e.perUnit.median.amountMinor).toBe('940000');
    expect(r.estimate.staleLines).toBe(1);
    expect(r.area).toMatchObject({ code: 'hilltop' });
  });

  it('matches nearby sellers ranked by distance, price and rating', async () => {
    const r = await sourcing({ area: 'hilltop', items: [cementLine] });
    const s = lineOf(r).sellers;
    expect(s.length).toBe(5);
    const scores = s.map((x: Json) => x.score);
    expect(scores).toEqual([...scores].sort((a: number, b: number) => b - a));
    expect(s[0].title).toBe('Cement 50 kg bags depot 0');
    expect(s.every((x: Json) => x.sponsored === false && !x.label && x.quotable)).toBe(true);
    expect(s.find((x: Json) => x.title.endsWith('4')).need).toEqual({ count: 20, unit: 'bag' });
  });
});

describe('rule 1: estimates use typical market prices, never only paying sellers’', () => {
  it('a paid promotion changes neither the price book nor anyone’s organic score or place, and is labelled Sponsored', async () => {
    const pack = h.services.pack;
    h.services.pack = { ...pack, sellerMatch: { ...pack.sellerMatch, shown: 3 } };
    try {
      const before = await sourcing({ area: 'hilltop', items: [cementLine] });
      // The dearest, farthest seller pays for a top placement.
      const payer = sellers[3]!; const l = listings[3]!;
      const p = await h.ok(payer.token, 'POST', '/v1/promotions', { listingId: l.id, productCode: 'top-7' });
      const paid = await h.app.inject({ method: 'POST', url: `/v1/dev/checkout/${p.checkoutRef}/pay` });
      expect(paid.json().outcome).toBe('activated');
      const after = await sourcing({ area: 'hilltop', items: [cementLine] });
      expect(lineOf(after).estimate).toEqual(lineOf(before).estimate);
      expect(after.estimate).toEqual(before.estimate);
      const organic = (r: Json) => lineOf(r).sellers.map((x: Json) => [x.listingId, x.score]);
      expect(organic(after)).toEqual(organic(before));
      expect(lineOf(before).sponsored).toEqual([]);
      expect(lineOf(after).sponsored).toHaveLength(1);
      expect(lineOf(after).sponsored[0]).toMatchObject({ listingId: l.id, sponsored: true, label: 'Sponsored' });
      // And the market-wide book still counts every listing, paying or not.
      expect(lineOf(await sourcing({ items: [cementLine] })).estimate.sampleSize).toBe(6);
    } finally { h.services.pack = pack; }
  });
});

describe('rule 2: a customer’s phone reaches sellers only through "Get quotes"', () => {
  const pick = (n: number) => listings.slice(0, n).map((l) => l.id);
  const quotes = (token: string, listingIds: string[], over: Json = {}) => h.call(token, 'POST', '/v1/build/quotes', {
    listingIds, deliveryArea: 'hilltop', line: { name: 'Cement (50 kg bags)', unit: 'bag', quantity: 10, pack: { value: 50, unit: 'kg' } }, sharePhone: true, ...over,
  });

  it('an ordinary quote request and the materials list never show the customer’s number', async () => {
    const buyer = await h.signIn('Buyer plain') as U;
    const qr = await h.ok(buyer.token, 'POST', `/v1/listings/${listings[1]!.id}/quote-requests`, { quantity: '10', unit: 'bag', deliveryArea: 'hilltop' });
    const t = await h.ok(sellers[1]!.token, 'GET', `/v1/threads/${qr.threadId}`);
    expect(t.quoteRequests[0].phoneShared).toBe(false);
    expect(t.quoteRequests[0].buyerPhone).toBeUndefined();
    expect(JSON.stringify(t)).not.toContain(buyer.phone);
    expect(JSON.stringify(await sourcing({ area: 'hilltop', items: [cementLine] }, buyer.token))).not.toContain(buyer.phone);
  });

  it('asks 3 to 5 different sellers, no more, and needs the customer to confirm sharing their number', async () => {
    const buyer = await h.signIn('Buyer counts') as U;
    expect((await quotes(buyer.token, pick(2))).status).toBe(422);
    expect((await quotes(buyer.token, [...pick(5), listings[0]!.id])).status).toBe(422);
    const six = await quotes(buyer.token, pick(5).concat(uuidv7()));
    expect(six.status).toBeGreaterThanOrEqual(400);
    expect((await quotes(buyer.token, pick(3), { sharePhone: false })).status).toBe(400);
    expect((await h.call(null, 'POST', '/v1/build/quotes', { listingIds: pick(3) })).status).toBe(401);
  });

  it('"Get quotes" shares the number with the 3 sellers picked, and with no one else', async () => {
    const buyer = await h.signIn('Buyer quotes') as U;
    const r = await h.ok(buyer.token, 'POST', '/v1/build/quotes', {
      listingIds: [listings[0]!.id, listings[2]!.id, listings[4]!.id], deliveryArea: 'hilltop',
      line: { name: 'Cement (50 kg bags)', unit: 'bag', quantity: 10, pack: { value: 50, unit: 'kg' } }, sharePhone: true,
    });
    expect(r.phoneSharedWith).toBe(3);
    for (const [i, req] of r.requests.entries()) {
      const seller = sellers[[0, 2, 4][i]!]!;
      const t = await h.ok(seller.token, 'GET', `/v1/threads/${req.threadId}`);
      expect(t.quoteRequests[0]).toMatchObject({ phoneShared: true, buyerPhone: buyer.phone });
    }
    // The 25 kg seller is asked for twenty bags, in their own unit.
    const t4 = await h.ok(sellers[4]!.token, 'GET', `/v1/threads/${r.requests[2].threadId}`);
    expect(t4.quoteRequests[0]).toMatchObject({ quantity: '20', unit: 'bag' });
    // A seller who was not picked has no thread, and the buyer's own view does not repeat the number.
    const others = await h.ok(sellers[1]!.token, 'GET', '/v1/threads');
    expect(JSON.stringify(others)).not.toContain(buyer.phone);
    const mine = await h.ok(buyer.token, 'GET', `/v1/threads/${r.requests[0].threadId}`);
    expect(mine.quoteRequests[0].buyerPhone).toBeUndefined();
  });
});

describe('payment hooks (all off in the beta)', () => {
  it('lists every product with "Price published before launch" and sells none of them', async () => {
    const buyer = await h.signIn('Buyer products') as U;
    const p = await h.ok(buyer.token, 'GET', '/v1/products');
    expect(p.items.map((x: Json) => x.code)).toEqual(['materials_list', 'seller_boost', 'quotes_pool', 'verified_profile', 'lead_fee']);
    for (const item of p.items) {
      expect(item.approved).toBe(false);
      for (const price of item.prices) { expect(price.display).toBe(PRICE_PENDING_LABEL); expect(price.amountMinor).toBeUndefined(); }
    }
    expect(JSON.stringify(p)).not.toMatch(/1000000|2000000|4000000/);
    const r = await h.call(buyer.token, 'POST', '/v1/products/materials_list/checkout', { subject: 'project-1', priceKey: 'bungalow' });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('PRODUCT_OFF');
    const s = await sourcing({ items: [cementLine] });
    expect(s.materialsList).toMatchObject({ state: 'off', entitled: true, locked: 0, price: PRICE_PENDING_LABEL });
  });

  it('with payments off nothing can be bought, whatever the flags say', async () => {
    const off = await harness({ paymentsOn: false, paidProducts: ['materials_list'], testApprovedPrices: ['materials_list'] });
    try {
      const u = await off.signIn('Buyer off');
      const r = await off.call(u.token, 'POST', '/v1/products/materials_list/checkout', { subject: 'project-1', priceKey: 'bungalow' });
      expect(r.body.error.code).toBe('PAYMENTS_OFF');
      expect((await off.ok(null, 'GET', '/v1/promotions/products')).items).toEqual([]);
    } finally { await off.close(); }
  });

  it('switched on in a test: an unapproved price still cannot be charged', async () => {
    const on = await harness({ paidProducts: ['materials_list'], testApprovedPrices: [] });
    try {
      const u = await on.signIn('Buyer pending');
      const r = await on.call(u.token, 'POST', '/v1/products/materials_list/checkout', { subject: 'project-1', priceKey: 'bungalow' });
      expect(r.body.error.code).toBe('PRICE_NOT_APPROVED');
    } finally { await on.close(); }
  });

  it('switched on and approved in a test: the materials list locks after the preview, checkout records the price level, the webhook unlocks it', async () => {
    const on = await harness({ paidProducts: ['materials_list'], testApprovedPrices: ['materials_list'] });
    try {
      const u = await on.signIn('Buyer list');
      const items = Array.from({ length: 7 }, (_, i) => ({ ...cementLine, key: `l${i}` }));
      const locked = await on.ok(u.token, 'POST', '/v1/build/sourcing', { items, projectKey: 'proj-abc123' });
      expect(locked.materialsList).toMatchObject({ state: 'open', entitled: false, locked: 2 });
      expect(locked.lines.filter((l: Json) => l.locked).map((l: Json) => l.key)).toEqual(['l5', 'l6']);
      const c = await on.ok(u.token, 'POST', '/v1/products/materials_list/checkout', { subject: 'proj-abc123', priceKey: 'duplex' });
      expect(c.priceLevel).toBe('a');
      const row = await on.services.db.tx({ kind: 'system' }, (sql) => sql.query<Json>(`select experiment_id, price_level, gross_minor from product_purchases where id = $1`, [c.id]));
      expect(row.rows[0]).toMatchObject({ experiment_id: 'launch-prices-1', price_level: 'a' });
      expect(String(row.rows[0]!.gross_minor)).toBe('2150000');
      const paid = await on.app.inject({ method: 'POST', url: `/v1/dev/checkout/${c.checkoutRef}/pay` });
      expect(paid.json().outcome).toBe('paid');
      const open = await on.ok(u.token, 'POST', '/v1/build/sourcing', { items, projectKey: 'proj-abc123' });
      expect(open.materialsList).toMatchObject({ entitled: true, locked: 0 });
      const ents = await on.ok(u.token, 'GET', '/v1/me/entitlements');
      const ent = ents.items.find((e: Json) => e.subject === 'proj-abc123');
      expect(ent.product).toBe('materials_list');
      expect(Math.round((new Date(ent.endsAt).getTime() - Date.now()) / 86_400_000)).toBe(90);
      expect((await on.call(u.token, 'POST', '/v1/products/materials_list/checkout', { subject: 'proj-abc123', priceKey: 'duplex' })).status).toBe(409);
      // The experiment level is the user's own, half and half by id.
      expect(['a', 'b']).toContain(experimentArm(u.id, 'launch-prices-1'));
    } finally { await on.close(); }
  });

  it('the "Get quotes" pool, when on, lets only sellers in the area\'s pool receive requests', async () => {
    const pack = h.services.pack; const cfg = h.services.config;
    h.services.config = { ...cfg, paidProducts: [...cfg.paidProducts, 'quotes_pool'], testApprovedPrices: [...cfg.testApprovedPrices, 'quotes_pool'] };
    try {
      const buyer = await h.signIn('Buyer pool') as U;
      const r = await sourcing({ area: 'hilltop', items: [cementLine] });
      expect(lineOf(r).sellers.every((x: Json) => x.quotable === false)).toBe(true);
      const q = await h.call(buyer.token, 'POST', '/v1/build/quotes', { listingIds: listings.slice(0, 3).map((l) => l.id), deliveryArea: 'hilltop', line: { name: 'Cement', unit: 'bag', quantity: 10, pack: { value: 50, unit: 'kg' } }, sharePhone: true });
      expect(q.body.error.code).toBe('NOT_IN_POOL');
    } finally { h.services.config = cfg; h.services.pack = pack; }
  });
});
