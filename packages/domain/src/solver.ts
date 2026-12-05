/**
 * The free-form house solver: a new concept from every seed, not a fill-in of fixed layout families.
 *
 * A house is composed of zones, each sized from its own rooms:
 *  - the public zone: living, dining and kitchen in a row with the entrance hall (and a guest WC) set into it;
 *  - one or two private zones: a short lobby (never a corridor strip) with rooms down one or both sides and a master
 *    suite across its end, its ensuite and walk-in wardrobe in a column beside the bedroom.
 * A seed chooses every dimension (band depths, lobby widths, where the hall sits, which side each room goes) and how
 * the zones meet: behind the living rooms, offset into an L, beside the entrance as a side wing, split into a master
 * wing and a children's wing, or a sleeping pavilion across a courtyard reached by a short gallery. Two storeys put
 * the bedrooms upstairs in a two-storey sleeping block beside a single-storey living wing, the stair at the head of
 * the lobby on both floors.
 *
 * Every attempt goes through the engine's own pipeline (walls, doors, windows, checks, review); only designs that
 * pass every check are kept. The same seed always gives the same house, so a design is rebuilt from its id
 * (`free-<seed>-…`) by `findDesign`.
 */
import { isHouse } from './building';
import { DESIGN_IDEAS, ideaWeight, type DesignIdea, type IdeaPrefs } from './ideas';
import { SPECIAL_ARRANGEMENTS, recipeFromKey, recipeIdea } from './patterns';
import { planningAnalysis } from './adjacency';
import {
  DEFAULT_DESIGN_CONFIG, ENGINE, candidateDesigns, conceptFor, ensuiteName, normaliseBrief, validPlot,
  type Block, type Design, type DesignBrief, type DesignConfig, type EngineFiller, type EngineItem, type EnginePlaced, type Plot, type Rect, type RoomKind,
} from './design';
import { rectInPolygon, sizedConfig } from './design';
import { engineVariant, variantOf } from './variants';
import { round } from './num';

type Item = EngineItem;
const { item, programme, layBand, arrange, siteFrame, cmInside, finish, bandLength } = ENGINE;

// ---------------------------------------------------------------- randomness

/** A small, fast seeded generator (mulberry32): the same seed always gives the same house. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A seed for the k-th attempt of a run (spread out so neighbouring runs share nothing). */
export function attemptSeed(seed: number, k: number): number {
  let h = (seed ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) % 1_000_000_000;
}
type Rng = () => number;
const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

// ---------------------------------------------------------------- zones, in their own frame

/** A room in a zone's own frame: `a` runs from the zone's entry along its lobby (or along the street for the public
 * zone), `b` across it. */
interface ZRoom { kind: RoomKind; name: string; storey: number; a: number; b: number; la: number; lb: number }
interface Zone { la: number; lb: number; rooms: ZRoom[]; /** Where the zone is entered, across `b` (its lobby). */ entry: [number, number]; storeys: number; /** Rooms down one side of its lobby only. */ singleLoaded?: boolean }

/** A bedroom with its own bathroom, and the two rooms it is laid as. */
const suite = (i: Item) => i.kind === 'bedroom' && !!i.withEnsuite;
const suiteOf = (cfg: DesignConfig, i: Item): [Item, Item] => [{ ...i, withEnsuite: false, target: cfg.rooms.bedroom.targetM2 }, { ...item(cfg, 'ensuite', `${i.name} ensuite`) }];
const inboardOf = (i: Item): Item => ({ ...i, withEnsuite: false, inboard: true, fixedW: INBOARD.width });
/** A suite with its bathroom by the hall (m): hotel-wise, so four or five of them still open off one short lobby. */
const INBOARD = { width: 3.3, band: 5.15, depth: 1.9, recess: 1.5 };
const BED: ReadonlySet<RoomKind> = new Set(['bedroom', 'master']);
const STUDY_FILLER: EngineFiller = { big: { kind: 'study', name: 'Study' }, small: { kind: 'store', name: 'Linen store' } };

/** Rooms that read as rooms only when they are not much longer one way than the other. */
const PROPORTIONED: ReadonlySet<RoomKind> = new Set(['living', 'dining', 'kitchen', 'living-kitchen', 'lounge', 'master', 'bedroom', 'study', 'gym', 'gaming', 'cinema', 'prayer', 'laundry']);
/** At least `depth / 1.8` along the band: no 2.1 m kitchen running six metres deep. */
const proportioned = (items: Item[], depth: number) => items.map((i) => (PROPORTIONED.has(i.kind) && !i.fixedW && !i.withEnsuite ? { ...i, minDim: Math.max(i.minDim, round(depth / 1.8, 2)) } : i));
function lay(itemsIn: Item[], band: { a: number; b: number; la: number; lb: number }, side: 'start' | 'end', cfg: DesignConfig, storey: number, filler: EngineFiller, out: ZRoom[]) {
  const items = proportioned(itemsIn, band.lb);
  // One filler study per floor at most: a second spare length becomes a store.
  const studied = out.some((z) => z.storey === storey && z.name === 'Study');
  const fill: EngineFiller = studied && filler.big?.kind === 'study' ? { big: null, small: filler.small } : filler;
  for (const p of layBand(items, band, side, cfg, fill)) {
    if (p.item.inboard) {
      // By the hall: the ensuite, and beside it a recess with the bedroom's door; the bedroom keeps the outside wall.
      const { a, b, la, lb } = p.r; const near = side === 'end' ? round(b + lb - INBOARD.depth, 3) : b; const ew = round(la - INBOARD.recess, 3);
      out.push({ kind: p.item.kind, name: p.item.name, storey, a, b: side === 'end' ? b : round(b + INBOARD.depth, 3), la, lb: round(lb - INBOARD.depth, 3) });
      out.push({ kind: 'ensuite', name: ensuiteName(p.item), storey, a, b: near, la: ew, lb: INBOARD.depth }, { kind: 'corridor', name: `${p.item.name} lobby`, storey, a: round(a + ew, 3), b: near, la: INBOARD.recess, lb: INBOARD.depth });
      continue;
    }
    out.push({ kind: p.item.kind, name: p.item.name, storey, a: p.r.a, b: p.r.b, la: p.r.la, lb: p.r.lb });
    if (p.ensuite) out.push({ kind: 'ensuite', name: ensuiteName(p.item), storey, a: p.ensuite.a, b: p.ensuite.b, la: p.ensuite.la, lb: p.ensuite.lb });
  }
}

/**
 * A private zone: a lobby from the entry, rooms down one side (single-loaded) or both, and across its end the master
 * suite (or, on a floor without one, the floor's largest room). `floors[0]` is the zone's ground floor. With a stair,
 * it heads the left band on every floor, so it stands in the same place on each.
 */
