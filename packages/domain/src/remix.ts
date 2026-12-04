/**
 * The options gallery: many original houses remixed from plan patterns, twelve at a time.
 *
 * Patterns (BuildWise's library, references read from the web and the marketplace, and anything the person uploaded)
 * are crossed into recipes (`remixRecipes`); the solver draws each recipe on the person's own plot (`freeDesign` with a
 * `mix.` idea) and only designs that pass every check and are well planned are kept. From those, a page of options is
 * picked greedily: strongest recipe first, each new one genuinely different from every option already on the page and
 * from everything shown before (`distinctDesigns`, the same test as the three-concept set). "Show me more" asks for the
 * next page with what was shown as `avoidIds`; "More like this" leans the recipes towards one option's parents.
 * Buildings other than one- and two-storey houses keep the engine's own designs.
 */
import { conceptMetrics, conceptTitle, distinctDesigns, massingDistance, planDistance, type ConceptMetrics } from './concepts';
import { DEFAULT_DESIGN_CONFIG, buildingLines, candidateDesigns, generateDesigns, normaliseBrief, type Design, type DesignBrief, type DesignConfig, type Plot, type Rect } from './design';
import { BUILDING_TYPES, isHouse } from './building';
import { HOME_ROOMS, askFor, askedRooms, gardenRooms, outdoorSteps, type HomeRoomKey } from './home-rooms';
import { LIBRARY_PATTERNS, SPECIAL_ARRANGEMENTS, allRecipeKeys, recipeFromKey, remixRecipes, type PatternPrefs, type PatternSourceKind, type PlanPattern } from './patterns';
import { livable } from './design-walk';
import { bedroomLine } from './links';
import { ENGINE_CHOICE, leanWeight, type Leaning } from './choices';
import { ideaOf } from './ideas';
import { layoutGuide, readPolicy } from './layout-policy';
import { r2 } from './num';
import { attemptSeed, findDesign, freeDesign, freeDesigns, seededRandom, wellPlanned } from './solver';

export interface RemixOption {
  design: Design;
  title: string;
  story: string;
  moves: string[];
  /** The patterns this option was remixed from, with where each came from. */
  inspiredBy: { name: string; kind: PatternSourceKind; url?: string; title?: string }[];
  /** What it does best among the options on the page, in a few words. */
  tag: string;
  points: string[];
  metrics: ConceptMetrics;
}
export interface RemixPage {
  options: RemixOption[];
  /** True when asking again would bring more different options. */
  more: boolean;
  /** How many checked designs were drawn to choose this page from. */
  considered: number;
}
export interface RemixOptions {
  /** Patterns beyond BuildWise's own library: web references, marketplace plans, the person's uploads. */
  patterns?: PlanPattern[];
  /** A different seed is a different run: different recipes lead and different houses are drawn. */
  seed: number;
  count?: number;
  /** Designs already shown (by id): nothing too close to any of them is offered again. */
  avoidIds?: string[];
  /** Lean towards this option's patterns ("More like this"). */
  likeId?: string;
  cfg?: DesignConfig;
  /** How many designs to draw at most (a budget for slow phones). */
  budget?: number;
  /** What people like this person have tended to choose (`leaningFor`): recipes with those parts lead a little. */
  lean?: Leaning;
  /** False draws without the trained layout guide (tests compare the two). */
  guide?: boolean;
}

const r0 = (n: number) => Math.round(n);

/**
 * The layout family a design belongs to: its arrangement for a remix or a solver idea (a court house, wings off a hall,
 * pavilions...), else the engine's own form (a street front, a deep plan, wings round a court). Variants of one family
 * differ in sizes and room order, not in the idea: a page shows one of each, and "More like this" shows the variants.
 */
export function layoutFamily(d: Design): string {
  const idea = ideaOf(d.id) ?? ''; const recipe = recipeFromKey(idea);
  if (recipe) return recipe.arrangement;
  if (idea) return idea.replace(/-\d+$/, '');
  const key = d.id.replace(new RegExp(`^${d.brief.type}-`), '').replace(/-\d+s-.*$/, '');
  return `${d.typology}:${key.replace(/-\d+$/, '').replace(/-r$/, '')}`;
}

/** How the trained layout guide is used (tuned in bench/policy-eval.ts). */
const GUIDE = { minPass: 0.01, hits: 4, minAttempts: 10, maxAttempts: 60, qualityPull: 3 };

