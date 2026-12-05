import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_MARKET } from '@bw/domain';
import { createWaitlistSheet } from '../src/platform/sheet.js';
import { dispatchOutbox } from '../src/worker.js';
import { harness, type Json } from './helpers.js';

/**
 * The waitlist (public sign-ups kept in our database, the Google Sheet as a server-side export), anonymous journey
 * events, and the owner-only launch gate with its targets, QS check, analytics and CSV exports.
 */
let h: Awaited<ReturnType<typeof harness>>;
type User = Awaited<ReturnType<typeof h.signIn>>;
let owner: User, mod: User, person: User;

let ipSeq = 0;
const from = (device?: string, ip?: string) => ({
  'x-internal-secret': h.services.config.internalSecret,
  'x-client-ip': ip ?? `203.0.113.${++ipSeq}`,
  ...(device ? { 'x-device-id': device } : {}),
});
let phoneSeq = 0;
const nextPhone = () => `0803${String(1000000 + ++phoneSeq).slice(1).padStart(7, '0')}`;
const builder = (over: Json = {}) => ({
  role: 'builder', name: 'Ada Obi', phone: nextPhone(), email: '', country: 'Nigeria', state: 'Lagos', town: 'Ikorodu',
  building: ['Duplex', 'Not a real type'], land: 'I have land', start: 'Within 3 months', plan: 'No, I need a design',
  heard: 'WhatsApp group', page: 'https://kolenest.example/waitlist?utm_source=Instagram&secret=1', referrer: 'https://l.instagram.com/x?y=z', consent: true, website: '', ...over,
});
const seller = (over: Json = {}) => ({
  role: 'materials', name: 'Bayo Blocks', phone: nextPhone(), country: 'Nigeria', state: 'Lagos', town: 'Ikeja',
  business: 'Bayo Blocks Ltd', offers: ['Cement and blocks', 'Rods and steel'], areas: 'Ikeja and Yaba', channels: ['Shop or yard'], consent: true, ...over,
});
const join = (body: Json, headers: Json = from()) => h.call(null, 'POST', '/v1/waitlist', body, headers);
const rows = (where = 'true', params: unknown[] = []) => h.services.db.tx({ kind: 'system' }, async (sql) => (await sql.query(`select * from waitlist where ${where} order by created_at`, params)).rows as Json[]);
const audits = (action: string) => h.services.db.tx({ kind: 'system' }, async (sql) => (await sql.query(`select * from audit_events where action = $1`, [action])).rows as Json[]);

beforeAll(async () => {
  h = await harness({ dispatchAfterCommit: false, eventsPerMinute: 5, launchCosts: { aiUnitCostsUsd: { designer: 0.5 }, hostingMonthlyUsd: 30 } });
  owner = await h.signIn('Owner Admin', { staff: 'ops_admin' });
  mod = await h.signIn('Mo Moderator', { staff: 'moderator' });
  person = await h.signIn('Plain Person');
});
afterAll(() => h.close());

