/**
 * The free-form house solver: a house composed of zones sized from their own rooms (a public row with the entrance
 * hall; private zones of a short lobby with rooms down its sides and a suite across its end), every dimension and how
 * the zones meet chosen by a seed. The same seed always gives the same house, so `findDesign` rebuilds a design from
 * its id (`free-<seed>-…`) by replaying the same random draws: never change their order or number.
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

/** A small, fast seeded generator (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A seed for the k-th attempt of a run (spread so neighbouring runs share nothing). */
export function attemptSeed(seed: number, k: number): number {
  let h = (seed ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) % 1_000_000_000;
}
type Rng = () => number;
const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

/** A room in a zone's own frame: `a` along its lobby from the entry (or along the street), `b` across it. */
interface ZRoom { kind: RoomKind; name: string; storey: number; a: number; b: number; la: number; lb: number }
/** `entry`: where the zone is entered, across `b` (its lobby). */
interface Zone { la: number; lb: number; rooms: ZRoom[]; entry: [number, number]; storeys: number; singleLoaded?: boolean }
const zr = (kind: RoomKind, name: string, storey: number, a: number, b: number, la: number, lb: number): ZRoom => ({ kind, name, storey, a, b, la, lb });
const noStair = (xs: Item[]) => xs.filter((i) => i.kind !== 'stair' && i.kind !== 'lift');
const floorItems = (f: { front: Item[]; rear: Item[] }) => noStair([...f.front, ...f.rear]);

/** A bedroom with its own bathroom, and the two rooms it is laid as. */
const suite = (i: Item) => i.kind === 'bedroom' && !!i.withEnsuite;
const suiteOf = (cfg: DesignConfig, i: Item): [Item, Item] => [{ ...i, withEnsuite: false, target: cfg.rooms.bedroom.targetM2 }, { ...item(cfg, 'ensuite', `${i.name} ensuite`) }];
const inboardOf = (i: Item): Item => ({ ...i, withEnsuite: false, inboard: true, fixedW: INBOARD.width });
/** A suite with its bathroom by the hall (m), hotel-wise: four or five still open off one short lobby. */
const INBOARD = { width: 3.3, band: 5.15, depth: 1.9, recess: 1.5 };
const BED: ReadonlySet<RoomKind> = new Set(['bedroom', 'master']);
const STUDY_FILLER: EngineFiller = { big: { kind: 'study', name: 'Study' }, small: { kind: 'store', name: 'Linen store' } };

/** Rooms kept at least `depth / 1.8` along the band: no 2.1 m kitchen running six metres deep. */
const PROPORTIONED: ReadonlySet<RoomKind> = new Set(['living', 'dining', 'kitchen', 'living-kitchen', 'lounge', 'master', 'bedroom', 'study', 'gym', 'gaming', 'cinema', 'prayer', 'laundry']);
const proportioned = (items: Item[], depth: number) => items.map((i) => (PROPORTIONED.has(i.kind) && !i.fixedW && !i.withEnsuite ? { ...i, minDim: Math.max(i.minDim, round(depth / 1.8, 2)) } : i));
const lenOf = (xs: Item[], d: number) => bandLength(proportioned(xs, d), d);
function lay(itemsIn: Item[], band: { a: number; b: number; la: number; lb: number }, side: 'start' | 'end', cfg: DesignConfig, storey: number, filler: EngineFiller, out: ZRoom[]) {
  const items = proportioned(itemsIn, band.lb);
  // One filler study per floor at most: a second spare length becomes a store.
  const studied = out.some((z) => z.storey === storey && z.name === 'Study');
  const fill: EngineFiller = studied && filler.big?.kind === 'study' ? { big: null, small: filler.small } : filler;
  for (const p of layBand(items, band, side, cfg, fill)) {
    if (p.item.inboard) {
      // By the hall: the ensuite, and beside it a recess with the bedroom's door; the bedroom keeps the outside wall.
      const { a, b, la, lb } = p.r; const near = side === 'end' ? round(b + lb - INBOARD.depth, 3) : b; const ew = round(la - INBOARD.recess, 3);
      out.push(zr(p.item.kind, p.item.name, storey, a, side === 'end' ? b : round(b + INBOARD.depth, 3), la, round(lb - INBOARD.depth, 3)));
      out.push(zr('ensuite', ensuiteName(p.item), storey, a, near, ew, INBOARD.depth), zr('corridor', `${p.item.name} lobby`, storey, round(a + ew, 3), near, INBOARD.recess, INBOARD.depth));
      continue;
    }
    out.push({ kind: p.item.kind, name: p.item.name, storey, ...p.r });
    if (p.ensuite) out.push({ kind: 'ensuite', name: ensuiteName(p.item), storey, ...p.ensuite });
  }
}

/**
 * A private zone: a lobby from the entry, rooms down one side (single-loaded) or both, the master suite (else the
 * floor's largest room) across its end. `floors[0]` is its ground floor; a stair heads the same band on every floor.
 */
