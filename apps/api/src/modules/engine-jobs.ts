import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  DESIGN_ENGINE_VERSION, LIBRARY_PATTERNS, STARTING_BRIEF, designPage, normalisePattern, normaliseBrief, freeDesigns, recipeFromKey,
  type BuildingType, type PlanPattern, type Plot,
} from '@bw/domain';
import { many, one, type Sql } from '../db/database.js';
import { route, type Services } from '../http/route.js';
import { notify } from '../platform/platform.js';
import { heartbeat } from './ops.js';

/**
 * The design engine's background jobs (brief section 7), run by the worker cycle and the serverless catch-up, each
 * gating itself so it runs at most as often as it should:
 *
 *  - catalogue (nightly): pre-solves pages of designs for common plots and briefs (the ready pack, on its first run)
 *    and for the brief shapes people asked for that day (top-up). The browser rebuilds them by id, so a common brief
 *    opens with options at once. Stale when the engine version changes.
 *  - plan ideas (with the catalogue): new ideas from the weekly library wait in a holding area until their
 *    arrangement draws at least one checked house.
 *  - price check (nightly): live listings whose price is older than 14 days, or far from the typical price.
 *  - seller demand (weekly): each seller is told how many materials lists in their area needed what they sell.
 *  - morning summary (daily, from 06:00 in the market's time zone): to the operations admins.
 *
 * The engine scores themselves (300 avatar briefs, the sweep sample, the self-test against its baseline) run nightly on
 * GitHub Actions (`.github/workflows/nightly.yml`): they need no data and no secrets.
 */

const HOUR = 3_600_000;
/** Brief shapes the ready pack solves on its first run: common plots, two to five bedrooms, one to three storeys. */
const READY: { type: BuildingType; storeys: number; bedrooms: number }[] = [
  ...[2, 3, 4, 5].map((b) => ({ type: 'bungalow' as const, storeys: 1, bedrooms: b })),
  ...[3, 4, 5].map((b) => ({ type: 'duplex' as const, storeys: 2, bedrooms: b })),
];
const READY_PLOTS: Plot[] = [
  { widthM: 15.24, depthM: 30.48 }, { widthM: 18.29, depthM: 36.58 }, { widthM: 30.48, depthM: 30.48 }, { widthM: 9.14, depthM: 18.29 }, { widthM: 30, depthM: 40 },
];

export const catalogueKey = (b: { type: string; storeys: number; bedrooms: number; plotW: number; plotD: number }) =>
  `${b.type}|${b.storeys}|${b.bedrooms}|${b.plotW.toFixed(1)}x${b.plotD.toFixed(1)}`;

async function lastRun(s: Services, name: string): Promise<number | null> {
  const r = await s.db.tx({ kind: 'system' }, (sql) => one<{ at: unknown }>(sql, `select at from ops_heartbeats where name = $1`, [name]));
  return r?.at ? new Date(String(r.at)).getTime() : null;
}
const due = async (s: Services, name: string, everyHours: number) => { const t = await lastRun(s, name); return t === null || Date.now() - t >= everyHours * HOUR; };

