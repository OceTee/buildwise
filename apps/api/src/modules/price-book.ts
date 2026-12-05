import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CONCEPT_NOTICE, GOODS_PAYMENT_NOTE, PRICE_PENDING_LABEL, SPONSORED_LABEL, distanceKm, findArea, isKnownUnit, isStale, lineEstimate, materialsTier, priceBasis, priceBook,
  priceLabel, priceFor, quotePickProblem, rankSellers, samplesFor, sponsoredPicks, unitCode, unitsNeeded,
  type PriceBookEntry, type RawPrice, type RankedSeller, type SellerOffer,
} from '@bw/domain';
import { iso, many, type Sql } from '../db/database.js';
import { recordSourcingDemand } from './engine-jobs.js';
import { route, type Actor, type Services } from '../http/route.js';
import { badRequest, notFound, unprocessable } from '../platform/platform.js';
import { createQuoteRequest } from './contact.js';
import { searchMany } from './listings.js';
import { hasEntitlement, productOpen, productStateOf } from './monetisation.js';

/**
 * The price book and the seller matcher behind `/v1/build/sourcing` (Phase 5), and "Get quotes" from the materials list.
 *
 * Rule 1: estimates use typical market prices. The book for each line is built from EVERY live listing that matches
 * it (a price-ordered search across the whole market, which places no promoted slots) and every price check; nothing
 * about promotions is read before the book is made, and promotions only add a separate, labelled "Sponsored" slot.
 * Rule 2: a customer's phone number goes to sellers only through "Get quotes", to the 3 to 5 sellers they pick.
 * Nothing here returns a customer's details.
 */

export const sourcingItem = z.object({
  key: z.string().max(40),
  name: z.string().max(120),
  unit: z.string().max(20),
  quantity: z.number().nonnegative().max(1e7),
  shop: z.object({
    category: z.string().max(60).optional(), q: z.string().max(80),
    pack: z.object({ value: z.number().positive().max(1e6), unit: z.string().max(20) }).optional(),
    attrs: z.record(z.string().max(40), z.string().max(60)).optional(),
  }),
});
export const sourcingBody = z.object({
  area: z.string().max(40).optional(),
  /** Building type, for the materials-list price (shown only once approved). */
  type: z.string().max(30).optional(),
  /** The project's key in the browser (plot, brief and design), for the materials-list entitlement. */
  projectKey: z.string().max(120).regex(/^[A-Za-z0-9:_.-]+$/).optional(),
  items: z.array(sourcingItem).min(1).max(80),
});
type Item = z.infer<typeof sourcingItem>;

const money = (minor: number | bigint, currency: string) => ({ amountMinor: String(typeof minor === 'bigint' ? minor : Math.round(minor)), currency });

