import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DESIGN_ENGINE_VERSION, accessProblems, institutionalProblems, aiLayoutSchema, designFromLayout, designerBrief, distinctDesigns, flatProblems, generateDesigns, isHouse, layoutFromDesign, normaliseBrief, planningAnalysis, requiredRooms, underlitRooms, validPlot, walkThrough, type AiLayout, type Design, type DesignBrief, type RuledKind } from '@bw/domain';
import { CRITIQUE_INSTRUCTIONS, DESIGNER_PROMPT_VERSION, DESIGNER_SYSTEM_PROMPT } from '../ai/designer-prompt.js';
import { one } from '../db/database.js';
import { type Services } from '../http/route.js';
import { badRequest, sha256 } from '../platform/platform.js';
import { reviewPlanningSources } from './build-sources.js';
import { DIRECTION_PROMPT, DIRECTION_PROMPT_VERSION, DIRECTION_SCHEMA, prepareDirections, prepareIdeas, realiseDirections } from '../ai/concept-directions.js';
import { recordAiOutcome } from './ops.js';
import { aiBody, aiClient, overCeiling } from './ai-route.js';

/**
 * The AI designer (POST /v1/build/design). The model composes the massing and room layout; BuildWise turns each
 * option into a full design with its own pipeline and checks it (setbacks, coverage, tiling, room sizes, stairs,
 * lifts, light). Options that fail go back to the model once with the list of problems. Only layouts that pass are
 * returned (and cached); otherwise the answer is `source: 'engine'` and the browser uses BuildWise's own designs.
 *
 * Registered without route(): the model can take minutes, and that must not hold a database transaction open.
 */
