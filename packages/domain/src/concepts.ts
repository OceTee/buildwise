/**
 * Concept options: up to three designs for a plot and brief that differ in plan or massing (never palette swaps), each
 * with a measured reason to choose it; plus how the person's choices shaped a design and the revision planner.
 * Deterministic, on the same generator and checks as the rest of the engine.
 */
import { livable } from './design-walk';
import { bedroomLine, doorBetween, mainBedrooms } from './links';
import { planningAnalysis } from './adjacency';
import { BUILDING_TYPES, FEATURES, isHouse, type FeatureKey } from './building';
import { DEFAULT_DESIGN_CONFIG, candidateDesigns, conceptFor, generateDesigns, normaliseBrief, type Design, type DesignBrief, type DesignConcept, type DesignConfig, type Plot, type Room, type RoomKind } from './design';
import { PRIORITIES, TASTES, type BriefRevision, type Preferences, type Priority } from './preferences';
import { findDesign, freeDesigns } from './solver';
import { bends, blockArea, groundRects, roomArea, trueArea } from './shape';
import { areaOf, plural, r1, sumOf } from './num';
import { boundsOf, frontDoor, houseBlocks } from './geom';


export type MassingForm = 'compact' | 'forward' | 'L' | 'T' | 'pavilion' | 'side' | 'wings' | 'block';

export interface ConceptMetrics {
  footprintM2: number; grossFloorM2: number; coveragePct: number;
  openM2: number; openPct: number;
  /** Open ground behind the building. */
  gardenM2: number;
  /** Verandas, pergolas, porches, loggias and balconies. */
  outdoorRoomM2: number;
  /** Halls, landings and stairs. */
  circulationPct: number;
  /** Ground-floor living, dining and lounges. */
  livingM2: number;
  /** 0–100: bedrooms away from the street, in their own wing, with the outdoor room behind the house. */
  privacy: number;
  /** Bedrooms, and those behind the front rooms. */
  beds: number; bedsAway: number;
  /** 0–100: a recessed or projecting entrance, a porch or canopy, a wing beside the door, a proper hall. */
  arrival: number;
  relations: { works: number; conflicts: number; score: number };
  blocks: number;
  form: MassingForm;
}

const PUBLIC: ReadonlySet<RoomKind> = new Set(['living', 'living-kitchen', 'dining', 'lounge']);
const CIRC: ReadonlySet<RoomKind> = new Set(['corridor', 'stair', 'lift']);

export function massingForm(d: Design): MassingForm {
  const house = houseBlocks(d);
  if (!isHouse(d.brief.type)) return 'block';
  // One block along one boundary with the rest of the width left open is a side-garden house.
  if (house.length <= 1) { const b = house[0]; return b && d.storeys > 1 && b.d >= b.w * 1.05 && d.envelope.w - b.w >= 3 ? 'side' : 'compact'; }
  const tall = Math.max(...house.map((b) => b.storeys));
  if (house.some((b) => b.storeys < tall)) return 'pavilion';
  // A wing that stands wholly behind the rest: past both sides of what is in front is a T, past one an L.
  const back = house.find((b) => house.every((o) => o === b || o.y + o.d <= b.y + 1e-3));
  if (back) {
    const front = house.filter((b) => b !== back);
    const { x0, x1 } = boundsOf(front);
      const left = x0 - back.x >= 0.6, right = back.x + back.w - x1 >= 0.6;
    if (left || right) return left && right ? 'T' : 'L';
  }
  const frontY = Math.min(...house.map((b) => b.y));
  return house.some((b) => b.y - frontY >= 1) ? 'forward' : 'wings';
}

