import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_TESTS, billOfMaterials, generateDesigns, layoutFromDesign, uuidv7 } from '@bw/domain';
import { BUILDER_PROMPT_VERSION } from '../src/ai/builder-prompt.js';
import { trainAssistant } from '../src/modules/assistant.js';
import { harness } from './helpers.js';

let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => { h = await harness(); });
afterAll(async () => { await h?.close(); });

/** A visitor: requests carry a device id through the trusted web proxy headers, like the real website. */
const visitor = (n: number) => ({ 'x-internal-secret': h.services.config.internalSecret, 'x-client-ip': `10.9.0.${n}`, 'x-device-id': `device-${String(n).padStart(4, '0')}` });
const say = (n: number, message: string, extra: Record<string, unknown> = {}) => h.ok(null, 'POST', '/v1/build/interpret', { message, ...extra }, visitor(n));
const sys = <T>(q: string, p: unknown[] = []) => h.services.db.tx({ kind: 'system' }, (sql) => sql.query<T>(q, p));

it('accepts a concept brief without a plot, country, or jurisdiction', async () => {
  const r = await h.ok(null, 'POST', '/v1/build/design', { brief: { bedrooms: 2 } }, visitor(81));
  expect(r).toMatchObject({
    source: 'engine', reason: 'not_connected',
    conceptSite: { plot: { widthM: 20, depthM: 34 }, preliminary: true },
    planningSources: { scope: 'global', geometry: 'unverified' },
  });
});

it('sends different preferences to the designer and caches each brief separately', async () => {
  const plot = { widthM: 18.29, depthM: 36.58 };
  const brief = { bedrooms: 3 };
  const layout = layoutFromDesign(generateDesigns(plot, brief, h.services.pack.design).designs[0]!);
  const prompts: unknown[] = [];
  const previous = h.services.designer;
  h.services.designer = { live: true, model: 'test-preferences', compose: async ({ prompt }) => {
    const request = JSON.parse(prompt);
    expect(request).not.toHaveProperty('location');
    expect(request).not.toHaveProperty('market');
    expect(request.planningSources.scope).toBe('global');
    prompts.push(request.preferences);
    return { options: [layout] };
  } };
  const request = (preferences: unknown) => h.ok(null, 'POST', '/v1/build/design', { plot, brief, preferences, location: 'Ibadan' }, visitor(80));
  const garden = { taste: 'modern', purpose: 'family', priorities: ['garden'], budgetMinor: 10_000_000_000, finish: 'standard' };
  const hosting = { ...garden, priorities: ['host'] };
  try {
    expect(await request(garden)).toMatchObject({ source: 'ai', cached: false });
    expect(await request(hosting)).toMatchObject({ source: 'ai', cached: false });
    expect(await request(garden)).toMatchObject({ source: 'ai', cached: true });
    expect(prompts).toEqual([garden, hosting]);
  } finally {
    h.services.designer = previous;
  }
});

