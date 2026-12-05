/**
 * Plan patterns: the ideas inside real plans, never the plans themselves.
 *
 * A pattern is how a house is organised, in BuildWise's own vocabulary: how the living and sleeping zones relate
 * (`arrangement`, one of the solver's compositions), where the kitchen sits, how the bedrooms are reached, what the
 * upper floor does, the look it suits and a few mood tags. It holds no coordinates and no copied geometry. Patterns come
 * from BuildWise's own ideas library, from plans read on the web, from the marketplace's licensed plans and from a plan
 * or house a person uploads because they love it; the API turns those references into patterns with a model and checks
 * them here (`normalisePattern`).
 *
 * A remix recipe takes the arrangement from one pattern, the kitchen and bedroom planning from another and the upper
 * floor from a third. The solver then draws a new house from the recipe on the person's own plot, checked against every
 * rule like any other design. Recipes are encoded in the design id (`mix.<arrangement>.<kitchen>.<bedrooms>.<upper>`),
 * so a remix is rebuilt from its id like any solver design, title and story included.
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
  ...(i.stacked === true ? { kitchen: 'wing' as const } : i.stacked === false ? { kitchen: 'row' as const } : {}),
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

/**
 * A pattern as a model or a client sent it, checked and cleaned: only BuildWise's vocabulary, short plain text, no
 * markup. Null when it is not a usable pattern (no known arrangement, no name).
 */
export function normalisePattern(raw: unknown, source: PlanPattern['source']): PlanPattern | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const arrangement = oneOf(r.arrangement, ARRANGEMENTS);
  const name = clean(r.name, 48);
  if (!arrangement || !name) return null;
  const storeys = r.storeys === 1 || r.storeys === 2 ? r.storeys : undefined;
  const upper = storeys === 1 ? undefined : oneOf(r.upper, ['lounge', 'over-living', 'terrace'] as const);
  const tags = Array.isArray(r.tags) ? [...new Set(r.tags.map((t) => oneOf(t, PATTERN_TAGS)).filter((t): t is PatternTag => !!t))].slice(0, 5) : [];
  const moves = Array.isArray(r.moves) ? r.moves.map((m) => clean(m, 70)).filter(Boolean).slice(0, 3) : [];
  const url = source.url && /^https:\/\/[^\s]+$/.test(source.url) ? source.url.slice(0, 400) : undefined;
  const title = source.title ? clean(source.title, 120) : undefined;
  const p: PlanPattern = {
    id: `${source.kind}:${patternHash(`${url ?? title ?? ''}|${name}|${arrangement}`)}`, name,
    source: { kind: source.kind, ...(url ? { url } : {}), ...(title ? { title } : {}) },
    ...(storeys ? { storeys } : {}), arrangement,
    ...(oneOf(r.kitchen, ['wing', 'row'] as const) ? { kitchen: r.kitchen as KitchenPlan } : {}),
    ...(oneOf(r.bedrooms, ['gallery', 'lobby'] as const) ? { bedrooms: r.bedrooms as BedroomPlan } : {}),
    ...(upper ? { upper } : {}),
    ...(oneOf(r.taste, TASTE_SET) ? { taste: r.taste as Taste } : {}),
    tags, moves,
  };
  return p;
}

// ---------------------------------------------------------------- remix recipes

export interface RemixRecipe {
  arrangement: FreeParti;
  kitchen: KitchenPlan | 'any';
  bedrooms: BedroomPlan;
  upper: UpperPlan | 'none';
  /**
   * Choices that change what a person sees without changing the arrangement (brief 5.3, the layout's DNA), sorted
   * letters: `f` the house stands back behind a front garden, `s` the front door is on the side of the entrance hall,
   * `g` the house hugs one side, leaving a side garden.
   */
  knobs?: string;
}
export const RECIPE_KNOBS = ['f', 's', 'g'] as const;

const KCODE: Record<RemixRecipe['kitchen'], string> = { wing: 'w', row: 'r', any: 'a' };
const BCODE: Record<BedroomPlan, string> = { gallery: 'g', lobby: 'l' };
const UCODE: Record<RemixRecipe['upper'], string> = { lounge: 'lounge', 'over-living': 'over', terrace: 'terrace', none: 'none' };

/** The recipe's key, as it appears in a design id: `mix.offset.w.g.none`. */
export function recipeKey(r: RemixRecipe): string {
  return `mix.${r.arrangement}.${KCODE[r.kitchen]}.${BCODE[r.bedrooms]}.${UCODE[r.upper]}${r.knobs ? `.k${[...new Set(r.knobs)].sort().join('')}` : ''}`;
}

export function recipeFromKey(key: string): RemixRecipe | null {
  const m = /^mix\.([a-z-]+)\.([wra])\.([gl])\.(lounge|over|terrace|none)(?:\.k([fsg]+))?$/.exec(key);
  if (!m) return null;
  const arrangement = oneOf(m[1], ARRANGEMENTS);
  if (!arrangement) return null;
  const kitchen = (Object.keys(KCODE) as RemixRecipe['kitchen'][]).find((k) => KCODE[k] === m[2])!;
  const bedrooms = (Object.keys(BCODE) as BedroomPlan[]).find((k) => BCODE[k] === m[3])!;
  const upper = (Object.keys(UCODE) as RemixRecipe['upper'][]).find((k) => UCODE[k] === m[4])!;
  return { arrangement, kitchen, bedrooms, upper, ...(m[5] ? { knobs: m[5] } : {}) };
}

