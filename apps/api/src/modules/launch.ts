import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  isBuildingType,
  JOURNEY_EVENTS, JOURNEY_EVENT_LABELS, LAUNCH_METRICS, LAUNCH_METRIC_LABELS, STAFF_ACCESS, againstTargets, configRegister, findArea, readWaitlistSignup,
  runningCost, targetPlace, toCsv, townKey, uuidv7, waitlistPhone, type JourneyEvent, type LaunchCount, type LaunchMetric, type WaitlistTab,
} from '@bw/domain';
import { iso, many, one, type Sql } from '../db/database.js';
import { recordBriefShape } from './engine-jobs.js';
import { route, type Client, type Services } from '../http/route.js';
import { audit, badRequest, publish, sha256, tooMany } from '../platform/platform.js';
import { type Row } from './rows.js';

/**
 * The pre-launch waitlist (`POST /v1/waitlist`, public), anonymous journey analytics (`POST /v1/events`, public) and
 * the owner's launch gate (`/v1/moderation/launch*`, staff area `launch`: operations admins only). Every table is
 * server-only (026), so the public routes write and the staff routes read in system context. Nothing here is shown
 * on a public page.
 */

const hashOf = (s: Services, kind: string, value: string) => sha256(`${s.config.authSecret}:waitlist:${kind}:${value}`);

/** An anonymous journey session: a keyed hash of the device (or IP) and the day, so it changes every day. */
export function journeySession(s: Services, client: Client, day: string): string {
  return createHash('sha256').update(`${s.config.authSecret}|journey|${day}|${client.deviceId ?? client.ip}`).digest('hex').slice(0, 32);
}

const SHEET_FIELDS = ['role', 'name', 'phone', 'email', 'country', 'state', 'town', 'building', 'land', 'start', 'plan', 'business', 'offers', 'areas', 'channels', 'heard', 'page', 'referrer'] as const;

/**
 * Forwards one sign-up to the Google Sheet (called by the outbox dispatcher for `WaitlistJoined`). True when sent;
 * false when no Sheet is set, the row is gone (removed on request) or was sent before. Throws when the Sheet fails,
 * so the event is retried.
 */
export async function forwardWaitlistRow(s: Services, sql: Sql, id: string): Promise<boolean> {
  if (!s.waitlistSheet.live) return false;
  const r = await one<Row>(sql, `select * from waitlist where id = $1 for update`, [id]);
  if (!r || r.sheet_sent_at) return false;
  await s.waitlistSheet.send(Object.fromEntries(SHEET_FIELDS.map((f) => [f, r[f] == null ? '' : String(r[f])])));
  await sql.query(`update waitlist set sheet_sent_at = now() where id = $1`, [id]);
  return true;
}

const str = (max: number) => z.string().max(max).optional();
const list = z.union([z.array(z.string().max(80)).max(30), z.string().max(1000)]).optional();