export async function sourcing(sql: Sql, s: Services, body: z.infer<typeof sourcingBody>, user: Actor | null) {
  const now = new Date();
  const cfg = s.pack.priceBook; const match = s.pack.sellerMatch; const cur = s.pack.currency;
  const known = new Set(s.pack.categories.map((c) => c.slug));
  const area = body.area ? findArea(s.pack, body.area) : null;
  const where = { areaCode: area?.code ?? null, regionCode: area?.region.code ?? null };

  // The materials-list hook (off in the beta): without the product, the first lines are priced and the rest locked.
  const listState = productStateOf(s, 'materials_list');
  const entitled = listState !== 'open' || (!!user && !!body.projectKey && await hasEntitlement(sql, { product: 'materials_list', subject: body.projectKey, userId: user.id }));
  const previewLines = entitled ? Infinity : s.pack.monetisation.previewLines;

  // Searches, all in one statement: per distinct (query, category), the buyer's area by relevance (the "offers", as
  // before), and the whole market by price (the price book and the seller matcher: every live listing, no paid slots).
  const categoryOf = (it: Item) => (it.shop.category && known.has(it.shop.category) ? it.shop.category : undefined);
  const searchKey = (it: Item) => JSON.stringify([it.shop.q, categoryOf(it) ?? null]);
  const keys = [...new Set(body.items.map(searchKey))];
  const parsed = keys.map((k) => JSON.parse(k) as [string, string | null]);
  const searched = await searchMany(sql, s, [
    ...parsed.map(([q, category]) => ({ q: { q, category: category ?? undefined, area: area?.code, sort: 'relevance' as const, page: 1 }, limit: 12 })),
    ...parsed.map(([q, category]) => ({ q: { q, category: category ?? undefined, sort: 'price_asc' as const, page: 1 }, limit: 100 })),
  ]);
  const local = new Map(keys.map((k, i) => [k, searched[i]!]));
  const market = new Map(keys.map((k, i) => [k, searched[keys.length + i]!]));

  // Price checks for the lines they stand for (cement by the bag, …), from the last `checksLookbackDays`. Checks copied
  // from listings (`advertised_listing_price`) are left out: the live listings themselves are already in the book.
  const checkFor = (it: Item) => cfg.checkItems.find((c) => c.q === it.shop.q && (!c.category || c.category === categoryOf(it)));
  const codes = [...new Set(body.items.map(checkFor).filter(Boolean).map((c) => c!.catalogCode))];
  const checks = codes.length ? await many<{ code: string; rate_minor: string; unit: string; region_code: string; observed_at: unknown }>(sql,
    `select c.code, o.rate_minor, o.unit, o.region_code, o.observed_at from rate_observations o join catalog_items c on c.id = o.catalog_item_id
      where c.code = any($1::text[]) and c.status = 'active' and o.observed_at > now() - make_interval(days => $2) and o.currency = $3
        and o.source_class <> 'advertised_listing_price'`, [codes, cfg.checksLookbackDays, cur]) : [];

  // Ratings and promotions for every seller in the market results: read after the books, and never fed into them.
  const orgIds = [...new Set([...market.values()].flatMap((m) => [...m.rows.values()].map((r) => r.seller_org_id as string)))];
  const ratings = orgIds.length ? await many<{ seller_org_id: string; n: number; avg: number }>(sql,
    `select seller_org_id, count(*)::int as n, avg(rating)::float as avg from reviews where status = 'published' and seller_org_id = any($1::uuid[]) group by seller_org_id`, [orgIds]) : [];
  const ratingOf = new Map(ratings.map((r) => [r.seller_org_id, { average: Math.round(Number(r.avg) * 10) / 10, count: Number(r.n) }]));
  const promos = orgIds.length ? await many<{ listing_id: string | null; org_id: string; kind: string }>(sql,
    `select listing_id, org_id, kind from promotion_purchases where status = 'active' and ends_at > now() and org_id = any($1::uuid[])`, [orgIds]) : [];
  const promotedListing = new Set(promos.filter((p) => p.kind === 'top' && p.listing_id).map((p) => p.listing_id!));
  const promotedOrg = new Set(promos.filter((p) => p.kind === 'package').map((p) => p.org_id));
  // The "Get quotes" pool hook (off in the beta): only sellers in the area's pool receive requests while it is on.
  const poolOn = productOpen(s, 'quotes_pool');
  const inPool = poolOn && area && orgIds.length ? new Set((await many<{ org_id: string }>(sql,
    `select distinct org_id from entitlements where product_code = 'quotes_pool' and subject = $1 and org_id = any($2::uuid[]) and starts_at <= now() and (ends_at is null or ends_at > now())`, [area.code, orgIds])).map((r) => r.org_id)) : new Set<string>();

  const lines = [];
  let totalMinor = 0n; let pricedLines = 0;
  const est = { medianMinor: 0, lowMinor: 0, highMinor: 0, lines: 0, staleLines: 0 };
  let index = 0;
  for (const it of body.items) {
    const category = categoryOf(it);
    const searchPath = `/search?${new URLSearchParams({ q: it.shop.q, ...(category ? { category } : {}) }).toString()}`;
    const base = { key: it.key, name: it.name, unit: it.unit, quantity: it.quantity, searchPath };
    if (index++ >= previewLines) { lines.push({ ...base, locked: true, offers: [], sellers: [], sponsored: [], estimate: null }); continue; }
    const wanted = Object.entries(it.shop.attrs ?? {});
    // A listing that states a different size or material than the line asks for (a 9 inch block for 6 inch blocks,
    // granite for sharp sand) is a different product, however well its words match.
    const fits = (attrs: Map<string, Record<string, unknown>>) => (c: { id: string }) => wanted.every(([k, v]) => { const got = attrs.get(c.id)?.[k]; return got == null || got === '' || String(got) === v; });

    // ---- the buyer's area, by relevance: up to three offers, cheapest whole-line cost first (as before)
    const loc = local.get(searchKey(it))!;
    const cards = loc.result.groups.flatMap((g) => g.items.map((x) => ({ ...x.listing, promoted: x.slot !== 'organic' }))).filter(fits(loc.attributes));
    const priced = cards.map((c) => {
      const need = c.price ? unitsNeeded({ unit: it.unit, quantity: it.quantity, pack: it.shop.pack }, { unit: c.unit, pack: c.packSize }) : null;
      return { c, need, lineMinor: need ? BigInt(Math.round(Number(c.price!.amountMinor) * need.count)) : null };
    });
    const comparable = priced.filter((x) => x.lineMinor !== null).sort((a, b) => (a.lineMinor! < b.lineMinor! ? -1 : a.lineMinor! > b.lineMinor! ? 1 : 0));
    const offers = [...comparable, ...priced.filter((x) => x.lineMinor === null)].slice(0, 3).map(({ c, need, lineMinor }) => ({
      listingId: c.id, path: c.path, title: c.title, sellerName: c.sellerName, area: c.area?.label ?? null,
      price: c.price, unitLabel: c.unitLabel, deliveryOffered: c.deliveryOffered, promoted: c.promoted, packSize: c.packSize ?? null,
      need: need ? { count: need.count, unit: need.unit } : null,
      lineTotal: lineMinor === null ? null : money(lineMinor, c.price!.currency),
    }));
    const best = offers.find((o) => o.lineTotal);
    if (best) { totalMinor += BigInt(best.lineTotal!.amountMinor); pricedLines++; }

    // ---- the whole market, by price: the price book (every live listing and check) and the seller matcher
    const mk = market.get(searchKey(it))!;
    const all = mk.result.groups.flatMap((g) => g.items.map((x) => x.listing)).filter(fits(mk.attributes));
    const raw: RawPrice[] = [];
    for (const c of all) {
      if (!c.price) continue;
      const row = mk.rows.get(c.id)!;
      raw.push({ source: 'listing', priceMinor: Number(c.price.amountMinor), unit: c.unit, pack: c.packSize, at: c.priceConfirmedAt ?? c.publishedAt ?? now.toISOString(), areaCode: row.area_code, regionCode: findArea(s.pack, row.area_code)?.region.code ?? null });
    }
    const check = checkFor(it);
    if (check) for (const o of checks.filter((x) => x.code === check.catalogCode)) {
      raw.push({ source: 'check', priceMinor: Number(o.rate_minor), unit: unitCode(o.unit), pack: check.pack ?? null, at: iso(o.observed_at)!, regionCode: o.region_code });
    }
    const line = { unit: it.unit, pack: it.shop.pack ?? null };
    const book = priceBook(samplesFor(line, raw), where, cfg, now);
    const estimate = book ? estimateView(book, it.quantity, area?.label ?? null, s) : null;
    if (estimate) {
      est.medianMinor += Number(estimate.line.median.amountMinor); est.lowMinor += Number(estimate.line.low.amountMinor); est.highMinor += Number(estimate.line.high.amountMinor);
      est.lines++; if (book!.stale) est.staleLines++;
    }

    type Offer = SellerOffer & { card: (typeof all)[number]; need: { count: number; unit: string } | null; promoted: boolean };
    const sellerOffers: Offer[] = [];
    for (const c of all) {
      const row = mk.rows.get(c.id)!;
      const km = area && row.lat != null && row.lng != null ? Math.round(distanceKm(area, { lat: Number(row.lat), lng: Number(row.lng) }) * 10) / 10 : null;
      if (km !== null && km > match.maxDistanceKm) continue;
      const need = c.price ? unitsNeeded({ unit: it.unit, quantity: it.quantity, pack: it.shop.pack }, { unit: c.unit, pack: c.packSize }) : null;
      sellerOffers.push({
        listingId: c.id, sellerId: row.seller_org_id, distanceKm: km, rating: ratingOf.get(row.seller_org_id) ?? null,
        lineTotalMinor: need && c.price ? Math.round(Number(c.price.amountMinor) * need.count) : null,
        card: c, need, promoted: promotedListing.has(c.id) || promotedOrg.has(row.seller_org_id),
      });
    }
    const ranked = rankSellers(sellerOffers, book ? lineEstimate(book, it.quantity).medianMinor : null, match);
    const view = (r: RankedSeller<Offer>, sponsored: boolean) => ({
      listingId: r.offer.listingId, path: r.offer.card.path, title: r.offer.card.title, sellerName: r.offer.card.sellerName, area: r.offer.card.area?.label ?? null,
      distanceKm: r.offer.distanceKm, price: r.offer.card.price, unitLabel: r.offer.card.unitLabel, packSize: r.offer.card.packSize ?? null,
      need: r.offer.need, lineTotal: r.offer.lineTotalMinor === null ? null : money(r.offer.lineTotalMinor, cur),
      rating: r.offer.rating, deliveryOffered: r.offer.card.deliveryOffered, verified: r.offer.card.verified,
      priceConfirmedAt: r.offer.card.priceConfirmedAt, stale: r.offer.card.priceConfirmedAt ? isStale(r.offer.card.priceConfirmedAt, now, cfg) : false,
      score: r.score, factors: r.factors,
      // A paid placement, always labelled. Organic entries are never labelled or moved by payment.
      sponsored, ...(sponsored ? { label: SPONSORED_LABEL } : {}),
      quotable: !poolOn || inPool.has(r.offer.sellerId),
    });
    lines.push({
      ...base, locked: false, offers, estimate,
      sellers: ranked.slice(0, match.shown).map((r) => view(r, false)),
      sponsored: sponsoredPicks(ranked, (o) => o.promoted, match).map((r) => view(r, true)),
    });
  }

  const def = s.pack.monetisation.products.materials_list;
  const tier = materialsTier(body.type);
  const tierPrice = priceFor(def, tier, 'a')!;
  return {
    currency: cur, illustrative: s.pack.illustrative, notice: CONCEPT_NOTICE, goodsNote: GOODS_PAYMENT_NOTE,
    area: area ? { code: area.code, label: area.label, region: area.region.label } : null,
    areas: s.pack.regions.flatMap((r) => r.areas.map((a) => ({ code: a.code, label: a.label, region: r.label }))),
    priceBook: { staleAfterDays: cfg.staleAfterDays, minSample: cfg.minSample, asOf: now.toISOString() },
    quotePick: match.quotePick,
    lines, pricedLines,
    // The cheapest offers in the buyer's area (kept for older pages), and the typical estimate with its range.
    total: money(totalMinor, cur),
    estimate: { median: money(est.medianMinor, cur), low: money(est.lowMinor, cur), high: money(est.highMinor, cur), lines: est.lines, staleLines: est.staleLines },
    materialsList: {
      state: listState, entitled, locked: lines.filter((l) => l.locked).length, previewLines: s.pack.monetisation.previewLines,
      // No number until the owner approves the price.
      price: def.approved ? priceLabel(def, tierPrice.price, tierPrice.minor, (m) => `${cur} ${(m / 100).toLocaleString('en')}`) : PRICE_PENDING_LABEL,
    },
  };
}