describe('the Kọ́léNest assistant (local model, no external AI)', () => {
  it('serves the design rules and the current model', async () => {
    const c = await h.ok(null, 'GET', '/v1/build/config');
    expect(c.design.setbacksM.front).toBeGreaterThan(0);
    expect(c.assistant).toMatchObject({ accuracy: expect.any(Number) });
    expect(c.assistant.accuracy).toBeGreaterThanOrEqual(0.95);
  });

  it('reads the plot and brief, answers building questions, and stays in scope', async () => {
    const r = await say(1, 'A 4 bedroom duplex with a study on 50 by 100 ft');
    expect(r).toMatchObject({ intent: 'build_home', plot: { widthM: 15.24, depthM: 30.48 }, brief: { bedrooms: 4, storeys: 2, study: true } });
    expect(r.messageId).toBeTruthy();
    expect((await say(1, 'how many blocks can a bag of cement make?')).knowledgeId).toBe('blocks-per-bag');
    const off = await say(1, 'tell me a joke');
    expect(off.intent).toBe('out_of_scope');
    expect(off.reply).toMatch(/only help with building/);
  });

  it('stores messages redacted, against an anonymous session', async () => {
    const r = await say(2, 'call me on 08012345678 about a 3 bedroom bungalow');
    const row = (await sys<{ text: string; session: string }>(`select text, session from assistant_messages where id = $1`, [r.messageId])).rows[0]!;
    expect(row.text).toBe('call me on [number] about a 3 bedroom bungalow');
    expect(row.session).toMatch(/^[0-9a-f]{32}$/);
  });

  it('only the same session can report what happened next', async () => {
    const r = await say(3, 'a 3 bedroom bungalow');
    expect((await h.ok(null, 'POST', '/v1/build/feedback', { messageId: r.messageId, outcome: 'shopped' }, visitor(4))).recorded).toBe(false);
    expect((await h.ok(null, 'POST', '/v1/build/feedback', { messageId: r.messageId, outcome: 'proceeded', changes: { parking: 2 } }, visitor(3))).recorded).toBe(true);
    const row = (await sys<{ outcome: string; confirmed_intent: string; changes: unknown }>(`select outcome, confirmed_intent, changes from assistant_messages where id = $1`, [r.messageId])).rows[0]!;
    expect(row).toMatchObject({ outcome: 'proceeded', confirmed_intent: 'build_home' });
    expect(h.app.inject).toBeTruthy();
    const bad = await h.call(null, 'POST', '/v1/build/feedback', { messageId: r.messageId, changes: { evil: 'x' } }, visitor(3));
    expect(bad.status).toBe(400);
  });
});

describe('the expert library', () => {
  it('is seeded, refreshed when its wording changes, and leaves staff edits alone', async () => {
    const { getBrain } = await import('../src/modules/assistant.js');
    await getBrain(h.services, undefined, true);
    const q = (sql: string, p: unknown[] = []) => h.services.db.tx({ kind: 'system' }, (t) => t.query(sql, p));
    const n = (await q(`select count(*)::int as n from assistant_knowledge where source = 'seed' and id ~ '^(arch|bld|mep)-'`)).rows[0] as { n: number };
    expect(n.n).toBeGreaterThan(190);
    await q(`update assistant_knowledge set answer = 'Old BuildWise wording' where id = 'mep-heat-load'`);
    await q(`update assistant_knowledge set answer = 'Our own answer', source = 'staff' where id = 'mep-duct-size'`);
    await getBrain(h.services, undefined, true);
    const rows = (await q(`select id, answer, source from assistant_knowledge where id in ('mep-heat-load', 'mep-duct-size') order by id`)).rows as { id: string; answer: string }[];
    expect(rows[0]!.answer).toBe('Our own answer');
    expect(rows[1]!.answer).toMatch(/heat coming in/);
  });
});

