/**
 * API timing benchmark: builds a marketplace and a procurement trail in an in-memory PGlite (the test harness), grows
 * the live listings to BENCH_LISTINGS rows with SQL, then times the main reads and writes in-process (app.inject, so
 * no network) and counts the SQL statements each request sends. On Neon every statement is a network round trip, so
 * the count matters as much as the local time.
 *
 *   pnpm --filter @bw/api exec tsx bench/api.bench.ts
 *   BENCH_LISTINGS=5000 BENCH_RUNS=30 pnpm --filter @bw/api exec tsx bench/api.bench.ts
 *   BENCH_EXPLAIN=1 ...   also prints EXPLAIN ANALYZE for the search and moderation queries
 *   BENCH_ONLY=sourcing   times only the requests whose name matches
 *   BENCH_RTT_MS=2        adds a round trip per statement (a database over the network)
 */
import { DEFAULT_DESIGN_CONFIG, billOfMaterials, generateDesigns, DEFAULT_BRIEF } from '@bw/domain';
import type { Sql } from '../src/db/database.js';
import { harness, type Json } from '../test/helpers.js';

const LISTINGS = Number(process.env.BENCH_LISTINGS ?? 2000);
const RUNS = Number(process.env.BENCH_RUNS ?? 25);
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
const day = (d: number) => inDays(d).slice(0, 10);

const h = await harness({ staffMfa: 'off' } as never);
const s = h.services;