function privateZone(cfg: DesignConfig, floors: Item[][], r: Rng, o: { stair: boolean; single: boolean; names: string[]; endLounge?: boolean }): Zone | null {
  // A single-loaded wing that would need too long a lobby is laid with rooms down both sides instead.
  if (o.single) {
    const one = privateZoneOf(cfg, floors, r, o);
    if (one) return { ...one, singleLoaded: true };
    return privateZoneOf(cfg, floors, r, { ...o, single: false });
  }
  return privateZoneOf(cfg, floors, r, o);
}
function privateZoneOf(cfg: DesignConfig, floors: Item[][], r: Rng, o: { stair: boolean; single: boolean; names: string[]; endLounge?: boolean }): Zone | null {
  const run = cfg.stair.minRunM;
  const stairItem = (): Item => ({ kind: 'stair', name: 'Stair', target: cfg.stair.foldedM * run, min: 0, minDim: cfg.stair.foldedM, fixedW: cfg.stair.foldedM });
  const flip = r() < 0.5;
  const planFor = (sdL: number, sdR: number, pair = false, inboard = false) => floors.map((items, f) => {
    const all = items.filter((i) => i.kind !== 'stair' && i.kind !== 'lift');
    const mi = all.findIndex((i) => i.kind === 'master');
    let master = mi >= 0 ? all.splice(mi, 1)[0]! : null;
    let lounge: Item | null = null;
    // The first floor only: a third floor keeps the master suite across its end, its ensuite beside it.
    if (o.endLounge && f === 1) {
      // The family lounge takes the end; the master suite moves down a side, its ensuite beside it.
      if (master) { all.push({ ...master, withEnsuite: false, target: cfg.rooms.master.targetM2 }); if (master.withEnsuite) all.push(item(cfg, 'ensuite', 'Ensuite')); }
      master = null;
      const li = all.findIndex((i) => i.kind === 'lounge');
      lounge = li >= 0 ? all.splice(li, 1)[0]! : item(cfg, 'lounge', 'Family lounge');
    }
    // A floor with a kitchen (a duplex's ground floor) keeps cooking and sleeping apart: the dining room and kitchen
    // down one side of the lobby, bedrooms and bathrooms down the other, a family room across the end.
    const food = all.filter((i) => i.kind === 'kitchen' || i.kind === 'dining' || i.kind === 'laundry');
    // A floor without a master suite puts its largest room across the end (a guest bedroom, else a family room).
    const ei = master || food.length ? -1 : all.findIndex((i) => i.kind === 'bedroom');
    const endItem = master ?? lounge ?? (ei >= 0 ? all.splice(ei, 1)[0]! : { ...item(cfg, 'lounge', 'Family room') });
    // Two rooms across the end, side by side, when the lobby would be too long with one.
    const ti = pair && endItem.kind !== 'lounge' && !food.length ? all.findIndex((i) => i.kind === 'bedroom') : -1;
    const twin = ti >= 0 ? all.splice(ti, 1)[0]! : null;
    const L: Item[] = []; const R: Item[] = [];
    const stairSide = o.single ? R : L;
    if (o.stair) stairSide.push(stairItem());
    if (food.length && !o.single) {
      for (const f of food) all.splice(all.indexOf(f), 1);
      // Dining nearest the lobby's start (the hall), the kitchen beyond it, by the family room.
      const foodSide = stairSide === L ? R : L;
      foodSide.push(...food.filter((i) => i.kind === 'dining'), ...food.filter((i) => i.kind !== 'dining'));
      stairSide.push(...all.filter((i) => BED.has(i.kind) || i.kind === 'bathroom' || i.kind === 'wc').flatMap((i) => (suite(i) ? (inboard ? [inboardOf(i)] : suiteOf(cfg, i)) : [i])));
      const rest = all.filter((i) => !BED.has(i.kind) && i.kind !== 'bathroom' && i.kind !== 'wc');
      for (const it of rest) (bandLength(proportioned(L, sdL), sdL) <= bandLength(proportioned(R, sdR), sdR) ? L : R).push(it);
      return { master, endItem, twin, L: stairSide === L ? arrangeKeepStair(L) : L, R: stairSide === R ? arrangeKeepStair(R) : R, f };
    }
    // Bedrooms first, each followed by the bathroom nearest it; then studies, stores and the rest. The side with less
    // length so far takes the next room, so both sides of the lobby end level.
    const beds = all.filter((i) => BED.has(i.kind)); const wet = all.filter((i) => i.kind === 'bathroom' || i.kind === 'wc');
    const rest = all.filter((i) => !beds.includes(i) && !wet.includes(i));
    const order: Item[] = [];
    while (beds.length || wet.length) { if (beds.length) order.push(beds.shift()!); if (wet.length) order.push(wet.shift()!); }
    order.push(...rest);
    const put = (side: Item[], it: Item) => {
      if (!suite(it)) { side.push(it); return; }
      if (inboard) { side.push(inboardOf(it)); return; }
      // A suite's bathroom stands beside its bedroom on the outside wall (the bedroom keeps its windows), back to back
      // with the next suite's where two meet.
      const [bed, bath] = suiteOf(cfg, it);
      const last = side[side.length - 1];
      side.push(...(last && last.kind === 'ensuite' ? [bath, bed] : [bed, bath]));
    };
    for (const it of order) {
      if (o.single) { put(R, it); continue; }
      const lenL = bandLength(proportioned(L, sdL), sdL); const lenR = bandLength(proportioned(R, sdR), sdR);
      put(inboard ? (Math.abs(lenL - lenR) < 0.01 ? flip : lenL < lenR) ? L : R : (lenL < lenR) !== flip ? L : R, it);
    }
    // A stair never stands alone in its band (spare length would push it to the far end on one floor only).
    if (o.stair && stairSide.length === 1) stairSide.push({ ...item(cfg, 'store', 'Store') });
    return { master, endItem, twin, L: o.single ? L : arrangeKeepStair(L), R: arrangeKeepStair(R), f };
  });
  // Band depths and lobby width: the seed's choice first, then deeper bands (shorter rooms along the lobby) until the
  // lobby stays within a lobby's length.
  // A house sized to a larger area is deeper in proportion.
  const k = cfg.sizeScale ?? 1;
  const depths = [3.0, 3.3, 3.6, 3.9, 4.2].map((x) => round(x * k, 2));
  const start = pick(r, depths.slice(0, 4));
  const wl0 = pick(r, [1.6, 1.8, 2.0]);
  let sdL = 0; let sdR = 0; let wl = wl0; let plans: ReturnType<typeof planFor> | null = null; let Lc = 0;
  for (const pair of o.single ? [false] : [false, true]) { if (plans) break; for (const d of depths.filter((x) => x >= (pair ? 3.3 : start))) {
    if (pair) wl = 2.2; // each room at the end gets a metre of the lobby's end wall for its door
    sdL = o.single ? 0 : o.stair ? Math.max(run, d) : d;
    sdR = o.single && o.stair ? Math.max(run, d) : d;
    const ps = planFor(sdL, sdR, pair);
    const len = round(Math.max(2.4, ...ps.map((p) => Math.max(sdL ? bandLength(proportioned(p.L, sdL), sdL) : 0, bandLength(proportioned(p.R, sdR), sdR)))), 2);
    if (len <= (wl >= 1.6 - 1e-6 ? cfg.maxHouseHallM + (o.stair ? cfg.stairHallExtraM : 0) : cfg.maxHousePassageM)) { plans = ps; Lc = len; break; }
  } }
  // Too many suites for one lobby: their bathrooms move beside their doorways, in deeper bands.
  if (!plans && floors.some((f) => f.some(suite))) for (const pair of o.single ? [false] : [false, true]) {
    wl = pair ? 2.2 : 1.8; const d = round(INBOARD.band * Math.min(k, 1.2), 2); sdL = o.single ? 0 : o.stair ? Math.max(run, d) : d; sdR = o.single && o.stair ? Math.max(run, d) : d;
    const ps = planFor(sdL, sdR, pair, true); const len = round(Math.max(2.4, ...ps.map((p) => Math.max(sdL ? bandLength(proportioned(p.L, sdL), sdL) : 0, bandLength(proportioned(p.R, sdR), sdR)))), 2);
    if (len <= cfg.maxHouseHallM + (o.stair ? cfg.stairHallExtraM : 0)) { plans = ps; Lc = len; break; }
  }
  if (!plans) return null;
  const Lb = round(sdL + wl + sdR, 2);
  // The end band: the master bedroom across the lobby's end, its ensuite and walk-in wardrobe in a column beside it.
  const colW = o.single ? 0 : (o.stair ? sdR : pick(r, [sdL, sdR]));
  const colRight = o.single ? false : o.stair ? true : colW === sdR ? r() < 0.7 : false;
  const ensD = pick(r, [1.8, 2.0, 2.2]);
  const endD = round(Math.max(3.3, ...plans.map((p) => {
    const w = Lb - colW;
    const t = p.master ? cfg.rooms.master.targetM2 : p.endItem.withEnsuite ? cfg.rooms.bedroom.targetM2 : p.endItem.target;
    return Math.max(p.endItem.minDim, t / Math.max(1, w), (p.master || p.endItem.withEnsuite) && colW ? ensD + 1.5 : 0) + (p.endItem.withEnsuite && (!colW || p.twin) ? ensD : 0);
  })) + pick(r, [0, 0, 0.3, 0.6]), 2);
  const La = round(Lc + endD, 2);
  const rooms: ZRoom[] = [];
  for (const p of plans) {
    const st = p.f;
    rooms.push({ kind: 'corridor', name: o.names[st] ?? 'Lobby', storey: st, a: 0, b: sdL, la: Lc, lb: wl });
    if (sdL) lay(p.L, { a: 0, b: 0, la: Lc, lb: sdL }, 'end', cfg, st, STUDY_FILLER, rooms);
    lay(p.R, { a: 0, b: round(sdL + wl, 3), la: Lc, lb: sdR }, 'start', cfg, st, STUDY_FILLER, rooms);
    const colB = colRight ? round(Lb - colW, 3) : 0;
    const mainB = colRight ? 0 : colW;
    const mainW = round(Lb - colW, 3);
    const endName = p.master ? p.master.name : p.endItem.name;
    if (p.twin) {
      // The end shared by two rooms meeting at the middle of the lobby, each with side windows; behind each, on the
      // outside wall, its bathroom and a wardrobe. A room without its own bathroom takes the whole depth.
      const mid = round(sdL + wl / 2, 3);
      const sides = [{ it: p.endItem, b: mid, w: round(Lb - mid, 3), outer: true }, { it: p.twin, b: 0, w: mid, outer: false }];
      for (const q of sides) {
        const own = !!q.it.withEnsuite;
        rooms.push({ kind: q.it.kind, name: q.it.name, storey: st, a: Lc, b: q.b, la: own ? round(endD - ensD, 3) : endD, lb: q.w });
        if (!own) continue;
        const ew = q.w - 2.4 >= 1.2 ? 2.4 : q.w;
        rooms.push({ kind: 'ensuite', name: ensuiteName(q.it), storey: st, a: round(La - ensD, 3), b: q.outer ? round(q.b + q.w - ew, 3) : q.b, la: ensD, lb: ew });
        if (ew < q.w) rooms.push({ kind: 'store', name: 'Walk-in wardrobe', storey: st, a: round(La - ensD, 3), b: q.outer ? q.b : ew, la: ensD, lb: round(q.w - ew, 3) });
      }
      continue;
    }
    if (!colW && p.endItem.withEnsuite) {
      // No column beside it (a single-loaded wing): the ensuite and a wardrobe go across the far end.
      const ew = Lb - 2.4 >= 1.2 ? 2.4 : Lb;
      rooms.push({ kind: p.endItem.kind, name: endName, storey: st, a: Lc, b: 0, la: round(endD - ensD, 3), lb: Lb });
      rooms.push({ kind: 'ensuite', name: ensuiteName(p.endItem), storey: st, a: round(La - ensD, 3), b: 0, la: ensD, lb: ew });
      if (ew < Lb) rooms.push({ kind: 'store', name: 'Walk-in wardrobe', storey: st, a: round(La - ensD, 3), b: ew, la: ensD, lb: round(Lb - ew, 3) });
      continue;
    }
    rooms.push({ kind: p.master ? 'master' : p.endItem.kind, name: endName, storey: st, a: Lc, b: mainB, la: endD, lb: mainW });
    if (colW) {
      if (p.endItem.withEnsuite) {
        rooms.push({ kind: 'ensuite', name: ensuiteName(p.endItem), storey: st, a: round(La - ensD, 3), b: colB, la: ensD, lb: colW });
        rooms.push({ kind: 'store', name: 'Walk-in wardrobe', storey: st, a: Lc, b: colB, la: round(endD - ensD, 3), lb: colW });
      } else if (p.master) {
        rooms.push({ kind: 'store', name: 'Walk-in wardrobe', storey: st, a: Lc, b: colB, la: endD, lb: colW });
      } else if (p.endItem.kind === 'bedroom') {
        // Beside a bedroom this corner can only be entered from it: it is that bedroom's own bathroom and wardrobe.
        rooms.push({ kind: 'ensuite', name: ensuiteName(p.endItem), storey: st, a: round(La - ensD, 3), b: colB, la: ensD, lb: colW });
        rooms.push({ kind: 'store', name: 'Walk-in wardrobe', storey: st, a: Lc, b: colB, la: round(endD - ensD, 3), lb: colW });
      } else {
        rooms.push({ kind: 'study', name: 'Study', storey: st, a: Lc, b: colB, la: endD, lb: colW });
      }
    }
  }
  return { la: La, lb: Lb, rooms, entry: [sdL, round(sdL + wl, 3)], storeys: floors.length };
}
/** The engine's affinity order for a band, keeping a stair at its head. */
function arrangeKeepStair(xs: Item[]): Item[] {
  // Suites keep the order they were laid in: each bathroom beside its own bedroom.
  if (xs.some((i) => i.kind === 'ensuite' && i.name !== 'Ensuite')) return [...xs.filter((i) => i.kind === 'stair'), ...xs.filter((i) => i.kind !== 'stair')];
  const stair = xs.filter((i) => i.kind === 'stair');
  return [...stair, ...arrange(xs.filter((i) => i.kind !== 'stair'), stair.length ? 'stair' : 'corridor')];
}

/**
 * The public zone: one band along the street, `Dp` deep, holding the living room, the dining room and kitchen (or the
 * open-plan room) and the entrance hall, with a guest WC and cloaks store in a column beside the hall.
 */