export function conceptMetrics(d: Design): ConceptMetrics {
  const plotM2 = d.plot.widthM * d.plot.depthM;
  const built = sumOf(d.blocks, (b) => blockArea(d, b));
  const house = houseBlocks(d);
  const { y0: frontY, y1: rear } = boundsOf(house);
  const depth = Math.max(1, rear - frontY);
  const area = (rs: Room[]) => sumOf(rs, (r) => roomArea(d, r));
  const floor = area(d.rooms);
  const beds = mainBedrooms(d); const bedsAway = beds.filter((r) => r.y >= frontY + 3).length;
  const outdoor = d.elements.filter((e) => ['veranda', 'pergola', 'porch', 'balcony'].includes(e.kind));
  const has = (k: string) => d.elements.some((e) => e.kind === k);
  // Privacy: bedrooms set back from the street front, far down the plot, in a wing of their own.
  const away = beds.length ? bedsAway / beds.length : 0;
  const deep = beds.length ? sumOf(beds, (r) => (r.y + r.d / 2 - frontY) / depth) / beds.length : 0;
  const wing = house.some((b) => /bedroom wing/i.test(b.name)) ? 1 : 0;
  const rearRoom = outdoor.some((e) => e.storey === 0 && e.y + e.d / 2 > frontY + depth * 0.6) ? 1 : 0;
  const privacy = Math.round(100 * Math.min(1, 0.45 * away + 0.3 * deep + 0.15 * wing + 0.1 * rearRoom));
  // Arrival: where the front door sits against the building's front, and what frames it.
  const door = frontDoor(d);
  const recess = door?.dir === 'h' ? door.at - frontY : 0;
  const hall = door && d.rooms.find((r) => r.id === door.roomId); const hallM2 = hall ? roomArea(d, hall) : 0;
  const forward = house.length > 1 && house.some((b) => Math.abs(b.y - frontY) < 1e-6) && house.some((b) => b.y - frontY >= 1);
  const arrival = Math.min(100, Math.round((recess >= 1 ? 30 : 0) + (forward ? 25 : 0) + (has('porch') ? 20 : has('canopy') ? 12 : 0)
    + (has('feature-wall') ? 10 : 0) + (hallM2 >= 8 ? 15 : hallM2 >= 4 ? 8 : 0)));
  const rel = planningAnalysis(d.rooms);
  const back = bends(d.shape) ? Math.max(...groundRects(d).filter((r) => r.kind === 'house').map((r) => r.y + r.d)) : rear;
  return {
    footprintM2: r1(d.metrics.footprintM2), grossFloorM2: r1(d.metrics.grossFloorM2), coveragePct: d.metrics.coveragePct,
    openM2: r1(plotM2 - built), openPct: Math.round(((plotM2 - built) / plotM2) * 100),
    gardenM2: r1(Math.max(0, (d.plot.depthM - back) * d.plot.widthM - sumOf(d.blocks.filter((b) => b.kind === 'outbuilding'), areaOf))),
    outdoorRoomM2: r1(sumOf(outdoor, (e) => trueArea(d.shape, e))),
    circulationPct: floor ? Math.round((area(d.rooms.filter((r) => CIRC.has(r.kind))) / floor) * 100) : 0,
    livingM2: r1(area(d.rooms.filter((r) => r.storey === 0 && house.some((b) => b.id === r.block) && PUBLIC.has(r.kind)))),
    privacy, arrival, beds: beds.length, bedsAway,
    relations: { works: rel.good.length, conflicts: rel.bad.length, score: rel.score },
    blocks: house.length,
    form: massingForm(d),
  };
}


const CELL = 0.5;
type Cells = { x: number; y: number; w: number; d: number; value: number }[];

/** Zone of a room for comparing plans: 1 living, 2 bedrooms, 3 kitchen and stores, 4 wet rooms, 5 halls and stairs. */
const zoneOf = (k: RoomKind): number => (PUBLIC.has(k) ? 1 : k === 'bedroom' || k === 'master' || k === 'study' ? 2 : CIRC.has(k) ? 5
  : k === 'bathroom' || k === 'ensuite' || k === 'wc' || k === 'toilets' ? 4 : k === 'kitchen' || k === 'store' || k === 'laundry' ? 3 : 6);

function raster(plot: Plot, rects: Cells, mirror = false): Uint8Array {
  const nx = Math.ceil(plot.widthM / CELL); const ny = Math.ceil(plot.depthM / CELL);
  const v = new Uint8Array(nx * ny);
  for (const r of rects) {
    const x = mirror ? plot.widthM - r.x - r.w : r.x;
    const i0 = Math.max(0, Math.round(x / CELL)); const i1 = Math.min(nx, Math.round((x + r.w) / CELL));
    const j0 = Math.max(0, Math.round(r.y / CELL)); const j1 = Math.min(ny, Math.round((r.y + r.d) / CELL));
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) v[j * nx + i] = Math.max(v[j * nx + i]!, r.value);
  }
  return v;
}
/** Share of the cells either design occupies where the two differ. */
function differ(a: Uint8Array, b: Uint8Array): number {
  let either = 0, diff = 0;
  for (let k = 0; k < a.length; k++) if (a[k] || b[k]) { either++; if (a[k] !== b[k]) diff++; }
  return either ? diff / either : 0;
}
const massRects = (d: Design) => houseBlocks(d).map((b) => ({ ...b, value: b.storeys }));
const planRects = (d: Design) => d.rooms.filter((r) => r.storey === 0).map((r) => ({ ...r, value: zoneOf(r.kind) }));
/** 0–1 apart on a raster of the plot; a mirror image scores 0. */
function apart(a: Design, b: Design, rects: (d: Design) => Cells): number {
  const g = raster(a.plot, rects(a));
  return Math.min(differ(g, raster(a.plot, rects(b))), differ(g, raster(a.plot, rects(b), true)));
}