function privateZone(cfg: DesignConfig, floors: Item[][], r: Rng, o: { stair: boolean; single: boolean; names: string[]; endLounge?: boolean }): Zone | null {
  const one = privateZoneOf(cfg, floors, r, o);
  if (!o.single) return one;
  // A single-loaded wing that would need too long a lobby is laid with rooms down both sides instead.
  return one ? { ...one, singleLoaded: true } : privateZoneOf(cfg, floors, r, { ...o, single: false });
}
function privateZoneOf(cfg: DesignConfig, floors: Item[][], r: Rng, o: { stair: boolean; single: boolean; names: string[]; endLounge?: boolean }): Zone | null {
  const run = cfg.stair.minRunM;
  const stairItem = (): Item => ({ kind: 'stair', name: 'Stair', target: cfg.stair.foldedM * run, min: 0, minDim: cfg.stair.foldedM, fixedW: cfg.stair.foldedM });
  const flip = r() < 0.5;
  const planFor = (sdL: number, sdR: number, pair = false, inboard = false) => floors.map((items, f) => {
    const all = noStair(items);
    const mi = all.findIndex((i) => i.kind === 'master');
    let master = mi >= 0 ? all.splice(mi, 1)[0]! : null;
    let lounge: Item | null = null;
    // First floor only: the family lounge takes the end, the master suite moves down a side, its ensuite beside it.
    if (o.endLounge && f === 1) {
      if (master) { all.push({ ...master, withEnsuite: false, target: cfg.rooms.master.targetM2 }); if (master.withEnsuite) all.push(item(cfg, 'ensuite', 'Ensuite')); }
      master = null;
      const li = all.findIndex((i) => i.kind === 'lounge');
      lounge = li >= 0 ? all.splice(li, 1)[0]! : item(cfg, 'lounge', 'Family lounge');
    }
    // A floor with a kitchen keeps cooking and sleeping apart: dining and kitchen down one side, bedrooms and
    // bathrooms down the other, a family room across the end.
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
      // Dining nearest the hall, the kitchen beyond it.
      const foodSide = stairSide === L ? R : L;
      foodSide.push(...food.filter((i) => i.kind === 'dining'), ...food.filter((i) => i.kind !== 'dining'));
      stairSide.push(...all.filter((i) => BED.has(i.kind) || i.kind === 'bathroom' || i.kind === 'wc').flatMap((i) => (suite(i) ? (inboard ? [inboardOf(i)] : suiteOf(cfg, i)) : [i])));
      const rest = all.filter((i) => !BED.has(i.kind) && i.kind !== 'bathroom' && i.kind !== 'wc');
      for (const it of rest) (lenOf(L, sdL) <= lenOf(R, sdR) ? L : R).push(it);
      return { master, endItem, twin, L: stairSide === L ? arrangeKeepStair(L) : L, R: stairSide === R ? arrangeKeepStair(R) : R, f };
    }
    // Bedrooms, each followed by a bathroom, then the rest; the shorter side so far takes the next, so both end level.
    const beds = all.filter((i) => BED.has(i.kind)); const wet = all.filter((i) => i.kind === 'bathroom' || i.kind === 'wc');
    const rest = all.filter((i) => !beds.includes(i) && !wet.includes(i));
    const order: Item[] = [];
    while (beds.length || wet.length) { if (beds.length) order.push(beds.shift()!); if (wet.length) order.push(wet.shift()!); }
    order.push(...rest);
    const put = (side: Item[], it: Item) => {
      if (!suite(it)) { side.push(it); return; }
      if (inboard) { side.push(inboardOf(it)); return; }
      // A suite's bathroom beside its bedroom on the outside wall, back to back with the next suite's where two meet.
      const [bed, bath] = suiteOf(cfg, it);
      const last = side[side.length - 1];
      side.push(...(last && last.kind === 'ensuite' ? [bath, bed] : [bed, bath]));
    };
    for (const it of order) {
      if (o.single) { put(R, it); continue; }
      const lenL = lenOf(L, sdL); const lenR = lenOf(R, sdR);
      put(inboard ? (Math.abs(lenL - lenR) < 0.01 ? flip : lenL < lenR) ? L : R : (lenL < lenR) !== flip ? L : R, it);
    }
    // A stair never stands alone in its band (spare length would push it to the far end on one floor only).
    if (o.stair && stairSide.length === 1) stairSide.push({ ...item(cfg, 'store', 'Store') });
    return { master, endItem, twin, L: o.single ? L : arrangeKeepStair(L), R: arrangeKeepStair(R), f };
  });
  // Band depths and lobby width: the seed's choice first, then deeper bands until the lobby is within a lobby's length
  // (deeper in proportion for a house sized to a larger area).
  const k = cfg.sizeScale ?? 1;
  const depths = [3.0, 3.3, 3.6, 3.9, 4.2].map((x) => round(x * k, 2));
  const start = pick(r, depths.slice(0, 4));
  const wl0 = pick(r, [1.6, 1.8, 2.0]);
  let sdL = 0; let sdR = 0; let wl = wl0; let plans: ReturnType<typeof planFor> | null = null; let Lc = 0;
  const setDepths = (d: number) => { sdL = o.single ? 0 : o.stair ? Math.max(run, d) : d; sdR = o.single && o.stair ? Math.max(run, d) : d; };
  const lobbyLength = (ps: ReturnType<typeof planFor>) =>
    round(Math.max(2.4, ...ps.map((p) => Math.max(sdL ? lenOf(p.L, sdL) : 0, lenOf(p.R, sdR)))), 2);
  const hallLimit = cfg.maxHouseHallM + (o.stair ? cfg.stairHallExtraM : 0);
  for (const pair of o.single ? [false] : [false, true]) { if (plans) break; for (const d of depths.filter((x) => x >= (pair ? 3.3 : start))) {
    if (pair) wl = 2.2; // each room at the end gets a metre of the lobby's end wall for its door
    setDepths(d);
    const ps = planFor(sdL, sdR, pair);
    const len = lobbyLength(ps);
    if (len <= (wl >= 1.6 - 1e-6 ? hallLimit : cfg.maxHousePassageM)) { plans = ps; Lc = len; break; }
  } }
  // Too many suites for one lobby: their bathrooms move beside their doorways, in deeper bands.
  if (!plans && floors.some((f) => f.some(suite))) for (const pair of o.single ? [false] : [false, true]) {
    wl = pair ? 2.2 : 1.8; setDepths(round(INBOARD.band * Math.min(k, 1.2), 2));
    const ps = planFor(sdL, sdR, pair, true); const len = lobbyLength(ps);
    if (len <= hallLimit) { plans = ps; Lc = len; break; }
  }
  if (!plans) return null;
  const Lb = round(sdL + wl + sdR, 2);
  // The end band: the master across the lobby's end, its ensuite and walk-in wardrobe in a column beside it.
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
    rooms.push(zr('corridor', o.names[st] ?? 'Lobby', st, 0, sdL, Lc, wl));
    if (sdL) lay(p.L, { a: 0, b: 0, la: Lc, lb: sdL }, 'end', cfg, st, STUDY_FILLER, rooms);
    lay(p.R, { a: 0, b: round(sdL + wl, 3), la: Lc, lb: sdR }, 'start', cfg, st, STUDY_FILLER, rooms);
    const colB = colRight ? round(Lb - colW, 3) : 0;
    // A room across the far end, its ensuite and a wardrobe behind it on the outside wall (the whole depth without one).
    const farEnd = (it: Item, b: number, w: number, outer: boolean) => {
      const own = !!it.withEnsuite;
      rooms.push(zr(it.kind, it.name, st, Lc, b, own ? round(endD - ensD, 3) : endD, w));
      if (!own) return;
      const ew = w - 2.4 >= 1.2 ? 2.4 : w;
      rooms.push(zr('ensuite', ensuiteName(it), st, round(La - ensD, 3), outer ? round(b + w - ew, 3) : b, ensD, ew));
      if (ew < w) rooms.push(zr('store', 'Walk-in wardrobe', st, round(La - ensD, 3), outer ? b : ew, ensD, round(w - ew, 3)));
    };
    if (p.twin) {
      // Two rooms share the end, meeting at the middle of the lobby, each with side windows.
      const mid = round(sdL + wl / 2, 3);
      farEnd(p.endItem, mid, round(Lb - mid, 3), true);
      farEnd(p.twin, 0, mid, false);
      continue;
    }
    // No column beside it (a single-loaded wing): the ensuite and a wardrobe go across the far end.
    if (!colW && p.endItem.withEnsuite) { farEnd(p.endItem, 0, Lb, false); continue; }
    rooms.push(zr(p.master ? 'master' : p.endItem.kind, p.endItem.name, st, Lc, colRight ? 0 : colW, endD, round(Lb - colW, 3)));
    if (!colW) continue;
    // Beside a bedroom without a bathroom the corner can only be entered from it: it becomes its bathroom and wardrobe.
    if (p.endItem.withEnsuite || (!p.master && p.endItem.kind === 'bedroom')) {
      rooms.push(zr('ensuite', ensuiteName(p.endItem), st, round(La - ensD, 3), colB, ensD, colW));
      rooms.push(zr('store', 'Walk-in wardrobe', st, Lc, colB, round(endD - ensD, 3), colW));
    } else rooms.push(p.master ? zr('store', 'Walk-in wardrobe', st, Lc, colB, endD, colW) : zr('study', 'Study', st, Lc, colB, endD, colW));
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
 * The public zone: one band along the street, `Dp` deep: living, dining and kitchen and the entrance hall, a guest WC
 * and cloaks in a column beside the hall. Stacked: dining and kitchen one behind the other in a kitchen wing at the
 * end of the row, so the frontage suits a narrower plot.
 */
function publicZone(cfg: DesignConfig, items: Item[], wc: Item | null, r: Rng, hallAt: 'start' | 'middle' | 'end', wingAtStart = false, stacked = false, dpMin = 0, office: Item | null = null): { zone: Zone; hall: [number, number]; column: { a: number; la: number; lb: number } | null; main: [number, number] } | null {
  const living = items.filter((i) => i.kind === 'living' || i.kind === 'living-kitchen');
  const rest = arrange(items.filter((i) => !living.includes(i)), 'corridor');
  const Dp = round(Math.max(pick(r, [4.2, 4.5, 4.8, 5.1, 5.4, 6.0]) * (cfg.sizeScale ?? 1), dpMin, ...items.map((i) => i.minDim)), 2);
  const hallW = wc ? pick(r, [1.6, 1.8]) : pick(r, [1.8, 2.1, 2.4]);
  const colW = wc ? 1.2 : 0;
  type Part = { kind: 'rooms' | 'hall' | 'column'; items?: Item[] };
  const H: Part = { kind: 'hall' }; const C: Part = { kind: 'column', items: rest };
  const Rm = (items: Item[]): Part => ({ kind: 'rooms', items });
  // The kitchen wing at the far end from the hall when the hall ends the row, so a block behind the hall never meets it.
  const parts = stacked && rest.length > 1
    ? (hallAt === 'start' ? [H, Rm(living), C] : hallAt === 'end' ? [C, Rm(living), H] : [Rm(living), H, C])
    : hallAt === 'start' ? [H, Rm([...living, ...rest])] : hallAt === 'end' ? [Rm([...living, ...rest]), H] : [Rm(living), H, Rm(rest)];
  // A room for work or visitors on the hall's outer side: people who come for it never pass the family's rooms.
  if (office && hallAt === 'end') parts.push(Rm([office]));
  let col: { a: number; la: number; lb: number } | null = null;
  const rooms: ZRoom[] = [];
  let a = 0; let hall: [number, number] = [0, 0];
  for (const [k, p] of parts.entries()) {
    if (p.kind === 'hall') {
      // The WC column on the side away from food; when a wing meets the hall's outer side it moves inside, so the
      // hall's own wall meets the wing's lobby.
      const colFirst = hallAt === 'start' ? !wingAtStart : hallAt === 'end' ? !!office : true;
      const colA = colFirst ? a : round(a + hallW, 3);
      const hA = colFirst ? round(a + colW, 3) : a;
      rooms.push(zr('corridor', 'Entrance hall', 0, hA, 0, hallW, Dp));
      if (wc) {
        rooms.push(zr('wc', wc.name, 0, colA, 0, colW, 1.8));
        // Between the hall and the living room the column stops behind the WC and the hall widens into the living
        // room (a full-depth column would wall it off); on the hall's outer side it holds cloaks.
        const inside = hallAt === 'middle' || (hallAt === 'start' && wingAtStart) || (hallAt === 'end' && !!office);
        rooms.push(inside ? zr('corridor', 'Entrance hall', 0, colA, 1.8, colW, round(Dp - 1.8, 3)) : zr('store', 'Cloaks', 0, colA, 1.8, colW, round(Dp - 1.8, 3)));
      }
      hall = [hA, round(hA + hallW, 3)];
      a = round(a + hallW + colW, 3);
      continue;
    }
    const xs = p.items!;
    if (!xs.length) continue;
    if (p.kind === 'column') {
      const cw = round(Math.max(pick(r, [3.3, 3.6, 3.9]) * (cfg.sizeScale ?? 1), ...xs.map((i) => i.minDim)), 2);
      const cd = round(Math.max(Dp, lenOf(xs, cw)) + pick(r, [0, 0, 0.3]), 3);
      for (const q of layBand(proportioned(xs, cw), { a: 0, b: a, la: cd, lb: cw }, 'start', cfg, { big: null, small: { kind: 'store', name: 'Store' } })) {
        rooms.push(zr(q.item.kind, q.item.name, 0, q.r.b, q.r.a, q.r.lb, q.r.la));
      }
      col = { a, la: cw, lb: cd };
      a = round(a + cw, 3); // the row continues after the wing (it can stand first)
      continue;
    }
    const len = round(lenOf(xs, Dp) + (k === parts.length - 1 ? pick(r, [0, 0, 0.3, 0.6]) : 0), 3);
    lay(xs, { a, b: 0, la: len, lb: Dp }, 'start', cfg, 0, { big: null, small: null }, rooms);
    a = round(a + len, 3);
  }
  // The main row: everything but the kitchen wing, which stands at one end.
  const main: [number, number] = col ? (col.a < 1e-6 ? [col.la, a] : [0, col.a]) : [0, a];
  return { zone: { la: a, lb: Dp, rooms, entry: hall, storeys: 1 }, hall, column: col, main };
}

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
function zoneRect(z: Zone, x0: number, y0: number, o: Orient): Rect { return place(zr('corridor', '', 0, 0, 0, z.la, z.lb), x0, y0, o); }
/** The same zone with its sides swapped: what was left of the lobby is right of it. */
const flipped = (z: Zone): Zone => ({ ...z, rooms: z.rooms.map((q) => ({ ...q, b: round(z.lb - q.b - q.lb) })), entry: [round(z.lb - z.entry[1]), round(z.lb - z.entry[0])] });
const overlaps = (p: Rect, q: Rect) => Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) > 0.01 && Math.min(p.y + p.d, q.y + q.d) - Math.max(p.y, q.y) > 0.01;