function pointsFor(d: Design, m: ConceptMetrics): string[] {
  return [
    `${r0(m.grossFloorM2)} m² over ${d.storeys} ${d.storeys === 1 ? 'storey' : 'storeys'}`,
    bedroomLine(d),
    `${m.openPct}% of the plot stays open`,
  ].filter(Boolean);
}

/** The one thing each option does best on the page, when it leads the others on it. */
const TAGS: { tag: string; value: (m: ConceptMetrics) => number }[] = [
  { tag: 'Most garden', value: (m) => m.gardenM2 },
  { tag: 'Most private', value: (m) => m.privacy },
  { tag: 'Most outdoor living', value: (m) => m.outdoorRoomM2 },
  { tag: 'Biggest living space', value: (m) => m.livingM2 },
  { tag: 'Least to build', value: (m) => -m.grossFloorM2 },
  { tag: 'Strongest arrival', value: (m) => m.arrival },
  { tag: 'Least hallway', value: (m) => -m.circulationPct },
];
/** What an option's layout family is, in a few words: its real difference when it leads the page on no measure. */
const FAMILY_TAGS: Record<string, string> = {
  behind: 'Bedrooms behind the living rooms', offset: 'L-shaped, round a garden corner', pavilion: 'Two pavilions and a court', 'side-wing': 'Long, low frontage',
  'split-wings': "Master's wing apart", court: 'Round a courtyard', spine: 'Pavilions off a garden gallery', 'u-court': 'Wings round a back garden',
  forecourt: 'Entrance court in front', round: 'Round house', triangle: 'Narrows to the back', split: 'Split level',
};
export function familyTag(d: Design): string {
  const f = layoutFamily(d); if (FAMILY_TAGS[f]) return FAMILY_TAGS[f]!;
  const [typology, key = ''] = f.split(':');
  return typology === 'wings' ? (key.startsWith('u') ? 'Wings round a garden court' : 'Two wings and a garden') : key === 'deep' ? 'Deep plan, end to the street'
    : key === 'narrow' ? 'One row of rooms, side hall' : key === 'front' ? 'Long street front' : key.includes('pavilion') ? 'Living pavilion in front'
      : key.includes('compact') ? 'Compact, one block' : key.includes('generous') || key.includes('wing') ? 'Bedroom wing into the garden' : 'Rooms round a central hall';
}
function tagsFor(ms: ConceptMetrics[], ds: Design[]): string[] {
  const used = new Set<string>();
  return ms.map((m, i) => {
    for (const t of TAGS) {
      if (used.has(t.tag)) continue;
      const vs = ms.map(t.value);
      if (ms.length > 1 && t.value(m) === Math.max(...vs) && Math.max(...vs) - Math.min(...vs) > 1e-6) { used.add(t.tag); return t.tag; }
    }
    return familyTag(ds[i]!);
  });
}

