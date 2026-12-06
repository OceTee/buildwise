import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DESIGN_ENGINE_VERSION, FRAME_INSTRUCTIONS, fillFrame, frameAnswerProblems, frameSchema, framesFor, framesPrompt, planDistance, accessProblems, institutionalProblems, aiLayoutSchema, designFromLayout, designerBrief, distinctDesigns, flatProblems, generateDesigns, isHouse, layoutFromDesign, normaliseBrief, planningAnalysis, requiredRooms, underlitRooms, validPlot, walkThrough, type AiLayout, type Design, type DesignBrief, type RuledKind } from '@bw/domain';
import { CRITIQUE_INSTRUCTIONS, DESIGNER_PROMPT_VERSION, DESIGNER_SYSTEM_PROMPT } from '../ai/designer-prompt.js';
import { one } from '../db/database.js';
import { type Services } from '../http/route.js';
import { badRequest, sha256 } from '../platform/platform.js';
import { reviewPlanningSources } from './build-sources.js';
import { DIRECTION_PROMPT, DIRECTION_PROMPT_VERSION, DIRECTION_SCHEMA, prepareDirections, prepareIdeas, realiseDirections } from '../ai/concept-directions.js';
import { aiBody, aiClient, askModel, noModel, overLimits } from './ai-route.js';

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

/** The options in a model's answer (none when it is not the expected shape). */
const optionsOf = (answer: unknown): unknown[] => (Array.isArray((answer as { options?: unknown })?.options) ? (answer as { options: unknown[] }).options : []);
/** The failing attempt with the fewest problems. */
const closest = <T extends { problems: string[] }>(tried: T[]) => tried.filter((t) => t.problems.length).sort((a, b) => a.problems.length - b.problems.length)[0] ?? null;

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
    const planningSources = await reviewPlanningSources(s, undefined, { type: brief.type, taste: preferences?.taste });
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
    const ai = (layouts: AiLayout[], cached = false, how: string = composition) =>
      ({ source: 'ai' as const, composition: how, model: s.designer.model, cached, layouts, conceptSite, planningSources });
    if (hit) return ai(hit.layouts, true);
    const fresh = async (layouts: AiLayout[], how?: string) => { await saveLayouts(s, cacheKey, layouts); return ai(layouts, false, how); };

    if (await overLimits(s, `designer:${client.ip}`, 'designer', s.config.designerLimits)) return engine('busy');

    // A building of two or more storeys other than a home: the engine's halls and stairs, the model's rooms (frames.ts).
    // Light models lose the stair and leave rooms with no hall when they draw such buildings from scratch.
    if (!isHouse(brief.type) && brief.storeys >= 2) {
      const framed = await framedDesigns(s, req.log, { plot, brief, cacheKey, explore, started, shown: input.shown, preferences });
      if (framed.length) return fresh(framed, 'engine-frame');
    }
    // Exploring a larger building: one that passes shows the model how rooms tile and connect; its own must be another building.
    const drawn = explore && !isHouse(brief.type) ? generateDesigns(plot, brief, s.pack.design).designs : [];
    const example = drawn.find((d) => d.typology === 'wings') ?? drawn[0];
    const shown = example && layoutFromDesign(example);
    const lesson = shown ? `\n\nA layout for this brief that passes every check, to learn how blocks tile, how halls, lobbies and the stair meet and how each room gets its door (JSON):\n${JSON.stringify({ blocks: shown.blocks, rooms: shown.rooms.map(({ name, kind, block, storey, x, y, w, d }) => ({ name, kind, block, storey, x, y, w, d })) })}\nDo not return it. Draw a different building as carefully: turn or mirror the wings, change their lengths and widths, put the court elsewhere, gather the rooms another way.` : '';
    const prompt = promptFor(s, plot, brief, preferences, planningSources) + lesson + (explore && input.shown?.length ? `\n\nThe person has already seen designs called: ${input.shown.join('; ')}. Draw something they have not seen: another massing and another arrangement.` : '');
    if (guided) {
      const viable = prepareDirections(plot, brief, s.pack.design);
      const ideas = prepareIdeas(plot, brief, s.pack.design, seed, { taste: preferences?.taste ?? null, priorities: preferences?.priorities ?? [], purpose: preferences?.purpose ?? null });
      if (!viable.length && !ideas.length) return engine('unusable');
      const answer = await askModel(s, req.log, 'designer', 'AI planning failed; using the engine', () => s.designer.compose({ system: DIRECTION_PROMPT, prompt: JSON.stringify({
        ...JSON.parse(promptFor(s, plot, brief, preferences, planningSources)),
        availableIdeas: ideas.map(({ idea }) => ({ idea: idea.key, title: idea.title, story: idea.story, suits: idea.suits })),
        availableDirections: viable.map((entry) => entry.direction),
      }), schema: DIRECTION_SCHEMA, maxOutputTokens: 2_048 }));
      if (!answer) return engine('unavailable');
      const layouts = realiseDirections(answer, viable, ideas).map((entry) => entry.layout);
      return layouts.length ? fresh(layouts) : engine('unusable');
    }
    // The engine walks through every AI layout as the family would; what nobody could live with goes back to the model.
    const check = (answer: unknown) => (optionsOf(answer) as AiLayout[])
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
    let answer = await askModel(s, req.log, 'designer', 'AI designer failed; using the engine',
      () => s.designer.compose({ system: DESIGNER_SYSTEM_PROMPT, prompt, schema: aiLayoutSchema(2), quick: explore }), (a) => a != null);
    let options = check(answer);
    if (!options.length && !explore) return engine('unavailable');
    const good: typeof options = []; const keep = () => { for (const o of options) if (o.design && !o.problems.length && !drawn.some((d) => !distinctDesigns(d, o.design!)) && !good.some((g) => !distinctDesigns(g.design!, o.design!))) good.push(o); };
    keep();
    // Rounds of corrections: the model gets its best attempt back with the engine's list of problems. Exploring goes on
    // until there are enough designs, the rounds run out or the time does; an attempt that stops improving starts again.
    const more = (round: number) => (explore ? good.length < EXPLORE.want && round < EXPLORE.rounds && Date.now() - started < EXPLORE.ms : !good.length && round < MAX_REPAIRS);
    let best: (typeof options)[number] | null = null; let stuck = 0;
    for (let round = 0; more(round); round++) {
      const now = closest(options);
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
    return fresh(good.slice(0, 4).map((o) => o.layout));
  });
}