/** Every recipe a house of this many storeys can have. */
export function allRecipeKeys(storeys: 1 | 2): string[] {
  const out: string[] = [];
  for (const arrangement of ARRANGEMENTS) for (const kitchen of ['wing', 'row', 'any'] as const) for (const bedrooms of storeys === 1 ? (['gallery', 'lobby'] as const) : (['lobby'] as const)) {
    for (const upper of storeys === 2 ? (['lounge', 'over-living', 'terrace', 'none'] as const) : (['none'] as const)) out.push(recipeKey({ arrangement, kitchen, bedrooms, upper }));
  }
  return out;
}

const ARR_WORDS: Record<FreeParti, { name: string; story: string; move: string }> = {
  behind: { name: 'Quiet Wing', story: 'The living rooms face the street round the entrance hall, and the bedrooms sit behind them in a quiet wing of their own.', move: 'A day side and a night side' },
  offset: { name: 'Garden Court', story: 'The bedroom wing steps out past the living rooms into an L, wrapping a sheltered garden court both wings look onto.', move: 'An L round a private court' },
  pavilion: { name: 'Pavilion', story: 'Living and sleeping are two pavilions across a garden court, joined by a short gallery, with air and light on every side.', move: 'Two pavilions and a court' },
  'side-wing': { name: 'Long Frontage', story: 'A long, low house across the plot with the entrance in the middle: living rooms one side, bedrooms the other, every room to the garden.', move: 'Entrance at the centre' },
  'split-wings': { name: 'Split Wing', story: 'The master suite has a wing of its own beside the entrance, and the other bedrooms sit in a second wing round a garden court.', move: 'A master wing apart' },
  court: { name: 'Courtyard', story: 'The house is a ring round an open courtyard: the living room in front, the kitchen down one side, a glazed gallery down the other and the bedrooms across the back, all of them lit and cooled from the middle.', move: 'An open courtyard in the middle' },
  spine: { name: 'Garden Spine', story: 'A glazed gallery runs back through the garden, and two pavilions stand off it with a planted court between, so the rooms have garden on both sides.', move: 'Pavilions and courts along a gallery' },
  'u-court': { name: 'Garden Embrace', story: 'Two sleeping wings run back from the living rooms and hold a garden between them; a gallery along the living rooms joins the two and looks straight into it.', move: 'Two wings round a garden' },
  round: { name: 'Ring', story: 'The rooms stand in a ring round a circular court. You come in at the front and follow a glazed gallery round the garden in the middle; every room looks outwards through its own curve of wall.', move: 'A ring of rooms round a garden' },
  triangle: { name: 'Arrow', story: 'A house that narrows as it goes back: living rooms across a wide front, bedrooms on either side of a spine, and the master suite in the point with garden on three sides.', move: 'A plan that narrows to a point' },
  split: { name: 'Split Level', story: 'The living rooms stay low by the garden and the bedrooms stand half a level up behind them, joined by a short flight in a glazed link: no full staircase, and every level sees the next.', move: 'Half a level between living and sleeping' },
  comb: { name: 'Courts and Wings', story: 'For a large household: the living rooms face the street, and behind them a cross gallery leads to bedroom wings standing side by side, each cluster with its own lobby and a garden court of its own between it and the next.', move: 'Bedroom wings side by side, a court each' },
  clusters: { name: 'Family Compound', story: 'Built for a large household: the living rooms face the street, and a glazed gallery runs back through the garden with the bedrooms in clusters off it, the parents\u2019 suite in one, the children in another, relatives or guests in a third, each with its own lobby and a planted court between.', move: 'Bedroom clusters off a garden gallery' },
  forecourt: { name: 'Entry Court', story: 'You arrive through a quiet court held between two wings; the gallery beyond it opens to living rooms that lie across the back of the house, all of them facing the garden.', move: 'An arrival court between two wings' },
};
const KITCHEN_WORDS: Record<KitchenPlan, { name: string; story: string; move: string }> = {
  wing: { name: 'Kitchen Yard', story: 'The kitchen and dining room stand in their own wing on a service yard, keeping cooking and deliveries away from the front door.', move: 'A kitchen wing on a service yard' },
  row: { name: 'Open Row', story: 'Living, dining and kitchen run in one bright row across the front.', move: 'Living, dining and kitchen in one row' },
};
const BED_WORDS: Record<BedroomPlan, { name: string; story: string; move: string }> = {
  gallery: { name: 'Gallery', story: 'The bedrooms line one side of a bright gallery, so each gets light and a breeze from two sides.', move: 'Bedrooms along a gallery' },
  lobby: { name: '', story: 'Bedrooms open off a short lobby, with no long corridor.', move: 'A short bedroom lobby' },
};
const UPPER_WORDS: Record<UpperPlan, { name: string; story: string; move: string }> = {
  lounge: { name: 'Family Lounge', story: 'Upstairs, the stair arrives at a family lounge, the heart of the bedroom floor.', move: 'A family lounge at the top of the stair' },
  'over-living': { name: 'Master Above', story: 'The master suite sits above the living room with its own outlook, reached by a gallery over the entrance hall.', move: 'A master suite above the living room' },
  terrace: { name: 'Sky Terrace', story: 'The bedrooms step back behind a roof terrace laid over the single-storey living wing.', move: 'A roof terrace over the living wing' },
};

