import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DESIGN_ENGINE_VERSION, choiceKey, designDigest, generateDesigns, learnLeanings, normaliseBrief, redact, respond, uuidv7, validPlot, type AiArchitectReview, type DesignBrief, type GalleryChoice, type LearnedLeanings } from '@bw/domain';
import { many, one } from '../db/database.js';
import { clientOf, route, type Services } from '../http/route.js';
import { badRequest, sha256, tooMany } from '../platform/platform.js';
import { brainInfo, getBrain, registerAssistantAdmin, sessionOf } from './assistant.js';
import { registerBuilderAi } from './builder-ai.js';
import { registerBuildSources } from './build-sources.js';
import { registerPlanLibrary } from './plan-library.js';
import { registerPriceBook } from './price-book.js';
import { cardsFor } from './listings.js';
import { PRIORITY_KEYS, PURPOSE_KEYS, TASTE_KEYS, aiBody, aiClient, askModel, overCeiling, placeField, plotField } from './ai-route.js';

/** The build flow's server side (the design engine itself runs in the browser): config, assistant, feedback, architect, plans. */

const BRIEF_KEYS = ['type', 'storeys', 'units', 'bedrooms', 'bathrooms', 'ensuite', 'allEnsuite', 'kitchen', 'kitchenWalls', 'study', 'guestWc', 'store', 'parking', 'style', 'roof', 'roofFinish', 'roofColour', 'roofPitch', 'bq'] as const;
const briefPatch = z.object({
  ...Object.fromEntries(BRIEF_KEYS.map((k) => [k, z.union([z.number(), z.string().max(20), z.boolean()]).optional()])),
  features: z.array(z.string().max(30)).max(30).optional(),
  counts: z.record(z.string().max(20), z.number().int().min(0).max(6)).optional(),
  site: z.object({ x: z.number(), y: z.number(), w: z.number(), d: z.number() }).optional(),
}).strict();