/** Volumes: storeys per cell. */
export function massingDistance(a: Design, b: Design): number { return apart(a, b, massRects); }
/** Ground-floor plans: which kind of room stands where. */
export function planDistance(a: Design, b: Design): number { return apart(a, b, planRects); }
export const DISTINCT = { massing: 0.14, plan: 0.4 };
/** Two designs a person could tell apart with names and finishes hidden. */
export function distinctDesigns(a: Design, b: Design): boolean {
  return massingDistance(a, b) >= DISTINCT.massing || planDistance(a, b) >= DISTINCT.plan;
}


export interface ConceptOption {
  design: Design;
  title: string;
  /** Why to choose it over the others: measured, never decorative. */
  tag: string;
  reason: string;
  tradeoff: string;
  points: string[];
  metrics: ConceptMetrics;
}
export interface ConceptSet { options: ConceptOption[]; /** Why there are fewer than three, when there are. */ note: string | null; considered: number }

const FORM_TITLE: Record<MassingForm, string> = { compact: 'Compact House', forward: 'Forecourt House', L: 'Garden Wing House', T: 'Three-Wing House', pavilion: 'Pavilion House', side: 'Side Garden House', wings: 'Wing House', block: '' };

const FREE_TITLE: Record<string, string> = {
  'Sleeping wing behind': 'Garden Hall House', 'Offset bedroom wing': 'Garden L House', 'Two pavilions': 'Twin Pavilion House',
  'Side bedroom wing': 'Long Frontage House', 'Split bedroom wings': 'Split Wing House',
};
function titleOf(d: Design, form: MassingForm): string {
  // An AI's title (designer or architect) is the design's name.
  if (d.concept?.title) return d.concept.title;
  if (d.typology === 'ai') return d.name;
  // Non-house buildings are named by type and plan ("Hotel: deep plan"), never as houses.
  if (form === 'block') return `${BUILDING_TYPES[d.brief.type].label}: ${d.name.charAt(0).toLowerCase()}${d.name.slice(1)}`;
  if (d.id.startsWith('hub-hosting-') || d.id.startsWith('hub-entry-court-')) return d.name;
  // The solver's concepts are named for how they are composed, not for the engine's families.
  if (d.id.startsWith('free-')) return FREE_TITLE[d.name] ?? d.name;
  if (/narrow/i.test(d.name) && form !== 'side') return 'Town House';
  return FORM_TITLE[form] || d.name;
}

/** The one name a design goes by everywhere (card, project record, design page, drawings). */
export function conceptTitle(d: Design): string {
  return titleOf(d, conceptMetrics(d).form);
}

/** The AI's concept, else the engine's story under the design's own name. */
export function designConcept(d: Design): DesignConcept {
  return d.concept ?? { ...conceptFor(d), title: conceptTitle(d) };
}