export type FreeParti = 'behind' | 'offset' | 'pavilion' | 'side-wing' | 'split-wings' | 'court' | 'spine' | 'u-court' | 'forecourt' | 'round' | 'triangle' | 'split' | 'clusters' | 'comb';

export interface FreeOptions {
  /** Design from this idea (its key); else the seed draws one, weighted by the person's choices. */
  idea?: string;
  prefs?: IdeaPrefs;
}
/** A weighted draw. */
function draw<T>(r: Rng, xs: readonly T[], weight: (x: T) => number): T | null {
  const total = xs.reduce((t, x) => t + weight(x), 0);
  let at = r() * total;
  for (const x of xs) { at -= weight(x); if (at <= 0) return x; }
  return xs[xs.length - 1] ?? null;
}
/** A design's concept from its idea; the palette follows the style. */
const ideaConcept = (d: Design, told: DesignIdea): NonNullable<Design['concept']> =>
  ({ designId: d.id, title: told.title, story: told.story, moves: told.moves, palette: conceptFor(d).palette, source: 'engine' });

/** One attempt: a concept from one seed. Null when the seed's choices do not fit the plot; the caller tries another. */
export function freeDesign(plot: Plot, briefIn: Partial<DesignBrief>, seed: number, base: DesignConfig = DEFAULT_DESIGN_CONFIG, opts: FreeOptions = {}): Design | null {
  const brief = normaliseBrief(briefIn);
  // On chosen ground the seed also says how nearly the rooms try to fill it.
  const cfg = brief.site ? sizedConfig(plot, brief, base, [1, 0.88, 0.78, 0.68, 0.6][(seed >>> 3) % 5]!) : sizedConfig(plot, brief, base);
  if (!validPlot(plot) || !isHouse(brief.type) || brief.storeys > 3) return null;
  const r = seededRandom(seed);
  const two = brief.storeys >= 2; const three = brief.storeys === 3;
  const floors = programme(cfg, brief);
  const g = floorItems(floors[0]!);
  const { envelope: site, fy0 } = siteFrame(plot, brief, cfg);
  const env = cmInside(site);
  // A narrow frontage cannot spare a WC column beside the hall: the guest WC heads the lobby behind it instead.
  const narrowPlot = env.w < 13;
  const wcFound = g.find((i) => i.kind === 'wc') ?? null;
  const wc = narrowPlot ? null : wcFound;
  const upper0 = two ? floorItems(floors[1]!) : [];
  // The upstairs lounge is the family lounge, unless one was asked for already.
  const asked = upper0.some((i) => i.name === 'Family lounge');
  const upper = upper0.filter((i) => !(asked && i.name === 'Upstairs lounge')).map((i) => (i.name === 'Upstairs lounge' ? { ...i, name: 'Family lounge' } : i));

  const wide = env.w >= 16; // for wings beside the entrance
  // The idea asked for, else drawn among those this plot and brief allow, weighted by how well each suits the person.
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
  // A remix recipe (patterns.ts) is an idea held to the same plot and roof rules.
  const recipe = opts.idea?.startsWith('mix.') ? recipeFromKey(opts.idea) : null;
  const knobs = recipe?.knobs ?? '';
  const mixed = recipe && recipeIdea(recipe, two ? 2 : 1);
  const idea = mixed ? (fits(mixed) ? mixed : null) : opts.idea ? allowed.find((i) => i.key === opts.idea) ?? null : drawn;
  if (!idea) return null;
  const parti: FreeParti = idea.parti;
  if (parti === 'round' || parti === 'triangle') {
    const d = (parti === 'round' ? roundHouse : triangleHouse)({ plot, brief, cfg, site, env, fy0, r, g, upper, seed, idea });
    if (d) d.concept = ideaConcept(d, idea);
    return d;
  }
  const split = parti === 'split';
  // Two storeys: the living room is a single-storey wing; dining, kitchen and the rest go under the bedrooms.
  const pub = g.filter((i) => (two && (!SPECIAL_ARRANGEMENTS.has(parti) || split) ? ['living', 'living-kitchen', 'gaming', 'cinema'] : ['living', 'living-kitchen', 'dining', 'kitchen', 'laundry', 'gaming', 'cinema', 'lounge', 'meeting']).includes(i.kind) || (!two && i.name === 'Pantry'));
  // Few lounges, meeting or games rooms beside the living rooms; further ones join the quiet side (a buildable frontage).
  if (!two) { let n = 0; for (const x of [...pub]) if (['lounge', 'meeting', 'gaming', 'cinema'].includes(x.kind) && ++n > (env.w >= 18 ? 2 : env.w >= 14 ? 1 : 0)) pub.splice(pub.indexOf(x), 1); }
  const groundPrivate = g.filter((i) => i !== wc && !pub.includes(i));
  if (narrowPlot && wcFound) { groundPrivate.splice(groundPrivate.indexOf(wcFound), 1); groundPrivate.unshift(wcFound); }
  // ...and a bungalow's store joins the kitchen wing (a pantry by the kitchen), keeping the bedroom lobby short.
  if (narrowPlot && !two) for (const st of groundPrivate.filter((i) => i.kind === 'store')) { groundPrivate.splice(groundPrivate.indexOf(st), 1); pub.push(st); }
  const wingSide = parti === 'side-wing' || parti === 'split-wings';
  const hallDraw = pick(r, ['middle', 'middle', 'end'] as const);
  const stackDraw = r() < 0.45;
  const stacked = parti === 'court' || (parti !== 'u-court' && parti !== 'forecourt' && (env.w < 14 || (idea.stacked ?? stackDraw)));
  // With a kitchen wing the hall ends the row, the wing at the far end, clear of the bedrooms behind the hall.
  const hallAt = wingSide ? 'start' as const : parti === 'court' || parti === 'spine' ? 'end' as const : parti === 'u-court' || parti === 'forecourt' ? 'middle' as const : idea.upper === 'over-living' || stacked ? 'end' as const : hallDraw;
  // Work or visitors' rooms may stand by the front door, on the hall's outer side.
  const oi = !two && hallAt === 'end' && seed % 2 ? ['meeting', 'study', 'lounge'].map((k) => g.find((i) => i.kind === k && i !== wc) ?? null).find(Boolean) ?? null : null;
  const office = oi && env.w >= 12 ? oi : null;
  for (const xs of [pub, groundPrivate]) if (office && xs.includes(office)) xs.splice(xs.indexOf(office), 1);
  // A frontage wider than the plot tries a deeper row (shorter rooms along the street) before giving up.
  let P: ReturnType<typeof publicZone> = null;
  for (const dpMin of [0, 5.4, 6.0, 6.6].map((x) => x * (cfg.sizeScale ?? 1))) {
    P = publicZone(cfg, pub, wc, r, hallAt, wingSide, stacked, dpMin, office);
    if (P && P.zone.la <= env.w + 1e-6) break;
  }
  if (!P) return null;

  const zones: { z: Zone; o: Orient; x0: number; y0: number; name: string }[] = [];
  let gallery = false; let lobbyX: [number, number] | undefined;
  const names = two ? ['Stair hall', 'Landing'] : ['Bedroom lobby'];
  // Master above the living room: the back block's upper floor keeps the children's rooms round the family lounge.
  const aboveLiving = two && idea.upper === 'over-living' ? upper.find((i) => i.kind === 'master') ?? null : null;
  const upperBack = aboveLiving ? upper.filter((i) => i !== aboveLiving) : upper;
  const top = three ? floorItems(floors[2]!) : [];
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
    // Over the living wing: the master over the living room, a gallery over the hall (meeting the landing), a linen
    // store over the WC column; the rest is left open as a loggia.
    const lv = pubRooms.find((p) => p.kind === 'living' || p.kind === 'living-kitchen');
    const hall = pubRooms.find((p) => p.name === 'Entrance hall');
    if (!lv || !hall) return null;
    const ups: ZRoom[] = [];
    lay([aboveLiving], { a: lv.rect.x, b: 0, la: lv.rect.w, lb: Dp }, 'start', cfg, 1, { big: null, small: null }, ups);
    ups.push(zr('corridor', 'Gallery', 1, hall.rect.x, 0, hall.rect.w, Dp));
    for (const c of pubRooms.filter((p) => p.kind === 'wc')) ups.push(zr('store', 'Linen store', 1, c.rect.x, 0, c.rect.w, Dp));
    placedZones[0]!.rooms.push(...ups.map((z) => ({ z, rect: place(z, 0, 0, 'right') })));
    Object.assign(placedZones[0]!, { storeys: 2, name: 'House' });
  }
  // Every public room belongs to its row or its kitchen wing: none may silently drop out.
  const colRect: Rect | null = P.column ? { x: P.column.a, y: 0, w: P.column.la, d: P.column.lb } : null;
  if (pubRooms.some((p) => !inRect(p.rect, mainRect) && !(colRect && inRect(p.rect, colRect)))) return null;
  if (colRect) {
    const rooms = pubRooms.filter((p) => inRect(p.rect, colRect) && !inRect(p.rect, mainRect)).map((p) => ({ z: p, rect: p.rect }));
    placedZones.push({ rect: colRect, rooms, name: 'Kitchen wing', storeys: 1 });
  }
  const links: { rect: Rect; name: string }[] = [];
  const hallMid = (hallX[0] + hallX[1]) / 2;
  const hallW = hallX[1] - hallX[0];
  const single = (items: Item[], names: string) => privateZone(cfg, [items], r, { stair: false, single: true, names: [names] });
  /** The master with a study or store, and the other bedrooms; null without a master or other bedrooms. */
  const partition = () => {
    const all = [...groundPrivate]; const mi = all.findIndex((i) => i.kind === 'master'); if (mi < 0) return null;
    const master = all.splice(mi, 1)[0]!; const own = all.findIndex((i) => i.kind === 'study' || i.kind === 'store');
    const mine = [master, ...(own >= 0 ? all.splice(own, 1) : [])];
    return all.some((i) => BED.has(i.kind)) ? { mine, all } : null;
  };
  /** Both wings single-loaded (`A` the children's, `B` the master's), else null. */
  const parted = () => {
    const p = partition(); if (!p) return null;
    const B = single(p.mine, 'Master lobby'), A = single(p.all, 'Bedroom lobby');
    return A?.singleLoaded && B?.singleLoaded ? { A, B } : null;
  };
  /** The cluster planner (brief 5.5): bedroom clusters (the parents' first), each a wing with its own lobby and stair. */
  const clusterWings = (narrow = false): Zone[] | null => {
    const all = two ? [...groundPrivate, ...upper, ...top] : [...groundPrivate];
    const beds = all.filter((i) => BED.has(i.kind)); const restAll = all.filter((i) => !BED.has(i.kind));
    const master = beds.find((i) => i.kind === 'master'); if (!master || beds.length < 5) return null;
    const others = beds.filter((i) => i !== master);
    const per = two ? pick(r, [4, 5, 6]) : pick(r, [3, 4]);
    const k = Math.max(1, Math.ceil((others.length + 1) / per));
    const groups: Item[][] = Array.from({ length: k }, (_, g) => (g ? [] : [master]));
    others.forEach((b, i) => { const g = k === 1 ? 0 : 1 + (i % (k - 1)); groups[g]!.push(b); });
    if (k > 1 && groups[0]!.length < Math.min(2, per)) { const from = groups.slice(1).sort((a, b) => b.length - a.length)[0]!; if (from.length > 2) groups[0]!.push(from.pop()!); }
    // Lounges, studies and the library join the parents' cluster; stores, bathrooms and the rest share out.
    restAll.forEach((x, i) => { const g = ['lounge', 'study', 'meeting'].includes(x.kind) ? 0 : i % k; groups[g]!.push(x); });
    const wings: Zone[] = [];
    for (const grp of groups) {
      // Storeyed: bedrooms shared out floor by floor, service rooms on the ground, lounges and studies up.
      const nF = brief.storeys;
      const floorsOf = nF > 1 ? (() => {
        const bs = grp.filter((i) => BED.has(i.kind)); const per = Math.ceil(bs.length / nF);
        const fl: Item[][] = Array.from({ length: nF }, (_, f) => bs.slice(f * per, (f + 1) * per));
        for (const x of grp.filter((i) => !BED.has(i.kind))) fl[['lounge', 'study'].includes(x.kind) ? nF - 1 : 0]!.push(x);
        return fl.map((f, i) => (f.length ? f : [item(cfg, 'lounge', i ? 'Upstairs lounge' : 'Family room')]));
      })() : [grp];
      const z = privateZone(cfg, floorsOf, r, { stair: two, single: !two && (narrow || r() < 0.4), names });
      if (!z) return null; wings.push(z);
    }
    return wings;
  };
  if (parti === 'court') {
    // A ring: living rooms in front, the kitchen wing and a glazed gallery down the sides, bedrooms behind, a court inside.
    if (!P.column || P.column.a > 1e-6) return null;
    const Z = privateZone(cfg, privateFloors, r, { stair: two, single: false, names, endLounge });
    if (!Z) return null;
    const cw = P.column.la, courtW = hallX[0] - cw; if (courtW < 3.3) return null;
    // A garden, never a light well; the kitchen wing runs on to meet the back.
    let gap = Math.max(pick(r, [3.6, 4.2, 4.8, 5.4]), courtW * 0.62); const extra0 = Dp + gap - P.column.lb;
    if (extra0 < 1.5) gap += 1.5 - extra0 > 0.9 && P.column.lb - Dp >= 3.4 ? P.column.lb - Dp - gap : 1.5 - extra0;
    gap = round(gap, 2); const extra = round(Dp + gap - P.column.lb, 2);
    if (extra < -0.01 || (extra > 0.01 && extra < 1.45) || extra > 5.4) return null;
    if (extra > 0.01) {
      const wing = placedZones.find((q) => q.name === 'Kitchen wing')!; let y = P.column.lb;
      const parts = extra > 3.6 ? [round(Math.min(2.4, extra - 1.9), 2), 0] : [extra]; if (parts.length > 1) parts[1] = round(extra - parts[0]!, 2);
      parts.forEach((len, k) => {
        const z = k === parts.length - 1 && len >= 1.85 ? zr('laundry', 'Laundry and utility', 0, 0, 0, cw, len) : zr('store', 'Pantry', 0, 0, 0, cw, len);
        wing.rooms.push({ z, rect: { x: 0, y: round(y), w: cw, d: len } });
        y += len;
      });
      wing.rect = { ...wing.rect, d: round(wing.rect.d + extra) };
    }
    const y0 = round(Dp + gap, 2);
    // The bedroom block runs from the gallery past the kitchen wing's end, closing the ring.
    if (Z.la < courtW + 0.9) return null;
    links.push({ rect: { x: hallX[0], y: Dp, w: round(hallW), d: round(gap + Z.entry[1]) }, name: 'Court gallery' });
    zones.push({ z: Z, o: 'left', x0: hallX[0], y0, name: two ? 'House' : 'Bedroom wing' });
  } else if (parti === 'clusters' || parti === 'comb') {
    // A comb's one-storey wings are single-loaded, so each stays narrow enough for an ordinary roof.
    const wings = clusterWings(parti === 'comb'); if (!wings) return null;
    if (parti === 'comb') {
      // Wings off a cross gallery behind the living rooms like the teeth of a comb, a garden court between each.
      const G = pick(r, [1.8, 2.1]); const gap = pick(r, [3.6, 4.2, 4.8]);
      const width = wings.reduce((t, z) => t + z.lb, 0) + gap * (wings.length - 1);
      if (width > env.w + 1e-6 || wings.length < 2) return null;
      let x = round(Math.min(0, (Pw - width) / 2), 2); const y0 = round(Dp + G, 2);
      const xs: number[] = [];
      wings.forEach((z, i) => { zones.push({ z, o: 'down', x0: x, y0, name: i === 0 ? 'Master wing' : `Bedroom wing ${i}` }); xs.push(x + z.entry[0], x + z.entry[1]); x = round(x + z.lb + gap, 2); });
      const g0 = Math.min(...xs, hallX[0]), g1 = Math.max(...xs, hallX[1]);
      for (const [a0, a1, nm] of [[g0, hallX[0], 'Garden gallery'], [hallX[0], hallX[1], 'Gallery hall'], [hallX[1], g1, 'Garden gallery']] as const) {
        if (a1 - a0 > 0.05) links.push({ rect: { x: round(a0), y: Dp, w: round(a1 - a0), d: G }, name: nm });
      }
    } else {
      // Wings off a garden gallery running back from the hall, alternately to either side, a court between them.
      let yL = Dp + pick(r, [2.4, 3.0, 3.6]), yR = Dp + pick(r, [2.4, 3.0, 3.6]); let end = Dp + 1.2;
      const leftFirst = r() < 0.5;
      wings.forEach((z, i) => {
        const left = i % 2 ? !leftFirst : leftFirst;
        const y0 = round(left ? yL : yR, 2);
        zones.push({ z, o: left ? 'left' : 'right', x0: left ? hallX[0] : hallX[1], y0, name: i === 0 ? 'Master wing' : `Bedroom wing ${i}` });
        end = Math.max(end, y0 + z.entry[1]);
        if (left) yL = y0 + z.lb + pick(r, [3.0, 3.6, 4.2]); else yR = y0 + z.lb + pick(r, [3.0, 3.6, 4.2]);
      });
      links.push({ rect: { x: hallX[0], y: Dp, w: round(hallW), d: round(end - Dp) }, name: 'Garden gallery' });
    }
  } else if (parti === 'spine') {
    const g2 = parted(); if (!g2) return null;
    const { A, B } = g2;
    const c1 = pick(r, [3.0, 3.3, 3.9]), c2 = pick(r, [3.0, 3.3, 3.9]);
    const deep = Math.max(Dp, P.column ? P.column.lb : 0); const ya = round((P.column && hallX[0] - A.la < P.column.la + 1 ? deep : Dp) + c1, 2);
    // The far pavilion's lobby turns to face the court between them.
    const yb = round(ya + A.lb + c2, 2);
    links.push({ rect: { x: hallX[0], y: Dp, w: round(hallW), d: round(yb + B.entry[1] - Dp) }, name: 'Garden gallery' });
    zones.push({ z: A, o: 'left', x0: hallX[0], y0: ya, name: 'Bedroom wing' }, { z: B, o: 'left', x0: hallX[0], y0: yb, name: 'Master wing' });
  } else if (parti === 'u-court' || parti === 'forecourt') {
    const g2 = parted(); if (!g2) return null;
    const { A, B } = g2;
    const G = pick(r, [1.6, 1.8]); const up = parti === 'forecourt';
    const left = r() < 0.5 ? A : B, right = left === A ? B : A; const L = flipped(left);
    // Each wing's lobby runs along the court, its bedrooms to the side garden; a gallery along the living rooms joins them.
    const xl = round(Math.min(0, Pw - left.lb - right.lb - 4.2), 2); const xr = round(Math.max(Pw - right.lb, xl + left.lb + 3.6), 2);
    const gy = up ? -G : Dp, wy = up ? -G : round(Dp + G, 2);
    const gx0 = round(xl + L.entry[0]), gx1 = round(xr + right.entry[1]);
    if (hallX[0] < gx0 - 1e-6 || hallX[1] > gx1 + 1e-6) return null;
    links.push({ rect: { x: gx0, y: round(gy), w: round(gx1 - gx0), d: G }, name: up ? 'Entrance hall' : 'Garden gallery' });
    // Arriving through the court, the front door is in the gallery; the old hall looks onto the garden.
    if (up) for (const p of pubRooms) if (p.name === 'Entrance hall') p.name = 'Garden hall';
    zones.push({ z: L, o: up ? 'up' : 'down', x0: xl, y0: wy, name: left === A ? 'Bedroom wing' : 'Master wing' }, { z: right, o: up ? 'up' : 'down', x0: xr, y0: wy, name: right === A ? 'Bedroom wing' : 'Master wing' });
  } else if (parti === 'split-wings') {
    // The master wing (single-loaded, shallow) off the hall's side; the children's wing behind the living rooms.
    const p = partition(); if (!p) return null;
    const A = single(p.mine, 'Master lobby'), B = single(p.all, 'Bedroom lobby');
    if (!A || !B) return null;
    // The master wing within the living rooms' depth where it fits; its lobby keeps 1.2 m of the hall's side wall.
    const aMid = (A.entry[0] + A.entry[1]) / 2;
    const ay = round(A.lb <= Dp ? (Dp - A.lb) * r() : Math.min(Dp - A.entry[1] + Math.max(0, (A.entry[1] - A.entry[0]) - 1.2), Math.max(0, Dp / 2 - aMid)), 2);
    zones.push({ z: A, o: 'left', x0: hallX[0], y0: ay, name: 'Master wing' });
    // The children's wing behind, its lobby over the hall.
    const bx = B.entry[0] === 0 ? hallX[0] : round((hallX[0] + hallX[1]) / 2 - (B.entry[0] + B.entry[1]) / 2, 2);
    zones.push({ z: B, o: 'down', x0: bx, y0: Dp, name: 'Bedroom wing' });
  } else if (parti === 'side-wing') {
    const Z = privateZone(cfg, privateFloors, r, { stair: two, single: false, names, endLounge });
    if (!Z) return null;
    // Beside the entrance hall, entered from its side, keeping 1.2 m of shared wall.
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
    const lob = (Z.entry[0] + Z.entry[1]) / 2;
    // Offset: pushed as far to one side as the hall allows (an L); else the lobby's centre near the hall's.
    let x0 = parti === 'offset' ? round(hallMid + (r() < 0.5 ? -1 : 1) * slack - lob, 2) : round(hallMid + (r() * 2 - 1) * (slack * 0.5) - lob, 2);
    // Where the block can stand with its lobby still meeting the hall by 1.2 m (whole centimetres).
    const xMin = Math.ceil((hallX[0] + 1.2 - Z.entry[1]) * 100 - 1e-6) / 100; const xMax = Math.floor((hallX[1] - 1.2 - Z.entry[0]) * 100 + 1e-6) / 100;
    // Never a bedroom block against the kitchen: slide it along the hall (its lobby still meeting it) until it is clear.
    const kitchens = pubRooms.filter((p) => p.kind === 'kitchen' || p.kind === 'living-kitchen').map((p) => p.rect);
    const touches = (a: Rect, b: Rect) => {
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x); const oy = Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y);
      return (ox > 0.3 && oy > -0.01) || (oy > 0.3 && ox > -0.01);
    };
    const clear = (x: number) => !kitchens.some((k) => touches(zoneRect(Z, x, Dp, 'down'), k)) && !(colRect && overlaps(zoneRect(Z, x, Dp, 'down'), colRect));
    if ((kitchens.length || colRect) && !clear(x0)) {
      const options: number[] = [];
      for (let x = xMin; x <= xMax + 1e-6; x += 0.3) if (clear(x)) options.push(round(x, 2));
      if (options.length) x0 = options.sort((a, b) => Math.abs(a - x0) - Math.abs(b - x0))[0]!;
    }
    if (narrowPlot) {
      // A narrow plot keeps the bedroom block within the living row's width (its lobby still meeting the hall, clear
      // of a kitchen wing).
      const tucked = round(Math.min(xMax, Math.max(xMin, Math.min(Math.max(x0, Math.min(m0, Pw - Z.lb)), Math.max(m0, Pw - Z.lb)))), 2);
      if (!colRect || !overlaps(zoneRect(Z, tucked, Dp, 'down'), colRect)) x0 = tucked;
    }
    let y0 = Dp;
    if (parti === 'pavilion' || split) {
      // A garden court between the pavilions, a gallery (in a split-level house, the flight up) joining hall and lobby.
      const gap = pick(r, split ? [3.0, 3.4] : [2.4, 3.0, 3.6]);
      // A narrow plot keeps the sleeping wing within the buildable width; the gallery then runs across the court (at
      // most 4.8 m wide), meeting hall and lobby by 1.2 m each.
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
  // Onto the plot: inside the buildable area, its front on the building line, placed across the width by the seed.
  const x0 = Math.min(...rects.map((q) => q.x)); const x1 = Math.max(...rects.map((q) => q.x + q.w));
  const y1 = Math.max(...rects.map((q) => q.y + q.d)); const y0g = Math.min(...rects.map((q) => q.y));
  const W = x1 - x0; const D = y1 - y0g;
  if (W > env.w + 1e-6 || fy0 + D > env.y + env.d + 1e-6) return null;
  const slackX = env.w - W;
  const across = pick(r, [0, 0.5, 0.5, 1]);
  // Knob g: hug one side (the middle becomes a side), leaving one generous side garden. Whole centimetres, never over the line.
  const hug = knobs.includes('g') ? (across === 0.5 ? 0 : across) : across;
  if (knobs.includes('g') && slackX < 4) return null;
  const dx = Math.min(round(env.x - x0 + hug * slackX, 2), Math.floor((env.x + env.w - x1) * 100 + 1e-6) / 100);
  // Knob f: the house stands back behind at least 3 m of front garden (most of the spare depth), the parking by the gate.
  const slackY = env.y + env.d - (fy0 + D);
  if (knobs.includes('f') && slackY < 3) return null;
  let dy = round(fy0 - y0g + (knobs.includes('f') ? Math.min(slackY, Math.max(3, slackY * 0.8)) : 0), 2);
  const mirror = r() < 0.5;
  // A marked region: the house keeps its shape and moves until it lies wholly inside it.
  let dxR = dx;
  if (brief.region && !brief.site) {
    const poly = brief.region;
    const place = (ox: number, oy: number) => rects.every((q) => { const s = { x: q.x + ox, y: q.y + oy, w: q.w, d: q.d }; return rectInPolygon(mirror ? { ...s, x: env.x + env.w - (s.x - env.x) - s.w } : s, poly); });
    if (!place(dxR, dy)) {
      const xMax = Math.floor((env.x + env.w - x1) * 100 + 1e-6) / 100; const yMax = round(env.y + env.d - (fy0 + D) + fy0 - y0g, 2);
      search: {
        for (const fy of [0, 0.15, 0.3, 0.5, 0.7, 1]) for (const fx of [0, 0.25, 0.5, 0.75, 1]) {
          const ox = round(env.x - x0 + fx * slackX, 2), oy = round(fy0 - y0g + fy * Math.max(0, yMax - (fy0 - y0g)), 2);
          if (ox <= xMax + 1e-6 && place(ox, oy)) { dxR = ox; dy = oy; break search; }
        }
        return null;
      }
    }
  }
  const mx = (q: Rect): Rect => {
    const s = { x: round(q.x + dxR), y: round(q.y + dy), w: q.w, d: q.d };
    return mirror ? { ...s, x: round(env.x + env.w - (s.x - env.x) - s.w) } : s;
  };
  const blocks: Block[] = []; const placed: EnginePlaced[] = [];
  const addBlock = (id: string, name: string, storeys: number, b: Rect) => blocks.push({ id, name, kind: 'house', storeys, ...b, ridge: b.w >= b.d ? 'x' : 'y' });
  // A roof terrace needs the bedroom block right behind a single-storey living wing.
  const terrace = idea.upper === 'terrace' && two && zones.length === 1 && Math.abs(zones[0]!.y0 - Dp) < 0.01 && zones[0]!.o === 'down';
  if (idea.upper === 'terrace' && !terrace) return null;
  placedZones.forEach((p, i) => {
    const b = mx(p.rect);
    const id = `b${i + 1}`;
    addBlock(id, p.name, p.storeys, b);
    for (const q of p.rooms) {
      // Sky terrace: upstairs rooms on the living wing's side open onto it through full-height glass.
      const ontoTerrace = terrace && i > 0 && q.z.storey === 1 && Math.abs(q.rect.y - mainRect.d) < 0.01 && q.rect.x < mainRect.x + mainRect.w - 0.5 && q.rect.x + q.rect.w > mainRect.x + 0.5 && q.z.kind !== 'corridor' && q.z.kind !== 'stair';
      placed.push({ kind: q.z.kind, name: q.z.name, storey: q.z.storey, block: id, ...mx(q.rect), ...(ontoTerrace ? { glazing: 'full-height' as const } : {}) });
    }
  });
  links.forEach((l, i) => {
    const b = mx(l.rect); const id = `l${i + 1}`;
    addBlock(id, l.name, 1, b);
    placed.push({ kind: 'corridor', name: l.name, storey: 0, block: id, ...b, ...(SPECIAL_ARRANGEMENTS.has(parti) && !split ? { glazing: 'full-height' as const } : {}) });
  });
  // Split level: the sleeping wing stands up a short flight (half a storey on two floors), climbed in the gallery.
  const flight = split ? blocks.find((b) => b.name === 'Gallery stair') : undefined;
  if (split && !flight) return null;
  const lift = two ? 1.5 : pick(r, [0.9, 1.05]); const n = Math.ceil(lift / 0.17); const going = 0.28;
  if (flight && n * going + 0.7 > flight.d) return null;
  const stepsAt = flight && lobbyX ? Math.max(0, mx({ x: lobbyX[0], y: 0, w: lobbyX[1] - lobbyX[0], d: 1 }).x - flight.x) : 0;
  const stepsW = flight && lobbyX ? Math.min(flight.w - stepsAt, lobbyX[1] - lobbyX[0]) : flight?.w ?? 0;
  const raised = blocks.filter((b) => b.name === 'House' || b.name === 'Bedroom wing');
  if (flight && raised.length !== 1) return null;
  const shape = flight ? { kind: 'split' as const, lift, raised: raised.map((b) => b.id), steps: { block: flight.id, x: round(flight.x + stepsAt + 0.11), y: round(flight.y + flight.d - 0.1 - n * going), w: round(stepsW - 0.22), d: round(n * going), n } } : undefined;
  const d = finish(plot, brief, knobs.includes('s') ? { ...cfg, entrySide: true } : cfg, site, { key: `free-${seed}-${idea.key}`, name: idea.title, blurb: idea.story, typology: 'hub', ...(shape ? { shape } : {}) }, blocks, placed);
  if (terrace) {
    const t = mx({ x: mainRect.x + 0.15, y: 0.15, w: mainRect.w - 0.3, d: mainRect.d - 0.15 });
    d.elements = [...d.elements, { id: 'roof-terrace', kind: 'balcony', storey: 1, ...t, label: 'Roof terrace', material: d.finishes[0]?.accent ?? 'timber' }];
  }
  // The idea is the design's concept; a gallery is claimed only where the bedrooms really line one side of it.
  const noGallery = !two && idea.single && !gallery;
  if (noGallery && !recipe) return null;
  d.concept = ideaConcept(d, noGallery && recipe ? recipeIdea({ ...recipe, bedrooms: 'lobby' }, 1) : idea);
  return d;
}