export function registerBuild(app: FastifyInstance, s: Services) {
  registerAssistantAdmin(app, s);
  registerArchitect(app, s);
  registerBuilderAi(app, s);
  registerBuildSources(app, s);
  registerPlanLibrary(app, s);

  // What people chose in the gallery, learned into small leanings (recomputed at most every ten minutes per instance).
  let learned: { at: number; value: LearnedLeanings } | null = null;
  const leanings = async (sql: Parameters<typeof many>[0]): Promise<LearnedLeanings> => {
    if (learned && Date.now() - learned.at < 10 * 60_000) return learned.value;
    const rows = await many<GalleryChoice>(sql, `select session, chosen, shown, taste from concept_choices where created_at > now() - interval '120 days' order by created_at desc limit 20000`);
    learned = { at: Date.now(), value: learnLeanings(rows) };
    return learned.value;
  };

  route(app, s, {
    method: 'GET', url: '/v1/build/config', auth: 'public', systemContext: true,
    handler: async ({ sql }) => {
      await getBrain(s, sql);
      const dream = s.dream.kind !== 'none';
      return {
        leanings: await leanings(sql), design: s.pack.design, planning: s.pack.planning, currency: s.pack.currency, assistant: brainInfo(),
        liveBrain: { connected: s.brain.live, model: s.brain.live ? s.brain.model : null }, architect: { connected: s.architect.live },
        builderAi: { connected: s.builder.live }, render: { connected: s.render.kind !== 'none' },
        designer: { connected: s.designer.live, model: s.designer.model, critique: !!s.designer.critique, ...(s.designer.engineGeometry ? { engineGeometry: true } : {}) },
        dream: { connected: dream, checked: dream && s.checker.live },
        // Plans are read from the library the weekly job keeps: fast, never a web search.
        references: { connected: s.config.providers.references?.kind === 'gemini', search: true },
      };
    },
  });

  // The assistant: the local model answers at once; a connected live brain's answer is shown instead and kept as a
  // teacher label. Registered with app.post: the brain must not hold a transaction open.
  const interpretBody = z.object({
    message: z.string().trim().min(1).max(2000),
    plot: plotField.nullable().optional(),
    brief: z.record(z.string(), z.unknown()).optional(),
  });
  app.post('/v1/build/interpret', async (req, reply) => {
    const client = clientOf(req, s);
    const wait = (await s.limiter.hit(`ip:${client.ip}`, s.config.rateLimit.perMinute)) || (await s.limiter.hit(`assistant:${client.ip}`, s.config.assistantPerMinute));
    if (wait) { reply.header('retry-after', String(wait)); throw tooMany('You are sending messages very quickly. Try again in a moment.', wait); }
    const body = aiBody(req, interpretBody, 'Check the message.');
    reply.header('cache-control', 'private, no-store');
    const state = { plot: body.plot && validPlot(body.plot) ? body.plot : null, brief: (body.brief ?? {}) as Partial<DesignBrief> }, id = uuidv7();
    const message = redact(body.message);
    // Stored redacted, against an anonymous session, so the assistant can learn from it (kept 180 days).
    const r = await s.db.tx({ kind: 'system' }, async (sql) => {
      const brain = await getBrain(s, sql), local = respond(brain, body.message, state);
      await sql.query(
        `insert into assistant_messages (id, session, text, intent, confidence, knowledge_id, unanswered) values ($1, $2, $3, $4, $5, $6, $7)`,
        [id, sessionOf(s, client), message, local.intent, local.confidence, local.knowledgeId, local.unanswered]);
      return local;
    });
    const local = { messageId: id, source: 'local' as const, intent: r.intent, confidence: r.confidence, plot: r.plot, brief: r.brief, reply: r.reply, knowledgeId: r.knowledgeId, preferences: r.preferences, revision: r.revision, route: r.route };
    if (!s.brain.live || await overCeiling(s, 'brain', s.config.assistantDailyLimit)) return local;
    const read = await askModel(s, req.log, 'brain', 'The live brain failed; the local assistant answers',
      () => s.brain.read({ message, state, local: { intent: r.intent, plot: r.plot, brief: r.brief, preferences: r.preferences, revision: r.revision, route: r.route } }));
    if (!read) return local;
    // The teacher label: the brain's intent, and the brief fields it read differently from the local rules.
    const changes = Object.fromEntries(Object.entries(read.brief).filter(([k, v]) => JSON.stringify((r.brief as Record<string, unknown>)[k]) !== JSON.stringify(v)));
    await s.db.tx({ kind: 'system' }, (sql) => sql.query(
      `update assistant_messages set teacher_intent = $2, teacher_changes = $3::jsonb, teacher_model = $4 where id = $1`,
      [id, read.intent, Object.keys(changes).length ? JSON.stringify(changes) : null, read.model]));
    const home = read.intent === 'build_home';
    // A curated answer (the knowledge base, or live marketplace prices) stays when both readings agree on it.
    const curated = r.knowledgeId && r.intent === read.intent;
    return {
      messageId: id, source: 'ai' as const, model: read.model, intent: read.intent, confidence: Math.max(r.intent === read.intent ? r.confidence : 0, 0.9),
      plot: home ? read.plot ?? r.plot : null,
      brief: home ? { ...r.brief, ...read.brief } : {},
      reply: curated ? r.reply : read.reply,
      knowledgeId: curated ? r.knowledgeId : null,
      // The brain fills in purpose, taste and priorities; places, budgets, revisions and the route stay BuildWise's own.
      preferences: { ...r.preferences, ...(read.purpose ? { purpose: read.purpose } : {}), ...(read.taste ? { taste: read.taste } : {}), priorities: [...new Set([...r.preferences.priorities, ...(read.priorities ?? [])])] },
      revision: r.revision, route: r.route,
    };
  });

  // The design idea a person chose from the concepts they were shown: a learning signal, nothing else.
  const choice = z.string().max(40).refine((k) => k === choiceKey(k), 'Not a design from the gallery.');
  route(app, s, {
    method: 'POST', url: '/v1/build/choice', auth: 'public', systemContext: true, successStatus: 200,
    body: z.object({
      chosen: choice,
      shown: z.array(choice).min(2).max(40),
      taste: z.enum(TASTE_KEYS).nullable().optional(),
      priorities: z.array(z.enum(PRIORITY_KEYS)).max(3).optional(),
      purpose: z.enum(PURPOSE_KEYS).nullable().optional(),
    }),
    handler: async ({ sql, body, client }) => {
      const session = sessionOf(s, client);
      if (!body.shown.includes(body.chosen)) throw badRequest('VALIDATION_FAILED', 'The chosen design must be one of those shown.');
      // A session counts at most a few choices a day, so no one person can steer what everyone is shown.
      const today = await one<{ n: number }>(sql, `select count(*)::int as n from concept_choices where session = $1 and created_at > now() - interval '1 day'`, [session]);
      if ((today?.n ?? 0) >= 5) return { recorded: false };
      await sql.query(`insert into concept_choices (session, chosen, shown, taste, priorities, purpose) values ($1, $2, $3, $4, $5, $6)`,
        [session, body.chosen, body.shown, body.taste ?? null, body.priorities ?? [], body.purpose ?? null]);
      return { recorded: true };
    },
  });

  route(app, s, {
    method: 'POST', url: '/v1/build/feedback', auth: 'public', systemContext: true, successStatus: 200,
    body: z.object({
      messageId: z.uuid(),
      outcome: z.enum(['proceeded', 'shopped', 'abandoned']).optional(),
      changes: briefPatch.optional(),
      helpful: z.boolean().optional(),
    }),
    handler: async ({ sql, body, client }) => {
      const session = sessionOf(s, client);
      // Only the session that sent the message can describe what happened next, and the outcome is set once.
      const confirmed = body.outcome === 'proceeded' ? 'build_home' : body.outcome === 'shopped' ? 'shopping' : null, r = await sql.query(
        `update assistant_messages
            set outcome = coalesce(outcome, $3),
                confirmed_intent = case when confirmed_intent is null and $4::text is not null and intent in ('build_home', 'shopping', 'question', 'other_project') then $4 else confirmed_intent end,
                label_source = case when label_source is null and $4::text is not null then 'outcome' else label_source end,
                changes = coalesce(changes, $5::jsonb),
                helpful = coalesce($6, helpful),
                feedback_at = now()
          where id = $1 and session = $2 and created_at > now() - interval '1 day'
          returning id`,
        [body.messageId, session, body.outcome ?? null, confirmed, body.changes && Object.keys(body.changes).length ? JSON.stringify(body.changes) : null, body.helpful ?? null]);
      return { recorded: r.rows.length > 0 };
    },
  });

  route(app, s, {
    method: 'GET', url: '/v1/build/plans', auth: 'public',
    query: z.object({
      widthM: z.coerce.number().min(6).max(500),
      depthM: z.coerce.number().min(6).max(500),
      bedrooms: z.coerce.number().int().min(1).max(12).optional(),
      storeys: z.coerce.number().int().min(1).max(3).optional(),
    }),
    handler: async ({ sql, query }) => {
      if (!s.pack.categories.some((c) => c.slug === PLANS)) return { items: [] };
      // Plans that fit within the plot, the closest to the brief first: bedrooms, then storeys, then newest.
      const rows = await many<Record<string, any>>(sql,
        `select l.*, o.name as seller_name, o.kind as seller_kind,
                exists (select 1 from verification_checks v where v.org_id = l.seller_org_id and v.state = 'passed' and (v.expires_at is null or v.expires_at > now())) as verified
           from listings l join organizations o on o.id = l.seller_org_id
          where l.status = 'live' and l.expires_at > now() and l.category_slug = $1
            and (l.attributes->>'min_plot_width_m')::numeric <= $2 and (l.attributes->>'min_plot_depth_m')::numeric <= $3
          order by abs((l.attributes->>'bedrooms')::numeric - $4), ((l.attributes->>'storeys') = $5) desc, l.published_at desc
          limit 6`,
        [PLANS, query.widthM, query.depthM, query.bedrooms ?? 3, String(query.storeys ?? 1)]);
      const cards = await cardsFor(sql, s, rows);
      return {
        items: cards.map((c, i) => {
          const a = rows[i]!.attributes as Record<string, unknown>;
          return { ...c, plan: { bedrooms: Number(a.bedrooms), storeys: Number(a.storeys), floorAreaM2: Number(a.floor_area_m2), minPlot: { widthM: Number(a.min_plot_width_m), depthM: Number(a.min_plot_depth_m) }, drawingsIncluded: String(a.drawings_included ?? '') } };
        }),
      };
    },
  });

  registerPriceBook(app, s);
}