const plotSchema = z.object({ widthM: z.number(), depthM: z.number() });
const body = z.object({
  plot: plotSchema.optional(),
  brief: z.record(z.string(), z.unknown()),
  location: z.string().trim().max(80).regex(/^[\p{L}\p{M} ,.'-]*$/u).optional(),
  preferences: z.object({
    purpose: z.enum(['family', 'tenants', 'both', 'own', 'community', 'exploring']).nullable().optional(),
    taste: z.enum(['simple', 'modern', 'tropical', 'grand']).nullable().optional(),
    priorities: z.array(z.enum(['garden', 'privacy', 'host'])).max(3).optional(),
    plotUnknown: z.boolean().optional(),
    budgetMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
    finish: z.enum(['basic', 'standard', 'premium']).optional(),
  }).optional(),
  /** The set of concepts asked for: a new seed draws new houses from the same ideas. */
  seed: z.number().int().min(0).max(999_999_999).optional(),
  /** More designs for any building, drawn by the model itself, beyond what the engine offers. */
  explore: z.boolean().optional(),
  /** Names of the designs already shown, so the next ones are something else. */
  shown: z.array(z.string().max(80).regex(/^[\p{L}\p{M}\p{N} ,.:;&'’()²-]*$/u)).max(20).optional(),
});
const CACHE_DAYS = 30;
const MAX_REPAIRS = 1;
/** Exploring: quick rounds, each correcting the last, inside one request that a serverless function can hold. */
const EXPLORE = { rounds: 8, want: 2, ms: 150_000 };

function promptFor(s: Services, plot: { widthM: number; depthM: number }, brief: DesignBrief,
  preferences?: z.infer<typeof body>['preferences'],
  planningSources?: Awaited<ReturnType<typeof reviewPlanningSources>>) {
  const req = requiredRooms(brief, s.pack.design);
  const tall = brief.storeys >= 4;
  const floors = tall ? req.floors.slice(0, 2) : req.floors;
  const kinds = [...new Set(req.floors.flatMap((f) => f.rooms.map((r) => r.kind)))].filter((k) => k !== 'stair' && k !== 'lift' && k !== 'corridor') as RuledKind[];
  const minimums = Object.fromEntries(kinds.map((k) => [k, { minAreaM2: s.pack.design.rooms[k].minM2, minWidthM: s.pack.design.rooms[k].minDimM }]));
  return JSON.stringify({
    ...(preferences ? { preferences } : {}),
    ...(planningSources ? { planningSources } : {}),
    site: designerBrief(plot, brief, s.pack.design),
    programme: { note: tall ? `Ground floor and one typical upper floor; floors 2 to ${brief.storeys - 1} repeat floor 1.` : 'Rooms per floor (areas are targets; arrange them freely, merge or split where it helps).', corridorWidthM: req.corridorM || undefined, floors },
    minimumRoomSizes: minimums,
    stair: { minWidthM: s.pack.design.stair.minWidthM, minLengthM: s.pack.design.stair.minRunM },
    minCorridorWidthM: s.pack.design.minCorridorM,
  });
}

/** Problems first, as a short numbered list the model can act on. */
const problemList = (ps: string[]) => ps.slice(0, 14).map((p, i) => `${i + 1}. ${p}`).join('\n');

/** A layout's problems with what the walk-through found that would stop someone living there. */
function lived<T extends { design: Design | null; problems: string[] }>(r: T): T {
  if (!r.design) return r;
  const stops = walkThrough(r.design).findings.filter((f) => f.level === 'stop').slice(0, 8).map((f) => `Walk-through: ${f.room}: ${f.text}`);
  const shut = isHouse(r.design.brief.type) ? [] : [...accessProblems(r.design).slice(0, 8), ...flatProblems(r.design).slice(0, 4), ...institutionalProblems(r.design).slice(0, 4)];
  return stops.length || shut.length ? { ...r, problems: [...r.problems, ...stops, ...shut] } : r;
}

export function registerAiDesign(app: FastifyInstance, s: Services) {
  app.post('/v1/build/design', async (req, reply) => {
    const client = await aiClient(req, reply, s);
    const input = aiBody(req, body);
    const plot = input.plot ?? { widthM: 20, depthM: 34 };
    if (!validPlot(plot)) throw badRequest('INVALID_PLOT', 'Enter a plot between 6 m and 200 m on each side.');
    const brief = normaliseBrief(input.brief as Partial<DesignBrief>);
    const preferences = input.plot ? input.preferences : { ...input.preferences, plotUnknown: true };
    const conceptSite = { plot, preliminary: preferences?.plotUnknown === true };
    reply.header('cache-control', 'private, no-store');
    const planningSources = await s.limiter.hit(`build-sources:${client.ip}`, 20)
        ? { geometry: 'unverified' as const, scope: 'global' as const, sourceStatus: 'unavailable' as const }
        : await reviewPlanningSources(undefined, { type: brief.type, taste: preferences?.taste });
    const engine = (reason: 'not_connected' | 'busy' | 'unavailable' | 'unusable', problems?: string[]) => ({ source: 'engine' as const, reason, conceptSite, planningSources, ...(problems ? { problems: problems.slice(0, 8) } : {}) });
    if (!s.designer.live) return engine('not_connected');

    const explore = input.explore === true; const started = Date.now();
    // A light model draws other buildings well but not homes: there it chooses among the engine's ideas and tells their story.
    const guided = s.designer.engineGeometry && isHouse(brief.type);
    const composition = guided ? 'engine-guided' : 'model-geometry';
    const seed = input.seed ?? 0;
    const cacheKey = sha256(JSON.stringify({ p: guided ? DIRECTION_PROMPT_VERSION : DESIGNER_PROMPT_VERSION, v: DESIGN_ENGINE_VERSION, model: s.designer.model, market: s.pack.id, plot: { w: Math.round(plot.widthM * 100), d: Math.round(plot.depthM * 100) }, brief, preferences, planningSources, ...(guided || explore ? { seed } : {}), ...(explore ? { explore, shown: input.shown } : {}) }));
    const hit = await s.db.tx({ kind: 'system' }, (sql) => one<{ layouts: AiLayout[] }>(sql,
      `select layouts from ai_designs where cache_key = $1 and created_at > now() - make_interval(days => $2)`, [cacheKey, CACHE_DAYS]));
    if (hit) return { source: 'ai' as const, composition, model: s.designer.model, cached: true, layouts: hit.layouts, conceptSite, planningSources };

    if (await s.limiter.hit(`designer:${client.ip}`, s.config.designerLimits.perMinute)) return engine('busy');
    if (await overCeiling(s, 'designer', s.config.designerLimits.perDay)) return engine('busy');

    // Exploring a larger building: one that passes shows the model how rooms tile and connect; its own must be another building.
    const drawn = explore && !isHouse(brief.type) ? generateDesigns(plot, brief, s.pack.design).designs : [];
    const example = drawn.find((d) => d.typology === 'wings') ?? drawn[0];
    const lesson = example ? `\n\nA layout for this brief that passes every check, to learn how blocks tile, how halls, lobbies and the stair meet and how each room gets its door (JSON):\n${JSON.stringify({ blocks: layoutFromDesign(example).blocks, rooms: layoutFromDesign(example).rooms.map(({ name, kind, block, storey, x, y, w, d }) => ({ name, kind, block, storey, x, y, w, d })) })}\nDo not return it. Draw a different building as carefully: turn or mirror the wings, change their lengths and widths, put the court elsewhere, gather the rooms another way.` : '';
    const prompt = promptFor(s, plot, brief, preferences, planningSources) + lesson + (explore && input.shown?.length ? `\n\nThe person has already seen designs called: ${input.shown.join('; ')}. Draw something they have not seen: another massing and another arrangement.` : '');
    if (guided) {
      const viable = prepareDirections(plot, brief, s.pack.design);
      const ideas = prepareIdeas(plot, brief, s.pack.design, seed, { taste: preferences?.taste ?? null, priorities: preferences?.priorities ?? [], purpose: preferences?.purpose ?? null });
      if (!viable.length && !ideas.length) return engine('unusable');
      let answer: unknown;
      try {
        answer = await s.designer.compose({ system: DIRECTION_PROMPT, prompt: JSON.stringify({
          ...JSON.parse(promptFor(s, plot, brief, preferences, planningSources)),
          availableIdeas: ideas.map(({ idea }) => ({ idea: idea.key, title: idea.title, story: idea.story, suits: idea.suits })),
          availableDirections: viable.map((entry) => entry.direction),
        }), schema: DIRECTION_SCHEMA, maxOutputTokens: 2_048 });
      } catch (err) {
        req.log.warn({ err: String(err) }, 'AI planning failed; using the engine');
      }
      await recordAiOutcome(s, 'designer', !!answer, answer ? undefined : 'no answer');
      if (!answer) return engine('unavailable');
      const layouts = realiseDirections(answer, viable, ideas).map((entry) => entry.layout);
      if (!layouts.length) return engine('unusable');
      await saveLayouts(s, cacheKey, layouts);
      return { source: 'ai' as const, composition, model: s.designer.model, cached: false, layouts, conceptSite, planningSources };
    }
    // The engine walks through every AI layout as the family would; what nobody could live with goes back to the model.
    const check = (opts: unknown) => (Array.isArray((opts as { options?: unknown })?.options) ? (opts as { options: AiLayout[] }).options : [])
      .filter((o) => o && Array.isArray(o.blocks) && Array.isArray(o.rooms))
      .map((o, i) => {
        const id = `ai-${cacheKey.slice(0, 8)}-${i + 1}`;
        const original = lived(designFromLayout(plot, brief, o, id, s.pack.design));
        if (!original.design?.checks.some((c) => c.code === 'daylight' && c.status === 'fail')) return original;
        const dark = new Set(underlitRooms(original.design, s.pack.design).map((room) => room.id));
        const rooms = original.layout.rooms.map((room, j) => dark.has(`r${j + 1}`)
          ? { ...room, glazing: 'full-height' as const } : room);
        const repaired = lived(designFromLayout(plot, brief, { ...original.layout, rooms }, id, s.pack.design));
        return repaired.problems.length < original.problems.length ? repaired : original;
      });
    let answer: unknown = null;
    try {
      answer = await s.designer.compose({ system: DESIGNER_SYSTEM_PROMPT, prompt, schema: aiLayoutSchema(2), quick: explore });
    } catch (err) {
      req.log.warn({ err: String(err) }, 'AI designer failed; using the engine');
    }
    await recordAiOutcome(s, 'designer', answer != null, answer != null ? undefined : 'no answer');
    let options = check(answer);
    if (!options.length && !explore) return engine('unavailable');
    const good: typeof options = []; const keep = () => { for (const o of options) if (o.design && !o.problems.length && !drawn.some((d) => !distinctDesigns(d, o.design!)) && !good.some((g) => !distinctDesigns(g.design!, o.design!))) good.push(o); };
    keep();
    // Rounds of corrections: the model gets its best attempt back with the engine's list of problems. Exploring goes on
    // until there are enough designs, the rounds run out or the time does; an attempt that stops improving starts again.
    const more = (round: number) => (explore ? good.length < EXPLORE.want && round < EXPLORE.rounds && Date.now() - started < EXPLORE.ms : !good.length && round < MAX_REPAIRS);
    let best: (typeof options)[number] | null = null; let stuck = 0;
    for (let round = 0; more(round); round++) {
      const now = [...options].filter((o) => o.problems.length).sort((a, b) => a.problems.length - b.problems.length)[0] ?? null;
      stuck = now && best && now.problems.length >= best.problems.length ? stuck + 1 : 0;
      if (now && (!best || now.problems.length < best.problems.length)) best = now;
      const again = !best || stuck > 2 || (good.length > 0 && round % 2 === 1);
      if (again) { best = null; stuck = 0; }
      try {
        answer = await s.designer.compose({
          system: DESIGNER_SYSTEM_PROMPT, schema: aiLayoutSchema(2), quick: explore,
          prompt: again || !best ? `${prompt}${good.length ? `\n\nAlready drawn: ${good.map((g) => g.layout.name).join('; ')}. Draw something different.` : ''}`
            : `${prompt}\n\nYour previous layout failed Kọ́léNest's checks:\n${problemList(best.problems)}\n\nPrevious layout (JSON):\n${JSON.stringify(best.layout)}\n\nReturn corrected options that fix every problem while keeping the design idea.`,
        });
      } catch (err) {
        req.log.warn({ err: String(err) }, 'AI designer repair failed');
        if (!explore) break;
        continue;
      }
      options = check(answer);
      keep();
    }
    if (!good.length && !options.length && !best) return engine('unavailable');
    if (!good.length) return engine('unusable', (best ?? [...options].sort((a, b) => a.problems.length - b.problems.length)[0])?.problems ?? []);
    const layouts = good.slice(0, 4).map((o) => o.layout);
    await saveLayouts(s, cacheKey, layouts);
    return { source: 'ai' as const, composition, model: s.designer.model, cached: false, layouts, conceptSite, planningSources };
  });
}

async function saveLayouts(s: Services, cacheKey: string, layouts: AiLayout[]) {
  await s.db.tx({ kind: 'system' }, (sql) => sql.query(
      `insert into ai_designs (cache_key, model, layouts) values ($1, $2, $3::jsonb)
       on conflict (cache_key) do update set layouts = excluded.layouts, model = excluded.model, created_at = now()`,
      [cacheKey, s.designer.model, JSON.stringify(layouts)]));
}

const critiqueBody = body.extend({
  plot: plotSchema,
  layout: z.object({ name: z.string().max(80), idea: z.string().max(400), blocks: z.array(z.any()).max(8), rooms: z.array(z.any()).max(600) }).passthrough(),
  image: z.string().max(6 * 1024 * 1024).regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/),
});

/** The layout schema with a review: what the designer changed after looking at its own design. */
function critiqueSchema() {
  const base = aiLayoutSchema(1) as { type: string; properties: Record<string, unknown>; required: string[] };
  return {
    ...base,
    properties: { ...base.properties, review: { type: 'object', properties: { notes: { type: 'array', items: { type: 'string' }, maxItems: 5 }, improved: { type: 'boolean' } }, required: ['notes', 'improved'] } },
    required: [...base.required, 'review'],
  };
}

/**
 * The designer looks at a 3D snapshot of its own design and refines it (POST /v1/build/critique). Only designers
 * that can see images do this (Claude). The revised layout is checked like any other; if it fails, the original stands.
 */
export function registerCritique(app: FastifyInstance, s: Services) {
  app.post('/v1/build/critique', { bodyLimit: 7 * 1024 * 1024 }, async (req, reply) => {
    const client = await aiClient(req, reply, s);
    const input = aiBody(req, critiqueBody);
    const { plot, image } = input;
    if (!validPlot(plot)) throw badRequest('INVALID_PLOT', 'Enter a plot between 6 m and 200 m on each side.');
    const brief = normaliseBrief(input.brief as Partial<DesignBrief>);
    reply.header('cache-control', 'private, no-store');
    const none = (reason: 'not_connected' | 'busy' | 'unavailable') => ({ source: 'none' as const, reason });
    if (!s.designer.live || !s.designer.critique || (s.designer.engineGeometry && isHouse(brief.type))) return none('not_connected');
    if (await s.limiter.hit(`critique:${client.ip}`, s.config.designerLimits.perMinute)) return none('busy');
    if (await overCeiling(s, 'critique', s.config.designerLimits.perDay)) return none('busy');

    const [, mediaType, data] = image.match(/^data:(image\/(?:png|jpeg));base64,(.+)$/)!;
    const before = designFromLayout(plot, brief, input.layout as unknown as AiLayout, 'ai-before', s.pack.design);
    const reading = before.design ? planningAnalysis(before.design.rooms) : null;
    const analysis = reading ? [
      `Planning score ${reading.score}.`,
      ...reading.good.slice(0, 6).map((r) => `Works: ${r.a} beside ${r.b} (${r.why}).`),
      ...reading.bad.slice(0, 6).map((r) => `Conflict: ${r.a} beside ${r.b} (${r.why}).`),
      ...before.problems.slice(0, 6).map((p) => `Problem: ${p}`),
    ].join('\n') : 'Kọ́léNest could not read this layout.';
    const prompt = `${promptFor(s, plot, brief, input.preferences)}\n\n${CRITIQUE_INSTRUCTIONS}\n\nThe layout you composed (JSON):\n${JSON.stringify(input.layout)}\n\nKọ́léNest's reading of the plan:\n${analysis}`;
    let answer: unknown = null;
    try {
      answer = await s.designer.critique({ system: DESIGNER_SYSTEM_PROMPT, prompt, schema: critiqueSchema(), image: { mediaType: mediaType as 'image/png' | 'image/jpeg', data: data! } });
    } catch (err) {
      req.log.warn({ err: String(err) }, 'AI designer critique failed');
    }
    const a = answer as { options?: AiLayout[]; review?: { notes?: string[]; improved?: boolean } } | null;
    await recordAiOutcome(s, 'critique', !!a, a ? undefined : 'no answer');
    if (!a) return none('unavailable');
    const notes = (a.review?.notes ?? []).map((n) => String(n).slice(0, 240)).slice(0, 5);
    const option = a.options?.[0];
    if (!a.review?.improved || !option) return { source: 'ai' as const, improved: false, notes };
    const checked = lived(designFromLayout(plot, brief, option, 'ai-critique', s.pack.design));
    if (!checked.design || checked.problems.length) return { source: 'ai' as const, improved: false, notes, problems: checked.problems.slice(0, 6) };
    return { source: 'ai' as const, improved: true, notes, layout: checked.layout };
  });
}