// Count statements per request: every request runs in one transaction through db.tx.
let statements = 0;
const tx = s.db.tx.bind(s.db);
// BENCH_RTT_MS adds a network round trip to every statement, as Neon has from a Vercel function (about 1–3 ms in region).
const rtt = Number(process.env.BENCH_RTT_MS ?? 0);
s.db.tx = ((ctx, fn) => tx(ctx, (sql: Sql) => fn({ query: async (text, params) => { statements++; if (rtt) await new Promise((r) => setTimeout(r, rtt));
  if (!process.env.BENCH_SLOW) return sql.query(text, params);
  const t = performance.now(); const r = await sql.query(text, params); const ms = performance.now() - t;
  if (ms > Number(process.env.BENCH_SLOW)) {
    console.error(`slow ${ms.toFixed(0)} ms: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
    if (process.env.BENCH_SLOW_EXPLAIN && /^\(?select/i.test(text.trim())) for (const row of (await sql.query<Record<string, string>>(`explain (analyze, costs off, buffers off) ${text}`, params)).rows) console.error(Object.values(row)[0]);
  }
  return r; } }))) as typeof s.db.tx;

// ---------------------------------------------------------------- data
const moderator = await h.signIn('Mo Moderator', { staff: 'moderator' });
const owner = await h.signIn('Ola Owner');
const sellers: Awaited<ReturnType<typeof h.signIn>>[] = [];
const kinds: Json[] = [
  { categorySlug: 'cement', title: 'Portland cement 42.5, 50 kg bags', unit: 'bag', price: '9500', attributes: { brand: 'Demo', grade: '42.5', pack_size: { value: 50, unit: 'kg' }, delivery_offered: true } },
];
for (let i = 0; i < 6; i++) {
  const u = await h.veteranBusiness(await h.signIn(`Seller ${i}`), `Depot ${i}`);
  await h.ok(moderator.token, 'POST', `/v1/moderation/sellers/${u.orgId}/checks`, { checkType: 'business_registration', state: 'passed', source: 'Registry lookup (bench)' });
  sellers.push(u);
  for (let k = 0; k < 3; k++) await h.liveListing(u, moderator, { ...kinds[0], price: String(9000 + i * 100 + k * 10), title: `Portland cement 42.5 grade ${i}${k}, 50 kg bags` });
}
// A few listings in review for the moderation queue (new accounts do not auto-publish).
for (let i = 0; i < 4; i++) {
  const u = await h.signIn(`New seller ${i}`);
  const l = await h.ok(u.token, 'POST', '/v1/listings', h.cementBody([await h.photo(u.token, u.orgId)], { orgId: u.orgId, title: `Cement in review ${i}, 50 kg bags` }));
  await h.ok(u.token, 'POST', `/v1/listings/${l.id}/submit`, { expectedVersion: l.version });
}
// Grow the live listings by cloning with varied titles, categories and areas (photos are shared per seed listing).
const cats = s.pack.categories.filter((c) => c.parent).map((c) => c.slug);
const areas = s.pack.regions.flatMap((r) => r.areas.map((a) => a.code));
const words = ['cement', 'sharp sand', 'granite', 'block', 'rebar', 'roofing sheet', 'tiles', 'paint', 'pipe', 'cable', 'door', 'window', 'excavator hire', 'mason', 'plumber', 'electrician', 'tipper', 'timber', 'nails', 'water tank'];
await s.db.tx({ kind: 'system' }, async (sql) => {
  const have = Number((await sql.query<{ n: number }>(`select count(*)::int as n from listings where status = 'live'`)).rows[0]!.n);
  await sql.query(`insert into listings (id, short_id, seller_org_id, created_by, category_slug, category_version, listing_type, status, title, description, attributes, price_minor, currency, unit, negotiable, quote_on_request, pack_value, pack_unit, compare_key, per_base_minor, region_code, area_code, service_areas, lat, lng, delivery_offered, price_confirmed_at, published_at, expires_at, risk_score, signals, completeness)
    with seeds as (select *, (row_number() over (order by id) - 1)::int as rn from listings where status = 'live')
    select gen_random_uuid(), substr(md5(random()::text || g::text), 1, 12), l.seller_org_id, l.created_by,
           ($2::text[])[1 + g % array_length($2::text[], 1)], 1, l.listing_type, 'live',
           ($4::text[])[1 + g % array_length($4::text[], 1)] || ' ' || l.title || ' #' || g, l.description, l.attributes, l.price_minor + (g % 97) * 100, l.currency, l.unit, l.negotiable, l.quote_on_request,
           l.pack_value, l.pack_unit, l.compare_key, l.per_base_minor, l.region_code, ($3::text[])[1 + g % array_length($3::text[], 1)], l.service_areas, l.lat, l.lng, l.delivery_offered,
           now() - (g % 40) * interval '1 day', now() - (g % 40) * interval '1 day', now() + interval '20 days', 0, '[]'::jsonb, l.completeness
      from generate_series(1, $1::int) g join seeds l on l.rn = g % $5::int`,
  [Math.max(0, LISTINGS - have), cats, areas, words, have]);
  // Most clones get a first photo (rows pointing at a seed listing's files).
  await sql.query(`insert into listing_photos (id, listing_id, owner_org_id, uploaded_by, position, status, width, height, dhash, alt_text, bytes)
    select gen_random_uuid(), l.id, l.seller_org_id, l.created_by, 0, 'ready', p.width, p.height, p.dhash, p.alt_text, p.bytes
      from listings l cross join (select * from listing_photos where status = 'ready' limit 1) p
     where l.status = 'live' and not exists (select 1 from listing_photos x where x.listing_id = l.id) and random() < 0.7`);
  await sql.query('analyze');
});

process.stderr.write('data ready\n');
// Project, estimate, RFQ with two quotes, award and an order with a delivery.
const projectId = (await h.ok(owner.token, 'POST', '/v1/projects', { name: 'Bench bungalow', buildingUse: 'house', areaCode: 'hilltop', floors: 1, grossFloorAreaM2: '120', finishBand: 'standard', siteStatus: 'owned_clear', designStage: 'construction' })).id as string;
const e = await h.ok(owner.token, 'POST', `/v1/projects/${projectId}/estimates`, { maturity: 'client_specified', title: 'Slab list' });
await h.ok(owner.token, 'POST', `/v1/estimate-versions/${e.versionId}/import`, { csv: 'description,qty,unit,section,specification\nCement 42.5 in 50 kg bags,60,bag,substructure,Grade 42.5\nY12 reinforcement bars,2,tonne,frame,\nSharp sand,20,tonne,substructure,' });
await h.ok(owner.token, 'POST', `/v1/estimate-versions/${e.versionId}/share`);
const rfqId = (await h.ok(owner.token, 'POST', `/v1/projects/${projectId}/rfqs`, { title: 'Slab materials', categorySlug: 'cement', estimateVersionId: e.versionId, deadline: inDays(5), sourcingMode: 'open' })).id as string;
const rv = async () => (await h.ok(owner.token, 'GET', `/v1/rfqs/${rfqId}`)).version;
await h.ok(owner.token, 'POST', `/v1/rfqs/${rfqId}/commands/publish`, { expectedVersion: await rv() });
let awardVersion = '';
for (const [i, sup] of sellers.slice(0, 2).entries()) {
  const lines = (await h.ok(sup.token, 'GET', `/v1/rfqs/${rfqId}`)).lines as Json[];
  const d = await h.ok(sup.token, 'POST', `/v1/rfqs/${rfqId}/quotes`);
  const v = await h.ok(sup.token, 'GET', `/v1/quote-versions/${d.versionId}`);
  await h.ok(sup.token, 'PUT', `/v1/quote-versions/${d.versionId}`, {
    expectedVersion: v.version, validUntil: day(20), deliveryCharge: '15000', deliveryTaxRatePct: 7.5, paymentTerms: 'On delivery',
    lines: lines.map((l) => ({ rfqLineKey: l.lineKey, status: 'priced', unit: l.unit, quantity: l.quantity, unitPrice: String(9000 + i * 300), taxRatePct: 7.5 })),
  });
  await h.ok(sup.token, 'POST', `/v1/quote-versions/${d.versionId}/submit`, { expectedVersion: (await h.ok(sup.token, 'GET', `/v1/quote-versions/${d.versionId}`)).version });
  if (i === 0) awardVersion = d.versionId;
}
await h.ok(owner.token, 'POST', `/v1/rfqs/${rfqId}/commands/close`, { expectedVersion: await rv() });
const orderId = (await h.ok(owner.token, 'POST', `/v1/rfqs/${rfqId}/award`, { quoteVersionId: awardVersion, expectedVersion: await rv() })).orderId as string;
const o = await h.ok(sellers[0]!.token, 'GET', `/v1/orders/${orderId}`);
await h.ok(sellers[0]!.token, 'POST', `/v1/orders/${orderId}/commands/confirm`, { expectedVersion: o.version });

// The sourcing request the design page sends for a 3-bed bungalow.
const design = generateDesigns({ widthM: 15, depthM: 30 }, DEFAULT_BRIEF, DEFAULT_DESIGN_CONFIG).designs[0]!;
const bom = billOfMaterials(design, DEFAULT_DESIGN_CONFIG);
const sourcingBody = { items: bom.map(({ key, name, unit, quantity, shop }) => ({ key, name, unit, quantity, shop })) };
const listing = (await h.ok(null, 'GET', '/v1/search?q=cement')).groups[0].items[0].listing as Json;
const shortId = listing.shortId as string;
const sellerHandle = (await h.ok(null, 'GET', `/v1/public/listings/${shortId}`)).seller.handle as string;

// ---------------------------------------------------------------- timing
interface Probe { name: string; kind: 'read' | 'write'; token?: string | null; method?: string; url: string; body?: unknown }
const probes: Probe[] = [
  { name: 'GET /v1/search?q=cement', kind: 'read', url: '/v1/search?q=cement' },
  { name: 'GET /v1/search?q=sharp sand&area', kind: 'read', url: `/v1/search?q=${encodeURIComponent('sharp sand')}&area=hilltop` },
  { name: 'GET /v1/search?category=cement', kind: 'read', url: '/v1/search?category=cement' },
  { name: 'GET /v1/search?sort=newest', kind: 'read', url: '/v1/search?sort=newest' },
  { name: 'GET /v1/search?q=cement&sort=price_asc', kind: 'read', url: '/v1/search?q=cement&sort=price_asc' },
  { name: 'GET /v1/search (signed in)', kind: 'read', token: owner.token, url: '/v1/search?q=cement' },
  { name: 'GET /v1/categories', kind: 'read', url: '/v1/categories' },
  { name: 'GET /v1/market', kind: 'read', url: '/v1/market' },
  { name: 'GET /v1/build/config', kind: 'read', url: '/v1/build/config' },
  { name: 'GET /v1/public/listings/:id', kind: 'read', url: `/v1/public/listings/${shortId}` },
  { name: 'GET /v1/public/sellers/:handle', kind: 'read', url: `/v1/public/sellers/${sellerHandle}` },
  { name: `POST /v1/build/sourcing (${bom.length} lines)`, kind: 'write', method: 'POST', url: '/v1/build/sourcing', body: sourcingBody },
  { name: 'GET /v1/me', kind: 'read', token: owner.token, url: '/v1/me' },
  { name: 'GET /v1/projects', kind: 'read', token: owner.token, url: '/v1/projects' },
  { name: 'GET /v1/projects/:id', kind: 'read', token: owner.token, url: `/v1/projects/${projectId}` },
  { name: 'GET /v1/projects/:id/rfqs', kind: 'read', token: owner.token, url: `/v1/projects/${projectId}/rfqs` },
  { name: 'GET /v1/rfqs/:id', kind: 'read', token: owner.token, url: `/v1/rfqs/${rfqId}` },
  { name: 'GET /v1/rfqs/:id/comparison', kind: 'read', token: owner.token, url: `/v1/rfqs/${rfqId}/comparison` },
  { name: 'GET /v1/orders/:id', kind: 'read', token: owner.token, url: `/v1/orders/${orderId}` },
  { name: 'GET /v1/orders/:id/fulfilment', kind: 'read', token: owner.token, url: `/v1/orders/${orderId}/fulfilment` },
  { name: 'GET /v1/provider/rfqs', kind: 'read', token: sellers[0]!.token, url: '/v1/provider/rfqs' },
  { name: 'GET /v1/moderation/queue', kind: 'read', token: moderator.token, url: '/v1/moderation/queue' },
  { name: 'GET /v1/moderation/liquidity', kind: 'read', token: moderator.token, url: '/v1/moderation/liquidity' },
];

const pct = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)]!;
const rows: { name: string; kind: string; p50: number; p95: number; statements: number; status: number }[] = [];
const only = process.env.BENCH_ONLY ? new RegExp(process.env.BENCH_ONLY) : null;
for (const p of probes.filter((x) => !only || only.test(x.name))) {
  process.stderr.write(`${p.name}…\n`);
  const ms: number[] = [];
  let count = 0; let status = 0;
  for (let i = 0; i <= RUNS; i++) {
    statements = 0;
    const t = performance.now();
    const res = await h.app.inject({ method: (p.method ?? 'GET') as 'GET', url: p.url, payload: p.body as Json, headers: p.token ? { authorization: `Bearer ${p.token}` } : {} });
    const took = performance.now() - t;
    status = res.statusCode;
    if (status >= 400) { console.error(p.name, status, res.body.slice(0, 300)); break; }
    if (i > 0) ms.push(took); // the first run warms caches
    count = statements;
  }
  ms.sort((a, b) => a - b);
  rows.push({ name: p.name, kind: p.kind, p50: ms.length ? pct(ms, 50) : NaN, p95: ms.length ? pct(ms, 95) : NaN, statements: count, status });
}

const liveCount = await s.db.tx({ kind: 'system' }, async (sql) => Number((await sql.query<{ n: number }>(`select count(*)::int as n from listings where status = 'live'`)).rows[0]!.n));
console.log(`API benchmark: ${liveCount} live listings, ${RUNS} runs per request after one warm-up, in-process PGlite (${s.db.driver}), Node ${process.version}\n`);
const w = Math.max(...rows.map((r) => r.name.length));
console.log(`${'request'.padEnd(w)}  ${'P50 ms'.padStart(8)}  ${'P95 ms'.padStart(8)}  statements`);
for (const r of rows) console.log(`${r.name.padEnd(w)}  ${r.p50.toFixed(1).padStart(8)}  ${r.p95.toFixed(1).padStart(8)}  ${String(r.statements).padStart(10)}`);
if (process.env.BENCH_JSON) console.log(JSON.stringify(rows));

if (process.env.BENCH_EXPLAIN) {
  await s.db.tx({ kind: 'system' }, async (sql) => {
    const explain = async (label: string, q: string, params: unknown[] = []) => {
      console.log(`\n-- ${label}`);
      for (const r of (await sql.query<Json>(`explain (analyze, buffers off, costs off) ${q}`, params)).rows) console.log(Object.values(r)[0]);
    };
    await explain('search q=cement', `select l.*, o.name from listings l join organizations o on o.id = l.seller_org_id
      where l.status = 'live' and l.expires_at > now() and (l.search @@ websearch_to_tsquery('simple', $1) or similarity(l.title, $1) > 0.2) order by l.published_at desc limit 500`, ['cement']);
    await explain('search newest', `select l.* from listings l join organizations o on o.id = l.seller_org_id where l.status = 'live' and l.expires_at > now() order by l.published_at desc limit 500`);
    await explain('verified exists', `select l.id, exists (select 1 from verification_checks v where v.org_id = l.seller_org_id and v.state = 'passed') from listings l where l.status = 'live' limit 500`);
    await explain('moderation queue', `select l.id, (select count(*)::int from moderation_decisions d join listings x on x.id = d.listing_id where x.seller_org_id = l.seller_org_id and d.decision in ('reject','block')) as r,
      (select count(*)::int from listings x where x.seller_org_id = l.seller_org_id and x.status = 'live' and x.expires_at > now()) as live,
      (select count(*)::int from reports r where r.target_type = 'listing' and r.target_id = l.id and r.status = 'open') as reports
      from listings l where l.status = 'in_review' order by l.risk_score desc, l.updated_at asc limit 100`);
  });
}
await h.close();