/** Pre-solves catalogue pages: the ready pack first, then yesterday's and today's asked-for briefs. */
export async function runCatalogue(s: Services, opts: { force?: boolean; budgetMs?: number } = {}) {
  if (!opts.force && !(await due(s, 'catalogue', 20))) return { skipped: true as const };
  const started = Date.now(); const budget = opts.budgetMs ?? 90_000;
  const fresh = new Set((await s.db.tx({ kind: 'system' }, (sql) => many<{ key: string }>(sql,
    `select key from engine_catalogue where engine_version = $1 and made_at > now() - interval '7 days'`, [DESIGN_ENGINE_VERSION]))).map((r) => r.key));
  const asked = await s.db.tx({ kind: 'system' }, (sql) => many<{ type: string; storeys: number; bedrooms: number; plot_w: string; plot_d: string; n: number }>(sql,
    `select type, storeys, bedrooms, plot_w, plot_d, sum(n)::int as n from brief_demand where day >= current_date - 1 group by type, storeys, bedrooms, plot_w, plot_d order by n desc limit 40`));
  const todo = [
    ...READY_PLOTS.flatMap((p) => READY.map((b) => ({ ...b, plotW: p.widthM, plotD: p.depthM }))),
    ...asked.map((a) => ({ type: a.type as BuildingType, storeys: a.storeys, bedrooms: a.bedrooms, plotW: Number(a.plot_w), plotD: Number(a.plot_d) })),
  ].filter((b) => !fresh.has(catalogueKey(b)));
  let solved = 0; const thin: { key: string; options: number }[] = [];
  for (const b of todo) {
    if (solved > 0 && Date.now() - started > budget) break;
    const plot = { widthM: b.plotW, depthM: b.plotD };
    const brief = normaliseBrief({ ...STARTING_BRIEF, type: b.type, storeys: b.storeys, bedrooms: b.bedrooms });
    const page = designPage(plot, brief, {}, { patterns: LIBRARY_PATTERNS, seed: 1, count: 6, ladder: false });
    const ids = page.options.map((o) => o.design.id);
    const key = catalogueKey(b);
    await s.db.tx({ kind: 'system' }, (sql) => sql.query(`insert into engine_catalogue (key, ids, options, engine_version) values ($1, $2, $3, $4)
      on conflict (key) do update set ids = excluded.ids, options = excluded.options, engine_version = excluded.engine_version, made_at = now()`, [key, ids, ids.length, DESIGN_ENGINE_VERSION]));
    solved++; if (ids.length < 3) thin.push({ key, options: ids.length });
  }
  const released = await releaseHeldPatterns(s);
  const gaps = await s.db.tx({ kind: 'system' }, (sql) => many<{ key: string; options: number }>(sql,
    `select key, options from engine_catalogue where engine_version = $1 and options < 3 order by options, key limit 5`, [DESIGN_ENGINE_VERSION]));
  await s.db.tx({ kind: 'system' }, (sql) => heartbeat(sql, 'catalogue', { ok: true, solved, left: Math.max(0, todo.length - solved), thin: thin.length, gaps, released, engine: DESIGN_ENGINE_VERSION, ms: Date.now() - started }));
  return { solved, left: Math.max(0, todo.length - solved), gaps, released };
}

/** New plan ideas wait until their arrangement draws at least one checked house on a common plot. */
export async function releaseHeldPatterns(s: Services): Promise<number> {
  const held = await s.db.tx({ kind: 'system' }, (sql) => many<{ id: string; pattern: unknown }>(sql, `select id, pattern from plan_patterns where held limit 30`));
  let released = 0;
  for (const h of held) {
    const raw = typeof h.pattern === 'string' ? JSON.parse(h.pattern) : h.pattern;
    const p: PlanPattern | null = normalisePattern(raw, (raw as PlanPattern)?.source ?? { kind: 'web' });
    let good = false;
    if (p) {
      const key = `mix.${p.arrangement}.a.l.none`;
      if (recipeFromKey(key)) good = freeDesigns({ widthM: 30.48, depthM: 30.48 }, { ...STARTING_BRIEF, type: 'bungalow', storeys: 1, bedrooms: 3 }, { seed: 3, tries: 30, count: 1, idea: key }).length > 0
        || freeDesigns({ widthM: 30.48, depthM: 30.48 }, { ...STARTING_BRIEF, type: 'duplex', storeys: 2, bedrooms: 4 }, { seed: 3, tries: 30, count: 1, idea: key }).length > 0;
    }
    await s.db.tx({ kind: 'system' }, (sql) => (good ? sql.query(`update plan_patterns set held = false where id = $1`, [h.id]) : sql.query(`delete from plan_patterns where id = $1`, [h.id])));
    if (good) released++;
  }
  return released;
}

/** Live listings with a price older than the market's freshness window, or far from the typical price for its unit. */
export async function runPriceCheck(s: Services, opts: { force?: boolean } = {}) {
  if (!opts.force && !(await due(s, 'price_check', 20))) return { skipped: true as const };
  const rows = await s.db.tx({ kind: 'system' }, (sql) => many<{ id: string; category_slug: string; compare_key: string | null; per_base_minor: string | null; at: unknown }>(sql,
    `select id, category_slug, compare_key, per_base_minor, coalesce(price_confirmed_at, published_at) as at from listings
      where status = 'live' and expires_at > now() and not is_test and price_minor is not null`));
  const staleDays = 14;
  const stale = rows.filter((r) => r.at && Date.now() - new Date(String(r.at)).getTime() > staleDays * 24 * HOUR).length;
  const groups = new Map<string, number[]>();
  for (const r of rows) if (r.compare_key && r.per_base_minor) { const k = `${r.category_slug}|${r.compare_key}`; groups.set(k, [...(groups.get(k) ?? []), Number(r.per_base_minor)]); }
  let outliers = 0;
  for (const vs of groups.values()) {
    if (vs.length < 5) continue;
    const sorted = [...vs].sort((a, b) => a - b); const med = sorted[Math.floor(sorted.length / 2)]!;
    outliers += vs.filter((v) => v > med * 3 || v < med / 3).length;
  }
  await s.db.tx({ kind: 'system' }, (sql) => heartbeat(sql, 'price_check', { ok: true, live: rows.length, stale, staleDays, outliers }));
  return { live: rows.length, stale, outliers };
}