describe('learning from the platform', () => {
  it('learns a local phrase once three different people confirm what it means', async () => {
    for (const n of [11, 12, 13]) {
      const r = await say(n, 'I want a decking house with 3 bedrooms');
      // The assistant does not know "decking" yet, so each person sets two storeys by hand and continues.
      expect(r.brief.storeys).toBeUndefined();
      await h.ok(null, 'POST', '/v1/build/feedback', { messageId: r.messageId, outcome: 'proceeded', changes: { storeys: 2 } }, visitor(n));
    }
    const report = await trainAssistant(h.services, { force: true });
    expect(report!.phrases).toBeGreaterThan(0);
    const after = await say(14, 'a decking house please');
    expect(after.brief.storeys).toBe(2);
  });

  it('turns live listing prices into answers', async () => {
    const mod = await h.signIn('Mod L', { staff: 'moderator' });
    const seller = await h.veteranBusiness(await h.signIn('Seller L'), 'Learning Supplies');
    await h.liveListing(seller, mod, { title: 'Dangote cement 42.5 bag', price: '9800' });
    await h.liveListing(seller, mod, { title: 'Portland cement 42.5 bags', price: '9200' });
    await trainAssistant(h.services, { force: true });
    const r = await say(20, 'how much does cement cost per bag?');
    expect(r.knowledgeId).toBe('price-cement-bag');
    expect(r.reply).toMatch(/live cement listings are priced per bag: typically/);
  });

  it('staff answers unanswered questions, and the assistant uses the answer', async () => {
    const q = await say(21, 'how often should I service a concrete mixer?');
    expect(q.intent).toBe('question');
    const ops = await h.signIn('Ops A', { staff: 'ops_admin' });
    const admin = await h.ok(ops.token, 'GET', '/v1/admin/assistant');
    expect(admin.unanswered.some((m: any) => m.id === q.messageId)).toBe(true);
    await h.ok(ops.token, 'POST', '/v1/admin/assistant/knowledge', {
      question: 'How often should a concrete mixer be serviced?', answer: 'Clean the drum after every use and service the engine every 100 hours or as the maker says.',
      tags: ['concrete mixer', 'mixer', 'service', 'maintenance'], answersMessageId: q.messageId,
    });
    const again = await say(21, 'how often should I service my concrete mixer?');
    expect(again.knowledgeId).toMatch(/^staff-/);
    const anon = await h.call(null, 'GET', '/v1/admin/assistant');
    expect(anon.status).toBe(401);
  });

  it('a retrain that would make it worse is rejected (poisoning guard)', async () => {
    const before = (await h.ok(null, 'GET', '/v1/build/config')).assistant;
    // Twenty "sessions" try to teach it that every held-out test message is off-topic.
    await h.services.db.tx({ kind: 'system' }, async (sql) => {
      for (let sIdx = 0; sIdx < 20; sIdx++) for (const t of SEED_TESTS) {
        await sql.query(`insert into assistant_messages (id, session, text, intent, confidence, confirmed_intent, label_source) values ($1, $2, $3, 'build_home', 0.5, 'out_of_scope', 'outcome')`, [uuidv7(), `poison-${sIdx}`, t.text]);
      }
    });
    const report = await trainAssistant(h.services, { force: true });
    expect(report!.promoted).toBe(false);
    expect(report!.note).toMatch(/kept the previous model/);
    const after = (await h.ok(null, 'GET', '/v1/build/config')).assistant;
    expect(after.accuracy).toBeGreaterThanOrEqual(before.accuracy - 0.02);
    expect((await say(30, 'where can i buy blocks')).intent).toBe('shopping');
  });
});

describe('learning which designs people choose in the gallery', () => {
  it('records a choice, refuses one that was not shown or is not a gallery design, caps each session, and the config learns from them', async () => {
    const shown = ['mix.court.a.l.none', 'mix.offset.w.l.none', 'engine', 'mix.behind.r.g.none'];
    const pick = (n: number, chosen: string, list = shown) => h.call(null, 'POST', '/v1/build/choice', { chosen, shown: list, taste: 'tropical', priorities: ['garden'], purpose: 'family' }, visitor(n));
    expect((await pick(150, shown[0]!)).status).toBe(200);
    for (const [chosen, list] of [['mix.court.a.l.none', shown.slice(1)], ['breezeway', [...shown, 'breezeway']], [shown[0]!, [shown[0]!]], ['mix.castle.a.l.none', [...shown, 'mix.castle.a.l.none']]] as const) expect((await pick(150, chosen, [...list])).status, chosen).toBe(400);
    for (let i = 0; i < 6; i++) await pick(151, shown[0]!);
    const count = async () => ((await h.services.db.tx({ kind: 'system' }, (sql) => sql.query(`select count(*)::int as n from concept_choices`))).rows[0] as { n: number }).n;
    expect(await count()).toBe(6); // one from visitor 150, five (the daily cap) from 151
    for (let n = 152; n < 164; n++) await pick(n, shown[0]!, [...shown.slice(n % 4), ...shown.slice(0, n % 4)]);
    // The config's leanings are cached per instance, so read the learner directly.
    const rows = await h.services.db.tx({ kind: 'system' }, (sql) => sql.query(`select session, chosen, shown, taste from concept_choices`));
    const { learnLeanings } = await import('@bw/domain');
    expect(learnLeanings(rows.rows as never).tropical!['a:court']!).toBeGreaterThan(0);
    expect((await h.ok(null, 'GET', '/v1/build/config')).leanings).toBeTypeOf('object');
    // Choices are kept for 120 days.
    await h.services.db.tx({ kind: 'system' }, (sql) => sql.query(`update concept_choices set created_at = now() - interval '121 days'`));
    const { runRetention } = await import('../src/worker.js');
    await runRetention(h.services); expect(await count()).toBe(0);
  });
});