const sizeOf = (p: Plot) => `${r1(p.widthM)} × ${r1(p.depthM)} m`;
type Measure = { key: string; tag: string; value: (m: ConceptMetrics) => number; win: (m: ConceptMetrics, others: ConceptMetrics[]) => string; lose: (m: ConceptMetrics, best: ConceptMetrics) => string };
const MEASURES: Measure[] = [
  { key: 'outdoor', tag: 'More outdoor living', value: (m) => m.outdoorRoomM2,
    win: (m) => `${m.outdoorRoomM2} m² of covered outdoor room: terraces, verandas and balconies you can sit out on in the rain.`,
    lose: (m, b) => `Less covered outdoor room (${m.outdoorRoomM2} m² against ${b.outdoorRoomM2} m²).` },
  { key: 'privacy', tag: 'More privacy', value: (m) => m.privacy,
    win: (m) => `${m.bedsAway} of the ${m.beds} bedrooms sit behind the front rooms, away from the street${m.form === 'L' || m.form === 'T' ? ', in a wing of their own' : ''}.`,
    lose: () => 'Bedrooms are closer to the street than in the other options.' },
  { key: 'open', tag: 'More room on the plot', value: (m) => m.openM2,
    win: (m, o) => { const more = o.length ? Math.round(m.openM2 - Math.max(...o.map((x) => x.openM2))) : 0; return `The smallest footprint: ${m.openPct}% of the plot (${Math.round(m.openM2)} m²) stays open${more >= 1 ? `, about ${more} m² more than the next` : ''}, for a garden, a pool or a later extension.`; },
    lose: (m, b) => `Covers more of the plot (${m.coveragePct}% against ${b.coveragePct}%).` },
  { key: 'arrival', tag: 'A stronger arrival', value: (m) => m.arrival,
    win: () => 'The strongest entrance of the options: set in a recess or beside a projecting wing, under a porch or canopy, not at a flat wall.',
    lose: () => 'A plainer front than the other options.' },
  { key: 'cost', tag: 'Lower cost', value: (m) => -m.grossFloorM2,
    win: (m, o) => { const less = o.length ? Math.round(Math.min(...o.map((x) => x.grossFloorM2)) - m.grossFloorM2) : 0; return `The least floor to build: ${Math.round(m.grossFloorM2)} m²${less >= 1 ? `, ${less} m² less than the next` : ''}.`; },
    lose: (m, b) => `More floor to build (${Math.round(m.grossFloorM2)} m² against ${Math.round(b.grossFloorM2)} m²), so it costs more.` },
  { key: 'host', tag: 'More room to host', value: (m) => m.livingM2,
    win: (m) => `${Math.round(m.livingM2)} m² of living and dining on the ground floor.`,
    lose: (m, b) => `Smaller living and dining rooms (${Math.round(m.livingM2)} m² against ${Math.round(b.livingM2)} m²).` },
  { key: 'hall', tag: 'Less hallway', value: (m) => -m.circulationPct,
    win: (m) => `Only ${m.circulationPct}% of the floor is hall, landing and stair.`,
    lose: (m, b) => `More of the floor goes to halls and stairs (${m.circulationPct}% against ${b.circulationPct}%).` },
];

/** Fit to the person's taste and priorities, on top of the engine's review score. */
export function preferenceFit(m: ConceptMetrics, all: ConceptMetrics[], prefs: Pick<Preferences, 'taste' | 'priorities' | 'purpose'>): number {
  const norm = (f: (x: ConceptMetrics) => number) => { const xs = all.map(f); const lo = Math.min(...xs); const hi = Math.max(...xs); return hi - lo < 1e-6 ? 0.5 : (f(m) - lo) / (hi - lo); };
  const has = (p: Priority) => prefs.priorities.includes(p); const { taste } = prefs;
  let s = 0;
  if (has('garden')) s += 14 * norm((x) => x.gardenM2) + 6 * norm((x) => x.openM2);
  if (has('privacy')) s += 20 * (m.privacy / 100);
  if (has('host')) s += 15 * norm((x) => x.livingM2) + 5 * norm((x) => x.outdoorRoomM2);
  // Taste never rewards floor area: grand is arrival and living space, simple and rental are economy.
  if (taste === 'grand') s += 14 * (m.arrival / 100) + 6 * norm((x) => x.livingM2 / Math.max(1, x.grossFloorM2));
  if (taste === 'modern') s += 8 * (m.arrival / 100);
  if (taste === 'tropical') s += 10 * norm((x) => x.outdoorRoomM2) + 4 * norm((x) => x.openM2);
  if (taste === 'simple') s += 10 * norm((x) => -x.grossFloorM2);
  if (prefs.purpose === 'tenants') s += 8 * norm((x) => -x.grossFloorM2) + 4 * norm((x) => -x.circulationPct);
  return s;
}

const FORM_POINT: Partial<Record<MassingForm, string>> = {
  side: 'One deep block along one boundary: the whole other side of the plot is garden, and every room looks onto it.',
  forward: 'The living room steps forward as its own wing, and you arrive in the recess beside it.',
  L: 'A bedroom wing runs out into the garden, making an L round a side terrace.',
  T: 'The living room steps forward and the back wing runs past both sides: three volumes, not one box.',
  pavilion: 'The living room is its own single-storey pavilion in front of the taller house.',
};
function pointsOf(d: Design, m: ConceptMetrics): string[] {
  const out: string[] = [];
  // The solver's own concepts say their idea in their own words (their massing can read like an engine form's).
  const free = d.id.startsWith('free-');
  if (d.id.startsWith('hub-entry-court-') || free) out.push(d.blurb);
  else if (m.form === 'compact') out.push('One compact block: the simplest to build and roof.');
  if (!free) {
    if (FORM_POINT[m.form]) out.push(FORM_POINT[m.form]!);
    if (m.form === 'block' || m.form === 'wings') out.push(d.blurb.split('. ')[0]!.replace(/\.$/, '') + '.');
  }
  const terrace = d.elements.find((e) => ['veranda', 'pergola'].includes(e.kind) && e.storey === 0);
  if (terrace) out.push(`${terrace.label ?? 'Garden terrace'}: ${r1(terrace.w)} × ${r1(terrace.d)} m of shaded outdoor room.`);
  if (d.elements.some((e) => e.label === 'Loggia')) out.push('A covered loggia upstairs, in front of a bedroom.');
  const line = isHouse(d.brief.type) && bedroomLine(d);
  if (line) out.push(`${line[0]!.toUpperCase()}${line.slice(1)}.`);
  out.push(`${m.openPct}% of the plot stays open; ${m.circulationPct}% of the floor is hall and stair.`);
  return out.slice(0, 4);
}

