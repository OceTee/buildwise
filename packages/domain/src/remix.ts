/**
 * The options gallery: plan patterns crossed into recipes, each drawn on the plot by the solver; a page keeps only
 * checked, well-planned designs, each genuinely different from the rest and from everything shown before (`avoidIds`).
 * Other buildings keep the engine's own designs.
 */
import { conceptMetrics, conceptTitle, distinctDesigns, massingDistance, planDistance, type ConceptMetrics } from './concepts';
import { DEFAULT_DESIGN_CONFIG, candidateDesigns, generateDesigns, normaliseBrief, type Design, type DesignBrief, type DesignConfig, type Plot } from './design';
import { BUILDING_TYPES, isHouse } from './building';
import { HOME_ROOMS, askFor, askedRooms, gardenRooms, outdoorSteps, type HomeRoomKey } from './home-rooms';
import { LIBRARY_PATTERNS, SPECIAL_ARRANGEMENTS, allRecipeKeys, recipeFromKey, recipeKey, remixRecipes, type PatternPrefs, type PatternSourceKind, type PlanPattern } from './patterns';
import { livable } from './design-walk';
import { bedroomLine } from './links';
import { ENGINE_CHOICE, leanWeight, type Leaning } from './choices';
import { ideaOf } from './ideas';
import { layoutGuide, readPolicy } from './layout-policy';
import { VARIANT_KNOBS, engineVariant, variantOf } from './variants';
import { dnaDifferent, genuinelyDifferent, layoutDna, sharedTraits, traitApplies, traitWords, type LayoutDna } from './dna';
import { boundsOf, houseBlocks } from './geom';
import { attemptSeed, findDesign, freeDesign, freeDesigns, seededRandom, wellPlanned } from './solver';

export interface RemixOption {
  design: Design;
  title: string;
  story: string;
  moves: string[];
  inspiredBy: { name: string; kind: PatternSourceKind; url?: string; title?: string }[];
  tag: string;
  points: string[];
  metrics: ConceptMetrics;
  /** Its layout DNA (brief 5.3) and what no other option on the page shares with it. */
  dna: LayoutDna;
  differs: string;
}
export interface RemixPage {
  options: RemixOption[];
  /** Why fewer than four genuinely different layouts fit (brief 5.11). */
  note?: string;
  /** How many options are genuinely different from one another (before any fill). */
  distinct?: number;
  more: boolean;
  considered: number;
}
export interface RemixOptions {
  /** Patterns beyond the library: web references, marketplace plans, uploads. */
  patterns?: PlanPattern[];
  seed: number;
  count?: number;
  /** Designs already shown: nothing too close to them is offered again. */
  avoidIds?: string[];
  /** Lean towards this option's patterns ("More like this"). */
  likeId?: string;
  cfg?: DesignConfig;
  /** How many designs to draw at most (slow phones). */
  budget?: number;
  /** What people like this person tend to choose (`leaningFor`). */
  lean?: Leaning;
  /** False draws without the trained layout guide. */
  guide?: boolean;
  /** False: no fallback ladder in `designPage` (the person undid it). */
  ladder?: boolean;
  /** Design ids pre-solved for this plot and brief, rebuilt and offered with the rest. */
  hints?: string[];
  /** Live progress (brief 5.11). */
  onProgress?: (p: { drawn: number; of: number; stage: 'drawing' | 'checking' | 'fitting' }) => void;
}

const r0 = (n: number) => Math.round(n);
const passes = (d: Design) => d.checks.every((c) => c.status !== 'fail');
const good = (d: Design) => passes(d) && wellPlanned(d);
const KNOBS = ['f', 's', 'g', 'fs', 'gs'] as const;

/** A design's layout family (a remix's arrangement, a solver idea, else the engine's form): a page shows one of each. */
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

/** What an option does best, when it leads the page on it. */
const TAGS: [string, (m: ConceptMetrics) => number][] = [
  ['Most garden', (m) => m.gardenM2], ['Most private', (m) => m.privacy], ['Most outdoor living', (m) => m.outdoorRoomM2],
  ['Biggest living space', (m) => m.livingM2], ['Least to build', (m) => -m.grossFloorM2], ['Strongest arrival', (m) => m.arrival],
  ['Least hallway', (m) => -m.circulationPct],
];
/** An option's family in a few words, when it leads the page on no measure. */
const FAMILY_TAGS: Record<string, string> = {
  behind: 'Bedrooms behind the living rooms', offset: 'L-shaped, round a garden corner', pavilion: 'Two pavilions and a court', 'side-wing': 'Long, low frontage',
  'split-wings': "Master's wing apart", court: 'Round a courtyard', spine: 'Pavilions off a garden gallery', 'u-court': 'Wings round a back garden',
  forecourt: 'Entrance court in front', round: 'Round house', triangle: 'Narrows to the back', split: 'Split level', clusters: 'Bedroom clusters off a gallery', comb: 'Bedroom wings, a court each',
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
    const hit = TAGS.find(([tag, value]) => { const vs = ms.map(value); return !used.has(tag) && ms.length > 1 && value(m) === Math.max(...vs) && Math.max(...vs) - Math.min(...vs) > 1e-6; });
    if (hit) used.add(hit[0]);
    return hit?.[0] ?? familyTag(ds[i]!);
  });
}