/** Up to `count` checked concepts from one run, best first, never two with the same plan signature. */
export function freeDesigns(plot: Plot, briefIn: Partial<DesignBrief>, opts: { seed: number; tries?: number; count?: number; cfg?: DesignConfig } & FreeOptions): Design[] {
  const cfg = opts.cfg ?? DEFAULT_DESIGN_CONFIG;
  const out: Design[] = []; const seen = new Set<string>(); const perIdea = new Map<string, number>();
  const tries = opts.tries ?? 60; const count = opts.count ?? 12;
  for (let k = 0; k < tries && out.length < count; k++) {
    const d = freeDesign(plot, briefIn, attemptSeed(opts.seed, k), cfg, opts);
    if (!d || d.checks.some((c) => c.status === 'fail') || !wellPlanned(d)) continue;
    const sig = d.blocks.map((b) => `${Math.round(b.x)}:${Math.round(b.y)}:${Math.round(b.w)}:${Math.round(b.d)}`).sort().join('|');
    if (seen.has(sig)) continue;
    // At most two houses from one idea in a run, so the easiest ideas do not crowd out the rest.
    const idea = d.concept?.title ?? d.name; const n = perIdea.get(idea) ?? 0;
    if (n >= 2) continue;
    perIdea.set(idea, n + 1);
    seen.add(sig); out.push(d);
  }
  return out.sort((a, b) => b.review.score - a.review.score);
}