/**
 * The recipe as a design idea the solver can draw from: its parti and knobs, and a name and story put together from
 * its parts (deterministic, so a design rebuilt from its id keeps its title). Two-storey parts are dropped for one
 * storey.
 */
export function recipeIdea(r: RemixRecipe, storeys: 1 | 2): DesignIdea {
  const upper = storeys === 2 && r.upper !== 'none' ? r.upper : null;
  const parts = [upper ? UPPER_WORDS[upper].name : '', r.bedrooms === 'gallery' && storeys === 1 ? BED_WORDS.gallery.name : '', r.kitchen === 'wing' && !SPECIAL_ARRANGEMENTS.has(r.arrangement) ? KITCHEN_WORDS.wing.name : '']
    .filter(Boolean).slice(0, 1);
  const title = `${[...parts, ARR_WORDS[r.arrangement].name].join(' ')} House`;
  const story = [ARR_WORDS[r.arrangement].story, r.kitchen !== 'any' && !SPECIAL_ARRANGEMENTS.has(r.arrangement) ? KITCHEN_WORDS[r.kitchen].story : '', storeys === 1 && !SPECIAL_ARRANGEMENTS.has(r.arrangement) ? BED_WORDS[r.bedrooms].story : '', upper ? UPPER_WORDS[upper].story : ''].filter(Boolean).join(' ');
  const moves = [ARR_WORDS[r.arrangement].move, upper ? UPPER_WORDS[upper].move : r.kitchen !== 'any' ? KITCHEN_WORDS[r.kitchen].move : BED_WORDS[r.bedrooms].move].filter(Boolean);
  return {
    key: recipeKey(r), title, story, moves, parti: r.arrangement,
    ...(r.kitchen !== 'any' ? { stacked: r.kitchen === 'wing' } : {}),
    ...(storeys === 1 && r.bedrooms === 'gallery' ? { single: true } : {}),
    storeys,
    ...(upper ? { upper } : {}),
    suits: { tastes: [], priorities: [] },
  };
}

// ---------------------------------------------------------------- choosing recipes for a person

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
  if (p.source.kind === 'upload') w += 4;
  else if (p.source.kind === 'marketplace') w += 0.8;
  else if (p.source.kind === 'web') w += 0.5;
  return w;
}

export interface WeightedRecipe { recipe: RemixRecipe; key: string; weight: number; parents: PlanPattern[] }

/**
 * Every recipe a set of patterns can make for this brief, strongest first: each pattern alone, and crosses that take
 * the arrangement from one pattern, the kitchen and bedrooms from another and the upper floor from a third. A cross is
 * weighted by its parents (the mean, so a strong parent lifts a weak one) and nudged by the seed so each run leads with
 * different recipes.
 */
export function remixRecipes(patterns: PlanPattern[], prefs: PatternPrefs, storeys: 1 | 2, rng: () => number = Math.random, max = 80): WeightedRecipe[] {
  const usable = patterns.map((p) => ({ p, w: patternWeight(p, prefs, storeys) })).filter((x) => x.w > 0).sort((a, b) => b.w - a.w).slice(0, 14);
  const out = new Map<string, WeightedRecipe>();
  const add = (arr: PlanPattern, kit: PlanPattern, up: PlanPattern, weight: number) => {
    const recipe: RemixRecipe = {
      arrangement: arr.arrangement,
      kitchen: kit.kitchen ?? arr.kitchen ?? 'any',
      bedrooms: kit.bedrooms ?? arr.bedrooms ?? 'lobby',
      upper: storeys === 2 ? (up.upper ?? arr.upper ?? 'none') : 'none',
    };
    const key = recipeKey(recipe);
    const parents = [...new Map([arr, kit, up].map((p) => [p.id, p])).values()];
    const jitter = 0.85 + rng() * 0.3;
    const prev = out.get(key);
    const w = weight * jitter;
    if (!prev || prev.weight < w) out.set(key, { recipe, key, weight: w, parents: prev ? [...new Map([...prev.parents, ...parents].map((p) => [p.id, p])).values()].slice(0, 4) : parents });
  };
  for (const a of usable) for (const b of usable) for (const c of usable) {
    if (storeys === 1 && c !== b) continue; // one storey: no upper floor to borrow
    const distinct = new Set([a.p.id, b.p.id, c.p.id]).size;
    add(a.p, b.p, c.p, (a.w + b.w + c.w) / 3 + (distinct - 1) * 0.15);
  }
  return [...out.values()].sort((x, y) => y.weight - x.weight).slice(0, max);
}