describe('sourcing', () => {
  it('prices material lines from live listings, cheapest comparable offer first', async () => {
    const mod = await h.signIn('Mod B', { staff: 'moderator' });
    const seller = await h.veteranBusiness(await h.signIn('Seller B'), 'Build Supplies');
    await h.liveListing(seller, mod, { title: 'Cheapest cement 42.5 bags', price: '9000' });
    const r = await h.ok(null, 'POST', '/v1/build/sourcing', {
      items: [
        { key: 'cement', name: 'Cement (50 kg bags)', unit: 'bag', quantity: 10, shop: { category: 'cement', q: 'cement' } },
        { key: 'unobtainium', name: 'Something nobody sells', unit: 'piece', quantity: 2, shop: { q: 'zzzz nothing' } },
      ],
    });
    const cement = r.lines.find((l: any) => l.key === 'cement');
    expect(cement.offers[0].price.amountMinor).toBe('900000');
    expect(cement.offers[0].lineTotal.amountMinor).toBe('9000000');
    expect(r.lines.find((l: any) => l.key === 'unobtainium').offers).toEqual([]);
    expect(r.pricedLines).toBe(1);
  });

  it('compares bags by weight and never offers a different product (25 kg against 50 kg bags, 9 inch for 6 inch blocks)', async () => {
    const mod = await h.signIn('Mod S2', { staff: 'moderator' });
    const seller = await h.veteranBusiness(await h.signIn('Seller S2'), 'Sizes Supplies');
    // In an area of their own, so listings from other tests do not crowd the top three offers.
    const here = { areaCode: 'harbour' };
    await h.liveListing(seller, mod, { ...here, title: 'Leftover cement, 25 kg bags', price: '4800', attributes: { brand: 'Demo', grade: '32.5', pack_size: { value: 25, unit: 'kg' } } });
    await h.liveListing(seller, mod, { ...here, title: 'Cement 42.5, 50 kg bags, depot price', price: '9200' });
    await h.liveListing(seller, mod, { ...here, categorySlug: 'blocks', title: '9 inch hollow sandcrete blocks', price: '650', unit: 'piece', attributes: { size: '9in' } });
    const r = await h.ok(null, 'POST', '/v1/build/sourcing', {
      area: 'harbour',
      items: [
        { key: 'cement', name: 'Cement (50 kg bags)', unit: 'bag', quantity: 10, shop: { category: 'cement', q: 'cement', pack: { value: 50, unit: 'kg' } } },
        { key: 'blocks-6in', name: 'Sandcrete blocks, 6 inch', unit: 'piece', quantity: 100, shop: { category: 'blocks', q: '6 inch block', attrs: { size: '6in' } } },
        { key: 'blocks-9in', name: 'Sandcrete blocks, 9 inch', unit: 'piece', quantity: 100, shop: { category: 'blocks', q: '9 inch block', attrs: { size: '9in' } } },
      ],
    });
    const cement = r.lines.find((l: any) => l.key === 'cement');
    const small = cement.offers.find((o: any) => o.title.startsWith('Leftover'));
    // Ten 50 kg bags are twenty 25 kg bags: 20 × 4,800 = 96,000, dearer than 10 × 9,200 = 92,000 despite the lower bag price.
    expect(small.need).toEqual({ count: 20, unit: 'bag' });
    expect(small.lineTotal.amountMinor).toBe('9600000');
    const totals = cement.offers.filter((o: any) => o.lineTotal).map((o: any) => Number(o.lineTotal.amountMinor));
    expect(totals).toEqual([...totals].sort((a, b) => a - b));
    expect(cement.offers[0].title).toBe('Cement 42.5, 50 kg bags, depot price');
    expect(r.lines.find((l: any) => l.key === 'blocks-6in').offers).toEqual([]);
    expect(r.lines.find((l: any) => l.key === 'blocks-9in').offers[0].lineTotal.amountMinor).toBe('6500000');
  });

  it('accepts a full bill of materials from a generated design', async () => {
    const d = generateDesigns({ widthM: 15.24, depthM: 30.48 }, { bedrooms: 3 }).designs[0]!;
    const items = billOfMaterials(d).map(({ key, name, unit, quantity, shop }) => ({ key, name, unit, quantity, shop }));
    const r = await h.ok(null, 'POST', '/v1/build/sourcing', { items });
    expect(r.lines).toHaveLength(items.length);
  });
});