/** Weekly: each seller with live listings hears how many materials lists in their area needed what they sell. */
export async function runSellerDemand(s: Services, opts: { force?: boolean } = {}) {
  if (!opts.force && !(await due(s, 'seller_demand', 24 * 7 - 2))) return { skipped: true as const };
  const sent = await s.db.tx({ kind: 'system' }, async (sql) => {
    const demand = await many<{ area_code: string; category: string; n: number }>(sql,
      `select area_code, category, sum(n)::int as n from sourcing_demand where week >= current_date - 7 group by area_code, category having sum(n) > 0`);
    let count = 0;
    for (const d of demand) {
      const owners = await many<{ user_id: string }>(sql,
        `select distinct m.user_id from listings l join org_members m on m.org_id = l.seller_org_id and m.role in ('owner', 'admin')
          where l.status = 'live' and l.expires_at > now() and not l.is_test and l.area_code = $1 and l.category_slug = $2`, [d.area_code, d.category]);
      if (!owners.length) continue;
      const area = s.pack.regions.flatMap((r) => r.areas).find((a) => a.code === d.area_code)?.label ?? d.area_code;
      const cat = (await one<{ name: string }>(sql, `select name from categories where slug = $1`, [d.category]))?.name ?? d.category;
      await notify(sql, owners.map((o) => o.user_id), { kind: 'listings', title: `Demand this week: ${cat} in ${area}`, body: `${d.n} materials list${d.n === 1 ? '' : 's'} in ${area} needed ${cat.toLowerCase()} this week. Keep your prices current so buyers find you.`, link: '/my-ads' });
      count += owners.length;
    }
    await heartbeat(sql, 'seller_demand', { ok: true, lines: demand.length, sellersTold: count });
    return count;
  });
  return { sent };
}

