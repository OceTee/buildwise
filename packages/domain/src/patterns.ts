/**
 * Plan patterns: how a house is organised (arrangement, kitchen, bedrooms, upper floor, look, mood tags) in BuildWise's
 * own vocabulary, never coordinates or copied geometry. From the ideas library, plans read on the web, licensed
 * marketplace plans and uploads; `normalisePattern` checks what a model read. A remix recipe takes the arrangement from
 * one pattern, kitchen and bedrooms from another and the upper floor from a third; it is encoded in the design id
 * (`mix.<arrangement>.<kitchen>.<bedrooms>.<upper>`), so a remix rebuilds from its id, title and story included.
 */
import type { DesignIdea } from './ideas';
import { DESIGN_IDEAS } from './ideas';
import type { GardenSide, Priority, Purpose, Taste } from './preferences';
import type { FreeParti } from './solver';

export const ARRANGEMENTS: readonly FreeParti[] = ['behind', 'offset', 'pavilion', 'side-wing', 'split-wings', 'court', 'spine', 'u-court', 'forecourt', 'round', 'triangle', 'split', 'clusters', 'comb'];
/** The compositions that are not a block with wings. */
export const SPECIAL_ARRANGEMENTS: ReadonlySet<FreeParti> = new Set<FreeParti>(['court', 'round', 'triangle', 'split', 'spine', 'u-court', 'forecourt', 'clusters', 'comb']);
export type KitchenPlan = 'wing' | 'row';
export type BedroomPlan = 'gallery' | 'lobby';
export type UpperPlan = 'lounge' | 'over-living' | 'terrace';
/** The mood words a pattern can carry: what a person feels in the house, in plain terms. */
export const PATTERN_TAGS = ['garden', 'privacy', 'host', 'breezy', 'grand', 'compact', 'courtyard', 'family', 'light', 'calm', 'formal', 'outdoor'] as const;
export type PatternTag = (typeof PATTERN_TAGS)[number];
const TASTE_SET: readonly Taste[] = ['simple', 'modern', 'tropical', 'grand'];

export type PatternSourceKind = 'library' | 'web' | 'marketplace' | 'upload';
export interface PlanPattern {
  /** Stable id: `lib:<idea>` for the library, a hash of the source for the rest. */
  id: string;
  /** A short name in BuildWise's words ("Courtyard bungalow"), never a seller's product name. */
  name: string;
  source: { kind: PatternSourceKind; url?: string; title?: string };
  storeys?: 1 | 2;
  arrangement: FreeParti;
  kitchen?: KitchenPlan;
  bedrooms?: BedroomPlan;
  upper?: UpperPlan;
  taste?: Taste;
  tags: PatternTag[];
  /** Up to three short phrases describing what makes it work, in BuildWise's words. */
  moves: string[];
}

/** BuildWise's own ideas as patterns: the library every remix can start from, even with no web access. */
export const LIBRARY_PATTERNS: PlanPattern[] = DESIGN_IDEAS.map((i) => ({
  id: `lib:${i.key}`, name: i.title.replace(/ House$/, ''), source: { kind: 'library' as const },
  ...(i.storeys ? { storeys: i.storeys } : {}), arrangement: i.parti,
  ...(i.stacked === undefined ? {} : { kitchen: i.stacked ? 'wing' as const : 'row' as const }),
  ...(i.single ? { bedrooms: 'gallery' as const } : {}),
  ...(i.upper ? { upper: i.upper } : {}),
  taste: i.suits.tastes[0], tags: tagsOfIdea(i), moves: i.moves.slice(0, 3),
}));

function tagsOfIdea(i: DesignIdea): PatternTag[] {
  const t = new Set<PatternTag>(i.suits.priorities as PatternTag[]);
  if (i.suits.tastes.includes('tropical')) t.add('breezy');
  if (i.suits.tastes.includes('grand')) t.add('grand');
  if (i.suits.purposes?.includes('family')) t.add('family');
  if (i.parti === 'pavilion' || i.parti === 'offset' || SPECIAL_ARRANGEMENTS.has(i.parti)) t.add('courtyard');
  if (i.upper === 'terrace') t.add('outdoor');
  return [...t];
}