describe('POST /v1/waitlist', () => {
  it('keeps a builder with clean fields: page path with utm only, referrer host, source from utm, known choices only', async () => {
    const body = builder();
    expect((await join(body)).body).toEqual({ ok: true });
    const [r] = await rows('phone_key = $1', [`234${body.phone.slice(1)}`]);
    expect(r).toMatchObject({ tab: 'builders', role: 'builder', name: 'Ada Obi', phone: body.phone, state: 'Lagos', town: 'Ikorodu', building: 'Duplex', source: 'instagram', page: '/waitlist?utm_source=Instagram', referrer: 'l.instagram.com' });
    expect(r!.consent_at).toBeTruthy();
    expect(r!.ip_hash).not.toContain('203.0.113');
  });

  it('ignores the same number again in the same tab, however it is written, but keeps it as a seller too', async () => {
    const phone = nextPhone();
    const key = `234${phone.slice(1)}`;
    await join(builder({ phone }));
    expect((await join(builder({ phone: `+234 ${phone.slice(1, 4)} ${phone.slice(4)}`, name: 'Ada Again' }))).body).toEqual({ ok: true });
    expect((await join(builder({ phone: `(${phone.slice(0, 4)}) ${phone.slice(4)}` }))).status).toBe(200);
    await join(seller({ phone }));
    const got = await rows('phone_key = $1', [key]);
    expect(got.map((r) => r.tab).sort()).toEqual(['builders', 'sellers']);
    expect(got.find((r) => r.tab === 'builders')!.name).toBe('Ada Obi');
  });

  it('drops a filled honeypot quietly', async () => {
    const phone = nextPhone();
    const r = await join(builder({ phone, website: 'https://spam.example' }));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
    expect(await rows('phone = $1', [phone])).toHaveLength(0);
  });

  it('validates like the page and the sheet, and takes any country', async () => {
    const bad = async (over: Json, path: string, base: (o: Json) => Json = builder) => {
      const r = await join(base(over));
      expect(r.status, path).toBe(400);
      expect(r.body.error.fieldErrors.map((f: Json) => f.path)).toContain(path);
    };
    await bad({ role: 'landlord' }, 'role');
    await bad({ name: ' A ' }, 'name');
    await bad({ phone: '0803 12' }, 'phone');
    await bad({ email: 'not-an-email' }, 'email');
    await bad({ state: '' }, 'state');
    await bad({ country: 'Brazil', town: '' }, 'town');
    await bad({ consent: false }, 'consent');
    await bad({ business: '' }, 'business', seller);
    await bad({ offers: ['Excavator'] }, 'offers', seller); // not something a materials seller offers
    const abroad = nextPhone().replace(/^0/, '+44 7');
    expect((await join(builder({ country: 'Brazil', state: 'Lagos', town: 'São Paulo', phone: abroad }))).status).toBe(200);
    const [r] = await rows(`country = 'Brazil'`);
    expect(r).toMatchObject({ state: null, town: 'São Paulo' });
  });

  it('neutralises spreadsheet formulas and flags them, and flags links', async () => {
    const phone = nextPhone();
    await join(seller({ phone, name: '=HYPERLINK("http://evil.example","x")', business: '+cmd|calc', areas: '@SUM(1)', heard: '-2+3' }));
    const [r] = await rows('phone = $1', [phone]);
    expect(r!.name.startsWith(`'=`)).toBe(true);
    expect(r!.business).toBe(`'+cmd|calc`);
    expect(r!.areas).toBe(`'@SUM(1)`);
    expect(r!.heard).toBe(`'-2+3`);
    expect(r!.flags).toEqual(expect.arrayContaining(['formula', 'link']));
  });

  it('limits sign-ups per device and per IP each hour', async () => {
    const perDevice = DEMO_MARKET.limits.waitlistPerDevicePerHour;
    for (let i = 0; i < perDevice; i++) expect((await join(builder(), from('device-wl-0001'))).status).toBe(200);
    const blocked = await join(builder(), from('device-wl-0001'));
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');

    const ip = '198.51.100.77';
    for (let i = 0; i < DEMO_MARKET.limits.waitlistPerIpPerHour; i++) expect((await join(builder(), from(undefined, ip))).status).toBe(200);
    expect((await join(builder(), from(undefined, ip))).status).toBe(429);
  });
});

describe('the Google Sheet export', () => {
  it('is off in tests unless a test connects it', () => {
    expect(h.services.config.waitlistSheetUrl).toBeNull();
    expect(h.services.waitlistSheet.live).toBe(false);
  });

  it('forwards each new sign-up from the server once, and retries when the sheet fails', async () => {
    await dispatchOutbox(h.services); // earlier sign-ups: nothing connected, nothing sent
    const sent: Json[] = [];
    let fail = true;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      expect(url).toBe('https://script.google.example/macros/s/abc/exec');
      expect(init.method).toBe('POST');
      if (fail) return new Response('<html>error</html>', { status: 500 });
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const before = h.services.waitlistSheet;
    h.services.waitlistSheet = createWaitlistSheet('https://script.google.example/macros/s/abc/exec', fakeFetch);
    try {
      const body = seller({ name: '=1+1' });
      await join(body);
      await dispatchOutbox(h.services);
      expect(sent).toHaveLength(0);
      const [pending] = await rows('phone = $1', [body.phone]);
      expect(pending!.sheet_sent_at).toBeNull();
      const ev = await h.services.db.tx({ kind: 'system' }, async (sql) => (await sql.query(`select * from outbox where event_type = 'WaitlistJoined' and payload->>'waitlistId' = $1`, [pending!.id])).rows[0] as Json);
      expect(ev.dispatched_at).toBeNull();
      expect(ev.last_error).toContain('500');
      // The claim is a lease; release it as the lease's expiry would.
      await h.services.db.tx({ kind: 'system' }, (sql) => sql.query(`update outbox set claimed_at = null where event_id = $1`, [ev.event_id]));
      fail = false;
      await dispatchOutbox(h.services);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ role: 'materials', name: `'=1+1`, phone: body.phone, business: 'Bayo Blocks Ltd', offers: 'Cement and blocks; Rods and steel', channels: 'Shop or yard' });
      expect(Object.keys(sent[0]!)).not.toContain('ip_hash');
      const [done] = await rows('phone = $1', [body.phone]);
      expect(done!.sheet_sent_at).not.toBeNull();
      await dispatchOutbox(h.services);
      expect(sent).toHaveLength(1);
    } finally {
      h.services.waitlistSheet = before;
    }
  });
});