/** The largest pairwise-compatible set (up to `max`), best total worth among the largest: branch and bound, capped in steps. */
export function pickClique(n: number, max: number, ok: (i: number, j: number) => boolean, worth: (i: number) => number): number[] {
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => worth(b) - worth(a));
  let best: number[] = []; let bestWorth = -Infinity; let steps = 0;
  const total = (xs: number[]) => xs.reduce((t, i) => t + worth(i), 0);
  const grow = (chosen: number[], cands: number[]) => {
    if (++steps > 20_000 || best.length >= max) return;
    if (chosen.length > best.length || (chosen.length === best.length && total(chosen) > bestWorth)) { best = [...chosen]; bestWorth = total(chosen); }
    if (chosen.length >= max) return;
    if (chosen.length + cands.length < best.length) return;
    for (let k = 0; k < cands.length; k++) {
      const c = cands[k]!;
      if (chosen.length + (cands.length - k) < best.length) return;
      grow([...chosen, c], cands.slice(k + 1).filter((d) => ok(c, d)));
    }
  };
  grow([], order);
  return best;
}

/** The side (front, back, left, right) with the largest strip of open land: ranks against the garden side asked for. */
export function gardenSide(d: Design): 'back' | 'front' | 'left' | 'right' {
  const { x0, x1, y0, y1 } = boundsOf(houseBlocks(d));
  const open = {
    front: (y0 - d.parking.reduce((m, p) => Math.max(m, p.y + p.d), 0)) * d.plot.widthM, back: (d.plot.depthM - y1) * d.plot.widthM,
    left: x0 * (y1 - y0), right: (d.plot.widthM - x1) * (y1 - y0),
  };
  return (Object.entries(open).sort((p, q) => q[1] - p[1])[0]![0]) as 'back' | 'front' | 'left' | 'right';
}
const gardenBonus = (d: Design, side?: string | null) => (side && gardenSide(d) === side ? 8 : 0);