/** Waitlist rows grouped by city: the town as typed, or the state when only that was given (Nigeria). */
function byCity(rows: { country: string; state: string | null; town: string | null; n: number }[]): LaunchCount[] {
  const out = new Map<string, LaunchCount>();
  for (const r of rows) {
    const town = (r.town ?? '').replace(/^'/, '').trim();
    const place = townKey(town) || townKey(r.state);
    if (!place) continue;
    const label = town ? `${town}${r.state ? `, ${r.state}` : ''}${r.country !== 'Nigeria' ? ` (${r.country})` : ''}` : `${r.state} (state only)`;
    const c = out.get(place);
    if (c) c.n += r.n; else out.set(place, { place, label, n: r.n });
  }
  return [...out.values()];
}

async function launchView(s: Services, sql: Sql) {
  const targets = await many<Row>(sql, `select t.metric, t.place, t.target, t.updated_at, u.display_name from launch_targets t left join users u on u.id = t.updated_by order by t.metric, t.place`);
  const tfor = (m: LaunchMetric) => targets.filter((t) => t.metric === m && t.place).map((t) => ({ place: t.place as string, target: Number(t.target) }));
  const total = (m: LaunchMetric) => { const t = targets.find((x) => x.metric === m && !x.place); return t ? Number(t.target) : null; };

  const countries = await many<{ country: string; n: number }>(sql, `select country, count(*)::int as n from waitlist where tab = 'builders' group by country`);
  const countryCounts = new Map<string, LaunchCount>();
  for (const c of countries) {
    const place = targetPlace('builders_country', c.country);
    const had = countryCounts.get(place);
    if (had) had.n += c.n; else countryCounts.set(place, { place, label: c.country, n: c.n });
  }
  const cities = async (tab: WaitlistTab) => byCity(await many(sql, `select country, state, town, count(*)::int as n from waitlist where tab = $1 group by country, state, town`, [tab]));
  const live = await many<{ area_code: string; sellers: number; founding: number; listings: number }>(sql,
    `select l.area_code, count(distinct l.seller_org_id)::int as sellers, count(distinct l.seller_org_id) filter (where l.prelaunch_seller)::int as founding, count(*)::int as listings
       from listings l join organizations o on o.id = l.seller_org_id
      where l.status = 'live' and l.expires_at > now() and not l.is_test and not o.is_test group by l.area_code`);
  const liveTotals = await one<{ sellers: number; founding: number; listings: number }>(sql,
    `select count(distinct l.seller_org_id)::int as sellers, count(distinct l.seller_org_id) filter (where l.prelaunch_seller)::int as founding, count(*)::int as listings
       from listings l join organizations o on o.id = l.seller_org_id where l.status = 'live' and l.expires_at > now() and not l.is_test and not o.is_test`);
  const liveCounts = new Map<string, LaunchCount & { founding: number; listings: number }>();
  for (const a of live) {
    const label = findArea(s.pack, a.area_code)?.label ?? a.area_code;
    const place = townKey(label);
    const had = liveCounts.get(place);
    if (had) { had.n += a.sellers; had.founding += a.founding; had.listings += a.listings; } else liveCounts.set(place, { place, label, n: a.sellers, founding: a.founding, listings: a.listings });
  }
  const tabTotals = await many<{ tab: string; n: number; flagged: number; week: number }>(sql,
    `select tab, count(*)::int as n, count(*) filter (where cardinality(flags) > 0)::int as flagged, count(*) filter (where created_at > now() - interval '7 days')::int as week from waitlist group by tab`);
  const tabTotal = (tab: WaitlistTab) => tabTotals.find((t) => t.tab === tab) ?? { n: 0, flagged: 0, week: 0 };
  const sheet = await one<{ pending: number }>(sql, `select count(*)::int as pending from waitlist where sheet_sent_at is null`);
  const flagged = await many<Row>(sql, `select id, tab, name, town, business, heard, flags, created_at from waitlist where cardinality(flags) > 0 order by created_at desc limit 20`);

  const qs = await many<Row>(sql, `select q.*, to_char(q.checked_on, 'YYYY-MM-DD') as checked_day, u.display_name from launch_qs_checks q left join users u on u.id = q.recorded_by order by q.checked_on desc, q.created_at desc limit 10`);
  const unverified = configRegister().filter((v) => !v.verified);

  return {
    waitlist: {
      builders: { ...tabTotal('builders'), target: total('builders_country'), byCountry: againstTargets([...countryCounts.values()], tfor('builders_country')), byCity: againstTargets(await cities('builders'), tfor('builders_city')) },
      sellers: { ...tabTotal('sellers'), target: total('sellers_city'), byCity: againstTargets(await cities('sellers'), tfor('sellers_city')) },
      sheet: { connected: s.waitlistSheet.live, pending: s.waitlistSheet.live ? sheet?.pending ?? 0 : null },
      flagged: flagged.map((f) => ({ id: f.id, tab: f.tab, name: f.name, town: f.town, business: f.business, heard: f.heard, flags: f.flags ?? [], createdAt: iso(f.created_at) })),
    },
    liveSellers: {
      total: liveTotals?.sellers ?? 0, founding: liveTotals?.founding ?? 0, listings: liveTotals?.listings ?? 0, target: total('live_sellers_city'),
      byCity: againstTargets([...liveCounts.values()], tfor('live_sellers_city')).map((r) => ({ ...r, founding: liveCounts.get(r.place)?.founding ?? 0, listings: liveCounts.get(r.place)?.listings ?? 0 })),
    },
    targets: targets.map((t) => ({ metric: t.metric, metricLabel: LAUNCH_METRIC_LABELS[t.metric as LaunchMetric], place: t.place, target: Number(t.target), updatedBy: t.display_name ?? null, updatedAt: iso(t.updated_at) })),
    metrics: LAUNCH_METRICS.map((m) => ({ value: m, label: LAUNCH_METRIC_LABELS[m] })),
    config: { total: configRegister().length, unverified: unverified.map((v) => ({ path: v.path, value: v.value, unit: v.unit, reviewer: v.reviewer, source: v.source })) },
    qsChecks: qs.map((q) => ({ id: q.id, checkedBy: q.checked_by, checkedOn: q.checked_day, scope: q.scope, recordedBy: q.display_name ?? null, recordedAt: iso(q.created_at) })),
    analytics: await analytics(s, sql),
  };
}

async function analytics(s: Services, sql: Sql) {
  const funnel = await many<{ name: JourneyEvent; d7: number; d30: number }>(sql,
    `select name, count(*) filter (where day > current_date - 7)::int as d7, count(*) filter (where day > current_date - 30)::int as d30 from journey_events group by name`);
  const growth = await many<{ week: string; source: string; n: number }>(sql,
    `select to_char(date_trunc('week', created_at), 'YYYY-MM-DD') as week, source, count(*)::int as n from waitlist
      where created_at > now() - interval '12 weeks' group by 1, 2 order by 1 desc, 3 desc, 2`);
  return {
    funnel: JOURNEY_EVENTS.map((name) => { const f = funnel.find((x) => x.name === name); return { name, label: JOURNEY_EVENT_LABELS[name], last7: f?.d7 ?? 0, last30: f?.d30 ?? 0 }; }),
    growth,
    cost: await costs(s, sql, 30),
  };
}

async function costs(s: Services, sql: Sql, days: number) {
  const usage = await many<{ kind: string; calls: number }>(sql, `select kind, sum(n)::int as calls from ai_usage where day > current_date - $1::int group by kind`, [days]);
  const designs = await one<{ n: number }>(sql, `select count(*)::int as n from journey_events where name = 'design_started' and day > current_date - $1::int`, [days]);
  return {
    ...runningCost({ usage, unitCosts: s.config.launchCosts.aiUnitCostsUsd, hostingMonthly: s.config.launchCosts.hostingMonthlyUsd, days, designsStarted: designs?.n ?? 0 }),
    currency: 'USD', estimate: true, hostingSet: s.config.launchCosts.hostingMonthlyUsd != null,
  };
}

const EXPORTS = ['waitlist', 'funnel', 'growth', 'costs'] as const;
const WAITLIST_CSV = ['received_at', 'tab', 'role', 'name', 'phone', 'email', 'country', 'state', 'town', 'building', 'land', 'start', 'plan', 'business', 'offers', 'areas', 'channels', 'heard', 'source', 'page', 'referrer', 'flags'] as const;

async function exportCsv(s: Services, sql: Sql, what: (typeof EXPORTS)[number]): Promise<{ csv: string; rows: number }> {
  if (what === 'waitlist') {
    const rows = await many<Row>(sql, `select * from waitlist order by created_at`);
    return { rows: rows.length, csv: toCsv(WAITLIST_CSV, rows.map((r) => WAITLIST_CSV.map((c) => (c === 'received_at' ? iso(r.created_at) : c === 'flags' ? (r.flags ?? []).join(' ') : r[c])))) };
  }
  if (what === 'funnel') {
    const rows = await many<Row>(sql, `select to_char(day, 'YYYY-MM-DD') as day, name, count(*)::int as n from journey_events where day > current_date - 90 group by day, name order by day desc, name`);
    return { rows: rows.length, csv: toCsv(['day', 'event', 'sessions'], rows.map((r) => [r.day, r.name, r.n])) };
  }
  if (what === 'growth') {
    const rows = await many<Row>(sql, `select to_char(date_trunc('week', created_at), 'YYYY-MM-DD') as week, source, tab, count(*)::int as n from waitlist group by 1, 2, 3 order by 1 desc, 2, 3`);
    return { rows: rows.length, csv: toCsv(['week_starting', 'source', 'tab', 'signups'], rows.map((r) => [r.week, r.source, r.tab, r.n])) };
  }
  const c = await costs(s, sql, 30);
  const lines: unknown[][] = c.lines.map((l) => [l.kind, l.calls, l.unitCost ?? 'not set', l.cost ?? 'not counted']);
  lines.push(['hosting (prorated)', '', s.config.launchCosts.hostingMonthlyUsd ?? 'not set', c.hosting ?? 'not counted'], ['total', '', '', c.total], ['designs started', c.designsStarted, '', ''], ['per design', '', '', c.perDesign ?? 'no designs']);
  return { rows: lines.length, csv: toCsv([`estimate, last ${c.days} days, USD`, 'calls', 'unit_cost', 'cost'], lines) };
}

export function registerLaunch(app: FastifyInstance, s: Services) {
  route(app, s, {
    method: 'POST', url: '/v1/waitlist', auth: 'public', systemContext: true, successStatus: 200,
    body: z.object({
      role: str(20), name: str(500), phone: str(60), email: str(500), country: str(200), state: str(200), town: str(500),
      building: list, land: str(200), start: str(200), plan: str(200), business: str(1000), offers: list, areas: str(1000), channels: list,
      heard: str(1000), page: str(2000), referrer: str(2000), consent: z.boolean().optional(), website: z.string().max(2000).optional(),
    }),
    handler: async ({ sql, body, client }) => {
      const read = readWaitlistSignup(body, s.pack);
      // A filled hidden field is a bot: answer as if it worked and keep nothing.
      if (read.kind === 'bot') return { ok: true };
      const lim = s.pack.limits;
      const ipHash = hashOf(s, 'ip', client.ip);
      const deviceHash = client.deviceId ? hashOf(s, 'device', client.deviceId) : null;
      const perIp = await one<{ n: number }>(sql, `select count(*)::int as n from waitlist where ip_hash = $1 and created_at > now() - interval '1 hour'`, [ipHash]);
      if ((perIp?.n ?? 0) >= lim.waitlistPerIpPerHour) throw tooMany('Thank you. We have had a lot of sign-ups from this connection; try again in an hour.', 3600);
      if (deviceHash) {
        const perDevice = await one<{ n: number }>(sql, `select count(*)::int as n from waitlist where device_hash = $1 and created_at > now() - interval '1 hour'`, [deviceHash]);
        if ((perDevice?.n ?? 0) >= lim.waitlistPerDevicePerHour) throw tooMany('Thank you. We have had a lot of sign-ups from this device; try again in an hour.', 3600);
      }
      if (read.kind === 'invalid') throw badRequest('VALIDATION_FAILED', read.errors[0]?.message ?? 'Check the form.', read.errors);
      const e = read.entry;
      const id = uuidv7();
      const n = (v: string) => v || null;
      const inserted = await one<{ id: string }>(sql,
        `insert into waitlist (id, tab, role, name, phone, phone_key, email, country, state, town, building, land, start, plan, business, offers, areas, channels, heard, source, page, referrer, flags, consent_at, ip_hash, device_hash)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, now(), $24, $25)
         on conflict (tab, phone_key) do nothing returning id`,
        [id, e.tab, e.role, e.name, e.phone, e.phoneKey, n(e.email), e.country, n(e.state), n(e.town), n(e.building), n(e.land), n(e.start), n(e.plan), n(e.business), n(e.offers), n(e.areas), n(e.channels), n(e.heard), e.source, e.page, e.referrer, e.flags, ipHash, deviceHash]);
      // A number already in this tab is ignored quietly, as the sheet does; the answer is the same either way.
      if (inserted) await publish(sql, 'WaitlistJoined', { waitlistId: id });
      return { ok: true };
    },
  });

  route(app, s, {
    method: 'POST', url: '/v1/events', auth: 'public', systemContext: true, successStatus: 204,
    rateLimit: { bucket: 'events', perMinute: (c) => c.eventsPerMinute },
    // A design start may carry its brief's shape (numbers and building type only) for the engine's catalogue top-up.
    body: z.object({ name: z.enum(JOURNEY_EVENTS), shape: z.object({ type: z.string().regex(/^[a-z-]{3,20}$/), storeys: z.number().int().min(1).max(10), bedrooms: z.number().int().min(0).max(14), plotW: z.number().positive().max(500), plotD: z.number().positive().max(500) }).optional() }),
    handler: async ({ sql, body, user, client }) => {
      // Staff using the site are not customers.
      if (user && (user.isStaff || user.staffPending)) return null;
      if (body.name === 'design_started' && body.shape && isBuildingType(body.shape.type)) await recordBriefShape(sql, body.shape);
      const day = new Date().toISOString().slice(0, 10);
      await sql.query(`insert into journey_events (day, name, session) values ($1, $2, $3) on conflict do nothing`, [day, body.name, journeySession(s, client, day)]);
      return null;
    },
  });

  route(app, s, {
    method: 'GET', url: '/v1/moderation/launch', auth: 'staff', staffRoles: STAFF_ACCESS.launch, systemContext: true,
    handler: async ({ sql }) => launchView(s, sql),
  });

  route(app, s, {
    method: 'PUT', url: '/v1/moderation/launch/targets', auth: 'staff', staffRoles: STAFF_ACCESS.launch, systemContext: true,
    body: z.object({ metric: z.enum(LAUNCH_METRICS), place: z.string().trim().max(80).default(''), target: z.number().int().min(0).max(10_000_000) }),
    handler: async ({ sql, body, user }) => {
      const place = targetPlace(body.metric, body.place);
      const before = await one<{ target: number }>(sql, `select target from launch_targets where metric = $1 and place = $2`, [body.metric, place]);
      if (body.target === 0) await sql.query(`delete from launch_targets where metric = $1 and place = $2`, [body.metric, place]);
      else await sql.query(`insert into launch_targets (metric, place, target, updated_by) values ($1, $2, $3, $4)
          on conflict (metric, place) do update set target = excluded.target, updated_by = excluded.updated_by, updated_at = now()`, [body.metric, place, body.target, user.id]);
      await audit(sql, { actorUserId: user.id, action: body.target === 0 ? 'launch.target_removed' : 'launch.target_set', targetType: 'launch_target', targetId: `${body.metric}:${place || '(total)'}`, metadata: { metric: body.metric, place, target: body.target, previous: before?.target ?? null } });
      return { metric: body.metric, place, target: body.target || null };
    },
  });

  route(app, s, {
    method: 'POST', url: '/v1/moderation/launch/qs-checks', auth: 'staff', staffRoles: STAFF_ACCESS.launch, systemContext: true,
    body: z.object({
      checkedBy: z.string().trim().min(2, 'Name the quantity surveyor who checked.').max(120),
      checkedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Give the date of the check.'),
      scope: z.string().trim().max(500).optional(),
    }),
    handler: async ({ sql, body, user }) => {
      const on = new Date(`${body.checkedOn}T00:00:00Z`);
      if (Number.isNaN(on.getTime()) || on.getTime() > Date.now() + 86_400_000) throw badRequest('VALIDATION_FAILED', 'Check the form.', [{ path: 'checkedOn', message: 'The check cannot be in the future.' }]);
      const id = uuidv7();
      await sql.query(`insert into launch_qs_checks (id, checked_by, checked_on, scope, recorded_by) values ($1, $2, $3, $4, $5)`, [id, body.checkedBy, body.checkedOn, body.scope || null, user.id]);
      await audit(sql, { actorUserId: user.id, action: 'launch.qs_check_recorded', targetType: 'launch_qs_check', targetId: id, metadata: { checkedBy: body.checkedBy, checkedOn: body.checkedOn } });
      return { id };
    },
  });

  route(app, s, {
    method: 'POST', url: '/v1/moderation/launch/waitlist/remove', auth: 'staff', staffRoles: STAFF_ACCESS.launch, systemContext: true, successStatus: 200,
    body: z.object({ phone: z.string().max(60), country: z.string().trim().max(60).default('Nigeria') }),
    handler: async ({ sql, body, user }) => {
      const p = waitlistPhone(body.phone, body.country);
      if (!p) throw badRequest('VALIDATION_FAILED', 'Check the form.', [{ path: 'phone', message: 'Enter the number as they gave it.' }]);
      const gone = await many<{ tab: string }>(sql, `delete from waitlist where phone_key = $1 returning tab`, [p.key]);
      // The audit names the number only by a keyed hash.
      await audit(sql, { actorUserId: user.id, action: 'launch.waitlist_removed', targetType: 'waitlist', targetId: hashOf(s, 'phone', p.key).slice(0, 32), metadata: { removed: gone.length, tabs: gone.map((g) => g.tab) } });
      return { removed: gone.length, sheetConnected: s.waitlistSheet.live };
    },
  });

  route(app, s, {
    method: 'GET', url: '/v1/moderation/launch/export', auth: 'staff', staffRoles: STAFF_ACCESS.launch, systemContext: true,
    query: z.object({ what: z.enum(EXPORTS) }),
    handler: async ({ sql, query, user, reply }) => {
      const out = await exportCsv(s, sql, query.what);
      await audit(sql, { actorUserId: user.id, action: 'launch.exported', targetType: 'launch_export', targetId: query.what, metadata: { rows: out.rows } });
      reply.header('content-disposition', `attachment; filename="kolenest-${query.what}-${new Date().toISOString().slice(0, 10)}.csv"`);
      return { __raw: { contentType: 'text/csv; charset=utf-8', body: out.csv } };
    },
  });
}