export interface ConceptSetOptions {
  max?: number; cfg?: DesignConfig;
  /** An AI designer's designs, already checked: considered first. */ extra?: Design[];
  /** Seed for the free-form solver's new concepts. */ seed?: number;
  /** Designs already shown: nothing too close to one is offered again. */ avoidIds?: string[];
}

/** Up to three checked concepts, best fit first, every pair distinct; when fewer, the note says why. */
export function conceptSet(plot: Plot, briefIn: Partial<DesignBrief>, prefs: Pick<Preferences, 'taste' | 'priorities' | 'purpose'>, opts: ConceptSetOptions = {}): ConceptSet {
  const cfg = opts.cfg ?? DEFAULT_DESIGN_CONFIG; const max = opts.max ?? 3;
  const wants = (p: Priority) => prefs.priorities.includes(p);
  const matching = candidateDesigns(plot, briefIn, cfg).filter((d) => !d.id.startsWith('hub-hosting-') || wants('host'));
  const engine = matching.length ? matching : generateDesigns(plot, briefIn, cfg).designs;
  const fresh = opts.seed !== undefined ? freeDesigns(plot, briefIn, { seed: opts.seed, cfg, tries: 200, count: 10, prefs }) : [];
  const avoid = (opts.avoidIds ?? []).map((id) => findDesign(plot, briefIn, id, cfg)).filter((d): d is Design => !!d);
  const checked = [...(opts.extra ?? []), ...fresh, ...engine].filter((d) => d.checks.every((c) => c.status !== 'fail'));
  // Homes the walk-through could live in, unless none is; and none too close to one already shown, unless none is.
  const lived = checked.filter(livable); const passing = lived.length ? lived : checked;
  const unseen = passing.filter((d) => !avoid.some((a) => a.id === d.id || !distinctDesigns(a, d)));
  const seen = new Set<string>();
  const designs = (unseen.length ? unseen : passing).filter((d) => !seen.has(d.id) && !!seen.add(d.id));
  if (!designs.length) return { options: [], note: generateDesigns(plot, briefIn, cfg).notes[0] ?? 'Nothing fits this plot with this brief.', considered: 0 };
  const metrics = new Map(designs.map((d) => [d.id, conceptMetrics(d)]));
  const all = [...metrics.values()];
  const prefScore = new Map(designs.map((d) => [d.id, preferenceFit(metrics.get(d.id)!, all, prefs)]));
  // An AI designer's designs lead, then (asked for new ideas) the solver's, then review score plus fit.
  const fit = (d: Design) => d.review.score + 2 * prefScore.get(d.id)! + (fresh.includes(d) ? 6 : 0) + (opts.extra?.includes(d) ? 1000 : 0);
  const courtWanted = prefs.taste === 'tropical' || wants('privacy') || wants('garden');
  // The largest set whose every pair differs, best fit and most varied (a greedy pick can keep a near-twin of its
  // first choice and lose the option that differs most).
  const top = [...designs].sort((a, b) => fit(b) - fit(a)).slice(0, 8);
  const apartBy = top.map((a) => top.map((b) => [massingDistance(a, b), planDistance(a, b)] as const));
  const titles = top.map((d) => titleOf(d, metrics.get(d.id)!.form));
  let best: { idx: number[]; score: number } = { idx: top.length ? [0] : [], score: -Infinity };
  const consider = (idx: number[]) => {
    let min = 1, same = 0;
    for (let p = 0; p < idx.length; p++) for (let q = p + 1; q < idx.length; q++) {
      const i = idx[p]!, j = idx[q]!; const [mass, plan] = apartBy[i]![j]!;
      if (!(mass >= DISTINCT.massing || plan >= DISTINCT.plan)) return;
      min = Math.min(min, Math.max(mass, plan * (DISTINCT.massing / DISTINCT.plan)));
      // Three ideas, not one idea three times.
      if (titles[i] === titles[j]) same++;
    }
    const court = courtWanted && idx.some((k) => top[k]!.id.startsWith('hub-entry-court-')) ? 18 : 0;
    const score = idx.length * 1000 - same * 400 + sumOf(idx, (k) => fit(top[k]!)) / idx.length + Math.max(...idx.map((k) => prefScore.get(top[k]!.id)!))
      + court + (idx.length > 1 ? 60 * min : 0);
    if (score > best.score) best = { idx, score };
  };
  for (let a = 0; a < top.length; a++) {
    consider([a]);
    for (let b = a + 1; b < top.length && max >= 2; b++) {
      consider([a, b]);
      for (let c = b + 1; c < top.length && max >= 3; c++) consider([a, b, c]);
    }
  }
  const chosen = best.idx.map((k) => top[k]!);
  const ms = chosen.map((d) => metrics.get(d.id)!);
  const scales = MEASURES.map((k) => { const vs = ms.map(k.value); return { k, vs, range: Math.max(...vs) - Math.min(...vs) }; });
  // Each option gets the measure it leads the others on by the widest margin; no two share one.
  const pairs: { i: number; k: Measure; adv: number }[] = [];
  if (chosen.length > 1) ms.forEach((_, i) => {
    for (const { k, vs, range } of scales) {
      if (range < 1e-6) continue;
      const boost = wants(k.key === 'open' ? 'garden' : (k.key as Priority)) ? 0.15 : 0;
      pairs.push({ i, k, adv: (vs[i]! - Math.max(...vs.filter((_, j) => j !== i))) / range + boost });
    }
  });
  const tagOf = new Map<number, Measure>(); const used = new Set<string>();
  for (const p of pairs.sort((a, b) => b.adv - a.adv)) {
    if (p.adv <= 0 || tagOf.has(p.i) || used.has(p.k.key)) continue;
    tagOf.set(p.i, p.k); used.add(p.k.key);
  }
  const options = chosen.map((d, i): ConceptOption => {
    const m = ms[i]!; const others = ms.filter((_, j) => j !== i); const k = tagOf.get(i);
    // The trade-off: the measure it trails the best of the others on by most.
    let worst: { k: Measure; gap: number; best: ConceptMetrics } | null = null;
    if (others.length) for (const { k: q, range } of scales) {
      if (range < 1e-6) continue;
      const best = [...others].sort((a, b) => q.value(b) - q.value(a))[0]!;
      const gap = (q.value(best) - q.value(m)) / range;
      if (gap > 0 && (!worst || gap > worst.gap)) worst = { k: q, gap, best };
    }
    return {
      design: d, metrics: m, title: titleOf(d, m.form),
      tag: k ? k.tag : chosen.length > 1 ? 'The balanced plan' : 'Fits your plot',
      reason: k ? k.win(m, others) : chosen.length > 1 ? 'Sits between the other options on every measure: no strong trade-off either way.' : d.blurb,
      tradeoff: worst ? worst.k.lose(m, worst.best) : '',
      points: pointsOf(d, m),
    };
  });
  // Two options never share a name: a second one of the same form carries the engine's name for it.
  options.forEach((o, i) => {
    if (options.findIndex((x) => x.title === o.title) >= i) return;
    const alt = `${o.title} (${o.design.name.toLowerCase()})`;
    o.title = options.some((x) => x.title === alt) || o.design.name === options.find((x) => x.title === o.title)?.design.name
      ? `${o.title}, ${Math.round(o.design.metrics.grossFloorM2)} m²` : alt;
  });
  const n = options.length;
  const note = n < max ? designs.length <= n
    ? `Only ${n === 1 ? 'one layout passes' : `${n} layouts pass`} every check on this ${sizeOf(plot)} plot with this brief. A wider plot, fewer rooms or another storey would open up more.`
    : `${designs.length} layouts pass every check here, but only ${n === 1 ? 'one is' : `${n} are`} different enough to be a real choice; the rest are variations of ${n === 1 ? 'it' : 'these'}.`
    : null;
  return { options, note, considered: designs.length };
}