describe('the AI architect (optional; the engine is the default)', () => {
  const plot = { widthM: 18.29, depthM: 36.58 };
  const brief = { bedrooms: 3 };
  const ask = (n: number) => h.ok(null, 'POST', '/v1/build/architect', { plot, brief }, visitor(n));
  const restore = () => { (h.services as { architect: unknown }).architect = { live: false, model: 'engine', review: async () => null }; };

  it('without a connected AI, returns the engine ranking and makes no call', async () => {
    const r = await ask(40);
    expect(r).toMatchObject({ source: 'engine', reason: 'not_connected' });
    expect(r.order).toEqual(generateDesigns(plot, brief).designs.map((d) => d.id));
    expect((await h.ok(null, 'GET', '/v1/build/config')).architect).toEqual({ connected: false });
  });

  it('with an AI connected, reviews the server-generated designs once and caches the answer', async () => {
    const ids = generateDesigns(plot, brief).designs.map((d) => d.id);
    const seen: unknown[] = [];
    (h.services as { architect: unknown }).architect = {
      live: true, model: 'test-architect',
      async review(input: { designs: { id: string; rooms: unknown[] }[]; climate: string }) {
        seen.push(input);
        return {
          overview: 'Build the second one.',
          order: [ids[1]!, 'made-up-id', ids[0]!],
          reviews: { [ids[1]!]: { score: 91, highlights: ['Good breeze through every bedroom.'], considerations: ['Shade the west windows.'] }, 'made-up-id': { score: 1, highlights: ['x'], considerations: ['y'] } },
        };
      },
    };
    try {
      const r = await ask(41);
      expect(r).toMatchObject({ source: 'ai', model: 'test-architect', cached: false, overview: 'Build the second one.' });
      // Ids it invented are dropped; its notes are kept for designs we generated.
      expect(r.order).toEqual([ids[1], ids[0]]);
      expect(Object.keys(r.reviews)).toEqual([ids[1]]);
      // It was given numbers we produced, never the client's designs.
      const input = seen[0] as { designs: { id: string; rooms: unknown[] }[]; climate: string };
      expect(input.designs.map((d) => d.id)).toEqual(ids);
      expect(input.designs[0]!.rooms.length).toBeGreaterThan(3);
      expect(input.climate).toMatch(/tropical/);
      // The same plot and brief again: served from the cache, no second call.
      const again = await ask(42);
      expect(again).toMatchObject({ source: 'ai', cached: true });
      expect(seen).toHaveLength(1);
    } finally { restore(); }
  });

  it('presents a hotel as a named concept, with the town it is in, and drops concepts for unknown designs', async () => {
    const hotel = { type: 'hotel' as const, storeys: 4, units: 8, features: ['restaurant' as const] };
    const big = { widthM: 30, depthM: 40 };
    const ids = generateDesigns(big, hotel).designs.map((d) => d.id);
    const seen: { location?: string; designs: { buildingType: string }[] }[] = [];
    const concept = (designId: string) => ({ designId, title: 'The Garden Hotel', story: 'Guests arrive under a shaded canopy into a bright lobby.', moves: ['A central corridor serves every room.', 'The restaurant faces the street.'], palette: { walls: 'White render', accents: 'Bronze frames', roof: 'Charcoal standing seam' } });
    (h.services as { architect: unknown }).architect = {
      live: true, model: 'test-architect',
      async review(input: { location?: string; designs: { buildingType: string }[] }) {
        seen.push(input);
        return { overview: 'The first.', order: ids, reviews: {}, concept: concept(seen.length === 1 ? ids[0]! : 'made-up') };
      },
    };
    try {
      const r = await h.ok(null, 'POST', '/v1/build/architect', { plot: big, brief: hotel, location: 'Ibadan, Oyo' }, visitor(45));
      expect(r.concept).toMatchObject({ designId: ids[0], title: 'The Garden Hotel' });
      expect(seen[0]!.location).toBe('Ibadan, Oyo');
      expect(seen[0]!.designs[0]!.buildingType).toBe('Hotel');
      const other = await h.ok(null, 'POST', '/v1/build/architect', { plot: big, brief: hotel, location: 'Lagos' }, visitor(46));
      expect(other.concept).toBeUndefined();
      const bad = await h.call(null, 'POST', '/v1/build/architect', { plot: big, brief: hotel, location: 'call 080<script>' }, visitor(47));
      expect(bad.status).toBe(400);
    } finally { restore(); }
  });

  it('falls back to the engine when the AI fails or declines', async () => {
    (h.services as { architect: unknown }).architect = { live: true, model: 'broken', review: async () => { throw new Error('upstream down'); } };
    try {
      expect(await h.ok(null, 'POST', '/v1/build/architect', { plot: { widthM: 15.24, depthM: 30.48 }, brief: { bedrooms: 2 } }, visitor(43))).toMatchObject({ source: 'engine', reason: 'unavailable' });
    } finally { restore(); }
  });

  it('rejects an impossible plot', async () => {
    const r = await h.call(null, 'POST', '/v1/build/architect', { plot: { widthM: 2, depthM: 3 }, brief: {} }, visitor(44));
    expect(r.status).toBe(400);
  });
});