/** A page of up to `count` different checked houses remixed from patterns for this plot, brief and person. */
export function remixGallery(plot: Plot, briefIn: Partial<DesignBrief>, prefs: PatternPrefs, opts: RemixOptions): RemixPage {
  const cfg = opts.cfg ?? DEFAULT_DESIGN_CONFIG;
  const count = opts.count ?? 6;
  const brief = normaliseBrief(briefIn);
  // Other buildings, and houses above two storeys, are designed by the engine.
  if (!isHouse(brief.type) || brief.storeys > 2) {
    const designs = generateDesigns(plot, briefIn, cfg).designs.filter((d) => d.checks.every((c) => c.status !== 'fail'));
    const ms = designs.map(conceptMetrics); const tags = tagsFor(ms, designs);
    return { options: designs.slice(0, count).map((d, i) => ({ design: d, title: conceptTitle(d), story: d.blurb, moves: [], inspiredBy: [], tag: tags[i]!, points: pointsFor(d, ms[i]!), metrics: ms[i]! })), more: false, considered: designs.length };
  }
  const storeys = brief.storeys === 2 ? 2 : 1;
  const rng = seededRandom(opts.seed);
  const patterns = [...LIBRARY_PATTERNS, ...(opts.patterns ?? [])];
  let recipes = remixRecipes(patterns, prefs, storeys, rng).map((r) => ({ ...r, weight: r.weight * leanWeight(r.key, opts.lean) })).sort((a, b) => b.weight - a.weight);
  // "More like this": recipes sharing the liked option's arrangement, or one of its parents, lead.
  const liked = opts.likeId ? ideaOf(opts.likeId) ?? undefined : undefined;
  const likedRecipe = liked ? recipeFromKey(liked) : null;
  if (likedRecipe) {
    recipes = recipes.map((r) => ({ ...r, weight: r.weight * (r.recipe.arrangement === likedRecipe.arrangement ? 2.5 : 1) * (r.recipe.upper === likedRecipe.upper ? 1.3 : 1) * (r.key === liked ? 0.5 : 1) }))
      .sort((a, b) => b.weight - a.weight);
  }

  // What was shown before: rebuilt once, so nothing too close is offered again.
  const engine = candidateDesigns(plot, briefIn, cfg);
  const avoid = (opts.avoidIds ?? []).map((id) => (id.startsWith('free-') ? findDesign(plot, briefIn, id, cfg) : engine.find((d) => d.id === id) ?? null)).filter((d): d is Design => !!d);

  // Draw each recipe on the plot: several seeds each, keeping up to three houses that pass every check and are well
  // planned (one recipe drawn with different seeds puts its rooms, hall and kitchen in different places), each one a
  // different footprint from the last.
  // The trained layout guide reads each recipe on this plot first: ones that can hardly ever work here are left out,
  // hard ones get more attempts than easy ones, and those likely to plan well lead.
  const budget = opts.budget ?? 700;
  const net = opts.guide === false ? null : layoutGuide();
  let plans = recipes.map((r, i) => ({ r, i, weight: r.weight, attempts: 12 }));
  if (net) {
    const read = plans.map((p) => ({ ...p, g: readPolicy(net, plot, brief, p.r.key, cfg) }));
    const qs = read.map((p) => p.g?.quality ?? 0.85); const mid = qs.reduce((a, b) => a + b, 0) / Math.max(1, qs.length);
    const workable = read.filter((p) => !p.g || p.g.pass >= GUIDE.minPass);
    plans = (workable.length >= 4 ? workable : read)
      .map((p) => (p.g ? { r: p.r, i: p.i, weight: p.weight * (1 + (likedRecipe ? 0 : GUIDE.qualityPull) * (p.g.quality - mid)), attempts: p.r.recipe.arrangement === likedRecipe?.arrangement ? GUIDE.maxAttempts : Math.round(Math.min(GUIDE.maxAttempts, Math.max(GUIDE.minAttempts, GUIDE.hits / Math.max(p.g.pass, 0.01)))) } : p))
      .sort((a, b) => b.weight - a.weight);
  }
  // Houses that are not a block with wings (courts, rings, rows of pavilions) are always among those drawn: the likeliest
  // recipe of each kind comes forward.
  if (!likedRecipe) {
    const lead: typeof plans = [];
    for (const a of SPECIAL_ARRANGEMENTS) { const p = plans.find((x) => x.r.recipe.arrangement === a); if (p) lead.push({ ...p, attempts: Math.max(p.attempts, 24) }); }
    if (!lead.length || lead.length < SPECIAL_ARRANGEMENTS.size) for (const a of SPECIAL_ARRANGEMENTS) {
      if (lead.some((p) => p.r.recipe.arrangement === a)) continue;
      const key = allRecipeKeys(storeys).filter((k) => recipeFromKey(k)!.arrangement === a).map((k) => ({ k, g: net ? readPolicy(net, plot, brief, k, cfg)!.pass : 1 })).sort((x, y) => y.g - x.g)[0];
      if (key && key.g >= GUIDE.minPass) lead.push({ r: { recipe: recipeFromKey(key.k)!, key: key.k, weight: 0.9, parents: LIBRARY_PATTERNS.filter((p) => p.arrangement === a) }, i: 900 + lead.length, weight: 0.9 * leanWeight(key.k, opts.lean), attempts: 24 });
    }
    plans = [...lead, ...plans.filter((p) => !lead.some((l) => l.r.key === p.r.key))];
  }
  let tries = 0; const outdoors0 = gardenRooms(brief).length > 0;
  const drawn: { d: Design; weight: number; parents: PlanPattern[] }[] = [];
  const drawRecipe = ({ r, i, weight, attempts }: (typeof plans)[number], garden = 0) => {
    const mine: Design[] = [];
    for (let k = 0; k < attempts && mine.length < 3 && tries < budget * 2.6; k++) {
      tries++;
      const d = freeDesign(plot, garden ? { ...brief, garden } : briefIn, attemptSeed(opts.seed + i * 7919, k), cfg, { idea: r.key });
      if (!d || d.checks.some((c) => c.status === 'fail') || !wellPlanned(d)) continue;
      if (mine.some((m) => !distinctDesigns(m, d))) continue;
      mine.push(d);
      // A second or third house from the same recipe ranks a little below the first.
      drawn.push({ d, weight: weight * (1 - 0.15 * (mine.length - 1)), parents: r.parents });
    }
  };
  // With extra rooms that could stand in the garden, part of the budget is kept for that.
  for (const p of plans) { if (tries >= (outdoors0 ? budget * (drawn.length ? 0.6 : 0.25) : budget) || drawn.length >= count * 4) break; drawRecipe(p); }
  // A short page on a hard plot: the guide searches every recipe there is for ones it expects to work here.
  if (net && drawn.length < count * 2 && (drawn.length || !outdoors0)) {
    const tried = new Set(recipes.map((r) => r.key));
    const more = allRecipeKeys(storeys).filter((k) => !tried.has(k)).map((key) => ({ key, g: readPolicy(net, plot, brief, key, cfg)! }))
      .filter((x) => x.g.pass >= GUIDE.minPass).sort((a, b) => b.g.pass * b.g.quality - a.g.pass * a.g.quality).slice(0, 40);
    for (const [k, x] of more.entries()) {
      if (tries >= (outdoors0 ? budget * 0.6 : budget) || drawn.length >= count * 3) break;
      drawRecipe({ r: { recipe: recipeFromKey(x.key)!, key: x.key, weight: 0.8, parents: [] }, i: 500 + k, weight: 0.8, attempts: Math.round(Math.min(GUIDE.maxAttempts, Math.max(GUIDE.minAttempts, GUIDE.hits / x.g.pass))) });
    }
  }
  // Next to nothing: the guide may be wrong about a brief it has seen little of, so every arrangement is tried without it.
  if (net && drawn.length < Math.min(6, count * 2) && (drawn.length || !outdoors0)) {
    const end = tries + budget; const keys = allRecipeKeys(storeys);
    for (let k = 0; k < keys.length && tries < end && drawn.length < count * 2; k++) drawRecipe({ r: { recipe: recipeFromKey(keys[(k * 37) % keys.length]!)!, key: keys[(k * 37) % keys.length]!, weight: 0.7, parents: [] }, i: 1200 + k, weight: 0.7, attempts: 8 });
  }
  // Still short of a page with extra rooms asked for: the house is full. Rooms that mind it least go to a garden building,
  // as few as it takes.
  for (const g of outdoorSteps(brief)) {
    if (drawn.length >= count) break;
    const end = tries + 120; const was = drawn.length;
    for (const p of plans) { if (tries >= end || drawn.length >= count * 2) break; drawRecipe({ ...p, weight: p.weight * 0.85, attempts: Math.min(p.attempts, 10) }, g); }
    if (drawn.length - was >= count) break;
  }
  // The engine's own well-planned houses can join, behind the remixes.
  for (const d of engine) if (d.checks.every((c) => c.status !== 'fail') && wellPlanned(d)) drawn.push({ d, weight: 0.5 * leanWeight(ENGINE_CHOICE, opts.lean), parents: [] });

  const score = (x: (typeof drawn)[number]) => x.weight * 20 + x.d.review.score * 0.2;
  const ranked = [...drawn].sort((a, b) => score(b) - score(a));
  const chosen: typeof drawn = [];
  // Never close to anything shown before; on the page, a fill-in may be a looser match than a first choice, never a twin.
  const near = (o: Design, d: Design, strict: boolean) => o.id === d.id || (strict ? !distinctDesigns(o, d) : massingDistance(o, d) < 0.06 && planDistance(o, d) < 0.2);
  // One option per layout family on a page (variants are behind "More like this"); families shown on earlier pages come
  // after new ones.
  const perFamily = !likedRecipe; const seenFamilies = new Set(avoid.map(layoutFamily));
  const sameFamily = (d: Design) => perFamily && chosen.some((c) => layoutFamily(c.d) === layoutFamily(d));
  const clash = (d: Design, strict: boolean) => sameFamily(d) || avoid.some((o) => near(o, d, true)) || chosen.some((c) => near(c.d, d, strict));
  // Five of twelve at most, one of each kind first, go to the special layouts this plot allows.
  const special = (d: Design) => { const a = recipeFromKey(ideaOf(d.id) ?? '')?.arrangement; return a && SPECIAL_ARRANGEMENTS.has(a) ? a : null; };
  // The courtyard house first, then the others in an order of this run's own, so every kind has its turn.
  const kinds = [...SPECIAL_ARRANGEMENTS].slice(1).map((a) => ({ a, r: rng() - (opts.lean?.[`a:${a}`] ?? 0) })).sort((x, y) => x.r - y.r).map((x) => x.a); kinds.unshift([...SPECIAL_ARRANGEMENTS][0]!);
  if (!likedRecipe && count >= 6) for (let round = 0; round < 2; round++) for (const a of kinds) { if (chosen.length >= Math.round((count * 5) / 12)) break; const x = ranked.find((k) => special(k.d) === a && !chosen.includes(k) && !clash(k.d, true) && livable(k.d)); if (x) chosen.push(x); }
  for (const x of ranked) { if (chosen.length >= count) break; if (!chosen.includes(x) && (!perFamily || !seenFamilies.has(layoutFamily(x.d))) && !clash(x.d, true) && livable(x.d)) chosen.push(x); }
  for (const x of ranked) { if (chosen.length >= count) break; if (!chosen.includes(x) && !clash(x.d, true) && livable(x.d)) chosen.push(x); }
  // Fewer than a page of strictly different houses: fill with ones that still differ visibly, never near-twins.
  if (chosen.length < count) for (const x of ranked) { if (chosen.length >= count) break; if (!chosen.includes(x) && !clash(x.d, false) && livable(x.d)) chosen.push(x); }

  // The best lead, with a special layout in every second place so they are seen.
  const plain = chosen.filter((x) => !special(x.d)).sort((a, b) => score(b) - score(a)), odd = chosen.filter((x) => special(x.d)).sort((a, b) => score(b) - score(a));
  chosen.length = 0; while (plain.length || odd.length) { if (odd.length && (chosen.length % 2 === 1 || !plain.length)) chosen.push(odd.shift()!); else chosen.push(plain.shift()!); }
  const ms = chosen.map((x) => conceptMetrics(x.d));
  const tags = tagsFor(ms, chosen.map((x) => x.d));
  const options = chosen.map((x, i): RemixOption => ({
    design: x.d,
    title: conceptTitle(x.d),
    story: x.d.concept?.story ?? x.d.blurb,
    moves: x.d.concept?.moves ?? [],
    inspiredBy: x.parents.slice(0, 3).map((p) => ({ name: p.name, kind: p.source.kind, ...(p.source.url ? { url: p.source.url } : {}), ...(p.source.title ? { title: p.source.title } : {}) })),
    tag: tags[i]!, points: pointsFor(x.d, ms[i]!), metrics: ms[i]!,
  }));
  // Two options on a page never share a name: a repeat carries its floor area.
  options.forEach((o, i) => { if (options.findIndex((x) => x.title === o.title) < i) o.title = `${o.title}, ${r0(o.metrics.grossFloorM2)} m²`; });
  return { options, more: ranked.length > chosen.length || recipes.length * 12 > tries, considered: drawn.length };
}