function publicZone(cfg: DesignConfig, items: Item[], wc: Item | null, r: Rng, hallAtIn: 'start' | 'middle' | 'end', wingAtStart = false, stacked = false, dpMin = 0, office: Item | null = null): { zone: Zone; hall: [number, number]; column: { a: number; la: number; lb: number } | null; main: [number, number] } | null {
  // Stacked: the dining room and kitchen stand one behind the other in a kitchen wing at the end of the row, so the
  // frontage is short enough for a narrower plot (the kitchen at the back, by the yard).
  const hallAt = hallAtIn;
  const living = items.filter((i) => i.kind === 'living' || i.kind === 'living-kitchen');
  const rest = arrange(items.filter((i) => !living.includes(i)), 'corridor');
  const Dp = round(Math.max(pick(r, [4.2, 4.5, 4.8, 5.1, 5.4, 6.0]) * (cfg.sizeScale ?? 1), dpMin, ...items.map((i) => i.minDim)), 2);
  const hallW = wc ? pick(r, [1.6, 1.8]) : pick(r, [1.8, 2.1, 2.4]);
  const colW = wc ? 1.2 : 0;
  const column = stacked && rest.length > 1;
  const parts: { kind: 'rooms' | 'hall' | 'column'; items?: Item[] }[] = column
    // The kitchen wing at the far end from the hall when the hall ends the row, so a block behind the hall never meets it.
    ? (hallAt === 'start' ? [{ kind: 'hall' }, { kind: 'rooms', items: living }, { kind: 'column', items: rest }]
      : hallAt === 'end' ? [{ kind: 'column', items: rest }, { kind: 'rooms', items: living }, { kind: 'hall' }]
        : [{ kind: 'rooms', items: living }, { kind: 'hall' }, { kind: 'column', items: rest }])
    : hallAt === 'start' ? [{ kind: 'hall' }, { kind: 'rooms', items: [...living, ...rest] }]
      : hallAt === 'end' ? [{ kind: 'rooms', items: [...living, ...rest] }, { kind: 'hall' }]
        : [{ kind: 'rooms', items: living }, { kind: 'hall' }, { kind: 'rooms', items: rest }];
  // A room for work or visitors on the hall's outer side: people who come for it never pass the family's rooms.
  if (office && hallAt === 'end') parts.push({ kind: 'rooms', items: [office] });
  let col: { a: number; la: number; lb: number } | null = null;
  const rooms: ZRoom[] = [];
  let a = 0; let hall: [number, number] = [0, 0];
  for (const [k, p] of parts.entries()) {
    if (p.kind === 'hall') {
      // The WC column goes on the side away from food: toward the living room, or the outer end; when a wing meets
      // the hall's outer side, the column moves inside so the hall's own wall meets the wing's lobby.
      const colFirst = hallAt === 'start' ? !wingAtStart : hallAt === 'end' ? !!office : true;
      const colA = colFirst ? a : round(a + hallW, 3);
      const hA = colFirst ? round(a + colW, 3) : a;
      rooms.push({ kind: 'corridor', name: 'Entrance hall', storey: 0, a: hA, b: 0, la: hallW, lb: Dp });
      if (wc) {
        rooms.push({ kind: 'wc', name: wc.name, storey: 0, a: colA, b: 0, la: colW, lb: 1.8 });
        // Between the hall and the living room the column stops behind the WC: the hall widens there and opens into the
        // living room (a full-depth column would wall the living room off). On the hall's outer side it holds cloaks.
        const inside = hallAt === 'middle' || (hallAt === 'start' && wingAtStart) || (hallAt === 'end' && !!office);
        rooms.push(inside ? { kind: 'corridor', name: 'Entrance hall', storey: 0, a: colA, b: 1.8, la: colW, lb: round(Dp - 1.8, 3) }
          : { kind: 'store', name: 'Cloaks', storey: 0, a: colA, b: 1.8, la: colW, lb: round(Dp - 1.8, 3) });
      }
      hall = [hA, round(hA + hallW, 3)];
      a = round(a + hallW + colW, 3);
      continue;
    }
    const xs = p.items!;
    if (!xs.length) continue;
    if (p.kind === 'column') {
      const cw = round(Math.max(pick(r, [3.3, 3.6, 3.9]) * (cfg.sizeScale ?? 1), ...xs.map((i) => i.minDim)), 2);
      const cd = round(Math.max(Dp, bandLength(proportioned(xs, cw), cw)) + pick(r, [0, 0, 0.3]), 3);
      for (const q of layBand(proportioned(xs, cw), { a: 0, b: a, la: cd, lb: cw }, 'start', cfg, { big: null, small: { kind: 'store', name: 'Store' } })) {
        rooms.push({ kind: q.item.kind, name: q.item.name, storey: 0, a: q.r.b, b: q.r.a, la: q.r.lb, lb: q.r.la });
      }
      col = { a, la: cw, lb: cd };
      a = round(a + cw, 3); // the row continues after the wing (it can stand first)
      continue;
    }
    const len = round(bandLength(proportioned(xs, Dp), Dp) + (k === parts.length - 1 ? pick(r, [0, 0, 0.3, 0.6]) : 0), 3);
    lay(xs, { a, b: 0, la: len, lb: Dp }, 'start', cfg, 0, { big: null, small: null }, rooms);
    a = round(a + len, 3);
  }
  // The main row: everything but the kitchen wing, which stands at one end.
  const main: [number, number] = col ? (col.a < 1e-6 ? [col.la, a] : [0, col.a]) : [0, a];
  return { zone: { la: a, lb: Dp, rooms, entry: hall, storeys: 1 }, hall, column: col, main };
}

// ---------------------------------------------------------------- composition

type Orient = 'down' | 'right' | 'left' | 'up';
/** A zone room in world coordinates, the zone's entry corner at (x0, y0). */
function place(z: ZRoom, x0: number, y0: number, o: Orient): Rect {
  switch (o) {
    case 'up': return { x: round(x0 + z.b), y: round(y0 - z.a - z.la), w: round(z.lb), d: round(z.la) };
    case 'down': return { x: round(x0 + z.b), y: round(y0 + z.a), w: round(z.lb), d: round(z.la) };
    case 'right': return { x: round(x0 + z.a), y: round(y0 + z.b), w: round(z.la), d: round(z.lb) };
    default: return { x: round(x0 - z.a - z.la), y: round(y0 + z.b), w: round(z.la), d: round(z.lb) };
  }
}
function zoneRect(z: Zone, x0: number, y0: number, o: Orient): Rect { return place({ kind: 'corridor', name: '', storey: 0, a: 0, b: 0, la: z.la, lb: z.lb }, x0, y0, o); }
/** The same zone with its sides swapped: what was left of the lobby is right of it. */
const flipped = (z: Zone): Zone => ({ ...z, rooms: z.rooms.map((q) => ({ ...q, b: round(z.lb - q.b - q.lb) })), entry: [round(z.lb - z.entry[1]), round(z.lb - z.entry[0])] });
const overlaps = (p: Rect, q: Rect) => Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) > 0.01 && Math.min(p.y + p.d, q.y + q.d) - Math.max(p.y, q.y) > 0.01;

export type FreeParti = 'behind' | 'offset' | 'pavilion' | 'side-wing' | 'split-wings' | 'court' | 'spine' | 'u-court' | 'forecourt' | 'round' | 'triangle' | 'split' | 'clusters' | 'comb';
const PARTI_NAMES: Record<FreeParti, { name: string; blurb: string }> = {
  behind: { name: 'Sleeping wing behind', blurb: 'Living rooms across the front round the entrance hall; behind them a quiet bedroom wing off its own short lobby.' },
  offset: { name: 'Offset bedroom wing', blurb: 'The bedroom wing steps out past the living rooms into an L, leaving a sheltered garden corner beside it.' },
  pavilion: { name: 'Two pavilions', blurb: 'Living and sleeping in two pavilions across a garden court, joined by a short gallery: light and air on every side.' },
  'side-wing': { name: 'Side bedroom wing', blurb: 'The entrance hall in the middle of the frontage: living rooms one side, the bedroom wing the other, each with its own garden.' },
  'split-wings': { name: 'Split bedroom wings', blurb: 'The master suite in a wing of its own beside the entrance; the other bedrooms in a second wing behind, round a garden court.' },
  court: { name: 'Courtyard in the middle', blurb: 'Rooms on all four sides of an open courtyard, reached by a glazed gallery: light and air in the heart of the house.' },
  spine: { name: 'Pavilions on a garden spine', blurb: 'A glazed gallery runs back through the garden with sleeping pavilions off it, a planted court between each.' },
  'u-court': { name: 'House round a garden', blurb: 'Two sleeping wings run back from the living rooms, holding a garden between them that every room looks into.' },
  round: { name: 'Round house', blurb: 'Rooms in a ring round a circular garden court, each looking out, with a glazed gallery round the court.' },
  triangle: { name: 'Triangular house', blurb: 'A plan that narrows from a wide front to a point in the garden, bedrooms either side of a spine and the master suite in the tip.' },
  split: { name: 'Split-level house', blurb: 'The sleeping wing stands half a level above the living rooms, reached by a short flight in a glazed link.' },
  comb: { name: 'Courts and wings', blurb: 'For a large household: bedroom wings side by side behind the living rooms, off a cross gallery, each with a garden court of its own.' },
  clusters: { name: 'Family compound', blurb: 'For a large household: the living rooms at the front, then a garden gallery with bedroom clusters off it, each with its own lobby and a planted court between.' },
  forecourt: { name: 'House round an entry court', blurb: 'Two wings reach towards the street and hold a quiet entry court; the living rooms lie across the back, open to the garden.' },
};

/**
 * One attempt: a concept from one seed. Null when the seed's choices do not fit the plot; the caller tries another.
 */
export interface FreeOptions {
  /** Design from this idea (its key); else one is drawn by the seed, weighted by the person's choices. */
  idea?: string;
  prefs?: IdeaPrefs;
}
/** A weighted draw: weight w of the total. */
function draw<T>(r: Rng, xs: readonly T[], weight: (x: T) => number): T | null {
  const total = xs.reduce((t, x) => t + weight(x), 0);
  let at = r() * total;
  for (const x of xs) { at -= weight(x); if (at <= 0) return x; }
  return xs[xs.length - 1] ?? null;
}