export interface Shaped { choice: string; effect: string }

/** Two or three of the person's choices and what each really did in this design. */
export function shapedBy(d: Design, prefs: Preferences, m: ConceptMetrics = conceptMetrics(d)): Shaped[] {
  const out: Shaped[] = [];
  const count = (kind: string) => d.elements.filter((e) => e.kind === kind).length;
  if (prefs.taste) {
    const verandas = count('veranda'), screens = count('screen'), tall = d.rooms.filter((r) => r.glazing === 'full-height').length;
    const bits = [d.roof.kind === 'hidden' ? 'a roof hidden behind a parapet' : d.roof.kind === 'flat' ? 'a flat roof' : `a ${d.roof.kind} roof with ${d.roof.overhangM >= 0.6 ? 'deep' : 'modest'} eaves`];
    if (verandas) bits.push(verandas > 1 ? `${verandas} verandas` : 'a veranda');
    else if (count('pergola')) bits.push('a pergola terrace');
    if (screens > 1) bits.push(`${screens} louvre screens`);
    if (count('porch')) bits.push('an entrance porch on columns'); else if (count('canopy')) bits.push('a crisp entrance canopy');
    if (count('feature-wall')) bits.push('a stone feature wall by the door');
    if (tall) bits.push(`floor-to-ceiling glass in ${plural(tall, 'room')}`);
    out.push({ choice: `${prefs.tasteChosenForMe ? 'Kọ́léNest chose' : 'You chose'} ${TASTES[prefs.taste].label}`, effect: `${bits.slice(0, 4).join(', ')}.`.replace(/^./, (c) => c.toUpperCase()) });
  }
  for (const p of prefs.priorities) {
    if (p === 'garden') out.push({ choice: `You asked for a ${PRIORITIES.garden.label.toLowerCase()}`, effect: `${m.openPct}% of your plot (${Math.round(m.openM2)} m²) stays open, ${Math.round(m.gardenM2)} m² of it behind the house.` });
    if (p === 'privacy') {
      const beds = mainBedrooms(d); const front = boundsOf(houseBlocks(d)).y0;
      out.push({ choice: 'You asked for more privacy', effect: `${beds.filter((r) => r.y >= front + 3).length} of ${beds.length} bedrooms sit behind the front rooms, away from the street${m.form === 'L' || m.form === 'T' ? ', in their own wing' : ''}.` });
    }
    if (p === 'host') out.push({ choice: 'You wanted room to host', effect: `Living and dining together are ${Math.round(m.livingM2)} m²${m.outdoorRoomM2 ? `, opening to ${m.outdoorRoomM2} m² of covered terrace` : ''}.` });
  }
  if (prefs.purpose && out.length < 3) {
    const main = mainBedrooms(d); const beds = main.length;
    const suites = main.filter((r) => d.rooms.some((e) => e.kind === 'ensuite' && doorBetween(d.openings, e, r))).length;
    if (prefs.purpose === 'family' && beds) out.push({ choice: 'A home for your family', effect: `${suites >= beds ? `Every one of the ${beds} bedrooms has its own bathroom` : `${beds} bedrooms, ${suites} ensuite`}${d.rooms.some((r) => r.kind === 'lounge' && r.storey > 0) ? ', with a family lounge upstairs' : ''}.` });
    if (prefs.purpose === 'tenants' || prefs.purpose === 'both') out.push({ choice: prefs.purpose === 'both' ? 'For your family and tenants' : 'A building for tenants', effect: `${Math.round(m.grossFloorM2)} m² of floor with ${m.circulationPct}% in halls and stairs, so most of what you build is lettable.` });
    if (prefs.purpose === 'own' || prefs.purpose === 'community') out.push({ choice: prefs.purpose === 'own' ? 'For your own use' : 'For a community', effect: `${BUILDING_TYPES[d.brief.type].label} on ${d.storeys} floor${d.storeys > 1 ? 's' : ''}, ${Math.round(m.grossFloorM2)} m², with ${m.openPct}% of the plot left open.` });
  }
  if (out.length < 2) out.push({ choice: `Your ${sizeOf(d.plot)} plot`, effect: `The building covers ${m.coveragePct}% of it and sits ${r1(boundsOf(houseBlocks(d)).y0)} m back from the street${d.parking.length ? `, with parking for ${d.parking.length}` : ''}.` });
  return out.slice(0, 3);
}