export interface FitAdvice { label: string; patch: Partial<DesignBrief> }
/** When a home's wish list does not fit its land: up to three of the smallest changes that do, each checked. */
export function fitAdvice(plot: Plot, briefIn: DesignBrief, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): FitAdvice[] {
  const b = normaliseBrief(briefIn); if (!isHouse(b.type)) return [];
  const without = (keys: HomeRoomKey[]): Partial<DesignBrief> => keys.reduce<Partial<DesignBrief>>((p, k) => ({ ...p, ...askFor({ ...b, ...p }, k, 0) }), {});
  const asked = [...new Set(askedRooms(b).map((x) => x.key))]; const big = (k: HomeRoomKey) => HOME_ROOMS[k].targetM2 ?? cfg.rooms[HOME_ROOMS[k].kind as 'study'].targetM2;
  const family = asked.filter((k) => HOME_ROOMS[k].group === 'family'), work = asked.filter((k) => HOME_ROOMS[k].group === 'work');
  const one = [...asked].sort((p, q) => big(q) - big(p)).slice(0, 2);
  const tries: FitAdvice[] = [
    ...(b.storeys < 3 ? [{ label: b.storeys === 1 ? 'Build it on two storeys' : 'Build it on three storeys', patch: { type: 'duplex' as const, storeys: b.storeys + 1 } }] : []),
    ...(b.allEnsuite && b.bedrooms > 1 ? [{ label: 'Let the other bedrooms share a bathroom', patch: { allEnsuite: false } }] : []),
    ...one.map((k) => ({ label: `Leave out the ${HOME_ROOMS[k].name.toLowerCase()}`, patch: without([k]) })),
    ...(b.bedrooms > BUILDING_TYPES[b.type].bedrooms!.min + 1 ? [{ label: `${b.bedrooms - 1} bedrooms`, patch: { bedrooms: b.bedrooms - 1 } }] : []),
    ...(b.bq ? [{ label: "Leave out the boys' quarters", patch: { bq: false } }] : []),
    ...(family.length > 1 ? [{ label: 'Leave out the family and leisure rooms', patch: without(family) }] : []),
    ...(work.length > 1 ? [{ label: 'Keep one study of the work rooms', patch: { ...without(work), ...askFor({ ...b, ...without(work) }, 'study', 1) } }] : []),
    ...(asked.length > 1 ? [{ label: 'Only the bedrooms and living rooms', patch: without(asked) }] : []),
    ...(b.parking ? [{ label: 'No parking in front', patch: { parking: 0 } }] : []),
  ];
  const fits = (p: Partial<DesignBrief>) => { const x = normaliseBrief({ ...b, ...p }); return generateDesigns(plot, x, cfg).designs.some((d) => d.brief.storeys === x.storeys) || (x.storeys <= 2 && remixGallery(plot, x, {}, { seed: 1, count: 1, budget: 700, cfg }).options.length > 0); };
  const out: FitAdvice[] = [];
  for (const t of tries) { if (out.length === 3) break; if (fits(t.patch)) out.push(t); }
  return out;
}