function estimateView(book: PriceBookEntry, quantity: number, placeLabel: string | null, s: Services) {
  const cur = s.pack.currency;
  const total = lineEstimate(book, quantity);
  return {
    scope: book.scope, sampleSize: book.sampleSize, listings: book.listings, checks: book.checks, oldest: book.oldest, newest: book.newest,
    staleCount: book.staleCount, stale: book.stale, enough: book.enough,
    perUnit: { median: money(book.medianMinor, cur), low: money(book.lowMinor, cur), high: money(book.highMinor, cur) },
    line: { median: money(total.medianMinor, cur), low: money(total.lowMinor, cur), high: money(total.highMinor, cur) },
    basis: priceBasis(book, placeLabel, s.pack.priceBook),
  };
}

const quotesBody = z.object({
  listingIds: z.array(z.uuid()).min(1).max(10),
  deliveryArea: z.string().max(40),
  line: z.object({
    name: z.string().trim().min(1).max(120), unit: z.string().max(20), quantity: z.number().positive().max(1e7),
    pack: z.object({ value: z.number().positive().max(1e6), unit: z.string().max(20) }).optional(),
  }),
  neededBy: z.iso.date().optional(),
  notes: z.string().trim().max(500).optional(),
  /** "Get quotes" shares the customer's phone number with the chosen sellers: the page says so, and this confirms it. */
  sharePhone: z.literal(true),
});