export function freeDesign(plot: Plot, briefIn: Partial<DesignBrief>, seed: number, base: DesignConfig = DEFAULT_DESIGN_CONFIG, opts: FreeOptions = {}): Design | null {
  const brief = normaliseBrief(briefIn);
  // On chosen ground the seed also says how nearly the rooms try to fill it.
  const cfg = brief.site ? sizedConfig(plot, brief, base, [1, 0.88, 0.78, 0.68, 0.6][(seed >>> 3) % 5]!) : sizedConfig(plot, brief, base);
  if (!validPlot(plot) || !isHouse(brief.type) || brief.storeys > 3) return null;
  const r = seededRandom(seed);
  // Two storeys or three: the house has a stair and upper floors (a third floor stacks the family rooms on top).
  const two = brief.storeys >= 2; const three = brief.storeys === 3;
  const floors = programme(cfg, brief);
  const g = [...floors[0]!.front, ...floors[0]!.rear].filter((i) => i.kind !== 'stair' && i.kind !== 'lift');
  const { envelope: site, fy0 } = siteFrame(plot, brief, cfg);
  const env = cmInside(site);
  // On a narrow plot the frontage cannot spare a WC column beside the hall: the guest WC moves just inside, heading the
  // lobby behind the hall (still the first door a guest passes).
  const narrowPlot = env.w < 13;
  const wcFound = g.find((i) => i.kind === 'wc') ?? null;
  const wc = narrowPlot ? null : wcFound;
  const upper0 = two ? [...floors[1]!.front, ...floors[1]!.rear].filter((i) => i.kind !== 'stair' && i.kind !== 'lift') : [];
  // The upstairs lounge is the family lounge, unless one was asked for already: then a second lounge is not drawn.
  const asked = upper0.some((i) => i.name === 'Family lounge');
  const upper = upper0.filter((i) => !(asked && i.name === 'Upstairs lounge')).map((i) => (i.name === 'Upstairs lounge' ? { ...i, name: 'Family lounge' } : i));

  // Wings beside the entrance need a wide plot; on a narrower one the bedrooms go behind the living rooms.
  const wide = env.w >= 16;
  // The idea: the one asked for, else drawn by the seed among those this plot and brief allow, weighted by how well
  // each suits the person (and what people have chosen before).
  const fits = (i: DesignIdea) => (!i.storeys || i.storeys === Math.min(2, brief.storeys))
    // Round and triangular houses, split levels and roof terraces stay at one or two storeys.
    && (!three || (i.parti !== 'round' && i.parti !== 'triangle' && i.parti !== 'split' && i.upper !== 'terrace'))
    && (i.upper !== 'terrace' || brief.roof === 'flat' || brief.roof === 'hidden')
    && (i.parti !== 'side-wing' || wide) && (i.parti !== 'split-wings' || (wide && !two && brief.bedrooms >= 3))
    && (i.parti !== 'court' || (env.w >= 11.4 && env.d >= 17 && !i.upper)) && (i.parti !== 'spine' || (!two && env.w >= 10.2 && env.d >= 20 && brief.bedrooms >= 3))
    && (i.parti !== 'round' || (!i.upper && env.w >= 14)) && (i.parti !== 'triangle' || (!i.upper && !brief.allEnsuite && env.w >= 11.5 && env.d >= 15 && brief.bedrooms <= (two ? 6 : 4)))
    && (i.parti !== 'split' || i.upper !== 'over-living' && i.upper !== 'terrace')
    && ((i.parti !== 'u-court' && i.parti !== 'forecourt') || (!two && env.w >= 14 && brief.bedrooms >= 3))
    // Bedroom clusters are for large households: five bedrooms or more.
    && (i.parti !== 'clusters' || (brief.bedrooms >= 5 && env.w >= 14 && env.d >= 20))
    && (i.parti !== 'comb' || (brief.bedrooms >= 5 && env.w >= 20 && env.d >= 18));
  const allowed = DESIGN_IDEAS.filter(fits);
  // The draw always happens (one random number), so a design rebuilt from its id follows the very same sequence.
  const drawn = draw(r, allowed, (i) => ideaWeight(i, opts.prefs));
  // A remix recipe (patterns.ts) is an idea put together from several patterns, held to the same plot and roof rules.
  const recipe = opts.idea?.startsWith('mix.') ? recipeFromKey(opts.idea) : null;
  const knobs = recipe?.knobs ?? '';
  const mixed = recipe ? recipeIdea(recipe, two ? 2 : 1) : null;
  const idea = mixed ? (fits(mixed) ? mixed : null) : opts.idea ? allowed.find((i) => i.key === opts.idea) ?? null : drawn;
  if (!idea) return null;
  const parti: FreeParti = idea.parti;
  if (parti === 'round' || parti === 'triangle') {
    const d = (parti === 'round' ? roundHouse : triangleHouse)({ plot, brief, cfg, site, env, fy0, r, g, upper, seed, idea });
    if (d) { const told = recipe ? recipeIdea(recipe, two ? 2 : 1) : idea; d.concept = { designId: d.id, title: told.title, story: told.story, moves: told.moves, palette: conceptFor(d).palette, source: 'engine' }; }
    return d;
  }
  const split = parti === 'split';
  // Two storeys: the living room (or open-plan room) is a single-storey wing; the dining room, kitchen and the rest of
  // the ground floor go under the bedrooms, so the two-storey block has a real ground floor, not spare rooms.
  const pub = g.filter((i) => (two && (!SPECIAL_ARRANGEMENTS.has(parti) || split) ? ['living', 'living-kitchen', 'gaming', 'cinema'] : ['living', 'living-kitchen', 'dining', 'kitchen', 'laundry', 'gaming', 'cinema', 'lounge', 'meeting']).includes(i.kind) || (!two && i.name === 'Pantry'));
  // One lounge, meeting or games room beside the living rooms; further ones join the quiet side, so the frontage stays buildable.
  if (!two) { let n = 0; for (const x of [...pub]) if (['lounge', 'meeting', 'gaming', 'cinema'].includes(x.kind) && ++n > (env.w >= 18 ? 2 : env.w >= 14 ? 1 : 0)) pub.splice(pub.indexOf(x), 1); }
  const groundPrivate = g.filter((i) => i !== wc && !pub.includes(i));
  if (narrowPlot && wcFound) { groundPrivate.splice(groundPrivate.indexOf(wcFound), 1); groundPrivate.unshift(wcFound); }
  // ...and a bungalow's store joins the kitchen wing (a pantry by the kitchen), keeping the bedroom lobby short.
  if (narrowPlot && !two) for (const st of groundPrivate.filter((i) => i.kind === 'store')) { groundPrivate.splice(groundPrivate.indexOf(st), 1); pub.push(st); }
  const wingSide = parti === 'side-wing' || parti === 'split-wings';
  const hallDraw = pick(r, ['middle', 'middle', 'end'] as const);
  const stackDraw = r() < 0.45;
  const stacked = parti === 'court' || (parti !== 'u-court' && parti !== 'forecourt' && (env.w < 14 || (idea.stacked ?? stackDraw)));
  // With a kitchen wing, the hall ends the row and the wing stands at the far end, clear of the bedrooms behind the hall.
  const hallAt = wingSide ? 'start' as const : parti === 'court' || parti === 'spine' ? 'end' as const : parti === 'u-court' || parti === 'forecourt' ? 'middle' as const : idea.upper === 'over-living' || stacked ? 'end' as const : hallDraw;
  // Work or visitors' rooms may stand by the front door, on the hall's outer side.
  const oi = !two && hallAt === 'end' && seed % 2 ? ['meeting', 'study', 'lounge'].map((k) => g.find((i) => i.kind === k && i !== wc) ?? null).find(Boolean) ?? null : null;
  const office = oi && env.w >= 12 ? oi : null;
  for (const xs of [pub, groundPrivate]) if (office && xs.includes(office)) xs.splice(xs.indexOf(office), 1);
  // The row's depth is the seed's choice; where that makes the frontage wider than the plot allows, a deeper row (shorter
  // rooms along the street) is tried before giving up.
  const widthOf = (z: NonNullable<ReturnType<typeof publicZone>>) => z.zone.la;
  let P: ReturnType<typeof publicZone> = null;
  for (const dpMin of [0, 5.4, 6.0, 6.6].map((x) => x * (cfg.sizeScale ?? 1))) {
    P = publicZone(cfg, pub, wc, r, hallAt, wingSide, stacked, dpMin, office);
    if (P && widthOf(P) <= env.w + 1e-6) break;
  }
  if (!P) return null;

  // The private side: one zone, or for split wings a master wing and a children's wing.
  const zones: { z: Zone; o: Orient; x0: number; y0: number; name: string }[] = [];
  let gallery = false; let lobbyX: [number, number] | undefined;
  const names = two ? ['Stair hall', 'Landing'] : ['Bedroom lobby'];
  // Master above the living room: the back block's upper floor keeps the children's rooms round the family lounge.
  const aboveLiving = two && idea.upper === 'over-living' ? upper.find((i) => i.kind === 'master') ?? null : null;
  const upperBack = aboveLiving ? upper.filter((i) => i !== aboveLiving) : upper;
  const top = three ? [...floors[2]!.front, ...floors[2]!.rear].filter((i) => i.kind !== 'stair' && i.kind !== 'lift') : [];
  const privateFloors = two ? [groundPrivate.length ? groundPrivate : [item(cfg, 'study', 'Study')], upperBack, ...(three ? [top] : [])] : [groundPrivate];
  const endLounge = two && (idea.upper === 'lounge' || idea.upper === 'over-living');
  const hallX = P.hall; // along the public zone's a axis (world x before the shift)
  const [m0, m1] = P.main; const Pw = m1; const Dp = P.zone.lb;
  // World frame first with the public zone's left end at x = 0, its front at y = 0; shifted onto the plot at the end.
  const pubRooms = P.zone.rooms.map((z) => ({ ...z, rect: place(z, 0, 0, 'right') }));
  const inRect = (q: Rect, b: Rect) => q.x >= b.x - 1e-6 && q.x + q.w <= b.x + b.w + 1e-6 && q.y >= b.y - 1e-6 && q.y + q.d <= b.y + b.d + 1e-6;
  const mainRect: Rect = { x: m0, y: 0, w: m1 - m0, d: Dp };
  const placedZones: { rect: Rect; rooms: { z: ZRoom; rect: Rect }[]; name: string; storeys: number }[] = [
    { rect: mainRect, rooms: pubRooms.filter((p) => inRect(p.rect, mainRect)).map((p) => ({ z: p, rect: p.rect })), name: 'Living wing', storeys: 1 },
  ];
  if (aboveLiving) {
    // Upstairs over the living wing: the master suite over the living room, a gallery over the entrance hall (it meets
    // the landing behind), a linen store over the WC column. Anything else in the wing is left open as a loggia.
    const lv = pubRooms.find((p) => p.kind === 'living' || p.kind === 'living-kitchen');
    const hall = pubRooms.find((p) => p.name === 'Entrance hall');
    if (!lv || !hall) return null;
    const ups: ZRoom[] = [];
    lay([aboveLiving], { a: lv.rect.x, b: 0, la: lv.rect.w, lb: Dp }, 'start', cfg, 1, { big: null, small: null }, ups);
    ups.push({ kind: 'corridor', name: 'Gallery', storey: 1, a: hall.rect.x, b: 0, la: hall.rect.w, lb: Dp });
    for (const c of pubRooms.filter((p) => p.kind === 'wc')) ups.push({ kind: 'store', name: 'Linen store', storey: 1, a: c.rect.x, b: 0, la: c.rect.w, lb: Dp });
    placedZones[0]!.rooms.push(...ups.map((z) => ({ z, rect: place(z, 0, 0, 'right') })));
    placedZones[0]!.storeys = 2;
    placedZones[0]!.name = 'House';
  }
  // Every room of the public zone belongs to its row or its kitchen wing: none may silently drop out.
  const colRect: Rect | null = P.column ? { x: P.column.a, y: 0, w: P.column.la, d: P.column.lb } : null;
  if (pubRooms.some((p) => !inRect(p.rect, mainRect) && !(colRect && inRect(p.rect, colRect)))) return null;
  if (P.column) {
    const cr: Rect = { x: P.column.a, y: 0, w: P.column.la, d: P.column.lb };
    placedZones.push({ rect: cr, rooms: pubRooms.filter((p) => inRect(p.rect, cr) && !inRect(p.rect, mainRect)).map((p) => ({ z: p, rect: p.rect })), name: 'Kitchen wing', storeys: 1 });
  }
  const links: { rect: Rect; name: string }[] = [];
  const hallMid = (hallX[0] + hallX[1]) / 2;
  const fitLobby = (z: Zone, centreAt: number, slack: number) => {
    // The lobby's centre lands within `slack` of the hall's centre, keeping at least 1.2 m of shared wall.
    const lob = (z.entry[0] + z.entry[1]) / 2;
    return round(centreAt + (r() * 2 - 1) * slack - lob, 2);
  };
  const hallW = hallX[1] - hallX[0];
  const single = (items: Item[], names: string) => privateZone(cfg, [items], r, { stair: false, single: true, names: [names] });
  /** The bedrooms parted into a children's group and the master's, each with what belongs to it. */
  const parted = () => {
    const all = [...groundPrivate]; const mi = all.findIndex((i) => i.kind === 'master'); if (mi < 0) return null;
    const master = all.splice(mi, 1)[0]!; const own = all.findIndex((i) => i.kind === 'study' || i.kind === 'store');
    const first = [master, ...(own >= 0 ? all.splice(own, 1) : [])];
    return all.some((i) => BED.has(i.kind)) ? { first: single(first, 'Master lobby'), rest: single(all, 'Bedroom lobby') } : null;
  };
  /** The cluster planner (brief 5.5): bedroom clusters, each a wing with its own lobby (and stair above one storey). */
  const clusterWings = (narrow = false): Zone[] | null => {
    // The cluster planner (brief 5.5): the bedrooms parted into clusters of a few each (the parents' suite first), every
    // cluster a wing with its own lobby (and stair, on two storeys), standing off a glazed garden gallery that runs back
    // from the entrance hall, alternately to either side, with a planted court between one cluster and the next.
    const all = two ? [...groundPrivate, ...upper, ...top] : [...groundPrivate];
    const beds = all.filter((i) => BED.has(i.kind)); const restAll = all.filter((i) => !BED.has(i.kind));
    const master = beds.find((i) => i.kind === 'master'); if (!master || beds.length < 5) return null;
    const others = beds.filter((i) => i !== master);
    const per = two ? pick(r, [4, 5, 6]) : pick(r, [3, 4]);
    const k = Math.max(1, Math.ceil((others.length + 1) / per));
    const groups: Item[][] = [[master]];
    for (let g = 1; g < k; g++) groups.push([]);
    // The others share out from the second cluster on, the master's cluster taking what is left over.
    others.forEach((b, i) => { const g = k === 1 ? 0 : 1 + (i % (k - 1)); groups[g]!.push(b); });
    if (k > 1 && groups[0]!.length < Math.min(2, per)) { const from = groups.slice(1).sort((a, b) => b.length - a.length)[0]!; if (from.length > 2) groups[0]!.push(from.pop()!); }
    // Lounges, studies and the library join the parents' cluster; stores, bathrooms and the rest share out.
    restAll.forEach((x, i) => { const g = ['lounge', 'study', 'meeting'].includes(x.kind) ? 0 : i % k; groups[g]!.push(x); });
    const wings: Zone[] = [];
    for (const grp of groups) {
      // On two or three storeys each cluster is a wing of that many floors, its bedrooms shared out floor by floor; the
      // service rooms stay on the ground, lounges and studies go up.
      const nF = brief.storeys;
      const floorsOf = nF > 1 ? (() => {
        const bs = grp.filter((i) => BED.has(i.kind)); const per = Math.ceil(bs.length / nF);
        const fl: Item[][] = Array.from({ length: nF }, (_, f) => bs.slice(f * per, (f + 1) * per));
        for (const x of grp.filter((i) => !BED.has(i.kind))) fl[['lounge', 'study'].includes(x.kind) ? nF - 1 : 0]!.push(x);
        return fl.map((f, i) => (f.length ? f : [item(cfg, 'lounge', i ? 'Upstairs lounge' : 'Family room')]));
      })() : [grp];
      const z = privateZone(cfg, floorsOf, r, { stair: two, single: !two && (narrow || r() < 0.4), names: two ? ['Stair hall', 'Landing'] : ['Bedroom lobby'] });
      if (!z) return null; wings.push(z);
    }
    return wings;
  };
  if (parti === 'court') {
    // A ring: the living room across the front, the kitchen wing down one side, the bedrooms across the back, a glazed
    // gallery down the other side from the entrance hall, and an open courtyard in the middle.
    if (!P.column || P.column.a > 1e-6) return null;
    const Z = privateZone(cfg, privateFloors, r, { stair: two, single: false, names, endLounge });
    if (!Z) return null;
    const cw = P.column.la, courtW = hallX[0] - cw; if (courtW < 3.3) return null;
    // Deep enough to be a garden, never a light well; the kitchen wing runs on past the kitchen to meet the back.
    let gap = Math.max(pick(r, [3.6, 4.2, 4.8, 5.4]), courtW * 0.62); const extra0 = Dp + gap - P.column.lb;
    if (extra0 < 1.5) gap += 1.5 - extra0 > 0.9 && P.column.lb - Dp >= 3.4 ? P.column.lb - Dp - gap : 1.5 - extra0;
    gap = round(gap, 2); const extra = round(Dp + gap - P.column.lb, 2);
    if (extra < -0.01 || (extra > 0.01 && extra < 1.45) || extra > 5.4) return null;
    if (extra > 0.01) {
      const wing = placedZones.find((q) => q.name === 'Kitchen wing')!; let y = P.column.lb;
      const parts = extra > 3.6 ? [round(Math.min(2.4, extra - 1.9), 2), 0] : [extra]; if (parts.length > 1) parts[1] = round(extra - parts[0]!, 2);
      parts.forEach((len, k) => { const z: ZRoom = k === parts.length - 1 && len >= 1.85 ? { kind: 'laundry', name: 'Laundry and utility', storey: 0, a: 0, b: 0, la: cw, lb: len } : { kind: 'store', name: 'Pantry', storey: 0, a: 0, b: 0, la: cw, lb: len }; wing.rooms.push({ z, rect: { x: 0, y: round(y), w: cw, d: len } }); y += len; });
      wing.rect = { ...wing.rect, d: round(wing.rect.d + extra) };
    }
    const y0 = round(Dp + gap, 2);
    // The bedroom block runs across the back from the gallery, past the kitchen wing's end so that the ring is closed.
    if (Z.la < courtW + 0.9) return null;
    links.push({ rect: { x: hallX[0], y: Dp, w: round(hallW), d: round(gap + Z.entry[1]) }, name: 'Court gallery' });
    zones.push({ z: Z, o: 'left', x0: hallX[0], y0, name: two ? 'House' : 'Bedroom wing' });
  } else if (parti === 'clusters' || parti === 'comb') {
    // A comb's one-storey wings are single-loaded, so each stays narrow enough for an ordinary roof.
    const wings = clusterWings(parti === 'comb'); if (!wings) return null;
    if (parti === 'comb') {
      // Wings off a cross gallery behind the living rooms, side by side like the teeth of a comb, a garden court between
      // each: every cluster has its own garden and its own door onto the gallery.
      const G = pick(r, [1.8, 2.1]); const gap = pick(r, [3.6, 4.2, 4.8]);
      const width = wings.reduce((t, z) => t + z.lb, 0) + gap * (wings.length - 1);
      if (width > env.w + 1e-6 || wings.length < 2) return null;
      let x = round(Math.min(0, (Pw - width) / 2), 2); const y0 = round(Dp + G, 2);
      const xs: number[] = [];
      wings.forEach((z, i) => { zones.push({ z, o: 'down', x0: x, y0, name: i === 0 ? 'Master wing' : `Bedroom wing ${i}` }); xs.push(x + z.entry[0], x + z.entry[1]); x = round(x + z.lb + gap, 2); });
      const g0 = Math.min(...xs, hallX[0]), g1 = Math.max(...xs, hallX[1]);
      // The gallery runs each way from the entrance hall: one piece either side of it and one behind it.
      for (const [a0, a1, nm] of [[g0, hallX[0], 'Garden gallery'], [hallX[0], hallX[1], 'Gallery hall'], [hallX[1], g1, 'Garden gallery']] as const) {
        if (a1 - a0 > 0.05) links.push({ rect: { x: round(a0), y: Dp, w: round(a1 - a0), d: G }, name: nm });
      }
    } else {
    let yL = Dp + pick(r, [2.4, 3.0, 3.6]), yR = Dp + pick(r, [2.4, 3.0, 3.6]); let end = Dp + 1.2;
    let leftNext = r() < 0.5;
    wings.forEach((z, i) => {
      const left = leftNext; leftNext = !leftNext;
      const y0 = round(left ? yL : yR, 2);
      zones.push({ z, o: left ? 'left' : 'right', x0: left ? hallX[0] : hallX[1], y0, name: i === 0 ? 'Master wing' : `Bedroom wing ${i}` });
      end = Math.max(end, y0 + z.entry[1]);
      if (left) yL = y0 + z.lb + pick(r, [3.0, 3.6, 4.2]); else yR = y0 + z.lb + pick(r, [3.0, 3.6, 4.2]);
    });
    links.push({ rect: { x: hallX[0], y: Dp, w: round(hallW), d: round(end - Dp) }, name: 'Garden gallery' });
    }
  } else if (parti === 'spine') {
    const g2 = parted(); if (!g2) return null;
    const A = g2.rest, B = g2.first; if (!A || !B || !A.singleLoaded || !B.singleLoaded) return null;
    const c1 = pick(r, [3.0, 3.3, 3.9]), c2 = pick(r, [3.0, 3.3, 3.9]);
    const deep = Math.max(Dp, P.column ? P.column.lb : 0); const ya = round((P.column && hallX[0] - A.la < P.column.la + 1 ? deep : Dp) + c1, 2);
    // The far pavilion's lobby turns to face the court between them.
    const yb = round(ya + A.lb + c2, 2);
    links.push({ rect: { x: hallX[0], y: Dp, w: round(hallW), d: round(yb + B.entry[1] - Dp) }, name: 'Garden gallery' });
    zones.push({ z: A, o: 'left', x0: hallX[0], y0: ya, name: 'Bedroom wing' }, { z: B, o: 'left', x0: hallX[0], y0: yb, name: 'Master wing' });
  } else if (parti === 'u-court' || parti === 'forecourt') {
    const g2 = parted(); if (!g2) return null;
    const A = g2.rest, B = g2.first; if (!A || !B || !A.singleLoaded || !B.singleLoaded) return null;
    const G = pick(r, [1.6, 1.8]); const up = parti === 'forecourt';
    const left = r() < 0.5 ? A : B, right = left === A ? B : A; const L = flipped(left);
    // Each wing's lobby runs along the court; its bedrooms look out to the side garden. A gallery along the living rooms joins them.
    const xl = round(Math.min(0, Pw - left.lb - right.lb - 4.2), 2); const xr = round(Math.max(Pw - right.lb, xl + left.lb + 3.6), 2);
    const gy = up ? -G : Dp, wy = up ? -G : round(Dp + G, 2);
    const gx0 = round(xl + L.entry[0]), gx1 = round(xr + right.entry[1]);
    if (hallX[0] < gx0 - 1e-6 || hallX[1] > gx1 + 1e-6) return null;
    links.push({ rect: { x: gx0, y: round(gy), w: round(gx1 - gx0), d: G }, name: up ? 'Entrance hall' : 'Garden gallery' });
    // Arriving through the court, the front door is in the gallery; the hall among the living rooms looks onto the garden.
    if (up) for (const p of pubRooms) if (p.name === 'Entrance hall') p.name = 'Garden hall';
    zones.push({ z: L, o: up ? 'up' : 'down', x0: xl, y0: wy, name: left === A ? 'Bedroom wing' : 'Master wing' }, { z: right, o: up ? 'up' : 'down', x0: xr, y0: wy, name: right === A ? 'Bedroom wing' : 'Master wing' });
  } else if (parti === 'split-wings') {
    const all = [...groundPrivate];
    const mi = all.findIndex((i) => i.kind === 'master');
    if (mi < 0) return null;
    const master = all.splice(mi, 1)[0]!;
    const wingA = [master, ...all.filter((i) => i.kind === 'study' || i.kind === 'store').slice(0, 1)];
    const wingB = all.filter((i) => !wingA.includes(i));
    if (!wingB.some((i) => BED.has(i.kind))) return null;
    // The master wing runs out to the left of the hall (entered from the hall's side), single-loaded so it stays
    // shallow; the children's wing runs back behind the living rooms from the hall's far end.
    const A = privateZone(cfg, [wingA], r, { stair: false, single: true, names: ['Master lobby'] });
    const B = privateZone(cfg, [wingB], r, { stair: false, single: true, names: ['Bedroom lobby'] });
    if (!A || !B) return null;
    // The master wing beside the hall, within the living rooms' depth where it fits (so the children's wing behind
    // never meets it); its lobby keeps 1.2 m of the hall's side wall.
    const aMid = (A.entry[0] + A.entry[1]) / 2;
    const ay = round(A.lb <= Dp ? (Dp - A.lb) * r() : Math.min(Dp - A.entry[1] + Math.max(0, (A.entry[1] - A.entry[0]) - 1.2), Math.max(0, Dp / 2 - aMid)), 2);
    zones.push({ z: A, o: 'left', x0: hallX[0], y0: ay, name: 'Master wing' });
    // The children's wing behind, its lobby over the hall.
    const bx = B.entry[0] === 0 ? hallX[0] : round((hallX[0] + hallX[1]) / 2 - (B.entry[0] + B.entry[1]) / 2, 2);
    zones.push({ z: B, o: 'down', x0: bx, y0: Dp, name: 'Bedroom wing' });
  } else if (parti === 'side-wing') {
    const Z = privateZone(cfg, privateFloors, r, { stair: two, single: false, names, endLounge });
    if (!Z) return null;
    // Beside the entrance hall, entered from its side: the lobby's centre lands somewhere along the hall's depth,
    // keeping 1.2 m of shared wall.
    if (hallX[0] > 1e-6) return null;
    const lob = (Z.entry[0] + Z.entry[1]) / 2; const half = (Z.entry[1] - Z.entry[0]) / 2;
    const at = Math.min(Dp - Math.max(0, 1.2 - half), Math.max(Math.max(0, 1.2 - half), Dp / 2 + (r() * 2 - 1) * (Dp / 2)));
    const y0 = round(at - lob, 2);
    zones.push({ z: Z, o: 'left', x0: 0, y0, name: two ? 'House' : 'Bedroom wing' });
  } else {
    const singleDraw = r() < 0.3;
    const single = !two && (idea.single ?? singleDraw);
    const Z = privateZone(cfg, privateFloors, r, { stair: two, single, names, endLounge });
    if (Z?.singleLoaded) gallery = true;
    if (!Z) return null;
    const slack = Math.max(0, (hallW + (Z.entry[1] - Z.entry[0])) / 2 - 1.2);
    let x0: number;
    if (parti === 'offset') {
      // Pushed as far to one side as the hall allows: the wing steps past the living rooms into an L.
      const side = r() < 0.5 ? -1 : 1;
      x0 = round(hallMid + side * slack - (Z.entry[0] + Z.entry[1]) / 2, 2);
    } else x0 = fitLobby(Z, hallMid, slack * 0.5);
    // Never a bedroom block against the kitchen: slide it along the hall (its lobby still meeting it) until it is clear.
    {
      const lo = Math.ceil((hallX[0] + 1.2 - Z.entry[1]) * 100 - 1e-6) / 100; const hi = Math.floor((hallX[1] - 1.2 - Z.entry[0]) * 100 + 1e-6) / 100;
      const kitchens = pubRooms.filter((p) => p.kind === 'kitchen' || p.kind === 'living-kitchen').map((p) => p.rect);
      const touches = (a: Rect, b: Rect) => {
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x); const oy = Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y);
        return (ox > 0.3 && oy > -0.01) || (oy > 0.3 && ox > -0.01);
      };
      const wing = P.column ? { x: P.column.a, y: 0, w: P.column.la, d: P.column.lb } : null;
      const clear = (x: number) => !kitchens.some((k) => touches(zoneRect(Z, x, Dp, 'down'), k)) && !(wing && overlaps(zoneRect(Z, x, Dp, 'down'), wing));
      if ((kitchens.length || wing) && !clear(x0)) {
        const options: number[] = [];
        for (let x = lo; x <= hi + 1e-6; x += 0.3) if (clear(x)) options.push(round(x, 2));
        if (options.length) x0 = options.sort((a, b) => Math.abs(a - x0) - Math.abs(b - x0))[0]!;
      }
    }
    if (narrowPlot) {
      // On a narrow plot the bedroom block stays within the living row's width where its lobby still meets the hall,
      // and where that keeps it clear of a kitchen wing beside the row.
      const lo = Math.ceil((hallX[0] + 1.2 - Z.entry[1]) * 100 - 1e-6) / 100; const hi = Math.floor((hallX[1] - 1.2 - Z.entry[0]) * 100 + 1e-6) / 100;
      const tucked = round(Math.min(hi, Math.max(lo, Math.min(Math.max(x0, Math.min(m0, Pw - Z.lb)), Math.max(m0, Pw - Z.lb)))), 2);
      const col = P.column ? { x: P.column.a, y: 0, w: P.column.la, d: P.column.lb } : null;
      if (!col || !overlaps(zoneRect(Z, tucked, Dp, 'down'), col)) x0 = tucked;
    }
    let y0 = Dp;
    if (parti === 'pavilion' || split) {
      // A garden court between the pavilions; a gallery over the shared span joins the hall to the lobby. In a split-level
      // house the gallery is the flight up to the sleeping wing.
      const gap = pick(r, split ? [3.0, 3.4] : [2.4, 3.0, 3.6]);
      // On a narrow plot the sleeping wing keeps within the buildable width; the gallery then runs across the court from
      // the hall to the lobby (never wider than 4.8 m), meeting each by 1.2 m.
      if (narrowPlot && Math.max(Pw, x0 + Z.lb) - Math.min(0, x0) > env.w + 1e-6 && Z.lb <= env.w) x0 = round(Math.max(Pw - env.w, Math.min(x0, env.w - Z.lb, Math.max(0, x0))), 2);
      let lo = Math.max(hallX[0], x0 + Z.entry[0]); let hi = Math.min(hallX[1], x0 + Z.entry[1]);
      if (hi - lo < 1.2 - 1e-6) {
        const e0 = x0 + Z.entry[0]; const e1 = x0 + Z.entry[1];
        if (e1 - e0 < 1.2 - 1e-6) return null;
        if (e1 <= hallX[1]) { lo = Math.min(e1 - 1.2, hallX[0]); hi = Math.max(e1, hallX[0] + 1.2); } else { lo = Math.min(e0, hallX[1] - 1.2); hi = Math.max(e0 + 1.2, hallX[1]); }
        if (hi - lo > 4.8 + 1e-6) return null;
      }
      lobbyX = [Math.max(lo, x0 + Z.entry[0]), Math.min(hi, x0 + Z.entry[1])];
      links.push({ rect: { x: round(lo), y: Dp, w: round(hi - lo), d: gap }, name: split ? 'Gallery stair' : 'Gallery' });
      y0 = round(Dp + gap, 2);
    }
    zones.push({ z: Z, o: 'down', x0, y0, name: two ? 'House' : 'Bedroom wing' });
  }

  // Into world coordinates, checking nothing overlaps.
  for (const zz of zones) {
    const rect = zoneRect(zz.z, zz.x0, zz.y0, zz.o);
    placedZones.push({ rect, rooms: zz.z.rooms.map((z) => ({ z, rect: place(z, zz.x0, zz.y0, zz.o) })), name: zz.name, storeys: zz.z.storeys });
  }
  const rects = [...placedZones.map((p) => p.rect), ...links.map((l) => l.rect)];
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (overlaps(rects[i]!, rects[j]!)) return null;
  // Onto the plot: the whole group inside the buildable area, its front on the building line, placed across the
  // width by the seed (hugging a side leaves one generous side garden).
  const x0 = Math.min(...rects.map((q) => q.x)); const x1 = Math.max(...rects.map((q) => q.x + q.w));
  const y1 = Math.max(...rects.map((q) => q.y + q.d)); const y0g = Math.min(...rects.map((q) => q.y));
  const W = x1 - x0; const D = y1 - y0g;
  if (W > env.w + 1e-6 || fy0 + D > env.y + env.d + 1e-6) return null;
  const slackX = env.w - W;
  // Whole centimetres, never over the line by a rounding.
  const across = pick(r, [0, 0.5, 0.5, 1]);
  // Knob g: hug one side (whichever the seed chose, the middle becomes a side), leaving one generous side garden.
  const hug = knobs.includes('g') ? (across === 0.5 ? 0 : across) : across;
  if (knobs.includes('g') && slackX < 4) return null;
  const dx = Math.min(round(env.x - x0 + hug * slackX, 2), Math.floor((env.x + env.w - x1) * 100 + 1e-6) / 100);
  // Knob f: the house stands back behind a front garden (the parking stays by the gate), keeping a back garden too.
  const slackY = env.y + env.d - (fy0 + D);
  // At least 3 m of garden gained in front (beyond the cars), most of the spare depth.
  if (knobs.includes('f') && slackY < 3) return null;
  let dy = round(fy0 - y0g + (knobs.includes('f') ? Math.min(slackY, Math.max(3, slackY * 0.8)) : 0), 2);
  const mirror = r() < 0.5;
  // A marked region: the house keeps its own shape and moves within the region's bounds until it lies wholly inside it.
  let dxR = dx;
  if (brief.region && !brief.site) {
    const poly = brief.region; const place = (ox: number, oy: number) => rects.every((q) => { const s = { x: q.x + ox, y: q.y + oy, w: q.w, d: q.d }; return rectInPolygon(mirror ? { ...s, x: env.x + env.w - (s.x - env.x) - s.w } : s, poly); });
    if (!place(dxR, dy)) {
      const xMax = Math.floor((env.x + env.w - x1) * 100 + 1e-6) / 100; const yMax = round(env.y + env.d - (fy0 + D) + fy0 - y0g, 2);
      let found = false;
      for (const fy of [0, 0.15, 0.3, 0.5, 0.7, 1]) { for (const fx of [0, 0.25, 0.5, 0.75, 1]) { const ox = round(env.x - x0 + fx * slackX, 2), oy = round(fy0 - y0g + fy * Math.max(0, yMax - (fy0 - y0g)), 2); if (ox <= xMax + 1e-6 && place(ox, oy)) { dxR = ox; dy = oy; found = true; break; } } if (found) break; }
      if (!found) return null;
    }
  }
  const mx = (q: Rect): Rect => {
    const s = { x: round(q.x + dxR), y: round(q.y + dy), w: q.w, d: q.d };
    return mirror ? { ...s, x: round(env.x + env.w - (s.x - env.x) - s.w) } : s;
  };
  const blocks: Block[] = []; const placed: EnginePlaced[] = [];
  // A roof terrace needs the bedroom block right behind a single-storey living wing.
  const terrace = idea.upper === 'terrace' && two && zones.length === 1 && Math.abs(zones[0]!.y0 - Dp) < 0.01 && zones[0]!.o === 'down';
  if (idea.upper === 'terrace' && !terrace) return null;
  placedZones.forEach((p, i) => {
    const b = mx(p.rect);
    const id = `b${i + 1}`;
    blocks.push({ id, name: p.name, kind: 'house', storeys: p.storeys, ...b, ridge: b.w >= b.d ? 'x' : 'y' });
    for (const q of p.rooms) {
      // Sky terrace: the upstairs rooms on the living wing's side open onto the terrace through full-height glass.
      const ontoTerrace = terrace && i > 0 && q.z.storey === 1 && Math.abs(q.rect.y - mainRect.d) < 0.01 && q.rect.x < mainRect.x + mainRect.w - 0.5 && q.rect.x + q.rect.w > mainRect.x + 0.5 && q.z.kind !== 'corridor' && q.z.kind !== 'stair';
      placed.push({ kind: q.z.kind, name: q.z.name, storey: q.z.storey, block: id, ...mx(q.rect), ...(ontoTerrace ? { glazing: 'full-height' as const } : {}) });
    }
  });
  links.forEach((l, i) => {
    const b = mx(l.rect); const id = `l${i + 1}`;
    blocks.push({ id, name: l.name, kind: 'house', storeys: 1, ...b, ridge: b.w >= b.d ? 'x' : 'y' });
    placed.push({ kind: 'corridor', name: l.name, storey: 0, block: id, ...b, ...(SPECIAL_ARRANGEMENTS.has(parti) && !split ? { glazing: 'full-height' as const } : {}) });
  });
  // Split level: the sleeping wing stands up by a short flight (half a storey on two floors), climbed in the gallery.
  const flight = split ? blocks.find((b) => b.name === 'Gallery stair') : undefined;
  if (split && !flight) return null;
  const lift = two ? 1.5 : pick(r, [0.9, 1.05]); const n = Math.ceil(lift / 0.17); const going = 0.28;
  if (flight && n * going + 0.7 > flight.d) return null;
  // The flight climbs where the link meets the lobby (the whole link when it is no wider than the lobby's share).
  const stepsAt = flight && lobbyX ? Math.max(0, mx({ x: lobbyX[0], y: 0, w: lobbyX[1] - lobbyX[0], d: 1 }).x - flight.x) : 0;
  const stepsW = flight && lobbyX ? Math.min(flight.w - stepsAt, lobbyX[1] - lobbyX[0]) : flight?.w ?? 0;
  const raised = blocks.filter((b) => b.name === 'House' || b.name === 'Bedroom wing');
  if (flight && raised.length !== 1) return null;
  const shape = flight ? { kind: 'split' as const, lift, raised: raised.map((b) => b.id), steps: { block: flight.id, x: round(flight.x + stepsAt + 0.11), y: round(flight.y + flight.d - 0.1 - n * going), w: round(stepsW - 0.22), d: round(n * going), n } } : undefined;
  const d = finish(plot, brief, knobs.includes('s') ? { ...cfg, entrySide: true } : cfg, site, { key: `free-${seed}-${idea.key}`, name: idea.title, blurb: idea.story, typology: 'hub', ...(shape ? { shape } : {}) }, blocks, placed);
  if (terrace) {
    // The terrace itself: a railed deck on the living wing's flat roof, set in from its edges.
    const t = mx({ x: mainRect.x + 0.15, y: 0.15, w: mainRect.w - 0.3, d: mainRect.d - 0.15 });
    d.elements = [...d.elements, { id: 'roof-terrace', kind: 'balcony', storey: 1, ...t, label: 'Roof terrace', material: d.finishes[0]?.accent ?? 'timber' }];
  }
  // The idea is the design's concept: its name, its story and its moves; the palette follows the style.
  // The words follow the drawing: a gallery is claimed only where the bedrooms really line one side of it.
  if (!two && idea.single && !gallery && !recipe) return null;
  const told = !two && idea.single && !gallery && recipe ? recipeIdea({ ...recipe, bedrooms: 'lobby' }, 1) : idea;
  d.concept = { designId: d.id, title: told.title, story: told.story, moves: told.moves, palette: conceptFor(d).palette, source: 'engine' };
  void PARTI_NAMES;
  return d;
}