describe('ready-made house plans from architects', () => {
  const attrs = (bedrooms: number, storeys: string, w: number, d: number) => ({ bedrooms, storeys, floor_area_m2: 120, min_plot_width_m: w, min_plot_depth_m: d, drawings_included: 'Architectural set', architect_registration: 'X-1', rights_confirmed: true });
  const body = (title: string, a: Record<string, unknown>) => ({ categorySlug: 'house-plans', title, description: 'A ready-made plan with elevations and sections.', attributes: a, unit: 'set', price: '300000' });

  it('shows live plans that fit the plot, closest to the brief first', async () => {
    const mod = await h.signIn('Plans moderator', { staff: 'moderator' });
    const seller = await h.veteranBusiness(await h.signIn('Plan Studio owner'), 'Plan Studio');
    // A seller must declare they hold the rights to sell the plans.
    const draft = await h.ok(seller.token, 'POST', '/v1/listings', h.cementBody([await h.photo(seller.token, seller.orgId)], { orgId: seller.orgId, ...body('Plan without the rights confirmed', { ...attrs(3, '1', 10, 20), rights_confirmed: false }) }));
    const bad = await h.call(seller.token, 'POST', `/v1/listings/${draft.id}/submit`, { expectedVersion: draft.version });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(bad.body)).toMatch(/Confirm/);

    const fits = await h.liveListing(seller, mod, body('Three bedroom bungalow plan', attrs(3, '1', 12, 24)));
    const bigger = await h.liveListing(seller, mod, body('Four bedroom duplex plan', attrs(4, '2', 15, 30)));
    const tooBig = await h.liveListing(seller, mod, body('Large villa plan for wide plots', attrs(3, '1', 20, 40)));
    for (const l of [fits, bigger, tooBig]) expect(l.status).toBe('live');

    const r = await h.ok(null, 'GET', '/v1/build/plans?widthM=15.24&depthM=30.48&bedrooms=3&storeys=1');
    expect(r.items.map((x: { id: string }) => x.id)).toEqual([fits.id, bigger.id]);
    expect(r.items[0]).toMatchObject({ title: 'Three bedroom bungalow plan', plan: { bedrooms: 3, storeys: 1, minPlot: { widthM: 12, depthM: 24 } }, sellerName: 'Plan Studio' });
    expect(r.items[0].path).toMatch(/^\/listing\//);
  });
});