/** The traits no other option on the page shares, most visible first (brief 5.7). */
export function differsLine(mine: LayoutDna, others: LayoutDna[]): string {
  const order: (keyof LayoutDna)[] = ['footprint', 'outdoor', 'entrance', 'private', 'stairs', 'circulation'];
  const applies = order.filter((t) => traitApplies(mine, t));
  const own = applies.filter((t) => others.every((o) => o[t] !== mine[t]));
  const line = (own.length ? own : applies).slice(0, 2).map((t) => traitWords(mine, t)).join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

function pageFacts(ds: Design[], dns: LayoutDna[]): Pick<RemixOption, 'tag' | 'points' | 'metrics' | 'dna' | 'differs'>[] {
  const ms = ds.map((d) => conceptMetrics(d)); const tags = tagsFor(ms, ds);
  return ds.map((d, i) => ({ tag: tags[i]!, points: pointsFor(d, ms[i]!), metrics: ms[i]!, dna: dns[i]!, differs: differsLine(dns[i]!, dns.filter((_, j) => j !== i)) }));
}
const guidedAttempts = (pass: number) => Math.round(Math.min(GUIDE.maxAttempts, Math.max(GUIDE.minAttempts, GUIDE.hits / pass)));
function dnaMemo(): (d: Design) => LayoutDna {
  const cache = new Map<Design, LayoutDna>();
  return (d) => { let v = cache.get(d); if (!v) { v = layoutDna(d); cache.set(d, v); } return v; };
}

/** A page of up to `count` different checked houses remixed from patterns for this plot, brief and person. */
export function remixGallery(plot: Plot, briefIn: Partial<DesignBrief>, prefs: PatternPrefs, opts: RemixOptions): RemixPage {
  const cfg = opts.cfg ?? DEFAULT_DESIGN_CONFIG;
  const count = opts.count ?? 6;
  const brief = normaliseBrief(briefIn);
  if (!isHouse(brief.type) || brief.storeys > 3) {
    // Every passing engine design (else what its ladder fits) with its variants (variants.ts), picked by layout DNA.
    const all = candidateDesigns(plot, briefIn, cfg).filter(passes);
    const base = all.length ? all : generateDesigns(plot, briefIn, cfg).designs.filter(passes);
    const pool: Design[] = [...base.slice(0, 8)];
    for (const k of VARIANT_KNOBS) for (const d of base.slice(0, 4)) {
      if (pool.length >= count * 5) break;
      const v = engineVariant(d, k, cfg); if (v) pool.push(v);
    }
    const dnaOf = new Map(pool.map((d) => [d, layoutDna(d)] as const));
    const sorted = [...pool].sort((p, q) => q.review.score - p.review.score).slice(0, 60);
    const differ = (a: Design, b: Design) => distinctDesigns(a, b) && genuinelyDifferent(a, b, dnaOf.get(a)!, dnaOf.get(b)!);
    const shown = pickClique(sorted.length, count, (i, j) => differ(sorted[i]!, sorted[j]!), (i) => sorted[i]!.review.score + gardenBonus(sorted[i]!, prefs.gardenSide)).map((i) => sorted[i]!);
    const strictShown = shown.length;
    for (const limit of [3, 6]) for (const d of sorted) {
      if (shown.length >= count) break;
      if (shown.includes(d) || shown.some((o) => !distinctDesigns(o, d) || sharedTraits(dnaOf.get(o)!, dnaOf.get(d)!).length > limit)) continue;
      shown.push(d);
    }
    const facts = pageFacts(shown, shown.map((d) => dnaOf.get(d)!));
    const options = shown.map((d, i) => ({ design: d, title: conceptTitle(d), story: d.blurb, moves: [], inspiredBy: [], ...facts[i]! }));
    return { options, distinct: strictShown, more: false, considered: pool.length };
  }
  // Three-storey houses use the two-storey recipes; the solver stacks the family floor on top.
  const storeys = brief.storeys >= 2 ? 2 : 1;
  const rng = seededRandom(opts.seed);
  const patterns = [...LIBRARY_PATTERNS, ...(opts.patterns ?? [])];
  let recipes = remixRecipes(patterns, prefs, storeys, rng).map((r) => ({ ...r, weight: r.weight * leanWeight(r.key, opts.lean) })).sort((a, b) => b.weight - a.weight);
  // "More like this": recipes sharing the liked option's arrangement, or one of its parents, lead.
  const liked = opts.likeId ? ideaOf(opts.likeId) : null;
  const likedRecipe = liked ? recipeFromKey(liked) : null;
  if (likedRecipe) {
    recipes = recipes.map((r) => ({ ...r, weight: r.weight * (r.recipe.arrangement === likedRecipe.arrangement ? 2.5 : 1) * (r.recipe.upper === likedRecipe.upper ? 1.3 : 1) * (r.key === liked ? 0.5 : 1) }))
      .sort((a, b) => b.weight - a.weight);
  }

  const engine = candidateDesigns(plot, briefIn, cfg);
  const avoid = (opts.avoidIds ?? []).map((id) => (id.startsWith('free-') || variantOf(id) ? findDesign(plot, briefIn, id, cfg) : engine.find((d) => d.id === id) ?? null)).filter((d): d is Design => !!d);

  // Each recipe drawn with several seeds, keeping up to three distinct passing houses. The trained layout guide reads
  // each recipe on this plot first: hopeless ones are left out, hard ones get more attempts, likely good ones lead.
  const budget = opts.budget ?? 700;
  const net = opts.guide === false ? null : layoutGuide();
  let plans = recipes.map((r, i) => ({ r, i, weight: r.weight, attempts: 12 }));
  if (net) {
    const read = plans.map((p) => ({ ...p, g: readPolicy(net, plot, brief, p.r.key, cfg) }));
    const qs = read.map((p) => p.g?.quality ?? 0.85); const mid = qs.reduce((a, b) => a + b, 0) / Math.max(1, qs.length);
    const workable = read.filter((p) => !p.g || p.g.pass >= GUIDE.minPass);
    plans = (workable.length >= 4 ? workable : read)
      .map((p) => (p.g ? { r: p.r, i: p.i, weight: p.weight * (1 + (likedRecipe ? 0 : GUIDE.qualityPull) * (p.g.quality - mid)), attempts: p.r.recipe.arrangement === likedRecipe?.arrangement ? GUIDE.maxAttempts : guidedAttempts(Math.max(p.g.pass, 0.01)) } : p))
      .sort((a, b) => b.weight - a.weight);
  }
  // Houses that are not a block with wings (courts, rings, pavilions) are always drawn: the likeliest recipe of each leads.
  if (!likedRecipe) {
    const lead: typeof plans = [];
    for (const a of SPECIAL_ARRANGEMENTS) { const p = plans.find((x) => x.r.recipe.arrangement === a); if (p) lead.push({ ...p, attempts: Math.max(p.attempts, 24) }); }
    if (lead.length < SPECIAL_ARRANGEMENTS.size) for (const a of SPECIAL_ARRANGEMENTS) {
      if (lead.some((p) => p.r.recipe.arrangement === a)) continue;
      const key = allRecipeKeys(storeys).filter((k) => recipeFromKey(k)!.arrangement === a).map((k) => ({ k, g: net ? readPolicy(net, plot, brief, k, cfg)?.pass ?? 0.5 : 1 })).sort((x, y) => y.g - x.g)[0];
      if (key && key.g >= GUIDE.minPass) lead.push({ r: { recipe: recipeFromKey(key.k)!, key: key.k, weight: 0.9, parents: LIBRARY_PATTERNS.filter((p) => p.arrangement === a) }, i: 900 + lead.length, weight: 0.9 * leanWeight(key.k, opts.lean), attempts: 24 });
    }
    plans = [...lead, ...plans.filter((p) => !lead.some((l) => l.r.key === p.r.key))];
  }
  let tries = 0; const outdoors0 = gardenRooms(brief).length > 0;
  const drawn: { d: Design; weight: number; parents: PlanPattern[] }[] = [];
  const families = new Set<string>(); let cap = budget * 2.6;
  const drawRecipe = ({ r, i, weight, attempts }: (typeof plans)[number], garden = 0) => {
    const mine: Design[] = [];
    for (let k = 0; k < attempts && mine.length < 3 && tries < cap; k++) {
      tries++;
      const d = freeDesign(plot, garden ? { ...brief, garden } : briefIn, attemptSeed(opts.seed + i * 7919, k), cfg, { idea: r.key });
      if (!d || !good(d) || mine.some((m) => !distinctDesigns(m, d))) continue;
      mine.push(d);
      if (opts.onProgress && !families.has(layoutFamily(d))) { families.add(layoutFamily(d)); opts.onProgress({ drawn: Math.min(count, families.size), of: count, stage: 'drawing' }); }
      drawn.push({ d, weight: weight * (1 - 0.15 * (mine.length - 1)), parents: r.parents });
    }
  };
  const drawKey = (key: string, weight: number, i: number, attempts: number, recipe = recipeFromKey(key)!) =>
    drawRecipe({ r: { recipe, key, weight, parents: [] }, i, weight, attempts });
  // With extra rooms that could stand in the garden, part of the budget is kept for that.
  for (const p of plans) { if (tries >= (outdoors0 ? budget * (drawn.length ? 0.6 : 0.25) : budget) || drawn.length >= count * 4) break; drawRecipe(p); }
  // Variety on purpose (brief 5.3): arrangements that drew well again with knobs (front garden, side door, side garden).
  if (!likedRecipe) {
    const goodOnes = [...new Map(drawn.map((x) => [recipeFromKey(ideaOf(x.d.id) ?? '')?.arrangement, x])).values()].slice(0, 8);
    const end = tries + Math.round(budget * 0.5);
    for (const [gi, x] of goodOnes.entries()) for (const [ki, knobs] of KNOBS.entries()) {
      if (tries >= end) break;
      const base = recipeFromKey(ideaOf(x.d.id) ?? ''); if (!base || base.knobs) continue;
      const key = recipeKey({ ...base, knobs });
      drawRecipe({ r: { recipe: { ...base, knobs }, key, weight: x.weight * 0.9, parents: x.parents }, i: 2000 + gi * 10 + ki, weight: x.weight * 0.9, attempts: 6 });
    }
  }
  // A short page on a hard plot: the guide searches every recipe there is for ones it expects to work here.
  if (net && drawn.length < count * 2 && (drawn.length || !outdoors0)) {
    const tried = new Set(recipes.map((r) => r.key));
    const more = allRecipeKeys(storeys).filter((k) => !tried.has(k)).map((key) => ({ key, g: readPolicy(net, plot, brief, key, cfg) ?? { pass: 0.5, quality: 0.85 } }))
      .filter((x) => x.g.pass >= GUIDE.minPass).sort((a, b) => b.g.pass * b.g.quality - a.g.pass * a.g.quality).slice(0, 40);
    for (const [k, x] of more.entries()) {
      if (tries >= (outdoors0 ? budget * 0.6 : budget) || drawn.length >= count * 3) break;
      drawKey(x.key, 0.8, 500 + k, guidedAttempts(x.g.pass));
    }
  }
  // Next to nothing: the guide may be wrong about an unusual brief, so every arrangement is tried without it.
  if (net && drawn.length < Math.min(6, count * 2) && (drawn.length || !outdoors0)) {
    const end = tries + budget; const keys = allRecipeKeys(storeys);
    for (let k = 0; k < keys.length && tries < end && drawn.length < count * 2; k++) drawKey(keys[(k * 37) % keys.length]!, 0.7, 1200 + k, 8);
  }
  // Still short with extra rooms asked for: the rooms that mind it least go to a garden building, as few as it takes.
  for (const g of outdoorSteps(brief)) {
    if (drawn.length >= count) break;
    const end = tries + 120; const was = drawn.length;
    for (const p of plans) { if (tries >= end || drawn.length >= count * 2) break; drawRecipe({ ...p, weight: p.weight * 0.85, attempts: Math.min(p.attempts, 10) }, g); }
    if (drawn.length - was >= count) break;
  }
  // Pre-solved catalogue designs join at full weight, the engine's own well-planned houses behind the remixes.
  for (const id of (opts.hints ?? []).slice(0, 12)) {
    const d = !drawn.some((x) => x.d.id === id) && id.startsWith('free-') ? findDesign(plot, briefIn, id, cfg) : null;
    if (d && good(d)) drawn.push({ d, weight: 1, parents: [] });
  }
  for (const d of engine) if (good(d)) drawn.push({ d, weight: 0.5 * leanWeight(ENGINE_CHOICE, opts.lean), parents: [] });

  const dna = dnaMemo();
  // Too few genuinely different houses: a wider round, every arrangement (its plainest recipe that draws here) with every knob.
  if (!likedRecipe) {
    const enough = () => {
      const pool = drawn.slice(0, 80);
      return pickClique(pool.length, 3, (i, j) => layoutFamily(pool[i]!.d) !== layoutFamily(pool[j]!.d) && dnaDifferent(dna(pool[i]!.d), dna(pool[j]!.d)), () => 1).length >= 3;
    };
    if (!enough()) {
      const end = tries + budget; cap = Math.max(cap, end);
      const byArrangement = new Map<string, string[]>();
      for (const k of allRecipeKeys(storeys)) { const a = recipeFromKey(k)!.arrangement; byArrangement.set(a, [...(byArrangement.get(a) ?? []), k]); }
      outer: for (const [ai, list] of [...byArrangement.values()].entries()) {
        let found: string | undefined;
        for (const [si, k] of list.slice(0, 8).entries()) {
          if (tries >= end) break outer;
          const was = drawn.length;
          drawKey(k, 0.75, 3000 + ai * 50 + si, 2);
          if (drawn.length > was) { found = k; break; }
        }
        if (!found) continue;
        const base = recipeFromKey(found)!;
        for (const [ni, knobs] of KNOBS.entries()) {
          if (tries >= end) break outer;
          drawKey(recipeKey({ ...base, knobs }), 0.75, 3000 + ai * 50 + 20 + ni, 3, { ...base, knobs });
        }
        if (enough()) break;
      }
    }
  }
  opts.onProgress?.({ drawn: Math.min(count, families.size), of: count, stage: 'checking' });
  const score = (x: (typeof drawn)[number]) => x.weight * 20 + x.d.review.score * 0.2;
  const ranked = [...drawn].sort((a, b) => score(b) - score(a));
  const chosen: typeof drawn = [];
  // Never close to anything shown before; on the page, a fill-in may be a looser match than a first choice, never a twin.
  const near = (o: Design, d: Design, strict: boolean) => o.id === d.id || (strict ? !distinctDesigns(o, d) : massingDistance(o, d) < 0.06 && planDistance(o, d) < 0.2);
  const seenFamilies = new Set(avoid.map(layoutFamily));
  let note: string | undefined; let strictCount = 0;
  if (likedRecipe) {
    for (const x of ranked) { if (chosen.length >= count) break; if (!avoid.some((o) => near(o, x.d, true)) && !chosen.some((c) => near(c.d, x.d, true)) && livable(x.d)) chosen.push(x); }
  } else {
    // The page (brief 5.3, 5.7): the largest set of pairwise genuinely different options (family, DNA, no near twins)
    // over the strongest candidates, ties to the stronger design and to families not shown before.
    // The first 70 that can be walked and were not shown before (a walk furnishes the house, so it stops there).
    const pool: typeof drawn = [];
    for (const x of ranked) { if (pool.length >= 70) break; if (!avoid.some((o) => near(o, x.d, true)) && livable(x.d)) pool.push(x); }
    const fits = (a: Design, b: Design) => layoutFamily(a) !== layoutFamily(b) && dnaDifferent(dna(a), dna(b)) && !near(a, b, true);
    const ok2 = pool.map((x) => pool.map((y) => x !== y && fits(x.d, y.d)));
    const worth = pool.map((x) => score(x) + (seenFamilies.has(layoutFamily(x.d)) ? 0 : 5) + gardenBonus(x.d, prefs.gardenSide));
    for (const x of pickClique(pool.length, count, (i, j) => ok2[i]![j]!, (i) => worth[i]!)) chosen.push(pool[x]!);
    // The rest (brief 9: three of every four genuinely different): other families sharing at most three traits, then any.
    const strict = chosen.length; strictCount = strict;
    for (const limit of [3, 6]) {
      for (const x of ranked) {
        if (chosen.length >= count) break;
        if (chosen.includes(x) || !livable(x.d) || avoid.some((o) => near(o, x.d, true))) continue;
        if (chosen.some((c) => layoutFamily(c.d) === layoutFamily(x.d) || near(c.d, x.d, true) || sharedTraits(dna(c.d), dna(x.d)).length > limit)) continue;
        if (limit === 6 && chosen.length >= Math.max(4, Math.ceil(strict * 4 / 3))) break;
        chosen.push(x);
      }
    }
    if (strict && strict < 3) {
      const more = ranked.some((x) => !chosen.includes(x) && livable(x.d));
      note = `Only ${strict === 1 ? 'one layout' : `${strict} layouts`} here ${strict === 1 ? 'is' : 'are'} genuinely different for this plot and brief${chosen.length > strict ? '; the others are close relatives' : ''}.${more ? ' "More like this" shows variations of each.' : ''} A larger plot, another storey or fewer rooms would allow more.`;
    }
  }
  const facts = pageFacts(chosen.map((x) => x.d), chosen.map((x) => dna(x.d)));
  const options = chosen.map((x, i): RemixOption => ({
    design: x.d,
    title: conceptTitle(x.d),
    story: x.d.concept?.story ?? x.d.blurb,
    moves: x.d.concept?.moves ?? [],
    inspiredBy: x.parents.slice(0, 3).map((p) => ({ name: p.name, kind: p.source.kind, ...(p.source.url ? { url: p.source.url } : {}), ...(p.source.title ? { title: p.source.title } : {}) })),
    ...facts[i]!,
  }));
  // Two options on a page never share a name: a repeat carries its floor area.
  options.forEach((o, i) => { if (options.findIndex((x) => x.title === o.title) < i) o.title = `${o.title}, ${r0(o.metrics.grossFloorM2)} m²`; });
  return { options, ...(note ? { note } : {}), distinct: likedRecipe ? chosen.length : strictCount, more: ranked.length > chosen.length || recipes.length * 12 > tries, considered: drawn.length };
}

/** The room scale that brings a house to the floor area asked for (brief 4.2, 5.8): floor area grows about in step. */
export function roomScaleFor(plot: Plot, briefIn: Partial<DesignBrief>, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): number | null {
  const b = normaliseBrief({ ...briefIn, roomScale: 1 }); if (!b.areaM2 || !isHouse(b.type)) return null;
  const mid = (b.areaM2[0] + b.areaM2[1]) / 2;
  let k = 1;
  for (let pass = 0; pass < 2; pass++) {
    const probe = freeDesigns(plot, { ...b, roomScale: k }, { seed: 17, tries: 40, count: 3, cfg });
    if (!probe.length) break;
    const g = probe.reduce((t, d) => t + d.metrics.grossFloorM2, 0) / probe.length;
    k = Math.min(1.8, Math.max(0.7, k * (mid / g)));
    if (Math.abs(mid / g - 1) < 0.05) break;
  }
  return Math.round(k * 100) / 100;
}

/** One rung of the fallback ladder (brief 5.5.3), in plain words. */
export interface LadderStep { key: 'storey' | 'region' | 'smaller-rooms' | 'merge' | 'parking' | 'drop' | 'shared-bath' | 'features' | 'units' | 'closest'; label: string }
export interface FittedPage extends RemixPage {
  /** The ladder's change to the brief, when the brief as asked gave too few options. */
  adjusted?: { steps: LadderStep[]; patch: Partial<DesignBrief>; line: string };
  /** When even the ladder fails, what would make it fit. */
  wouldFit?: string;
  /** The room scale a floor-area range became: kept in the brief so the designs rebuild. */
  roomScale?: number;
  /** The smallest change that gives three genuinely different layouts, offered beside the person's own options. */
  alternatives?: { steps: LadderStep[]; patch: Partial<DesignBrief>; line: string; distinct: number };
}

/** The largest of the optional rooms asked for: the first left for later. */
const biggestAsked = (b: DesignBrief) => [...new Set(askedRooms(b).map((x) => x.key))].sort((p, q) => (HOME_ROOMS[q].targetM2 ?? 12) - (HOME_ROOMS[p].targetM2 ?? 12))[0];

/**
 * The page the Build flow shows: the gallery for the brief as asked; with fewer than three options the fallback ladder
 * (brief 5.5.3) climbs one rung at a time, keeping each change, until a page has three or more.
 */
export function designPage(plot: Plot, briefIn: Partial<DesignBrief>, prefs: PatternPrefs, opts: RemixOptions): FittedPage {
  const cfg = opts.cfg ?? DEFAULT_DESIGN_CONFIG;
  let brief = normaliseBrief(briefIn);
  if (brief.areaM2 && !brief.roomScale && isHouse(brief.type)) { const k = roomScaleFor(plot, brief, cfg); if (k) brief = normaliseBrief({ ...brief, roomScale: k }); }
  const inRange = (p: RemixPage, b: DesignBrief): RemixPage => {
    if (!b.areaM2) return p;
    const [lo, hi] = b.areaM2;
    const within = (o: RemixOption, t: number) => o.design.metrics.grossFloorM2 >= lo * (1 - t) && o.design.metrics.grossFloorM2 <= hi * (1 + t);
    // The genuinely different options (the first `distinct`) may sit 20% from the range, the rest 10%.
    const strict = p.distinct ?? 0;
    const keep = p.options.filter((o, i) => within(o, i < strict ? 0.2 : 0.1));
    if (keep.length || !p.options.length) return keep.length ? { ...p, options: keep, distinct: p.options.slice(0, strict).filter((o) => keep.includes(o)).length } : p;
    // None in the range: shown anyway, and said why.
    const areas = p.options.map((o) => o.design.metrics.grossFloorM2); const small = Math.round(Math.min(...areas)), big = Math.round(Math.max(...areas));
    const why = small > hi ? `The smallest that holds all your rooms is about ${small} m², more than the ${lo}–${hi} m² you asked for: fewer or smaller rooms would bring it down.` : `The largest that fits here is about ${big} m², less than the ${lo}–${hi} m² you asked for: more land or another storey would allow more.`;
    return { ...p, note: p.note ? `${why} ${p.note}` : why };
  };
  const galleryFor = (b: DesignBrief, o = opts) => inRange(remixGallery(plot, b, prefs, o), b);
  // A trial: a page of three on under a quarter of the usual budget, about a third of a gallery's work. It tells which
  // fallback steps are worth a full gallery (measured: "three or more" right 97 times in 100); every decision is still
  // made on the full gallery.
  const trialSize = (b: DesignBrief) => inRange(remixGallery(plot, b, prefs, { ...opts, count: 3, budget: Math.round((opts.budget ?? 700) * 0.23) }), b).options.length;
  const fresh = !opts.likeId && !opts.avoidIds?.length;
  let drawnFirst = remixGallery(plot, brief, prefs, opts);
  // A floor area the land cannot take: room sizes step back towards the usual until something fits.
  const asked = brief.roomScale; const fromRange = !!asked && !normaliseBrief(briefIn).roomScale;
  if (fromRange && !drawnFirst.options.length) {
    for (const t of [0.25, 0.5, 0.75, 1]) {
      const k = Math.round((asked! + (1 - asked!) * t) * 100) / 100;
      const page = remixGallery(plot, normaliseBrief({ ...brief, roomScale: k }), prefs, opts);
      if (page.options.length) { brief = normaliseBrief({ ...brief, roomScale: k }); drawnFirst = page; break; }
    }
  }
  const sized = fromRange && brief.roomScale ? { roomScale: brief.roomScale } : fromRange ? { roomScale: 1 } : {};
  const first: FittedPage = { ...inRange(drawnFirst, brief), ...sized };
  const home = isHouse(brief.type);
  // Other buildings: fewer units, facilities or cars than asked are said, as the ladder would.
  if (!home && first.options.length && fresh) {
    const d0 = first.options[0]!.design.brief; const info0 = BUILDING_TYPES[brief.type];
    const what = [d0.units < brief.units ? `${d0.units} ${info0.units?.short ?? 'units'} instead of ${brief.units}` : '', d0.features.length < brief.features.length ? 'without some of the extra facilities' : '', d0.parking < brief.parking ? `${d0.parking ? `parking for ${d0.parking}` : 'no parking'} instead of ${brief.parking} cars` : ''].filter(Boolean);
    if (what.length && first.options.length < 3) {
      const line = `To fit your plot, these have ${what.join(', ')}. Keep your own brief to undo it.`;
      return { ...first, adjusted: { steps: [{ key: 'units', label: what.join(', ') }], patch: { units: d0.units, features: d0.features, parking: d0.parking }, line } };
    }
  }
  if (first.options.length >= 3 && (first.distinct ?? 3) < 3 && fresh && opts.ladder !== false) {
    const tries = ([
      [brief.parking > 2, 'parking', `parking for 2 cars instead of ${brief.parking}`, { parking: 2 }],
      [brief.site || brief.region, 'region', 'the whole buildable area', { site: undefined, region: undefined }],
      [home && brief.storeys < 3 && brief.type === 'duplex', 'storey', 'three storeys', { storeys: 3 }],
      [home && brief.storeys > 1 && brief.type === 'duplex' && brief.storeys === 3, 'storey', 'two storeys', { storeys: 2 }],
      [home && brief.type === 'bungalow', 'storey', 'two storeys', { type: 'duplex', storeys: 2 }],
      [home && brief.allEnsuite && brief.bedrooms > 2, 'shared-bath', 'two bedrooms sharing a bathroom', { allEnsuite: false }],
      [home && (brief.roomScale ?? 1) > 0.85, 'smaller-rooms', 'rooms a little smaller', { roomScale: 0.85 }],
    ] as [unknown, LadderStep['key'], string, Partial<DesignBrief>][]).filter(([ok]) => ok).map(([, key, label, patch]) => ({ step: { key, label }, patch }));
    for (const t of tries) {
      const b = normaliseBrief({ ...brief, ...t.patch });
      if (trialSize(b) < 3) continue;
      const page = galleryFor(b, { ...opts, count: opts.count ?? 6 });
      if ((page.distinct ?? 0) >= 3) {
        return { ...first, alternatives: { steps: [t.step], patch: t.patch, line: `For more choice: with ${t.step.label}, ${page.distinct} genuinely different layouts fit. Your own brief stays unless you choose this.`, distinct: page.distinct ?? 0 } };
      }
    }
  }
  if (first.options.length >= 3 || !fresh || opts.ladder === false) return first;
  let best: { page: RemixPage; steps: LadderStep[]; parts: Partial<DesignBrief>[] } = { page: first, steps: [], parts: [] };
  const info = BUILDING_TYPES[brief.type];
  const rungs: { step: LadderStep; apply: (b: DesignBrief) => Partial<DesignBrief> | null }[] = [
    { step: { key: 'storey', label: brief.storeys === 1 ? 'built on two storeys' : `built on ${brief.storeys + 1} storeys` },
      apply: (b) => (home ? (b.storeys >= 3 ? null : b.type === 'bungalow' ? { type: 'duplex', storeys: 2 } : b.storeys < info.storeys.max ? { storeys: b.storeys + 1 } : null) : b.storeys < info.storeys.max ? { storeys: b.storeys + 1 } : null) },
    { step: { key: 'region', label: 'spread over the whole buildable area' }, apply: (b) => (b.site || b.region ? { site: undefined, region: undefined } : null) },
    { step: { key: 'smaller-rooms', label: 'with rooms nearer their minimum sizes' }, apply: (b) => (home && (b.roomScale ?? 1) > 0.82 ? { roomScale: 0.8 } : null) },
    { step: { key: 'features', label: 'without the extra facilities for now' }, apply: (b) => (!home && b.features.length ? { features: [] } : null) },
    { step: { key: 'merge', label: 'with the extra rooms of a kind merged (one study, one lounge)' },
      apply: (b) => (home && Object.values(b.counts ?? {}).some((v) => Number(v) > 1)
        ? { counts: Object.fromEntries(Object.entries(b.counts ?? {}).map(([k, v]) => [k, Math.min(1, Number(v))])) } : null) },
    { step: { key: 'parking', label: 'with the cars parked outside the gate (no room for them on this plot)' }, apply: (b) => (b.parking ? { parking: 0 } : null) },
    { step: { key: 'drop', label: '' }, apply: (b) => { if (!home) return null; const big = biggestAsked(b); return big ? askFor(b, big, 0) : b.bq ? { bq: false } : null; } },
    { step: { key: 'shared-bath', label: 'with the bedrooms sharing bathrooms instead of each having its own' }, apply: (b) => (home && b.allEnsuite && b.bedrooms > 1 ? { allEnsuite: false } : null) },
  ];
  // Each rung adds its change to those before.
  const climb: { b: DesignBrief; steps: LadderStep[]; parts: Partial<DesignBrief>[] }[] = [];
  for (let patch: Partial<DesignBrief> = {}, steps: LadderStep[] = [], parts: Partial<DesignBrief>[] = [], i = 0; i < rungs.length; i++) {
    const rung = rungs[i]!;
    const now = normaliseBrief({ ...brief, ...patch });
    const next = rung.apply(now);
    if (!next) continue;
    const big = rung.step.key === 'drop' ? biggestAsked(now) : undefined;
    const step = rung.step.key !== 'drop' ? rung.step
      : { ...rung.step, label: big ? `without the ${HOME_ROOMS[big].name.toLowerCase()} for now` : "without the boys' quarters for now" };
    patch = { ...patch, ...next }; steps = [...steps, step]; parts = [...parts, next];
    climb.push({ b: normaliseBrief({ ...brief, ...patch }), steps, parts });
  }
  // A rung gets a full gallery only when its trial shows three or more; with none that does, the one whose trial found
  // most (the first of equals), else the last (every change made).
  const rest: { x: (typeof climb)[number]; n: number }[] = [];
  let steps: LadderStep[] = []; let parts: Partial<DesignBrief>[] = [];
  const climbTo = (x: (typeof climb)[number]) => {
    const page = galleryFor(x.b);
    if (page.options.length > best.page.options.length) best = { page, steps: [...x.steps], parts: [...x.parts] };
    return page.options.length >= 3;
  };
  for (const x of climb) {
    steps = x.steps; parts = x.parts;
    opts.onProgress?.({ drawn: best.page.options.length, of: opts.count ?? 6, stage: 'fitting' });
    const n = trialSize(x.b);
    if (n < 3) { rest.push({ x, n }); continue; }
    if (climbTo(x)) break;
  }
  if (best.page.options.length < 3 && rest.length) {
    const most = rest.reduce((m, y) => (y.n > m.n ? y : m)); const first = most.n > 0 ? most.x : rest.at(-1)!.x;
    climbTo(first);
    // Fewer bedrooms (below) only when no rung fits anything, as before: a trial may miss a page of one or two.
    for (const y of rest) { if (best.page.options.length) break; if (y.x !== first) climbTo(y.x); }
  }
  // The fewest changes: an earlier rung is taken back if the page holds as many options without it.
  for (let i = best.steps.length - 2; i >= 0; i--) {
    const keep = best.parts.filter((_, j) => j !== i); const b = normaliseBrief({ ...brief, ...Object.assign({}, ...keep) });
    const page = galleryFor(b);
    if (page.options.length >= best.page.options.length) best = { page, steps: best.steps.filter((_, j) => j !== i), parts: keep };
  }
  // Even the whole ladder fits nothing (brief 5.5.4): the closest design, with fewer bedrooms (or units).
  if (!best.page.options.length) {
    const all = Object.assign({}, ...parts) as Partial<DesignBrief>;
    const b0 = normaliseBrief({ ...brief, ...all });
    const lower: Partial<DesignBrief>[] = home
      ? Array.from({ length: Math.max(0, b0.bedrooms - (info.bedrooms?.min ?? 1)) }, (_, i) => b0.bedrooms - 1 - i).flatMap((n) => [{ bedrooms: n }, ...(b0.storeys > 2 ? [{ bedrooms: n, storeys: 2 }] : [])])
      : [
        ...(info.units ? [0.8, 0.65, 0.5, 0.35, 0].map((f) => Math.max(info.units!.min, Math.floor(b0.units * f))).filter((u, i, xs) => xs.indexOf(u) === i && u < b0.units).map((units) => ({ units })) : []),
        ...Array.from({ length: Math.max(0, b0.storeys - info.storeys.min) }, (_, i) => ({ storeys: b0.storeys - 1 - i, ...(info.units ? { units: info.units.min } : {}) })),
      ];
    for (const less of lower) {
      const b = normaliseBrief({ ...b0, ...less });
      const page = galleryFor(b);
      if (page.options.length) {
        const what = home ? `${b.bedrooms} bedrooms instead of ${brief.bedrooms}${b.storeys !== b0.storeys ? ` on ${b.storeys} storeys` : ''}` : `${b.units !== brief.units ? `${b.units} ${info.units?.short ?? 'units'} instead of ${brief.units}` : ''}${b.storeys !== brief.storeys ? `${b.units !== brief.units ? ', ' : ''}${b.storeys} storeys instead of ${brief.storeys}` : ''}`;
        const kept = less.storeys !== undefined ? steps.filter((x) => x.key !== 'storey') : steps;
        best = { page, steps: [...kept, { key: 'closest', label: `the closest that fits: ${what}` }], parts: [...parts, less] };
        break;
      }
    }
    if (best.page.options.length) {
      const line = `Your brief does not fit this plot as it stands. Here is the closest that does: ${best.steps.map((x) => x.label).join(', ')}. More land, more storeys${home ? ' or fewer rooms' : ' or fewer units'} would let the brief as asked fit. Keep your own brief to undo it.`;
      return { ...best.page, ...sized, adjusted: { steps: best.steps, patch: { ...sized, ...Object.assign({}, ...best.parts) }, line }, wouldFit: line };
    }
  }
  if (!best.steps.length || !best.page.options.length) {
    return first.options.length ? first : { ...first, wouldFit: `Nothing fits as asked. More storeys, a bigger plot${brief.site ? ' or more of it' : ''}, or fewer rooms would make it fit.` };
  }
  const line = `To fit your plot, these are ${best.steps.map((x) => x.label).join(', ')}. Keep your own brief to undo it.`;
  return { ...best.page, ...sized, adjusted: { steps: best.steps, patch: { ...sized, ...Object.assign({}, ...best.parts) }, line } };
}

export interface FitAdvice { label: string; patch: Partial<DesignBrief> }
/** When a home's wish list does not fit its land: up to three of the smallest changes that do, each checked. */
export function fitAdvice(plot: Plot, briefIn: DesignBrief, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): FitAdvice[] {
  const b = normaliseBrief(briefIn); if (!isHouse(b.type)) return [];
  const without = (keys: HomeRoomKey[]): Partial<DesignBrief> => keys.reduce<Partial<DesignBrief>>((p, k) => ({ ...p, ...askFor({ ...b, ...p }, k, 0) }), {});
  const asked = [...new Set(askedRooms(b).map((x) => x.key))];
  const big = (k: HomeRoomKey) => HOME_ROOMS[k].targetM2 ?? cfg.rooms[HOME_ROOMS[k].kind as 'study'].targetM2;
  const family = asked.filter((k) => HOME_ROOMS[k].group === 'family'), work = asked.filter((k) => HOME_ROOMS[k].group === 'work');
  const one = [...asked].sort((p, q) => big(q) - big(p)).slice(0, 2);
  const tries = ([
    [b.storeys < 3, b.storeys === 1 ? 'Build it on two storeys' : 'Build it on three storeys', { type: 'duplex', storeys: b.storeys + 1 }],
    [b.allEnsuite && b.bedrooms > 1, 'Let the other bedrooms share a bathroom', { allEnsuite: false }],
    ...one.map((k) => [true, `Leave out the ${HOME_ROOMS[k].name.toLowerCase()}`, without([k])]),
    [b.bedrooms > BUILDING_TYPES[b.type].bedrooms!.min + 1, `${b.bedrooms - 1} bedrooms`, { bedrooms: b.bedrooms - 1 }],
    [b.bq, "Leave out the boys' quarters", { bq: false }],
    [family.length > 1, 'Leave out the family and leisure rooms', without(family)],
    [work.length > 1, 'Keep one study of the work rooms', { ...without(work), ...askFor({ ...b, ...without(work) }, 'study', 1) }],
    [asked.length > 1, 'Only the bedrooms and living rooms', without(asked)],
    [b.parking, 'No parking in front', { parking: 0 }],
  ] as [unknown, string, Partial<DesignBrief>][]).filter(([ok]) => ok).map(([, label, patch]): FitAdvice => ({ label, patch }));
  const fits = (p: Partial<DesignBrief>) => {
    const x = normaliseBrief({ ...b, ...p });
    return generateDesigns(plot, x, cfg).designs.some((d) => d.brief.storeys === x.storeys) || (x.storeys <= 2 && remixGallery(plot, x, {}, { seed: 1, count: 1, budget: 700, cfg }).options.length > 0);
  };
  const out: FitAdvice[] = [];
  for (const t of tries) { if (out.length === 3) break; if (fits(t.patch)) out.push(t); }
  return out;
}