/**
 * Up to `count` new concepts for a brief from one run, every one passing every check, best first. Different seeds give
 * different houses; a run never returns two near-identical ones (same plan signature).
 */
export function freeDesigns(plot: Plot, briefIn: Partial<DesignBrief>, opts: { seed: number; tries?: number; count?: number; cfg?: DesignConfig } & FreeOptions): Design[] {
  const cfg = opts.cfg ?? DEFAULT_DESIGN_CONFIG;
  const out: Design[] = []; const seen = new Set<string>(); const perIdea = new Map<string, number>();
  const tries = opts.tries ?? 60; const count = opts.count ?? 12;
  for (let k = 0; k < tries && out.length < count; k++) {
    const d = freeDesign(plot, briefIn, attemptSeed(opts.seed, k), cfg, opts);
    if (!d || d.checks.some((c) => c.status === 'fail') || !wellPlanned(d)) continue;
    const sig = d.blocks.map((b) => `${Math.round(b.x)}:${Math.round(b.y)}:${Math.round(b.w)}:${Math.round(b.d)}`).sort().join('|');
    if (seen.has(sig)) continue;
    // Variety: at most two houses from one idea in a run, so the ideas that fit most easily do not crowd out the rest.
    const idea = d.concept?.title ?? d.name;
    if ((perIdea.get(idea) ?? 0) >= 2) continue;
    perIdea.set(idea, (perIdea.get(idea) ?? 0) + 1);
    seen.add(sig); out.push(d);
  }
  return out.sort((a, b) => b.review.score - a.review.score);
}