const ARCHITECT_CACHE_DAYS = 30, PLANS = 'house-plans', architectBody = z.object({
  plot: plotField,
  brief: briefPatch,
  /** Town or state for the concept. */
  location: placeField.optional(),
});

/**
 * The AI architect. The server regenerates the designs, so the model only sees numbers we produced. Reviews are
 * cached; otherwise the answer is the engine's own ranking (`source: 'engine'`).
 */
function registerArchitect(app: FastifyInstance, s: Services) {
  app.post('/v1/build/architect', async (req, reply) => {
    const client = await aiClient(req, reply, s), input = aiBody(req, architectBody), { plot } = input;
    if (!validPlot(plot)) throw badRequest('INVALID_PLOT', 'Enter a plot between 6 m and 200 m on each side.');
    const brief = normaliseBrief(input.brief as Partial<DesignBrief>), result = generateDesigns(plot, brief, s.pack.design);
    const ids = result.designs.map((d) => d.id);
    const engine = (why: 'not_connected' | 'no_designs' | 'busy' | 'unavailable') => ({ source: 'engine' as const, reason: why, order: ids });
    reply.header('cache-control', 'private, no-store');
    if (!result.designs.length) return engine('no_designs');
    if (!s.architect.live) return engine('not_connected');

    const location = input.location || undefined;
    const cacheKey = sha256(JSON.stringify({ v: DESIGN_ENGINE_VERSION, model: s.architect.model, market: s.pack.id, plot: { w: Math.round(plot.widthM * 100), d: Math.round(plot.depthM * 100) }, brief, ids, location }));
    const hit = await s.db.tx({ kind: 'system' }, (sql) => one<{ review: AiArchitectReview }>(sql,
      `select review from architect_reviews where cache_key = $1 and created_at > now() - make_interval(days => $2)`, [cacheKey, ARCHITECT_CACHE_DAYS]));
    if (hit) return { source: 'ai' as const, model: s.architect.model, cached: true, ...hit.review };

    if (await s.limiter.hit(`architect:${client.ip}`, s.config.architectLimits.perMinute)) return engine('busy');
    const today = await s.db.tx({ kind: 'system' }, (sql) => one<{ n: number }>(sql, `select count(*)::int as n from architect_reviews where created_at > now() - interval '1 day'`));
    if ((today?.n ?? 0) >= s.config.architectLimits.perDay) return engine('busy');

    const ai = await askModel(s, req.log, 'architect', 'AI architect failed; using the engine review',
      () => s.architect.review({ market: s.pack.name, climate: s.pack.design.climate, plot, brief: { ...brief }, designs: result.designs.map(designDigest), location }));
    if (!ai) return engine('unavailable');
    // Keep only what refers to designs we generated.
    const known = new Set(ids), review: AiArchitectReview = {
      overview: ai.overview,
      order: [...new Set(ai.order.filter((id) => known.has(id)))],
      reviews: Object.fromEntries(Object.entries(ai.reviews).filter(([id]) => known.has(id))),
      ...(ai.concept && known.has(ai.concept.designId) ? { concept: ai.concept } : {}),
    };
    await s.db.tx({ kind: 'system' }, (sql) => sql.query(
      `insert into architect_reviews (cache_key, model, review) values ($1, $2, $3::jsonb)
       on conflict (cache_key) do update set review = excluded.review, model = excluded.model, created_at = now()`,
      [cacheKey, s.architect.model, JSON.stringify(review)]));
    return { source: 'ai' as const, model: s.architect.model, cached: false, ...review };
  });
}