/** The standard an AI layout is held to: no toilet beside food, no clash such as a kitchen against a bedroom. */
export function wellPlanned(d: Design): boolean {
  return !d.checks.some((c) => c.code === 'hygiene' && c.status !== 'pass') && !planningAnalysis(d.rooms).bad.some((x) => x.score <= -2);
}

/** Any design by its id: a free design rebuilt from its seed and idea, an engine design found among the candidates. */
export function findDesign(plot: Plot, briefIn: Partial<DesignBrief>, id: string, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Design | null {
  // free-<seed>-<idea>-<storeys>s-<bedrooms>b…
  const m = /^free-(\d+)-(.+?)-\d+s-\d+b/.exec(id); const g = /-gp(\d+)$/.exec(id); const brief = g ? { ...briefIn, garden: Number(g[1]) } : briefIn;
  if (m) { const d = freeDesign(plot, brief, Number(m[1]), cfg, { idea: m[2] }); return d && d.id === id ? d : null; }
  const v = variantOf(id);
  if (v) { const base = candidateDesigns(plot, brief, cfg).find((d) => d.id === v.base); const d = base ? engineVariant(base, v.knobs, cfg) : null; return d && d.id === id ? d : null; }
  return candidateDesigns(plot, brief, cfg).find((d) => d.id === id) ?? null;
}

interface Shaped { plot: Plot; brief: DesignBrief; cfg: DesignConfig; site: Rect; env: Rect; fy0: number; r: Rng; g: Item[]; upper: Item[]; seed: number; idea: DesignIdea }
const PUBLIC_KINDS: ReadonlySet<RoomKind> = new Set(['living', 'living-kitchen', 'dining', 'kitchen', 'laundry', 'gaming', 'cinema', 'lounge', 'meeting']);

/** A round house: a row of rooms curled into a ring round a court open to the garden, a glazed gallery inside it. */
function roundHouse(q: Shaped): Design | null {
  // Rooms a little smaller where the ring does not fit, never under their minimum.
  for (const f of [1, 0.9, 0.82, 0.75]) {
    const s = (xs: Item[]) => xs.map((i) => ({ ...i, target: Math.max(i.min, i.target * f) }));
    const d = ringOf({ ...q, g: s(q.g), upper: s(q.upper) }, f < 0.9);
    if (d) return d;
  }
  return null;
}
function ringOf({ plot, brief, cfg, site, env, fy0, r, g, upper, seed, idea }: Shaped, tight: boolean): Design | null {
  const two = brief.storeys === 2; const G = 1.6; const Dr = two ? cfg.stair.minRunM : pick(r, [3.9, 4.2]); const D = round(Dr + G);
  const wc = g.find((i) => i.kind === 'wc') ?? null;
  const pub = g.filter((i) => PUBLIC_KINDS.has(i.kind));
  const rest = g.filter((i) => !pub.includes(i) && i !== wc);
  const order = (k: RoomKind) => ['store', 'laundry', 'cinema', 'gaming', 'lounge', 'kitchen', 'dining', 'living-kitchen', 'living'].indexOf(k);
  const wide = (xs: Item[]) => xs.map((i) => (i.kind === 'store' ? { ...i, minDim: Math.max(i.minDim, 1.3) } : i));
  const left = wide([...pub]).sort((a, b) => order(a.kind) - order(b.kind));
  const suites = (xs: Item[]) => xs.flatMap((i) => (suite(i) ? suiteOf(cfg, i) : i.kind === 'master' && i.withEnsuite ? [{ ...i, withEnsuite: false, target: cfg.rooms.master.targetM2 }, { ...item(cfg, 'ensuite', 'Ensuite') }] : [i]));
  // Stores, then bedrooms with the bathrooms between them, the rest, and the master suite at the quiet end.
  const line = (xs: Item[], o = xs.filter((i) => !['bedroom', 'bathroom', 'master'].includes(i.kind))) => {
    const out: Item[] = [...o.filter((i) => i.kind === 'store')]; const bb = xs.filter((i) => i.kind === 'bedroom'), ww = xs.filter((i) => i.kind === 'bathroom');
    while (bb.length || ww.length) { if (bb.length) out.push(bb.shift()!); if (ww.length) out.push(ww.shift()!); }
    return wide(suites([...out, ...o.filter((i) => i.kind !== 'store'), ...xs.filter((i) => i.kind === 'master')]));
  };
  const stair: Item = { kind: 'stair', name: 'Stair', target: cfg.stair.foldedM * Dr, min: 0, minDim: cfg.stair.foldedM, fixedW: cfg.stair.foldedM };
  const right = [...(two ? [stair] : []), ...line(rest)];
  if (!two && !rest.some((i) => i.kind === 'bedroom' || i.kind === 'master')) return null;
  if (two && right.length === 1) right.push(item(cfg, 'lounge', 'Family room'));
  const up = two ? [stair, ...line(upper, upper.filter((i) => !['bedroom', 'bathroom', 'master'].includes(i.kind)).map((i) => (i.kind === 'lounge' && /lounge|family room/i.test(i.name) ? { ...i, name: 'Family lounge' } : i)))] : [];
  const hallW = tight ? 1.8 : pick(r, [2.0, 2.2]), wcW = wc ? (tight ? 1.3 : 1.5) : 0;
  const lenL = round(lenOf(left, Dr), 2), lenR = round(Math.max(lenOf(right, Dr), up.length ? lenOf(up, Dr) : 0), 2);
  const L = round(lenL + hallW + wcW + lenR); const open = pick(r, tight ? [2.6, 3.0] : [3.2, 3.8, 4.4]);
  const rm = round(Math.max((L + open) / (2 * Math.PI), 1.8 + D / 2)); const ro = round(rm + D / 2); const ri = ro - D;
  if (2 * ro > env.w + 1e-6 || fy0 + 2 * ro > env.y + env.d + 1e-6 || ri < 1.7) return null;
  const mirror = r() < 0.5;
  const slack = env.w - 2 * ro;
  const cx = round(env.x + ro + slack * pick(r, [0, 0.5, 0.5, 1]), 3);
  const cy = round(fy0 + ro, 3);
  const xm = cx;
  const x0 = round(xm - lenL - hallW / 2); const y0 = fy0;
  const rooms: EnginePlaced[] = [];
  const put = (kind: RoomKind, name: string, storey: number, block: string, x: number, y: number, w: number, d: number, glass = false) => rooms.push({ kind, name, storey, block, x: round(x), y: round(y), w: round(w), d: round(d), ...(glass ? { glazing: 'full-height' as const } : {}) });
  const b1: Block = { id: 'b1', name: two ? 'Living wing' : 'House', kind: 'house', storeys: 1, x: x0, y: y0, w: round(two ? lenL + hallW + wcW : L), d: D, ridge: 'x' };
  const blocks: Block[] = [b1];
  if (two) blocks.push({ id: 'b2', name: 'House', kind: 'house', storeys: 2, x: round(x0 + lenL + hallW + wcW), y: y0, w: lenR, d: D, ridge: 'x' });
  const rb = two ? 'b2' : 'b1';
  const band = (items: Item[], a: number, la: number, storey: number, block: string) => {
    const out: ZRoom[] = [];
    lay(items, { a, b: 0, la, lb: Dr }, 'end', cfg, storey, STUDY_FILLER, out);
    for (const z of out) put(z.kind, z.name, storey, block, x0 + z.a, y0 + z.b, z.la, z.lb, z.kind === 'living' || z.kind === 'living-kitchen');
  };
  band(left, 0, lenL, 0, 'b1');
  put('corridor', 'Entrance hall', 0, 'b1', x0 + lenL, y0, hallW, Dr);
  if (wc) { put('wc', wc.name, 0, 'b1', x0 + lenL + hallW, y0, wcW, 2.1); put('store', 'Cloaks', 0, 'b1', x0 + lenL + hallW, y0 + 2.1, wcW, Dr - 2.1); }
  const a1 = round(lenL + hallW + wcW);
  band(right, a1, lenR, 0, rb);
  put('corridor', 'Ring gallery', 0, 'b1', x0, y0 + Dr, two ? a1 : L, G, true);
  if (two) { put('corridor', 'Stair hall', 0, 'b2', x0 + a1, y0 + Dr, lenR, G, true); band(up, a1, lenR, 1, 'b2'); put('corridor', 'Landing', 1, 'b2', x0 + a1, y0 + Dr, lenR, G, true); }
  const flip = <T extends Rect>(q: T): T => (mirror ? { ...q, x: round(2 * xm - q.x - q.w) } : q);
  // A ring keeps its roof behind a parapet: a pitched one would not close round the curve.
  return finish(plot, brief.roof === 'flat' ? brief : { ...brief, roof: 'hidden' }, cfg, site, { key: `free-${seed}-${idea.key}`, name: idea.title, blurb: idea.story, typology: 'hub', shape: { kind: 'round', cx, cy, ro, rm, xm, y0 } }, blocks.map(flip), rooms.map(flip));
}

/** A triangular house narrowing to a blunted point in the garden: a spine behind the hall, the master in the tip. */
function triangleHouse({ plot, brief, cfg, site, env, fy0, r, g, upper, seed, idea }: Shaped): Design | null {
  const two = brief.storeys === 2; const wcItem = g.find((i) => i.kind === 'wc') ?? null;
  const pub = g.filter((i) => PUBLIC_KINDS.has(i.kind) && i.kind !== 'lounge' && i.kind !== 'laundry');
  const rest = g.filter((i) => !pub.includes(i) && i !== wcItem);
  const dA = pick(r, [4.8, 5.1, 5.4]), dB = pick(r, two ? [3.3, 3.45] : [3.3, 3.5]), dC = two ? cfg.stair.minRunM : pick(r, [3.3, 3.5]), dM = pick(r, [3.3, 3.6]), dE = 1.9;
  const T = round(dA + dB + dC + dM + dE); if (fy0 + T > env.y + env.d + 1e-6) return null;
  const k1 = pick(r, env.w < 17 ? [0.36, 0.44, 0.5] : [0.28, 0.34, 0.42]); const k = (y: number) => 1 + (k1 - 1) * (y / T);
  const hallW = 2.2, wcW = wcItem ? 1.5 : 0;
  const lead = pub.filter((i) => i.kind === 'living' || i.kind === 'living-kitchen'), tail = arrange(pub.filter((i) => !lead.includes(i)), 'corridor');
  const kA = k(dA / 2);
  const lenLead = lenOf(lead, dA) / kA, lenTail = tail.length ? lenOf(tail, dA) / kA : 0;
  const W = round(Math.min(env.w, Math.max(lenLead + lenTail + hallW + wcW, 12.4) + pick(r, [0, 0.4, 0.8])), 2);
  if (lenLead + lenTail + hallW + wcW > W + 1e-6 || W < 11.4) return null;
  const yB = dA, yC = round(dA + dB), yM = round(dA + dB + dC), yE = round(yM + dM);
  const spine = round(Math.max(1.9, 1.25 / k(yM)), 2);
  const sx = round(lenLead + (W - lenLead - lenTail - hallW - wcW) / 2 + wcW + (hallW - spine) / 2, 2);
  const side = [sx, round(W - sx - spine, 2)];
  if (Math.min(...side) * k(yC) < 2.9) return null;
  const about = pick(r, [0, 0.5, 0.5, 1]); // a straight side left or right, or both sides slanting
  const rooms: EnginePlaced[] = [];
  const put = (kind: RoomKind, name: string, storey: number, x: number, y: number, w: number, d: number) => rooms.push({ kind, name, storey, block: 'b1', x: round(x), y: round(y), w: round(w), d: round(d) });
  /** A row of rooms across [x, x+w], sized by their true width at this depth. */
  const row = (items: Item[], st: number, x: number, w: number, y: number, d: number, sideOf: 'start' | 'end') => {
    const q = k(y + d / 2); const out: ZRoom[] = [];
    lay(items, { a: 0, b: 0, la: round(w * q, 4), lb: d }, sideOf, cfg, st, { big: null, small: null }, out);
    for (const z of out) put(z.kind, z.name, st, x + z.a / q, y + z.b, z.la / q, z.lb);
  };
  const lw = round(lenLead + (W - lenLead - lenTail - hallW - wcW) / 2, 2); // living side of the hall
  for (let st = 0; st < (two ? 2 : 1); st++) {
    const items = st === 0 ? rest : upper; const master = items.find((i) => i.kind === 'master') ?? null;
    const beds = items.filter((i) => i.kind === 'bedroom'), baths = items.filter((i) => i.kind === 'bathroom'), extra = items.filter((i) => !['bedroom', 'bathroom', 'master', 'lounge'].includes(i.kind));
    if (st === 0) {
      row(lead, 0, 0, lw, 0, dA, 'end'); put('corridor', 'Entrance hall', 0, lw + wcW, 0, hallW, dA);
      if (wcItem) { put('wc', wcItem.name, 0, lw, 0, wcW, 2); put('corridor', 'Entrance hall', 0, lw, 2, wcW, dA - 2); }
      const rx = round(lw + wcW + hallW); if (tail.length) row(tail, 0, rx, round(W - rx), 0, dA, 'start'); else if (W - rx > 0.5) return null;
    } else {
      const c = beds.splice(0, 2); if (c.length < 2) return null;
      row([c[0]!], 1, 0, lw, 0, dA, 'end');
      put('lounge', 'Family lounge', 1, lw, 0, round(hallW + wcW), dA);
      row([c[1]!], 1, round(lw + hallW + wcW), round(W - lw - hallW - wcW), 0, dA, 'start');
    }
    // Behind: the spine with two rooms each side.
    put('corridor', st === 0 ? (two ? 'Stair hall' : 'Bedroom lobby') : 'Landing', st, sx, yB, spine, dB + dC);
    const cells = [[yB, dB], [yC, dC]].flatMap(([y, d]) => [{ x: 0, w: side[0]!, y: y!, d: d! }, { x: round(sx + spine), w: side[1]!, y: y!, d: d! }]);
    // Rooms one behind the other down a side of the spine, each with its own door off it.
    const fillCell = (c: (typeof cells)[number], xs: Item[]) => {
      const q = k(c.y + c.d / 2); const need = xs.map((i) => Math.max(i.minDim, i.min / (c.w * q))); const sum = need.reduce((a, b) => a + b, 0);
      if (sum > c.d + 1e-6) return false;
      let y = c.y;
      xs.forEach((i, n) => {
        const h = n === xs.length - 1 ? round(c.y + c.d - y) : round(need[n]! + ((c.d - sum) * (i.kind === 'bathroom' ? 0.2 : 0.8)) / xs.length);
        put(i.kind, i.name, st, c.x, y, c.w, h); y = round(y + h);
      });
      return true;
    };
    const left = [...cells];
    if (two) {
      const c = left.splice(2, 1)[0]!; const sw = round(cfg.stair.foldedM / k(c.y + c.d / 2) + 0.15, 2);
      if (c.w - sw < 0.2) return null;
      put('stair', 'Stair', st, c.x + c.w - sw, c.y, sw, c.d);
      if ((c.w - sw) * k(yM) >= 1.0) put('store', st === 0 ? 'Store' : 'Linen store', st, c.x, c.y, c.w - sw, c.d); else return null;
    }
    const lists: Item[][] = []; const wet = [...baths]; const small = [...extra];
    for (const b of beds) lists.push([b]);
    // A study, else (with one already) a family room.
    const spare = (has: boolean) => [has ? item(cfg, 'lounge', 'Family room') : item(cfg, 'study', 'Study')];
    if (wet.length || !lists.length || lists.length < left.length) {
      const w = wet.splice(0, 1);
      lists.push([...(w.length ? w : [item(cfg, 'bathroom', st === 0 && !two ? 'Bathroom 1' : 'Bathroom')]), ...(small.length ? small.splice(0, 1) : [item(cfg, 'store', 'Store')])]);
    }
    while (lists.length < left.length) {
      lists.push(wet.length ? [wet.shift()!, ...small.splice(0, 1)] : small.length ? [small.shift()!] : spare(lists.some((l) => l.some((i) => i.name === 'Study'))));
    }
    if (st > 0 && lists.length > left.length) return null;
    if (st === 0) {
      // Behind the kitchen a store and the bathroom, so no bedroom stands against it.
      const c = { ...cells[1]!, d: round(dB + dC) };
      const st0 = small.find((i) => i.kind === 'store') ?? item(cfg, 'store', 'Store'); const rest2 = small.filter((i) => i !== st0);
      const storeBath = [{ ...st0, minDim: Math.max(1.4, st0.minDim) }, baths[0] ?? item(cfg, 'bathroom', 'Bathroom 1')];
      if (!two) {
        const bd = beds.shift();
        if (!bd || !fillCell(c, [...storeBath, bd])) return null;
        const l = [...beds.map((i) => [i]), ...rest2.map((i) => [i])]; if (l.length > 2) return null;
        while (l.length < 2) l.push(spare(l.some((x) => x[0]!.kind === 'study')));
        if (!fillCell(cells[0]!, l[0]!) || !fillCell(cells[2]!, l[1]!)) return null;
      } else {
        if (!fillCell(c, [...storeBath, beds.shift() ?? item(cfg, 'study', 'Study')])) return null;
        if (beds.length > 1 || !fillCell(cells[0]!, [beds.shift() ?? rest2.shift() ?? item(cfg, 'lounge', 'Family room')])) return null;
      }
    } else for (const [n, l] of lists.entries()) if (!fillCell(left[n]!, l)) return null;
    if (master) {
      const half = round(W * 0.55, 2);
      put('master', master.name, st, 0, yM, W, dM); put('ensuite', 'Ensuite', st, 0, yE, half, dE); put('store', 'Walk-in wardrobe', st, half, yE, round(W - half), dE);
    } else put('lounge', 'Garden room', st, 0, yM, W, round(dM + dE));
  }
  const ox = round(env.x + (env.w - W) * pick(r, [0, 0.5, 0.5, 1]), 3); const flip = r() < 0.5;
  const placed = rooms.map((q) => ({ ...q, x: round(ox + (flip ? W - q.x - q.w : q.x)), y: round(fy0 + q.y) }));
  const block: Block = { id: 'b1', name: 'House', kind: 'house', storeys: two ? 2 : 1, x: ox, y: fy0, w: W, d: T, ridge: 'y' };
  return finish(plot, brief, cfg, site, { key: `free-${seed}-${idea.key}`, name: idea.title, blurb: idea.story, typology: 'hub', shape: { kind: 'triangle', xc: round(ox + W * about), y0: fy0, y1: round(fy0 + T), k1 } }, [block], placed);
}