/** The standard an AI layout is held to: no toilet beside food, no clash such as a kitchen against a bedroom. */
export function wellPlanned(d: Design): boolean {
  return !d.checks.some((c) => c.code === 'hygiene' && c.status !== 'pass') && !planningAnalysis(d.rooms).bad.some((x) => x.score <= -2);
}

/** Any design by its id: a free design is rebuilt from the seed in its id, an engine design found among the candidates. */
export function findDesign(plot: Plot, briefIn: Partial<DesignBrief>, id: string, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Design | null {
  // free-<seed>-<idea>-<storeys>s-<bedrooms>b…: the seed and the idea rebuild the very same house.
  const m = /^free-(\d+)-(.+?)-\d+s-\d+b/.exec(id); const g = /-gp(\d+)$/.exec(id); const brief = g ? { ...briefIn, garden: Number(g[1]) } : briefIn;
  if (m) { const d = freeDesign(plot, brief, Number(m[1]), cfg, { idea: m[2] }); return d && d.id === id ? d : null; }
  // An engine variant (variants.ts): its base design, moved and opened as its knobs say.
  const v = variantOf(id);
  if (v) { const base = candidateDesigns(plot, brief, cfg).find((d) => d.id === v.base); const d = base ? engineVariant(base, v.knobs, cfg) : null; return d && d.id === id ? d : null; }
  return candidateDesigns(plot, brief, cfg).find((d) => d.id === id) ?? null;
}

// ---------------------------------------------------------------- houses that are not on right angles

interface Shaped { plot: Plot; brief: DesignBrief; cfg: DesignConfig; site: Rect; env: Rect; fy0: number; r: Rng; g: Item[]; upper: Item[]; seed: number; idea: DesignIdea }
const PUBLIC_KINDS: ReadonlySet<RoomKind> = new Set(['living', 'living-kitchen', 'dining', 'kitchen', 'laundry', 'gaming', 'cinema', 'lounge', 'meeting']);

/**
 * A round house: a row of rooms curled into a ring. The entrance hall faces the street with the living rooms to one side of
 * it and the bedrooms to the other; every room looks outwards, and a glazed gallery runs round a circular court that stays
 * open to the garden at the back.
 */
function roundHouse(q: Shaped): Design | null {
  // Rooms at their usual size where the ring fits, else a little smaller, never under their minimum.
  for (const f of [1, 0.9, 0.82, 0.75]) { const s = (xs: Item[]) => xs.map((i) => ({ ...i, target: Math.max(i.min, i.target * f) })); const d = ringOf({ ...q, g: s(q.g), upper: s(q.upper) }, f < 0.9); if (d) return d; }
  return null;
}
function ringOf({ plot, brief, cfg, site, env, fy0, r, g, upper, seed, idea }: Shaped, tight: boolean): Design | null {
  const two = brief.storeys === 2; const G = 1.6; const Dr = two ? cfg.stair.minRunM : pick(r, [3.9, 4.2]); const D = round(Dr + G);
  const wc = g.find((i) => i.kind === 'wc') ?? null; const pub = g.filter((i) => PUBLIC_KINDS.has(i.kind)); const rest = g.filter((i) => !pub.includes(i) && i !== wc);
  const order = (k: RoomKind) => ['store', 'laundry', 'cinema', 'gaming', 'lounge', 'kitchen', 'dining', 'living-kitchen', 'living'].indexOf(k);
  const wide = (xs: Item[]) => xs.map((i) => (i.kind === 'store' ? { ...i, minDim: Math.max(i.minDim, 1.3) } : i));
  const left = wide([...pub]).sort((a, b) => order(a.kind) - order(b.kind));
  const suites = (xs: Item[]) => xs.flatMap((i) => (suite(i) ? suiteOf(cfg, i) : i.kind === 'master' && i.withEnsuite ? [{ ...i, withEnsuite: false, target: cfg.rooms.master.targetM2 }, { ...item(cfg, 'ensuite', 'Ensuite') }] : [i]));
  // Bedrooms with the bathrooms between them, the master suite at the quiet end.
  const beds = rest.filter((i) => i.kind === 'bedroom'), wet = rest.filter((i) => i.kind === 'bathroom'), other = rest.filter((i) => i.kind !== 'bedroom' && i.kind !== 'bathroom' && i.kind !== 'master'), master = rest.filter((i) => i.kind === 'master');
  const line = (b: Item[], w: Item[], o: Item[], m: Item[]) => { const out: Item[] = [...o.filter((i) => i.kind === 'store')]; const bb = [...b], ww = [...w]; while (bb.length || ww.length) { if (bb.length) out.push(bb.shift()!); if (ww.length) out.push(ww.shift()!); } return wide(suites([...out, ...o.filter((i) => i.kind !== 'store'), ...m])); };
  const stair: Item = { kind: 'stair', name: 'Stair', target: cfg.stair.foldedM * Dr, min: 0, minDim: cfg.stair.foldedM, fixedW: cfg.stair.foldedM };
  const right = [...(two ? [stair] : []), ...line(beds, wet, other, master)]; if (!two && !beds.length && !master.length) return null;
  if (two && right.length === 1) right.push(item(cfg, 'lounge', 'Family room'));
  const up = two ? [stair, ...line(upper.filter((i) => i.kind === 'bedroom'), upper.filter((i) => i.kind === 'bathroom'), upper.filter((i) => !['bedroom', 'bathroom', 'master'].includes(i.kind)).map((i) => (i.kind === 'lounge' && /lounge|family room/i.test(i.name) ? { ...i, name: 'Family lounge' } : i)), upper.filter((i) => i.kind === 'master'))] : [];
  const hallW = tight ? 1.8 : pick(r, [2.0, 2.2]), wcW = wc ? (tight ? 1.3 : 1.5) : 0; const lenL = round(bandLength(proportioned(left, Dr), Dr), 2), lenR = round(Math.max(bandLength(proportioned(right, Dr), Dr), up.length ? bandLength(proportioned(up, Dr), Dr) : 0), 2);
  const L = round(lenL + hallW + wcW + lenR); const open = pick(r, tight ? [2.6, 3.0] : [3.2, 3.8, 4.4]);
  const rm = round(Math.max((L + open) / (2 * Math.PI), 1.8 + D / 2)); const ro = round(rm + D / 2); const ri = ro - D;
  if (2 * ro > env.w + 1e-6 || fy0 + 2 * ro > env.y + env.d + 1e-6 || ri < 1.7) return null;
  const mirror = r() < 0.5; const slack = env.w - 2 * ro; const cx = round(env.x + ro + slack * pick(r, [0, 0.5, 0.5, 1]), 3); const cy = round(fy0 + ro, 3); const xm = cx;
  // The hall faces the street: its middle is where the ring meets the front.
  const x0 = round(xm - lenL - hallW / 2); const y0 = fy0;
  const rooms: EnginePlaced[] = []; const put = (kind: RoomKind, name: string, storey: number, block: string, x: number, y: number, w: number, d: number, glass = false) => rooms.push({ kind, name, storey, block, x: round(x), y: round(y), w: round(w), d: round(d), ...(glass ? { glazing: 'full-height' as const } : {}) });
  const b1: Block = { id: 'b1', name: two ? 'Living wing' : 'House', kind: 'house', storeys: 1, x: x0, y: y0, w: round(two ? lenL + hallW + wcW : L), d: D, ridge: 'x' };
  const blocks: Block[] = [b1]; if (two) blocks.push({ id: 'b2', name: 'House', kind: 'house', storeys: 2, x: round(x0 + lenL + hallW + wcW), y: y0, w: lenR, d: D, ridge: 'x' });
  const rb = two ? 'b2' : 'b1';
  const band = (items: Item[], a: number, la: number, storey: number, block: string) => { const out: ZRoom[] = []; lay(items, { a, b: 0, la, lb: Dr }, 'end', cfg, storey, STUDY_FILLER, out); for (const z of out) put(z.kind, z.name, storey, block, x0 + z.a, y0 + z.b, z.la, z.lb, z.kind === 'living' || z.kind === 'living-kitchen'); };
  band(left, 0, lenL, 0, 'b1');
  put('corridor', 'Entrance hall', 0, 'b1', x0 + lenL, y0, hallW, Dr);
  if (wc) { put('wc', wc.name, 0, 'b1', x0 + lenL + hallW, y0, wcW, 2.1); put('store', 'Cloaks', 0, 'b1', x0 + lenL + hallW, y0 + 2.1, wcW, Dr - 2.1); }
  const a1 = round(lenL + hallW + wcW);
  band(right, a1, lenR, 0, rb);
  put('corridor', 'Ring gallery', 0, 'b1', x0, y0 + Dr, two ? a1 : L, G, true);
  if (two) { put('corridor', 'Stair hall', 0, 'b2', x0 + a1, y0 + Dr, lenR, G, true); band(up, a1, lenR, 1, 'b2'); put('corridor', 'Landing', 1, 'b2', x0 + a1, y0 + Dr, lenR, G, true); }
  let placed = rooms, bs = blocks;
  if (mirror) { const flip = <T extends Rect>(q: T): T => ({ ...q, x: round(2 * xm - q.x - q.w) }); placed = rooms.map(flip); bs = blocks.map(flip); }
  // A ring keeps its roof behind a parapet: a pitched one would not close round the curve.
  return finish(plot, brief.roof === 'flat' ? brief : { ...brief, roof: 'hidden' }, cfg, site, { key: `free-${seed}-${idea.key}`, name: idea.title, blurb: idea.story, typology: 'hub', shape: { kind: 'round', cx, cy, ro, rm, xm, y0 } }, bs, placed);
}

/**
 * A triangular house: wide at the front, narrowing to a blunted point in the garden. Living rooms across the front, a
 * spine behind the entrance hall with rooms either side, and the master suite in the tip with garden on three sides.
 */
function triangleHouse({ plot, brief, cfg, site, env, fy0, r, g, upper, seed, idea }: Shaped): Design | null {
  const two = brief.storeys === 2; const wcItem = g.find((i) => i.kind === 'wc') ?? null;
  const pub = g.filter((i) => PUBLIC_KINDS.has(i.kind) && i.kind !== 'lounge' && i.kind !== 'laundry'); const rest = g.filter((i) => !pub.includes(i) && i !== wcItem);
  const dA = pick(r, [4.8, 5.1, 5.4]), dB = pick(r, two ? [3.3, 3.45] : [3.3, 3.5]), dC = two ? cfg.stair.minRunM : pick(r, [3.3, 3.5]), dM = pick(r, [3.3, 3.6]), dE = 1.9;
  const T = round(dA + dB + dC + dM + dE); if (fy0 + T > env.y + env.d + 1e-6) return null;
  const k1 = pick(r, env.w < 17 ? [0.36, 0.44, 0.5] : [0.28, 0.34, 0.42]); const k = (y: number) => 1 + (k1 - 1) * (y / T);
  const hallW = 2.2, wcW = wcItem ? 1.5 : 0;
  // Wide enough at the front for its rooms, at the true width half way down the row.
  const lead = pub.filter((i) => i.kind === 'living' || i.kind === 'living-kitchen'), tail = arrange(pub.filter((i) => !lead.includes(i)), 'corridor'); const kA = k(dA / 2);
  const lenLead = bandLength(proportioned(lead, dA), dA) / kA, lenTail = tail.length ? bandLength(proportioned(tail, dA), dA) / kA : 0;
  const W = round(Math.min(env.w, Math.max(lenLead + lenTail + hallW + wcW, 12.4) + pick(r, [0, 0.4, 0.8])), 2); if (lenLead + lenTail + hallW + wcW > W + 1e-6 || W < 11.4) return null;
  const yB = dA, yC = round(dA + dB), yM = round(dA + dB + dC), yE = round(yM + dM);
  // The spine keeps a walking width where the plan is narrowest along it.
  const spine = round(Math.max(1.9, 1.25 / k(yM)), 2); const sx = round(lenLead + (W - lenLead - lenTail - hallW - wcW) / 2 + wcW + (hallW - spine) / 2, 2); const side = [sx, round(W - sx - spine, 2)];
  if (Math.min(...side) * k(yC) < 2.9) return null;
  const about = pick(r, [0, 0.5, 0.5, 1]); // a straight side left or right, or both sides slanting
  const rooms: EnginePlaced[] = []; const put = (kind: RoomKind, name: string, storey: number, x: number, y: number, w: number, d: number) => rooms.push({ kind, name, storey, block: 'b1', x: round(x), y: round(y), w: round(w), d: round(d) });
  /** A row of rooms across [x, x+w], sized by their true width at this depth. */
  const row = (items: Item[], st: number, x: number, w: number, y: number, d: number, sideOf: 'start' | 'end') => { const q = k(y + d / 2); const out: ZRoom[] = []; lay(items, { a: 0, b: 0, la: round(w * q, 4), lb: d }, sideOf, cfg, st, { big: null, small: null }, out); for (const z of out) put(z.kind, z.name, st, x + z.a / q, y + z.b, z.la / q, z.lb); };
  const lw = round(lenLead + (W - lenLead - lenTail - hallW - wcW) / 2, 2); // living side of the hall
  for (let st = 0; st < (two ? 2 : 1); st++) {
    const items = st === 0 ? rest : upper; const master = items.find((i) => i.kind === 'master') ?? null;
    const beds = items.filter((i) => i.kind === 'bedroom'), baths = items.filter((i) => i.kind === 'bathroom'), extra = items.filter((i) => !['bedroom', 'bathroom', 'master', 'lounge'].includes(i.kind));
    if (st === 0) {
      row(lead, 0, 0, lw, 0, dA, 'end'); put('corridor', 'Entrance hall', 0, lw + wcW, 0, hallW, dA);
      // The guest WC stands between the living room and the hall; behind it the hall widens into the living room.
      if (wcItem) { put('wc', wcItem.name, 0, lw, 0, wcW, 2); put('corridor', 'Entrance hall', 0, lw, 2, wcW, dA - 2); }
      const rx = round(lw + wcW + hallW); if (tail.length) row(tail, 0, rx, round(W - rx), 0, dA, 'start'); else if (W - rx > 0.5) return null;
    } else {
      // Upstairs: two bedrooms in the front corners, the family lounge between them.
      const c = beds.splice(0, 2); if (c.length < 2) return null;
      row([c[0]!], 1, 0, lw, 0, dA, 'end'); put('lounge', 'Family lounge', 1, lw, 0, round(hallW + wcW), dA); row([c[1]!], 1, round(lw + hallW + wcW), round(W - lw - hallW - wcW), 0, dA, 'start');
    }
    // Behind: the spine with two rooms each side.
    put('corridor', st === 0 ? (two ? 'Stair hall' : 'Bedroom lobby') : 'Landing', st, sx, yB, spine, dB + dC);
    const cells: { x: number; w: number; y: number; d: number; s: 'end' | 'start' }[] = [{ x: 0, w: side[0]!, y: yB, d: dB, s: 'end' }, { x: round(sx + spine), w: side[1]!, y: yB, d: dB, s: 'start' }, { x: 0, w: side[0]!, y: yC, d: dC, s: 'end' }, { x: round(sx + spine), w: side[1]!, y: yC, d: dC, s: 'start' }];
    /** Rooms one behind the other down a side of the spine, so each has its own door off it. */
    const fillCell = (c: (typeof cells)[number], xs: Item[]) => { const q = k(c.y + c.d / 2); const need = xs.map((i) => Math.max(i.minDim, i.min / (c.w * q))); const sum = need.reduce((a, b) => a + b, 0); if (sum > c.d + 1e-6) return false; let y = c.y; xs.forEach((i, n) => { const h = n === xs.length - 1 ? round(c.y + c.d - y) : round(need[n]! + ((c.d - sum) * (i.kind === 'bathroom' ? 0.2 : 0.8)) / xs.length); put(i.kind, i.name, st, c.x, y, c.w, h); y = round(y + h); }); return true; };
    const left = [...cells]; const take = (i: number) => left.splice(i, 1)[0]!;
    if (two) { const c = take(2); const sw = round(cfg.stair.foldedM / k(c.y + c.d / 2) + 0.15, 2); if (c.w - sw < 0.2) return null; put('stair', 'Stair', st, c.x + c.w - sw, c.y, sw, c.d); const q = (c.w - sw) * k(yM); if (q >= 1.0) put('store', st === 0 ? 'Store' : 'Linen store', st, c.x, c.y, c.w - sw, c.d); else return null; }
    const lists: Item[][] = []; const wet = [...baths]; const small = [...extra];
    for (const b of beds) lists.push([b]);
    if (wet.length || !lists.length || lists.length < left.length) { const w = wet.splice(0, 1); lists.push([...(w.length ? w : [item(cfg, 'bathroom', st === 0 && !two ? 'Bathroom 1' : 'Bathroom')]), ...(small.length ? small.splice(0, 1) : [item(cfg, 'store', 'Store')])]); }
    while (lists.length < left.length) lists.push(wet.length ? [wet.shift()!, ...small.splice(0, 1)] : small.length ? [small.shift()!] : [item(cfg, 'study', lists.some((l) => l.some((i) => i.name === 'Study')) ? 'Family room' : 'Study')].map((i) => (i.name === 'Family room' ? item(cfg, 'lounge', 'Family room') : i)));
    if (st > 0 && lists.length > left.length) return null;
    if (st === 0 && !two) {
      // Behind the kitchen a store and the bathroom come first, so no bedroom stands against it.
      const c = { ...cells[1]!, d: round(dB + dC) }; const bd = beds.splice(0, 1); if (!bd.length) return null;
      const st0 = small.find((i) => i.kind === 'store') ?? item(cfg, 'store', 'Store'); const rest2 = small.filter((i) => i !== st0);
      if (!fillCell(c, [{ ...st0, minDim: Math.max(1.4, st0.minDim) }, baths[0] ?? item(cfg, 'bathroom', 'Bathroom 1'), bd[0]!])) return null;
      const l = [...beds.map((i) => [i]), ...rest2.map((i) => [i])]; if (l.length > 2) return null;
      while (l.length < 2) l.push([item(cfg, 'study', l.some((x) => x[0]!.kind === 'study') ? 'Family room' : 'Study')].map((i) => (i.name === 'Family room' ? item(cfg, 'lounge', 'Family room') : i)));
      if (!fillCell(cells[0]!, l[0]!) || !fillCell(cells[2]!, l[1]!)) return null;
    } else if (st === 0) {
      const c = { ...cells[1]!, d: round(dB + dC) }; const st0 = small.find((i) => i.kind === 'store') ?? item(cfg, 'store', 'Store'); const rest2 = small.filter((i) => i !== st0);
      if (!fillCell(c, [{ ...st0, minDim: Math.max(1.4, st0.minDim) }, baths[0] ?? item(cfg, 'bathroom', 'Bathroom 1'), beds.shift() ?? item(cfg, 'study', 'Study')])) return null;
      if (beds.length > 1) return null; if (!fillCell(cells[0]!, [beds.shift() ?? rest2.shift() ?? item(cfg, 'lounge', 'Family room')])) return null;
    } else for (const [n, l] of lists.entries()) if (!fillCell(left[n]!, l)) return null;
    // The tip: the master suite (or, on a floor without one, a family room), its bathroom and wardrobe across the point.
    const tip = master ? 'master' as const : 'lounge' as const;
    if (master) { put('master', master.name, st, 0, yM, W, dM); const half = round(W * 0.55, 2); put('ensuite', 'Ensuite', st, 0, yE, half, dE); put('store', 'Walk-in wardrobe', st, half, yE, round(W - half), dE); }
    else put(tip, 'Garden room', st, 0, yM, W, round(dM + dE));
  }
  const ox = round(env.x + (env.w - W) * pick(r, [0, 0.5, 0.5, 1]), 3); const oy = fy0; const flip = r() < 0.5;
  const placed = rooms.map((q) => ({ ...q, x: round(ox + (flip ? W - q.x - q.w : q.x)), y: round(oy + q.y) }));
  const block: Block = { id: 'b1', name: 'House', kind: 'house', storeys: two ? 2 : 1, x: ox, y: oy, w: W, d: T, ridge: 'y' };
  return finish(plot, brief, cfg, site, { key: `free-${seed}-${idea.key}`, name: idea.title, blurb: idea.story, typology: 'hub', shape: { kind: 'triangle', xc: round(ox + W * about), y0: oy, y1: round(oy + T), k1 } }, [block], placed);
}