describe('POST /v1/events', () => {
  it('counts each event once per anonymous session per day, and only names from the list', async () => {
    const dev = { 'x-internal-secret': h.services.config.internalSecret, 'x-client-ip': '192.0.2.200', 'x-device-id': 'device-journey-1' };
    expect((await h.call(null, 'POST', '/v1/events', { name: 'design_started' }, dev)).status).toBe(204);
    expect((await h.call(null, 'POST', '/v1/events', { name: 'design_started' }, dev)).status).toBe(204);
    expect((await h.call(null, 'POST', '/v1/events', { name: 'design_started' }, { ...dev, 'x-client-ip': '192.0.2.201', 'x-device-id': 'device-journey-2' })).status).toBe(204);
    expect((await h.call(null, 'POST', '/v1/events', { name: 'clicked_ad' }, { ...dev, 'x-client-ip': '192.0.2.202' })).status).toBe(400);
    const stored = await h.services.db.tx({ kind: 'system' }, async (sql) => (await sql.query(`select * from journey_events where name = 'design_started'`)).rows as Json[]);
    expect(stored).toHaveLength(2);
    expect(Object.keys(stored[0]!).sort()).toEqual(['created_at', 'day', 'name', 'session']);
    expect(stored.map((x) => x.session)).not.toContain('device-journey-1');
  });

  it('skips staff sessions', async () => {
    const before = await h.services.db.tx({ kind: 'system' }, async (sql) => (await sql.query(`select count(*)::int as n from journey_events where name = 'visit'`)).rows[0] as Json);
    expect((await h.call(owner.token, 'POST', '/v1/events', { name: 'visit' }, from())).status).toBe(204);
    const after = await h.services.db.tx({ kind: 'system' }, async (sql) => (await sql.query(`select count(*)::int as n from journey_events where name = 'visit'`)).rows[0] as Json);
    expect(after.n).toBe(before.n);
  });

  it('is rate-limited per IP', async () => {
    const ip = { 'x-internal-secret': h.services.config.internalSecret, 'x-client-ip': '192.0.2.250' };
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await h.call(null, 'POST', '/v1/events', { name: 'visit' }, ip)).status);
    expect(codes.slice(0, 5).every((c) => c === 204)).toBe(true);
    expect(codes.at(-1)).toBe(429);
  });
});