// ---------------------------------------------------------------- where it stands

/** One of the middling ones: ground for the smallest would leave little to choose from. */
const middling = (ds: Design[]): Design | undefined => [...ds].sort((a, b) => a.footprint.w * a.footprint.d - b.footprint.w * b.footprint.d)[Math.floor(ds.length * 0.6)];

/** A first suggestion for where the building stands and how big: what the brief would take, set back behind the parking. */
export function suggestedSite(plot: Plot, briefIn: Partial<DesignBrief>, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Rect {
  const { site: _, ...rest } = normaliseBrief(briefIn); const lines = buildingLines(plot, cfg); const home = isHouse(rest.type) && rest.storeys <= 2;
  // A gym never shares a wall with a bedroom, so it usually stands in the garden: the house is sized without it.
  const steps = outdoorSteps(rest), garden = steps.length ? { ...rest, garden: steps[steps.length - 1]! } : null;
  const free = (b: DesignBrief | null) => (b ? middling(freeDesigns(plot, b, { seed: 1, tries: 160, count: 10, cfg })) : undefined);
  const d = home ? (rest.features.includes('gym') ? free(garden) ?? free(rest) : free(rest) ?? free(garden)) ?? generateDesigns(plot, rest, cfg).designs.find((x) => x.storeys === rest.storeys)
    : generateDesigns(plot, rest, cfg).designs[0];
  const w = Math.min(lines.w, Math.max(6, Math.ceil(((d?.footprint.w ?? lines.w * 0.8) + (home ? 1 : 0.4)) * 2) / 2)), dd = Math.min(lines.d, Math.max(6, Math.ceil(((d?.footprint.d ?? lines.d * 0.5) + (home ? 1.5 : 0.4)) * 2) / 2));
  const x = d ? Math.min(lines.x + lines.w - w, Math.max(lines.x, d.footprint.x - 0.2)) : lines.x + (lines.w - w) / 2; const y = Math.min(lines.y + lines.d - dd, Math.max(lines.y, d?.footprint.y ?? lines.y));
  return { x: r2(x), y: r2(y), w: r2(w), d: r2(dd) };
}