export function registerPriceBook(app: FastifyInstance, s: Services) {
  route(app, s, {
    method: 'POST', url: '/v1/build/sourcing', auth: 'public', successStatus: 200,
    body: sourcingBody,
    handler: async ({ sql, body, user }) => {
      if (body.area && !findArea(s.pack, body.area)) body = { ...body, area: undefined };
      // What the list needed, by area and category, for the weekly seller demand report (no customer data).
      if (body.area) await recordSourcingDemand(sql, body.area, body.items.map((i) => i.shop.category).filter((c): c is string => !!c));
      return sourcing(sql, s, body, user);
    },
  });

  // "Get quotes" from the materials list: one quote request to each of 3 to 5 sellers the customer picked, with their
  // phone number shared with those sellers only.
  route(app, s, {
    method: 'POST', url: '/v1/build/quotes', auth: 'user',
    body: quotesBody,
    handler: async ({ sql, body, user }) => {
      const area = findArea(s.pack, body.deliveryArea);
      if (!area) throw badRequest('INVALID_AREA', 'Choose a delivery area.');
      const ids = [...new Set(body.listingIds)];
      if (ids.length !== body.listingIds.length) throw unprocessable('QUOTE_PICK', 'Pick each seller once.');
      const rows = await many<{ id: string; seller_org_id: string; unit: string; pack_value: string | null; pack_unit: string | null }>(sql,
        `select id, seller_org_id, unit, pack_value, pack_unit from listings where id = any($1::uuid[]) and status = 'live' and expires_at > now()`, [ids]);
      if (rows.length !== ids.length) throw notFound('Listing');
      const problem = quotePickProblem(rows.map((r) => r.seller_org_id), s.pack.sellerMatch);
      if (problem) throw unprocessable('QUOTE_PICK', problem);
      if (productOpen(s, 'quotes_pool')) {
        for (const r of rows) {
          if (!(await hasEntitlement(sql, { product: 'quotes_pool', subject: area.code, orgIds: [r.seller_org_id] }))) throw unprocessable('NOT_IN_POOL', 'One of these sellers does not take "Get quotes" requests in this area. Pick another.');
        }
      }
      const requests = [];
      for (const id of ids) {
        const r = rows.find((x) => x.id === id)!;
        const pack = r.pack_value ? { value: Number(r.pack_value), unit: r.pack_unit! } : null;
        const need = unitsNeeded({ unit: body.line.unit, quantity: body.line.quantity, pack: body.line.pack }, { unit: r.unit, pack });
        const qty = need ? { quantity: String(need.count), unit: need.unit } : isKnownUnit(unitCode(body.line.unit)) ? { quantity: String(body.line.quantity), unit: unitCode(body.line.unit) } : null;
        if (!qty) throw unprocessable('UNIT_MISMATCH', 'This seller sells in a unit the line cannot be converted to. Ask them in chat instead.');
        const q = await createQuoteRequest(sql, s, user, id, {
          ...qty, deliveryArea: area.code, neededBy: body.neededBy,
          notes: `From a Kọ́léNest materials list: ${body.line.name}.${body.notes ? ` ${body.notes}` : ''}`.slice(0, 1000),
          sharePhone: true,
        });
        requests.push({ listingId: id, id: q.id, threadId: q.threadId });
      }
      return { requests, phoneSharedWith: requests.length };
    },
  });
}