/** Daily, from 06:00 in the market's time zone: yesterday at a glance, to the operations admins. */
export async function runMorningSummary(s: Services, opts: { force?: boolean; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const local = new Date(now.toLocaleString('en-US', { timeZone: s.pack.timeZone }));
  if (!opts.force && (local.getHours() < 6 || !(await due(s, 'morning_summary', 20)))) return { skipped: true as const };
  const body = await s.db.tx({ kind: 'system' }, async (sql) => {
    const journey = await many<{ name: string; n: number }>(sql, `select name, count(*)::int as n from journey_events where day = current_date - 1 group by name`);
    const of = (k: string) => journey.find((j) => j.name === k)?.n ?? 0;
    const waitlist = (await one<{ n: number }>(sql, `select count(*)::int as n from waitlist where created_at >= current_date - 1 and created_at < current_date`))?.n ?? 0;
    const ai = await many<{ kind: string; n: number }>(sql, `select kind, n from ai_usage where day = current_date - 1 order by n desc`);
    const cat = await one<{ detail: Record<string, any> }>(sql, `select detail from ops_heartbeats where name = 'catalogue'`);
    const price = await one<{ detail: Record<string, any> }>(sql, `select detail from ops_heartbeats where name = 'price_check'`);
    const gaps = (cat?.detail?.gaps ?? []) as { key: string; options: number }[];
    return [
      `Yesterday: ${of('design_started')} designs started, ${of('options_seen')} saw options, ${of('design_kept')} chose a design, ${of('materials_list_reached')} reached the materials list, ${of('quote_requested')} asked for quotes; ${of('visit')} visits.`,
      `Waitlist: ${waitlist} new sign-up${waitlist === 1 ? '' : 's'}.`,
      `AI calls: ${ai.length ? ai.map((a) => `${a.kind} ${a.n}`).join(', ') : 'none'} (daily ceilings on /health/details).`,
      `Catalogue: ${cat?.detail?.solved ?? 0} briefs pre-solved; fewest options: ${gaps.length ? gaps.map((g) => `${g.key} (${g.options})`).join('; ') : 'none under three'}.`,
      `Prices: ${price?.detail?.stale ?? 0} live listings with a price older than ${price?.detail?.staleDays ?? 14} days, ${price?.detail?.outliers ?? 0} far from the typical price.`,
      'Engine scores (difference score, gaps from 300 avatar briefs) are in the nightly GitHub run.',
    ].join('\n');
  });
  const sent = await s.db.tx({ kind: 'system' }, async (sql) => {
    let staff = (await many<{ id: string }>(sql, `select id from users where is_staff and staff_role = 'ops_admin' and status = 'active'`)).map((u) => u.id);
    if (!staff.length) staff = (await many<{ id: string }>(sql, `select id from users where is_staff and status = 'active'`)).map((u) => u.id);
    await notify(sql, staff, { kind: 'ops', title: `Morning summary, ${local.toISOString().slice(0, 10)}`, body, link: '/moderation/launch' });
    await heartbeat(sql, 'morning_summary', { ok: true, to: staff.length });
    return staff.length;
  });
  return { sent, body };
}

/** Every engine job, each gating itself; one failing never stops the others. */
export async function runEngineJobs(s: Services) {
  // Tests run each job themselves (with `force`); a worker cycle in a test does not solve the catalogue.
  if (s.config.env === 'test') return { skipped: 'test' as const };
  const run = async <T>(name: string, f: () => Promise<T>) => f().catch((e) => { s.errors.capture(e, { tags: { job: name } }); return { failed: true }; });
  return {
    catalogue: await run('catalogue', () => runCatalogue(s)),
    price: await run('price-check', () => runPriceCheck(s)),
    demand: await run('seller-demand', () => runSellerDemand(s)),
    summary: await run('morning-summary', () => runMorningSummary(s)),
  };
}

/** Counts a design start's brief shape (no one's details) for the catalogue top-up. */
export async function recordBriefShape(sql: Sql, b: { type: string; storeys: number; bedrooms: number; plotW: number; plotD: number }) {
  const day = new Date().toISOString().slice(0, 10);
  await sql.query(`insert into brief_demand (day, key, type, storeys, bedrooms, plot_w, plot_d, n) values ($1, $2, $3, $4, $5, $6, $7, 1)
    on conflict (day, key) do update set n = brief_demand.n + 1`, [day, catalogueKey(b), b.type, b.storeys, b.bedrooms, b.plotW.toFixed(1), b.plotD.toFixed(1)]);
}

/** Counts what a materials list needed, by area and category and week (no customer data). */
export async function recordSourcingDemand(sql: Sql, area: string, categories: string[]) {
  const d = new Date(); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); const week = d.toISOString().slice(0, 10);
  // Through a narrow function: the request runs as app_user, which may count but never read the table.
  await sql.query(`select app_count_sourcing($1::date, $2, $3::text[])`, [week, area, [...new Set(categories)].slice(0, 40)]);
}

export function registerEngineJobs(app: FastifyInstance, s: Services) {
  // Pre-solved design ids for a plot and brief shape: the browser rebuilds them and shows them first.
  route(app, s, {
    method: 'GET', url: '/v1/build/catalogue', auth: 'public', systemContext: true,
    rateLimit: { bucket: 'browse', perMinute: (c) => c.rateLimit.browsePerMinute },
    query: z.object({ type: z.string().max(30), storeys: z.coerce.number().int().min(1).max(10), bedrooms: z.coerce.number().int().min(0).max(14), plotW: z.coerce.number().positive().max(500), plotD: z.coerce.number().positive().max(500) }),
    handler: async ({ sql, query, reply }) => {
      reply.header('cache-control', 'public, max-age=3600');
      const r = await one<{ ids: string[]; engine_version: string }>(sql, `select ids, engine_version from engine_catalogue where key = $1`, [catalogueKey(query)]);
      return { ids: r && r.engine_version === DESIGN_ENGINE_VERSION ? r.ids : [], engine: DESIGN_ENGINE_VERSION };
    },
  });
}