const clean = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/<[^>]*>/g, '').replace(/[<>`*_#[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const oneOf = <T extends string>(v: unknown, xs: readonly T[]): T | undefined => (typeof v === 'string' && (xs as readonly string[]).includes(v) ? (v as T) : undefined);

/** A small stable hash for pattern ids (FNV-1a, base 36). */
export function patternHash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

/** A pattern as a model or client sent it, cleaned to BuildWise's vocabulary and short plain text; null without a known arrangement or a name. */
export function normalisePattern(raw: unknown, source: PlanPattern['source']): PlanPattern | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const arrangement = oneOf(r.arrangement, ARRANGEMENTS);
  const name = clean(r.name, 48);
  if (!arrangement || !name) return null;
  const storeys = r.storeys === 1 || r.storeys === 2 ? r.storeys : undefined;
  const upper = storeys === 1 ? undefined : oneOf(r.upper, ['lounge', 'over-living', 'terrace'] as const);
  const kitchen = oneOf(r.kitchen, ['wing', 'row'] as const);
  const bedrooms = oneOf(r.bedrooms, ['gallery', 'lobby'] as const);
  const taste = oneOf(r.taste, TASTE_SET);
  const url = source.url && /^https:\/\/[^\s]+$/.test(source.url) ? source.url.slice(0, 400) : undefined;
  const title = source.title ? clean(source.title, 120) : undefined;
  return {
    id: `${source.kind}:${patternHash(`${url ?? title ?? ''}|${name}|${arrangement}`)}`, name,
    source: { kind: source.kind, ...(url ? { url } : {}), ...(title ? { title } : {}) },
    ...(storeys ? { storeys } : {}), arrangement, ...(kitchen ? { kitchen } : {}), ...(bedrooms ? { bedrooms } : {}), ...(upper ? { upper } : {}), ...(taste ? { taste } : {}),
    tags: Array.isArray(r.tags) ? [...new Set(r.tags.map((t) => oneOf(t, PATTERN_TAGS)).filter((t): t is PatternTag => !!t))].slice(0, 5) : [],
    moves: Array.isArray(r.moves) ? r.moves.map((m) => clean(m, 70)).filter(Boolean).slice(0, 3) : [],
  };
}

export interface RemixRecipe {
  arrangement: FreeParti;
  kitchen: KitchenPlan | 'any';
  bedrooms: BedroomPlan;
  upper: UpperPlan | 'none';
  /**
   * Choices that change what a person sees, not the arrangement (brief 5.3), sorted letters: `f` set back behind a
   * front garden, `s` front door on the side of the entrance hall, `g` hugs one side, leaving a side garden.
   */
  knobs?: string;
}

const KCODE: Record<RemixRecipe['kitchen'], string> = { wing: 'w', row: 'r', any: 'a' };
const BCODE: Record<BedroomPlan, string> = { gallery: 'g', lobby: 'l' };
const UCODE: Record<RemixRecipe['upper'], string> = { lounge: 'lounge', 'over-living': 'over', terrace: 'terrace', none: 'none' };

/** The recipe's key, as it appears in a design id: `mix.offset.w.g.none`. */
export function recipeKey(r: RemixRecipe): string {
  return `mix.${r.arrangement}.${KCODE[r.kitchen]}.${BCODE[r.bedrooms]}.${UCODE[r.upper]}${r.knobs ? `.k${[...new Set(r.knobs)].sort().join('')}` : ''}`;
}

const decode = <K extends string>(codes: Record<K, string>, c: string | undefined) => (Object.keys(codes) as K[]).find((k) => codes[k] === c)!;

export function recipeFromKey(key: string): RemixRecipe | null {
  const m = /^mix\.([a-z-]+)\.([wra])\.([gl])\.(lounge|over|terrace|none)(?:\.k([fsg]+))?$/.exec(key);
  const arrangement = m && oneOf(m[1], ARRANGEMENTS);
  if (!arrangement) return null;
  return { arrangement, kitchen: decode(KCODE, m[2]), bedrooms: decode(BCODE, m[3]), upper: decode(UCODE, m[4]), ...(m[5] ? { knobs: m[5] } : {}) };
}

/** Every recipe a house of this many storeys can have. */
export function allRecipeKeys(storeys: 1 | 2): string[] {
  const out: string[] = [];
  for (const arrangement of ARRANGEMENTS) for (const kitchen of ['wing', 'row', 'any'] as const) for (const bedrooms of storeys === 1 ? (['gallery', 'lobby'] as const) : (['lobby'] as const)) {
    for (const upper of storeys === 2 ? (['lounge', 'over-living', 'terrace', 'none'] as const) : (['none'] as const)) out.push(recipeKey({ arrangement, kitchen, bedrooms, upper }));
  }
  return out;
}

type Words = { name: string; story: string; move: string };
const w = (name: string, story: string, move: string): Words => ({ name, story, move });
const ARR_WORDS: Record<FreeParti, Words> = {
  behind: w('Quiet Wing', 'The living rooms face the street round the entrance hall, and the bedrooms sit behind them in a quiet wing of their own.', 'A day side and a night side'),
  offset: w('Garden Court', 'The bedroom wing steps out past the living rooms into an L, wrapping a sheltered garden court both wings look onto.', 'An L round a private court'),
  pavilion: w('Pavilion', 'Living and sleeping are two pavilions across a garden court, joined by a short gallery, with air and light on every side.', 'Two pavilions and a court'),
  'side-wing': w('Long Frontage', 'A long, low house across the plot with the entrance in the middle: living rooms one side, bedrooms the other, every room to the garden.', 'Entrance at the centre'),
  'split-wings': w('Split Wing', 'The master suite has a wing of its own beside the entrance, and the other bedrooms sit in a second wing round a garden court.', 'A master wing apart'),
  court: w('Courtyard', 'The house is a ring round an open courtyard: the living room in front, the kitchen down one side, a glazed gallery down the other and the bedrooms across the back, all of them lit and cooled from the middle.', 'An open courtyard in the middle'),
  spine: w('Garden Spine', 'A glazed gallery runs back through the garden, and two pavilions stand off it with a planted court between, so the rooms have garden on both sides.', 'Pavilions and courts along a gallery'),
  'u-court': w('Garden Embrace', 'Two sleeping wings run back from the living rooms and hold a garden between them; a gallery along the living rooms joins the two and looks straight into it.', 'Two wings round a garden'),
  round: w('Ring', 'The rooms stand in a ring round a circular court. You come in at the front and follow a glazed gallery round the garden in the middle; every room looks outwards through its own curve of wall.', 'A ring of rooms round a garden'),
  triangle: w('Arrow', 'A house that narrows as it goes back: living rooms across a wide front, bedrooms on either side of a spine, and the master suite in the point with garden on three sides.', 'A plan that narrows to a point'),
  split: w('Split Level', 'The living rooms stay low by the garden and the bedrooms stand half a level up behind them, joined by a short flight in a glazed link: no full staircase, and every level sees the next.', 'Half a level between living and sleeping'),
  comb: w('Courts and Wings', 'For a large household: the living rooms face the street, and behind them a cross gallery leads to bedroom wings standing side by side, each cluster with its own lobby and a garden court of its own between it and the next.', 'Bedroom wings side by side, a court each'),
  clusters: w('Family Compound', 'Built for a large household: the living rooms face the street, and a glazed gallery runs back through the garden with the bedrooms in clusters off it, the parents\u2019 suite in one, the children in another, relatives or guests in a third, each with its own lobby and a planted court between.', 'Bedroom clusters off a garden gallery'),
  forecourt: w('Entry Court', 'You arrive through a quiet court held between two wings; the gallery beyond it opens to living rooms that lie across the back of the house, all of them facing the garden.', 'An arrival court between two wings'),
};
const KITCHEN_WORDS: Record<KitchenPlan, Words> = {
  wing: w('Kitchen Yard', 'The kitchen and dining room stand in their own wing on a service yard, keeping cooking and deliveries away from the front door.', 'A kitchen wing on a service yard'),
  row: w('Open Row', 'Living, dining and kitchen run in one bright row across the front.', 'Living, dining and kitchen in one row'),
};
const BED_WORDS: Record<BedroomPlan, Words> = {
  gallery: w('Gallery', 'The bedrooms line one side of a bright gallery, so each gets light and a breeze from two sides.', 'Bedrooms along a gallery'),
  lobby: w('', 'Bedrooms open off a short lobby, with no long corridor.', 'A short bedroom lobby'),
};
const UPPER_WORDS: Record<UpperPlan, Words> = {
  lounge: w('Family Lounge', 'Upstairs, the stair arrives at a family lounge, the heart of the bedroom floor.', 'A family lounge at the top of the stair'),
  'over-living': w('Master Above', 'The master suite sits above the living room with its own outlook, reached by a gallery over the entrance hall.', 'A master suite above the living room'),
  terrace: w('Sky Terrace', 'The bedrooms step back behind a roof terrace laid over the single-storey living wing.', 'A roof terrace over the living wing'),
};

/**
 * The recipe as a design idea the solver can draw from, its name and story put together from its parts
 * (deterministic, so a design rebuilt from its id keeps its title). Two-storey parts are dropped for one storey.
 */
export function recipeIdea(r: RemixRecipe, storeys: 1 | 2): DesignIdea {
  const upper = storeys === 2 && r.upper !== 'none' ? r.upper : null;
  const special = SPECIAL_ARRANGEMENTS.has(r.arrangement);
  const arr = ARR_WORDS[r.arrangement];
  const part = [upper ? UPPER_WORDS[upper].name : '', r.bedrooms === 'gallery' && storeys === 1 ? BED_WORDS.gallery.name : '', r.kitchen === 'wing' && !special ? KITCHEN_WORDS.wing.name : '']
    .filter(Boolean).slice(0, 1);
  return {
    key: recipeKey(r), title: `${[...part, arr.name].join(' ')} House`,
    story: [arr.story, r.kitchen !== 'any' && !special ? KITCHEN_WORDS[r.kitchen].story : '', storeys === 1 && !special ? BED_WORDS[r.bedrooms].story : '', upper ? UPPER_WORDS[upper].story : ''].filter(Boolean).join(' '),
    moves: [arr.move, upper ? UPPER_WORDS[upper].move : r.kitchen !== 'any' ? KITCHEN_WORDS[r.kitchen].move : BED_WORDS[r.bedrooms].move].filter(Boolean),
    parti: r.arrangement,
    ...(r.kitchen !== 'any' ? { stacked: r.kitchen === 'wing' } : {}),
    ...(storeys === 1 && r.bedrooms === 'gallery' ? { single: true } : {}),
    storeys,
    ...(upper ? { upper } : {}),
    suits: { tastes: [], priorities: [] },
  };
}

const SOURCE_WEIGHT: Record<PatternSourceKind, number> = { upload: 4, marketplace: 0.8, web: 0.5, library: 0 };

export interface PatternPrefs { taste?: Taste | null; priorities?: Priority[]; purpose?: Purpose | null; gardenSide?: GardenSide | null }

/** How well a pattern suits the person: its look, its mood tags, and how it came to us (their own upload counts most). */
export function patternWeight(p: PlanPattern, prefs: PatternPrefs = {}, storeys: 1 | 2 = 1): number {
  if (p.storeys && p.storeys !== storeys) return 0;
  let w = 1;
  if (prefs.taste && p.taste === prefs.taste) w += 1.5;
  if (prefs.taste === 'tropical' && p.tags.includes('breezy')) w += 1;
  if (prefs.taste === 'grand' && (p.tags.includes('grand') || p.tags.includes('formal'))) w += 1;
  for (const pr of prefs.priorities ?? []) if (p.tags.includes(pr)) w += 1.2;
  if (prefs.purpose === 'family' && p.tags.includes('family')) w += 0.6;
  return w + (SOURCE_WEIGHT[p.source.kind] ?? 0);
}

export interface WeightedRecipe { recipe: RemixRecipe; key: string; weight: number; parents: PlanPattern[] }

/**
 * Every recipe a set of patterns can make, strongest first: each pattern alone and every cross (arrangement, kitchen
 * and bedrooms, upper floor), weighted by the mean of its parents and nudged by the seed so each run leads differently.
 */
export function remixRecipes(patterns: PlanPattern[], prefs: PatternPrefs, storeys: 1 | 2, rng: () => number = Math.random, max = 80): WeightedRecipe[] {
  const usable = patterns.map((p) => ({ p, w: patternWeight(p, prefs, storeys) })).filter((x) => x.w > 0).sort((a, b) => b.w - a.w).slice(0, 14);
  const out = new Map<string, WeightedRecipe>();
  const byId = (ps: PlanPattern[]) => [...new Map(ps.map((p) => [p.id, p])).values()];
  const add = (arr: PlanPattern, kit: PlanPattern, up: PlanPattern, weight: number) => {
    const recipe: RemixRecipe = {
      arrangement: arr.arrangement,
      kitchen: kit.kitchen ?? arr.kitchen ?? 'any',
      bedrooms: kit.bedrooms ?? arr.bedrooms ?? 'lobby',
      upper: storeys === 2 ? (up.upper ?? arr.upper ?? 'none') : 'none',
    };
    const key = recipeKey(recipe);
    const parents = byId([arr, kit, up]);
    const w = weight * (0.85 + rng() * 0.3);
    const prev = out.get(key);
    if (!prev || prev.weight < w) out.set(key, { recipe, key, weight: w, parents: prev ? byId([...prev.parents, ...parents]).slice(0, 4) : parents });
  };
  for (const a of usable) for (const b of usable) for (const c of usable) {
    if (storeys === 1 && c !== b) continue; // one storey: no upper floor to borrow
    const distinct = new Set([a.p.id, b.p.id, c.p.id]).size;
    add(a.p, b.p, c.p, (a.w + b.w + c.w) / 3 + (distinct - 1) * 0.15);
  }
  return [...out.values()].sort((x, y) => y.weight - x.weight).slice(0, max);
}