describe('the launch gate', () => {
  it('is for operations admins only', async () => {
    expect((await h.call(null, 'GET', '/v1/moderation/launch')).status).toBe(401);
    expect((await h.call(person.token, 'GET', '/v1/moderation/launch')).status).toBe(403);
    expect((await h.call(mod.token, 'GET', '/v1/moderation/launch')).status).toBe(403);
    expect((await h.call(mod.token, 'GET', '/v1/moderation/launch/export?what=waitlist')).status).toBe(403);
    expect((await h.call(person.token, 'PUT', '/v1/moderation/launch/targets', { metric: 'builders_country', place: 'Nigeria', target: 10 })).status).toBe(403);
    expect((await h.call(mod.token, 'POST', '/v1/moderation/launch/qs-checks', { checkedBy: 'Q S', checkedOn: '2026-12-01' })).status).toBe(403);
    expect((await h.call(owner.token, 'GET', '/v1/moderation/launch')).status).toBe(200);
  });

  it('counts builders by country and city, sellers by city and live sellers by city against the targets the owner sets', async () => {
    await h.liveListing(await h.veteranBusiness(await h.signIn('Real Seller'), 'Real Cement Co'), owner);
    expect((await h.ok(owner.token, 'PUT', '/v1/moderation/launch/targets', { metric: 'builders_country', place: ' nigeria ', target: 500 })).place).toBe('nigeria');
    await h.ok(owner.token, 'PUT', '/v1/moderation/launch/targets', { metric: 'builders_city', place: 'Ikorodu.', target: 100 });
    await h.ok(owner.token, 'PUT', '/v1/moderation/launch/targets', { metric: 'sellers_city', place: 'Abeokuta', target: 20 });
    await h.ok(owner.token, 'PUT', '/v1/moderation/launch/targets', { metric: 'live_sellers_city', place: 'Hilltop', target: 5 });
    const v = await h.ok(owner.token, 'GET', '/v1/moderation/launch');
    const ng = v.waitlist.builders.byCountry.find((c: Json) => c.place === 'nigeria');
    expect(ng.target).toBe(500);
    expect(ng.n).toBeGreaterThan(5);
    expect(v.waitlist.builders.byCountry.find((c: Json) => c.place === 'brazil').n).toBe(1);
    expect(v.waitlist.builders.byCity.find((c: Json) => c.place === 'ikorodu')).toMatchObject({ target: 100, met: false });
    expect(v.waitlist.sellers.byCity.find((c: Json) => c.place === 'abeokuta')).toMatchObject({ n: 0, target: 20 });
    expect(v.waitlist.sellers.byCity.find((c: Json) => c.place === 'ikeja').n).toBeGreaterThan(0);
    expect(v.liveSellers.total).toBe(1);
    expect(v.liveSellers.byCity.find((c: Json) => c.place === 'hilltop')).toMatchObject({ n: 1, target: 5, listings: 1 });
    expect(v.config.unverified.length).toBeGreaterThan(0);
    expect(v.waitlist.flagged.some((f: Json) => f.flags.includes('formula'))).toBe(true);
    // A target of 0 removes it; every change is audited.
    await h.ok(owner.token, 'PUT', '/v1/moderation/launch/targets', { metric: 'sellers_city', place: 'Abeokuta', target: 0 });
    expect((await h.ok(owner.token, 'GET', '/v1/moderation/launch')).waitlist.sellers.byCity.find((c: Json) => c.place === 'abeokuta')).toBeUndefined();
    expect((await audits('launch.target_set')).length).toBe(4);
    expect((await audits('launch.target_removed')).length).toBe(1);
  });

  it('records the quantity surveyor check', async () => {
    expect((await h.call(owner.token, 'POST', '/v1/moderation/launch/qs-checks', { checkedBy: 'Q', checkedOn: '2026-12-01' })).status).toBe(400);
    expect((await h.call(owner.token, 'POST', '/v1/moderation/launch/qs-checks', { checkedBy: 'Funmi Ade (QS)', checkedOn: '2999-01-01' })).status).toBe(400);
    await h.ok(owner.token, 'POST', '/v1/moderation/launch/qs-checks', { checkedBy: 'Funmi Ade (QS)', checkedOn: '2026-12-01', scope: 'Bungalow and duplex materials lists' });
    const v = await h.ok(owner.token, 'GET', '/v1/moderation/launch');
    expect(v.qsChecks[0]).toMatchObject({ checkedBy: 'Funmi Ade (QS)', checkedOn: '2026-12-01', recordedBy: 'Owner Admin' });
    expect((await audits('launch.qs_check_recorded')).length).toBe(1);
  });

  it('shows the journey funnel, growth by source and the running cost per design as estimates', async () => {
    await h.services.db.tx({ kind: 'system' }, (sql) => sql.query(`insert into ai_usage (day, kind, n) values (current_date, 'designer', 4), (current_date, 'brain', 10) on conflict (day, kind) do update set n = excluded.n`));
    const v = await h.ok(owner.token, 'GET', '/v1/moderation/launch');
    expect(v.analytics.funnel.find((f: Json) => f.name === 'design_started').last7).toBe(2);
    expect(v.analytics.growth.find((g: Json) => g.source === 'instagram').n).toBeGreaterThan(0);
    const c = v.analytics.cost;
    expect(c).toMatchObject({ estimate: true, currency: 'USD', aiCost: 2, hosting: 30, total: 32, designsStarted: 2, perDesign: 16, missing: ['brain'] });
  });

  it('exports CSV with formulas neutralised, and audits each export', async () => {
    const r = await h.call(owner.token, 'GET', '/v1/moderation/launch/export?what=waitlist');
    expect(r.status).toBe(200);
    expect(String(r.headers['content-type'])).toContain('text/csv');
    expect(String(r.headers['content-disposition'])).toContain('attachment');
    const csv = String(r.body);
    expect(csv.split('\r\n')[0]).toBe('received_at,tab,role,name,phone,email,country,state,town,building,land,start,plan,business,offers,areas,channels,heard,source,page,referrer,flags');
    expect(csv).not.toMatch(/(^|,)[=+@-]/m);
    for (const what of ['funnel', 'growth', 'costs']) expect((await h.call(owner.token, 'GET', `/v1/moderation/launch/export?what=${what}`)).status).toBe(200);
    expect((await h.call(owner.token, 'GET', '/v1/moderation/launch/export?what=users')).status).toBe(400);
    expect((await audits('launch.exported')).length).toBe(4);
  });

  it('removes a person from the waitlist on request, naming the number only by a hash in the audit', async () => {
    const phone = nextPhone();
    await join(builder({ phone }));
    await join(seller({ phone }));
    const r = await h.ok(owner.token, 'POST', '/v1/moderation/launch/waitlist/remove', { phone: `+234${phone.slice(1)}` });
    expect(r.removed).toBe(2);
    expect(await rows('phone = $1', [phone])).toHaveLength(0);
    const [a] = await audits('launch.waitlist_removed');
    expect(JSON.stringify(a)).not.toContain(phone.slice(1));
  });
});