describe('the Builder AI conversation', () => {
  const plot = { widthM: 15.24, depthM: 30.48 };
  const talk = (n: number, body: Record<string, unknown>) => h.ok(null, 'POST', '/v1/build/chat', body, visitor(n));
  const off = () => { (h.services as { builder: unknown }).builder = { live: false, model: 'local', chat: async () => null }; };

  it('without a connected model, the local assistant answers (and never changes the project)', async () => {
    const r = await talk(60, { message: 'A 3 bedroom bungalow on 50 by 100 ft' });
    expect(r).toMatchObject({ source: 'local', reason: 'not_connected', intent: 'build_home' });
    expect(r.plot).toBeUndefined();
    expect(r.brief).toBeUndefined();
    expect(r.messageId).toBeTruthy();
    expect((await h.ok(null, 'GET', '/v1/build/config')).builderAi).toEqual({ connected: false });
  });

  it('with a model: it sees the project and answers questions with the calculators, without changing anything', async () => {
    const seen: { system: string; message: string; tools: { name: string }[] }[] = [];
    let calc: Record<string, any> | null = null;
    (h.services as { builder: unknown }).builder = {
      live: true, model: 'test-builder',
      async chat(input: { system: string; message: string; tools: { name: string }[]; runTool: (n: string, i: unknown) => Promise<unknown> }) {
        seen.push(input);
        calc = await input.runTool('calculate', { plan: 'energy', overrides: { solar: true, solarCover: 'essential' } }) as Record<string, any>;
        const hvac = await input.runTool('calculate', { plan: 'hvac', overrides: { roofInsulation: true } }) as Record<string, any>;
        expect(hvac.result.rooms.length).toBeGreaterThan(2); expect(hvac.summary).toMatch(/indoor unit/); expect(Array.isArray(hvac.coordination)).toBe(true);
        for (const plan of ['electrical', 'plumbing', 'drainage', 'fire', 'structure']) expect(((await input.runTool('calculate', { plan })) as any).steps.length, plan).toBeGreaterThan(1);
        const know = await input.runTool('search_knowledge', { query: 'paint peeling low down because the wall is damp from the ground' }) as any;
        expect(know.results.map((r: any) => r.question).join(' ')).toMatch(/wet and peeling/);
        const review = await input.runTool('review_design', {}) as any;
        expect(review.findings.length).toBeGreaterThan(4); expect(review.moves[0]).toHaveProperty('control');
        const hotel = await input.runTool('generate_designs', { brief: { type: 'hotel', storeys: 4, units: 8 }, plot: { widthM: 30, depthM: 40 } }) as Record<string, any>;
        expect(hotel.options.length).toBeGreaterThan(0);
        const gone = await input.runTool('update_project', { brief: { study: true } }) as Record<string, any>;
        expect(gone.error).toMatch(/Unknown tool/);
        return { text: 'A 3-bedroom bungalow fits well. Where is the plot?', stopReason: 'end_turn', toolCalls: 3, model: 'test-builder' };
      },
    };
    try {
      const r = await talk(61, { message: 'I want a modern 3 bedroom house with a study, call me on 08012345678', plot, brief: { bedrooms: 3 }, step: 'brief', history: [{ role: 'user', text: 'hello' }, { role: 'assistant', text: 'Hi! What would you like to build?' }] });
      expect(r).toMatchObject({ source: 'ai', model: 'test-builder', reply: /Where is the plot/, promptVersion: BUILDER_PROMPT_VERSION });
      expect(r.brief).toBeUndefined();
      expect(r.updates).toBeUndefined();
      // The model saw the master prompt, the project context with the design, and a redacted message.
      const s0 = seen[0]!;
      expect(s0.system).toMatch(/BUILDER AI/);
      expect(s0.system).toMatch(/Numbers come from tools/);
      expect(s0.message).toMatch(/<project_context>/);
      expect(s0.message).toMatch(/"grossFloorM2"/);
      expect(s0.message).not.toMatch(/08012345678/);
      expect(s0.tools.map((t) => t.name)).toEqual(['calculate', 'generate_designs', 'revise_design', 'search_knowledge', 'review_design']);
      expect(s0.system).toMatch(/Your job: answer questions/);
      // The calculator ran for real, with the what-if override.
      expect(calc!.result.solar.panels).toBeGreaterThan(0);
      expect(calc!.steps.length).toBeGreaterThan(3);
    } finally { off(); }
  });

  it('falls back to the local assistant when the model fails', async () => {
    (h.services as { builder: unknown }).builder = { live: true, model: 'broken', chat: async () => { throw new Error('upstream down'); } };
    try {
      expect(await talk(62, { message: 'how many blocks can a bag of cement make?' })).toMatchObject({ source: 'local', reason: 'unavailable' });
    } finally { off(); }
  });
});