/** Plot sizes people know, largest first (metres). */
export const COMMON_PLOTS: { label: string; plot: Plot }[] = [
  { label: '100 × 100 ft', plot: { widthM: 30.48, depthM: 30.48 } },
  { label: '60 × 120 ft', plot: { widthM: 18.29, depthM: 36.58 } },
  { label: '50 × 100 ft', plot: { widthM: 15.24, depthM: 30.48 } },
  { label: '40 × 80 ft', plot: { widthM: 12.19, depthM: 24.38 } },
  { label: '50 × 50 ft', plot: { widthM: 15.24, depthM: 15.24 } },
  { label: '30 × 60 ft', plot: { widthM: 9.14, depthM: 18.29 } },
];

export interface RevisedBrief {
  fits: boolean;
  plot: Plot; brief: DesignBrief;
  /** What had to change to make it fit, in plain words. */
  changes: string[];
  kept: string[];
  designs: Design[];
  note: string;
}

type Step = { label: string; apply: (b: DesignBrief) => DesignBrief | null; protects: string };

/**
 * Shrinks the plot (to the size given, or the next common sizes down) or the building, keeping what the person
 * protected: the brief as it is, then giving up unprotected things in turn (extras, BQ, parking, then another storey,
 * then a bedroom); the first that passes every check wins.
 */