/** An answer with every strip's rooms in the reverse order. */
const turnStrips = (choice: unknown) => {
  const c = (choice ?? {}) as { strips?: { rooms?: unknown[] }[] };
  return { ...c, strips: (Array.isArray(c.strips) ? c.strips : []).map((st) => ({ ...st, rooms: Array.isArray(st.rooms) ? [...st.rooms].reverse() : st.rooms })) };
};

/** A frame filled differently enough from the engine's designs, and from each other, to be worth showing. */
const FRAME_NEW = 0.1;

/**
 * Rounds of frame filling: the model says what goes in each strip of the engine's frames, the code lays the rooms out
 * and checks them; options with problems go back once (or, exploring, until the rounds or the time run out).
 */
async function framedDesigns(s: Services, log: { warn: (o: object, m: string) => void }, a: {
  plot: { widthM: number; depthM: number }; brief: DesignBrief; cacheKey: string; explore: boolean; started: number; shown?: string[];
  preferences?: z.infer<typeof body>['preferences'];
}): Promise<AiLayout[]> {
  const frames = framesFor(a.plot, a.brief, s.pack.design);
  if (!frames.length) return [];
  const base = `${FRAME_INSTRUCTIONS}\n\n${JSON.stringify({ ...(a.preferences ? { preferences: a.preferences } : {}), site: designerBrief(a.plot, a.brief, s.pack.design), ...framesPrompt(frames, a.brief, s.pack.design) })}`
    + (a.shown?.length ? `\n\nThe person has already seen designs called: ${a.shown.join('; ')}. Arrange the rooms another way.` : '');
  type Tried = { choice: unknown; layout: AiLayout; design: Design | null; problems: string[] };
  const check = (answer: unknown): Tried[] => optionsOf(answer).flatMap((choice, i) => {
    const layout = fillFrame(frames, choice as object, s.pack.design);
    if (!layout) return [];
    const r = lived(designFromLayout(a.plot, a.brief, layout, `ai-${a.cacheKey.slice(0, 8)}-f${i + 1}`, s.pack.design));
    // A failing answer goes back with what it did wrong strip by strip first: light models fix that best.
    return [{ choice, layout: r.layout, design: r.design, problems: r.problems.length ? [...frameAnswerProblems(frames, choice as object, s.pack.design), ...r.problems] : [] }];
  });
  const good: Tried[] = [];
  // A passing arrangement that only renames the frame's rooms is no new design: it goes back with that as its problem.
  const fresh = (t: Tried) => !frames.some((f) => planDistance(t.design!, f.design) < FRAME_NEW) && !good.some((g) => planDistance(g.design!, t.design!) < FRAME_NEW);
  const keep = (tried: Tried[]) => {
    for (const t of tried) {
      if (!t.design || t.problems.length) continue;
      if (fresh(t)) { good.push(t); continue; }
      // Too close to the frame (tight blocks of flats leave little to move): the same rooms, each strip read the other way.
      const turned = check({ options: [turnStrips(t.choice)] })[0];
      if (turned?.design && !turned.problems.length && fresh(turned)) { good.push(turned); continue; }
      t.problems = ['The rooms stand almost exactly where they stood in the frame (or in a design already drawn): move them, as the instructions say.'];
    }
  };
  const want = a.explore ? EXPLORE.want : 1;
  const rounds = a.explore ? EXPLORE.rounds : 1 + MAX_REPAIRS;
  let best: Tried | null = null;
  for (let round = 0; good.length < want && round < rounds && (!a.explore || Date.now() - a.started < EXPLORE.ms); round++) {
    const prompt = best
      ? `${base}\n\nYour previous answer failed Kọ́léNest's checks:\n${problemList(best.problems)}\n\nPrevious answer (JSON):\n${JSON.stringify({ options: [best.choice] })}\n\nReturn corrected options that fix every problem while keeping the idea.`
      : `${base}${good.length ? `\n\nAlready drawn: ${good.map((g) => g.layout.name).join('; ')}. Arrange the rooms differently.` : ''}`;
    const answer = await askModel(s, log, 'designer', 'AI frame filling failed',
      () => s.designer.compose({ system: DESIGNER_SYSTEM_PROMPT, prompt, schema: frameSchema(2), quick: a.explore }), (x) => x != null);
    const tried = check(answer);
    keep(tried);
    const failing = closest(tried);
    // Correct the closest attempt; when it stops getting closer, ask afresh.
    best = failing && (!best || failing.problems.length < best.problems.length) ? failing : null;
  }
  // No two options under one name.
  const names = new Set<string>();
  return good.slice(0, 4).map((g) => {
    let name = g.layout.name;
    for (let n = 2; names.has(name); n++) name = `${g.layout.name} ${n}`;
    names.add(name);
    return { ...g.layout, name };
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
    if (!s.designer.live || !s.designer.critique || (s.designer.engineGeometry && isHouse(brief.type))) return noModel('not_connected');
    if (await overLimits(s, `critique:${client.ip}`, 'critique', s.config.designerLimits)) return noModel('busy');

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
    const a = await askModel(s, req.log, 'critique', 'AI designer critique failed', () => s.designer.critique!(
      { system: DESIGNER_SYSTEM_PROMPT, prompt, schema: critiqueSchema(), image: { mediaType: mediaType as 'image/png' | 'image/jpeg', data: data! } }),
    ) as { options?: AiLayout[]; review?: { notes?: string[]; improved?: boolean } } | null;
    if (!a) return noModel('unavailable');
    const notes = (a.review?.notes ?? []).map((n) => String(n).slice(0, 240)).slice(0, 5);
    const option = a.options?.[0];
    if (!a.review?.improved || !option) return { source: 'ai' as const, improved: false, notes };
    const checked = lived(designFromLayout(plot, brief, option, 'ai-critique', s.pack.design));
    if (!checked.design || checked.problems.length) return { source: 'ai' as const, improved: false, notes, problems: checked.problems.slice(0, 6) };
    return { source: 'ai' as const, improved: true, notes, layout: checked.layout };
  });
}