describe('the live brain (Gemini) behind the assistant', () => {
  const noBrain = { live: false, model: 'local', read: async () => null };
  afterAll(() => { (h.services as { brain: unknown }).brain = noBrain; });

  it('answers live, sends only redacted text, keeps the local reading as fallback, and records a teacher label', async () => {
    const seen: { message: string; local: { intent: string } }[] = [];
    (h.services as { brain: unknown }).brain = {
      live: true, model: 'gemini-test',
      read: async (input: { message: string; local: { intent: string } }) => {
        seen.push(input);
        return { intent: 'build_home', reply: 'A three-storey block with two flats a floor. How big is your land?', plot: null, brief: { type: 'apartments', storeys: 3, units: 2, style: 'modern' }, model: 'gemini-test' };
      },
    };
    const r = await say(41, 'abeg i wan build 6 flats for 3 floors with deep eaves and verandas, call me 08012345678');
    expect(r).toMatchObject({ source: 'ai', model: 'gemini-test', intent: 'build_home', reply: expect.stringMatching(/How big is your land/), brief: { type: 'apartments', storeys: 3, units: 2 } });
    expect(seen[0]!.message).not.toContain('08012345678');
    expect(seen[0]!.local.intent).toBeTruthy();
    const row = (await sys<{ teacher_intent: string; teacher_model: string; teacher_changes: Record<string, unknown> | null }>(`select teacher_intent, teacher_model, teacher_changes from assistant_messages where id = $1`, [r.messageId])).rows[0]!;
    expect(row).toMatchObject({ teacher_intent: 'build_home', teacher_model: 'gemini-test' });
    // Only what the brain read differently from the local rules is kept (here a style that disagrees with the local reading).
    expect(row.teacher_changes).toMatchObject({ style: 'modern' });
  });

  it('keeps a curated knowledge answer when both readings agree it is a question', async () => {
    (h.services as { brain: unknown }).brain = { live: true, model: 'gemini-test', read: async () => ({ intent: 'question', reply: 'About 35 blocks.', plot: null, brief: {}, model: 'gemini-test' }) };
    const r = await say(42, 'how many blocks can a bag of cement make?');
    expect(r).toMatchObject({ source: 'ai', intent: 'question', knowledgeId: 'blocks-per-bag' });
    expect(r.reply).toMatch(/50 kg bag/);
  });

  it('falls back to the local model when the brain fails or declines', async () => {
    (h.services as { brain: unknown }).brain = { live: true, model: 'gemini-test', read: async () => null };
    expect(await say(43, 'A 3 bedroom bungalow on 50 by 100 ft')).toMatchObject({ source: 'local', intent: 'build_home', brief: { bedrooms: 3 } });
    (h.services as { brain: unknown }).brain = { live: true, model: 'gemini-test', read: async () => { throw new Error('quota'); } };
    expect(await say(43, 'hello')).toMatchObject({ source: 'local', intent: 'greeting' });
  });

  it('retrains the local model on the brain\'s labels', async () => {
    await trainAssistant(h.services, { force: true });
    const m = (await sys<{ metrics: { taughtExamples?: number } }>(`select metrics from assistant_models order by id desc limit 1`)).rows[0]!;
    expect(m.metrics.taughtExamples).toBeGreaterThanOrEqual(1);
  });
});