export function reviseBrief(plot: Plot, briefIn: Partial<DesignBrief>, revision: BriefRevision, opts: { cfg?: DesignConfig; toPlot?: Plot | null; /** A further test, e.g. a budget ceiling. */ accept?: (designs: Design[]) => boolean; /** e.g. "within ₦60m". */ goal?: string } = {}): RevisedBrief {
  const cfg = opts.cfg ?? DEFAULT_DESIGN_CONFIG;
  const brief = normaliseBrief(briefIn);
  const keep = new Set(revision.keep);
  const info = BUILDING_TYPES[brief.type];
  const plots: Plot[] = opts.toPlot ? [opts.toPlot]
    : revision.smaller.includes('plot') ? COMMON_PLOTS.map((p) => p.plot).filter((p) => p.widthM * p.depthM < plot.widthM * plot.depthM - 1).slice(0, 3)
      : [plot];
  const all: Step[] = [
    ...brief.features.filter((f) => !keep.has(f)).map((f): Step => ({ label: `no ${FEATURES[f as FeatureKey].label.toLowerCase()}`, protects: f, apply: (b) => (b.features.includes(f) ? { ...b, features: b.features.filter((x) => x !== f) } : null) })),
    { label: 'no study', protects: 'study', apply: (b) => (b.study ? { ...b, study: false } : null) },
    { label: "no boys' quarters", protects: 'bq', apply: (b) => (b.bq ? { ...b, bq: false } : null) },
    { label: 'one parking space fewer', protects: 'parking', apply: (b) => (b.parking > 1 ? { ...b, parking: b.parking - 1 } : null) },
    { label: 'one more storey', protects: 'storeys', apply: (b) => (b.storeys < info.storeys.max && (isHouse(b.type) ? b.storeys < 3 : true) ? normaliseBrief({ ...b, storeys: b.storeys + 1, ...(b.type === 'bungalow' ? { type: 'duplex' as const } : {}) }) : null) },
    { label: 'one bedroom fewer', protects: 'bedrooms', apply: (b) => (info.bedrooms && b.bedrooms > Math.max(2, info.bedrooms.min) ? { ...b, bedrooms: b.bedrooms - 1 } : null) },
  ];
  const steps = all.filter((x) => !keep.has(x.protects));
  const kept = [...keep].filter((k) => (k in FEATURES ? brief.features.includes(k as FeatureKey) : k === 'study' ? brief.study : k === 'bq' ? brief.bq : true));
  let last: RevisedBrief | null = null;
  for (const p of plots) {
    // Sacrifices are cumulative.
    let b = brief; const changes: string[] = [];
    for (let i = -1; i < steps.length; i++) {
      if (i >= 0) { const next = steps[i]!.apply(b); if (!next) continue; b = next; changes.push(steps[i]!.label); }
      const designs = generateDesigns(p, b, cfg).designs;
      if (designs.length && (!opts.accept || opts.accept(designs))) {
        const size = sizeOf(p);
        return { fits: true, plot: p, brief: b, changes: [...changes], kept, designs,
          note: changes.length ? `On ${size} it ${opts.goal ? `comes ${opts.goal}` : 'fits'} with ${changes.join(', ')}${kept.length ? `; ${kept.join(', ')} kept` : ''}.` : `It ${opts.goal ? `already comes ${opts.goal}` : 'still fits'} on ${size} as it is${kept.length ? `, ${kept.join(', ')} included` : ''}.` };
      }
    }
    last = { fits: false, plot: p, brief: b, changes, kept, designs: [], note: '' };
  }
  const tried = plots.map(sizeOf).join(', ');
  return { ...(last ?? { plot, brief, changes: [], kept, designs: [] }), fits: false,
    note: opts.goal
      ? `Nothing comes ${opts.goal} while keeping ${kept.join(', ') || 'the brief'}, even after giving up everything unprotected. A lower finish level, building in phases, or giving up something protected would be next.`
      : `Nothing passes every check on ${tried || 'a smaller plot'} while keeping ${kept.join(', ') || 'the brief'}${keep.has('bedrooms') ? '' : ', even with one bedroom fewer'}. Something protected would have to give, or the plot stay larger.` };
}
