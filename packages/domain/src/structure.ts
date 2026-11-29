/**
 * Structural concept: where columns and beams can stand under the plan, slab and beam depths from span, column and
 * footing sizes from the load that reaches them, the roof structure, and what to watch. Span/depth ratios and average
 * stresses only: no reinforcement design. Values come from the market pack's `planning.structure` section and are
 * [Proposed]; a registered structural engineer must design it, after a soil test.
 */
import { loggias, type Block, type Design, type Room, type RoomKind } from './design';
import { isHouse } from './building';
import { DEFAULT_PLANNING_CONFIG, DEFAULT_STRUCTURE_CONFIG, type Calc, type PlanningConfig, type StructureConfig } from './planning';

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = <T>(xs: readonly T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
const up = (n: number, step: number) => Math.ceil(n / step - 1e-9) * step;
const list = (xs: string[], max = 4) => (xs.length > max ? `${xs.slice(0, max).join(', ')} and ${xs.length - max} more` : xs.join(', '));

export interface StructureOptions { bearingKpa: number; tankLitres: number }
export interface GridBlock { block: string; xs: number[]; ys: number[]; /** Lines added inside big rooms, to be hidden in partitions or the stair core. */ added: number[]; /** Rooms those lines cross that stay clear of columns. */ clear: string[]; maxSpanM: number; columns: number }
export type SlabKind = 'none' | 'one-way' | 'two-way' | 'ribbed' | 'waffle';
export interface StructureResult {
  system: string; grids: GridBlock[]; columnCount: number;
  longestSpan: { room: string; spanM: number };
  loads: { use: string; deadKnM2: number; liveKnM2: number; ultimateKnM2: number };
  slab: { kind: SlabKind; spanM: number; thicknessMm: number };
  beams: { spanM: number; depthMm: number; widthMm: number };
  columns: { worstLoadKn: number; tributaryM2: number; sizeMm: number; by: { storey: number; sizeMm: number; loadKn: number }[]; cornerMm: number };
  foundation: { kind: 'strip' | 'pad' | 'raft' | 'piles'; /** Strip or pad width; 0 for a raft or piles. */ widthM: number; bearingKpa: number; loadKn: number; note: string };
  roof: { kind: 'slab' | 'timber truss' | 'steel truss'; spanM: number; riseM: number; spacingM: number };
  transfers: { storey: number; lengthM: number; external: boolean; over: string }[];
  cantilevers: { what: string; qty: number; projectionM: number }[];
  lateral: string; quantities: { concreteM3: number; slabM3: number; beamM3: number; columnM3: number; footingM3: number; steelKg: number; steelKgPerM3: number };
}
export type StructurePlan = Calc<StructureResult>;

/** Slab thickness for a span: long/short over 2 spans one way; over the solid limit a ribbed or waffle slab. */
export function slabFor(shortM: number, longM: number, c: StructureConfig['slab'] = DEFAULT_STRUCTURE_CONFIG.slab): { kind: SlabKind; thicknessMm: number } {
  if (shortM <= 0) return { kind: 'none', thicknessMm: 0 };
  const twoWay = longM / shortM <= 2;
  const kind: SlabKind = shortM > c.solidMaxM ? (twoWay && (shortM > c.ribbedMaxM || longM / shortM < 1.3) ? 'waffle' : 'ribbed') : twoWay ? 'two-way' : 'one-way';
  const ratio = { 'one-way': c.oneWayRatio, 'two-way': c.twoWayRatio, ribbed: c.ribbedRatio, waffle: c.waffleRatio, none: 1 }[kind];
  return { kind, thicknessMm: Math.max(c.minMm, up((shortM * 1000) / ratio, 25)) };
}
/** Beam depth from span ÷ ratio, up to the next 25 mm. */
export const beamDepthMm = (spanM: number, ratio: number, minMm: number) => Math.max(minMm, up((spanM * 1000) / ratio, 25));
/** Square column side for an ultimate load at an average stress, up to the next standard size (or the next 100 mm beyond). */
export function columnSizeMm(ultimateKn: number, stressMpa: number, sizes: readonly number[]): number {
  const need = Math.sqrt((Math.max(0, ultimateKn) * 1000) / stressMpa);
  return sizes.find((s) => s >= need) ?? up(need, 100);
}
/** Side of a square pad under a service load, m. */
export const padSideM = (serviceKn: number, bearingKpa: number, minM: number) => Math.max(minM, up(Math.sqrt((serviceKn * 1.1) / bearingKpa), 0.1));

/** Rooms that take columns inside them (the concept draws them as one space with partitions to come). */
const COLUMNS_OK: ReadonlySet<RoomKind> = new Set(['flat', 'open-office', 'shop', 'lobby', 'restaurant', 'corridor', 'toilets', 'store', 'ward', 'library', 'living-kitchen', 'bedroom', 'gym', 'plant', 'lab', 'stair', 'lift']);

/** Lines that could carry a block: its edges, and wall lines on the ground floor long enough to matter, not too close together. */
function supportLines(d: Design, b: Block, dir: 'h' | 'v', c: StructureConfig): number[] {
  const [start, end, across] = dir === 'v' ? [b.x, b.x + b.w, b.d] : [b.y, b.y + b.d, b.w];
  const [lo, hi] = dir === 'v' ? [b.y, b.y + b.d] : [b.x, b.x + b.w];
  const at = new Map<number, number>();
  for (const w of d.walls) {
    if (w.storey !== 0 || w.dir !== dir || w.at < start + 0.2 || w.at > end - 0.2) continue;
    const len = Math.max(0, Math.min(w.to, hi) - Math.max(w.from, lo));
    const k = Math.round(w.at * 10) / 10;
    if (len > 0) at.set(k, (at.get(k) ?? 0) + len);
  }
  const out = [start];
  // Longest lines first, each kept clear of those already chosen.
  for (const [k] of [...at].filter(([, len]) => len >= across * c.minSupportShare).sort((p, q) => q[1] - p[1] || p[0] - q[0])) if (out.every((x) => Math.abs(x - k) >= c.grid.minM - 0.02) && end - k >= c.grid.minM - 0.02) out.push(k);
  // A gap still too wide takes any wall line that splits it, however short.
  const all = [...at.keys()].sort((p, q) => p - q);
  for (let i = 0; i < 12; i++) {
    const xs = [...out, end].sort((p, q) => p - q);
    const split = xs.slice(1).flatMap((x, j) => {
      const from = xs[j]!;
      if (x - from <= c.grid.maxM) return [];
      const near = all.filter((k) => k - from >= c.grid.minM / 2 && x - k >= c.grid.minM / 2).sort((p, q) => Math.abs(p - (x + from) / 2) - Math.abs(q - (x + from) / 2))[0];
      return near === undefined ? [] : [near];
    })[0];
    if (split === undefined) break;
    out.push(split);
  }
  return [...out, end].sort((p, q) => p - q).map(r2);
}

/** Splits bays past a solid slab's span with lines through rooms that can take columns. Rooms that must stay clear (halls, meeting rooms, classrooms) may block up to half of a line; houses get none. */
function addLines(d: Design, b: Block, dir: 'h' | 'v', lines: number[], c: StructureConfig): { lines: number[]; added: number[]; clear: string[] } {
  const added: number[] = []; const clear = new Set<string>();
  if (isHouse(d.brief.type) || (b.storeys < 2 && d.roof.kind !== 'flat')) return { lines, added, clear: [] };
  const mine = d.rooms.filter((r) => r.block === b.id);
  for (let i = 1; i < lines.length; i++) {
    const gap = lines[i]! - lines[i - 1]!;
    const n = Math.ceil(gap / c.slab.solidMaxM - 1e-9);
    for (let k = 1; k < n; k++) {
      const at = r2(lines[i - 1]! + (gap * k) / n);
      const hit = mine.filter((r) => !COLUMNS_OK.has(r.kind) && (dir === 'v' ? at > r.x + 0.3 && at < r.x + r.w - 0.3 : at > r.y + 0.3 && at < r.y + r.d - 0.3));
      const blocked = Math.max(0, ...Array.from({ length: b.storeys }, (_, s) => sum(hit.filter((r) => r.storey === s), (r) => (dir === 'v' ? r.d : r.w))));
      if (blocked > (dir === 'v' ? b.d : b.w) / 2) continue;
      added.push(at);
      for (const r of hit) clear.add(r.name);
    }
  }
  return { lines: [...lines, ...added].sort((p, q) => p - q), added, clear: [...clear] };
}

const LIVE: Partial<Record<RoomKind, keyof StructureConfig['liveKnM2']>> = {
  office: 'office', 'open-office': 'office', meeting: 'office', consult: 'office', lab: 'office', shop: 'shop', restaurant: 'classroom', classroom: 'classroom', library: 'classroom', ward: 'office',
  hall: 'assembly', stage: 'assembly', gym: 'assembly', lobby: 'circulation', corridor: 'circulation', stair: 'circulation', warehouse: 'storage', loading: 'storage', store: 'office', plant: 'plant',
};

/** The structural concept for a design. */
export function structurePlan(d: Design, opts: Partial<StructureOptions> = {}, cfg: PlanningConfig = DEFAULT_PLANNING_CONFIG): StructurePlan {
  const c = cfg.structure ?? DEFAULT_STRUCTURE_CONFIG;
  const bearing = opts.bearingKpa ?? c.bearingKpa;
  const S = Math.max(1, d.storeys); const H = d.storeyHeightM;
  const house = isHouse(d.brief.type);
  const main = d.blocks.filter((b) => b.kind === 'house');
  // Halls and warehouses: a roof on frames across the short way, columns only round the edge.
  const bigHall = d.rooms.filter((r) => ['hall', 'warehouse'].includes(r.kind)).sort((p, q) => q.w * q.d - p.w * p.d)[0];
  const flatRoof = d.roof.kind === 'flat';

  // Grid per block and the bays between its lines.
  const grids: GridBlock[] = main.map((b) => {
    const x = addLines(d, b, 'v', supportLines(d, b, 'v', c), c); const y = addLines(d, b, 'h', supportLines(d, b, 'h', c), c);
    const xs = x.lines; const ys = y.lines;
    const gaps = (v: number[]) => v.slice(1).map((x, i) => x - v[i]!);
    return { block: b.name, xs, ys, added: [...x.added, ...y.added], clear: [...new Set([...x.clear, ...y.clear])], maxSpanM: r2(Math.max(0, ...gaps(xs), ...gaps(ys))), columns: xs.length * ys.length };
  });
  const bays = main.flatMap((b, i) => { const g = grids[i]!; return g.xs.slice(1).flatMap((x, j) => g.ys.slice(1).map((y, k) => ({ b, x0: g.xs[j]!, x1: x, y0: g.ys[k]!, y1: y, w: x - g.xs[j]!, h: y - g.ys[k]! }))); });
  // Suspended floors: a bay carries a slab when the block has another storey over it, or a flat roof.
  const slabBays = bays.filter((x) => x.b.storeys > 1 || flatRoof);
  // The bay that needs the deepest slab sets it (a long narrow bay can need more than a wider square one).
  const depthOf = (x: { w: number; h: number }) => slabFor(Math.min(x.w, x.h), Math.max(x.w, x.h), c.slab).thicknessMm;
  const worst = [...slabBays].sort((p, q) => depthOf(q) - depthOf(p) || Math.min(q.w, q.h) - Math.min(p.w, p.h))[0];
  const slab = worst ? slabFor(Math.min(worst.w, worst.h), Math.max(worst.w, worst.h), c.slab) : { kind: 'none' as const, thicknessMm: 0 };
  const slabSpan = worst ? Math.min(worst.w, worst.h) : 0;
  const beamSpan = Math.max(0, ...slabBays.map((x) => Math.max(x.w, x.h)));
  const depthMm = slabBays.length ? beamDepthMm(beamSpan, c.beam.ratio, c.beam.minDepthMm) : c.beam.minDepthMm;
  const widthMm = beamSpan > c.beam.warnM ? c.beam.wideMm : c.beam.widthMm;

  // Loads by use, weighted by area on the upper floors (or the ground when there is one floor).
  const upper = d.rooms.filter((r) => r.storey > 0);
  const base = upper.length ? upper : d.rooms;
  const liveOf = (r: Room) => c.liveKnM2[LIVE[r.kind] ?? 'home'];
  const total = sum(base, (r) => r.w * r.d) || 1;
  const live = r1(sum(base, (r) => liveOf(r) * r.w * r.d) / total);
  const top = new Map<string, number>();
  for (const r of base) { const k = LIVE[r.kind] ?? 'home'; top.set(k, (top.get(k) ?? 0) + r.w * r.d); }
  const use = [...top].sort((p, q) => q[1] - p[1])[0]?.[0] ?? 'home';
  // Ribbed and waffle slabs weigh a little over half of a solid slab of the same depth.
  const solid = (slab.thicknessMm / 1000) * (slab.kind === 'ribbed' || slab.kind === 'waffle' ? 0.55 : 1);
  const beamWeight = slabBays.length ? (widthMm / 1000) * Math.max(0, depthMm - slab.thicknessMm) / 1000 * c.concreteKnM3 * (2 / Math.max(3, slabSpan)) : 0;
  const dead = r1(solid * c.concreteKnM3 + beamWeight + c.finishesKnM2 + c.partitionsKnM2);
  const ultimate = r1(c.loadFactor.dead * dead + c.loadFactor.live * live);
  const roofDead = flatRoof ? solid * c.concreteKnM3 + c.flatRoofFinishKnM2 : c.pitchedRoofKnM2;
  const roofUlt = c.loadFactor.dead * roofDead + c.loadFactor.live * c.roofLiveKnM2;

  // The busiest inside column of each block, and how it thins going up.
  const tribs = main.map((b, i) => {
    const g = grids[i]!;
    const half = (v: number[], j: number) => ((v[j + 1] ?? v[j]!) - (v[j - 1] ?? v[j]!)) / 2;
    return { b, m2: Math.max(0, ...g.xs.map((_, j) => Math.max(...g.ys.map((__, k) => half(g.xs, j) * half(g.ys, k))))) };
  });
  const heavy = [...tribs].sort((p, q) => q.m2 * q.b.storeys - p.m2 * p.b.storeys)[0] ?? { b: { storeys: 1 } as Block, m2: 0 };
  // Water on the roof is shared by the four columns under the tank; a flat roof also carries its own slab.
  const tankKn = S > 2 ? ((opts.tankLitres ?? 0) / 1000) * 10 / 4 : 0;
  if (bigHall && S === 1) heavy.m2 = (c.frameSpacingM * Math.min(bigHall.w, bigHall.d)) / 2;
  const slim = (Math.max(2, H - 0.4) * 1000) / c.slenderRatio;
  const sized = (kn: number) => Math.max(columnSizeMm(kn, c.columnStressMpa, c.columnSizesMm), columnSizeMm((slim * slim * c.columnStressMpa) / 1000, c.columnStressMpa, c.columnSizesMm));
  const self = (mm: number) => (mm / 1000) ** 2 * H * c.concreteKnM3;
  const load = (floorsAbove: number, f: (ult: boolean) => [number, number], ult: boolean) => { const [fl, rf] = f(ult); return heavy.m2 * (floorsAbove * fl + rf) + tankKn * (ult ? 1.6 : 1); };
  const per = (ult: boolean): [number, number] => (ult ? [ultimate, roofUlt] : [dead + live, roofDead + c.roofLiveKnM2]);
  const storeysHere = Math.max(1, heavy.b.storeys);
  const by = Array.from({ length: storeysHere }, (_, s) => { const n = load(storeysHere - 1 - s, per, true); const kn = n + 1.4 * self(sized(n)) * (storeysHere - s); return { storey: s, sizeMm: sized(kn), loadKn: Math.round(kn) }; });
  const worstLoad = by[0]!.loadKn; const sizeMm = by[0]!.sizeMm;
  const service = load(storeysHere - 1, per, false) + self(sizeMm) * storeysHere;
  const inHall = (x: number, y: number) => !!bigHall && x > bigHall.x - 0.1 && x < bigHall.x + bigHall.w + 0.1 && y > bigHall.y - 0.1 && y < bigHall.y + bigHall.d + 0.1;
  const points = new Set(grids.flatMap((g) => g.xs.flatMap((x) => g.ys.filter((y) => !(S === 1 && inHall(x, y))).map((y) => `${Math.round(x * 4)},${Math.round(y * 4)}`))));
  const columnCount = points.size + (bigHall && S === 1 ? 2 * (Math.ceil(Math.max(bigHall.w, bigHall.d) / c.frameSpacingM) + 1) : 0);

  // Foundations: wall strips for one-storey buildings with ordinary spans, else pads; raft or piles when pads crowd or loads grow.
  const side = padSideM(service, bearing, c.footingMinM);
  const footprint = sum(main, (b) => b.w * b.d) || 1;
  const padM2 = columnCount * (side * 0.8) ** 2;
  const wallKnM = c.wallKnM2 * H + (Math.min(8, slabSpan || Math.min(main[0]?.w ?? 6, main[0]?.d ?? 6)) / 2) * (c.pitchedRoofKnM2 + c.roofLiveKnM2) + 4;
  const kind: StructureResult['foundation']['kind'] = S === 1 && !flatRoof && !bigHall ? 'strip' : S >= c.pileStoreys ? 'piles' : bearing < c.softBearingKpa || padM2 > footprint * c.footingCoverRaft ? 'raft' : 'pad';
  const widthM = kind === 'strip' ? Math.max(c.stripMinMm / 1000, up(wallKnM / bearing, 0.075)) : kind === 'pad' ? side : 0;
  const foundation = {
    kind, widthM: r2(widthM), bearingKpa: bearing, loadKn: Math.round(kind === 'strip' ? wallKnM : service),
    note: kind === 'strip' ? `Strip footings about ${Math.round(widthM * 1000)} mm wide under load-bearing walls (about ${Math.round(wallKnM)} kN per metre).`
      : kind === 'pad' ? `Square pads up to about ${r1(side)} m under the busiest columns, tied with ground beams.`
        : kind === 'raft' ? `Pads would be about ${r1(side)} m square and cover ${Math.round((padM2 / footprint) * 100)}% of the ground: a raft${bearing >= c.softBearingKpa ? '' : ' on this soft ground'} is likely simpler and settles more evenly.`
          : `About ${Math.round(service)} kN reaches the busiest column: piles or a thick raft are likely; the soil test decides.`,
  };

  // Roof.
  // Trusses cross the short way; past a timber truss's reach they can rest on the inside column lines (not over a hall).
  const roofSpan = bigHall ? Math.min(bigHall.w, bigHall.d) : Math.max(0, ...main.map((b, i) => {
    const span = Math.min(b.w, b.d); const ls = b.w <= b.d ? grids[i]!.xs : grids[i]!.ys;
    return span <= c.timberTrussM ? span : Math.max(...ls.slice(1).map((v, j) => v - ls[j]!));
  }));
  const steelRoof = roofSpan > c.timberTrussM || (!!bigHall && roofSpan > 9);
  const roof: StructureResult['roof'] = flatRoof && !(bigHall && roofSpan > c.slab.ribbedMaxM) ? { kind: 'slab', spanM: r1(slabSpan), riseM: 0, spacingM: 0 }
    : { kind: steelRoof ? 'steel truss' : 'timber truss', spanM: r1(roofSpan), riseM: r1(Math.max(roofSpan / (steelRoof ? 10 : c.trussRatio), (roofSpan / 2) * Math.tan((Math.min(30, d.roof.pitchDeg || 5) * Math.PI) / 180) * (steelRoof ? 0.5 : 1))), spacingM: steelRoof ? c.frameSpacingM : c.trussSpacingM };

  // Upper walls with nothing under them.
  const transfers = transferLines(d);
  const reach = new Map<number, number>();
  for (const e of d.elements) if (e.kind === 'balcony' && !main.some((b) => e.x >= b.x - 0.05 && e.y >= b.y - 0.05 && e.x + e.w <= b.x + b.w + 0.05 && e.y + e.d <= b.y + b.d + 0.05)) { const k = r1(Math.min(e.w, e.d)); reach.set(k, (reach.get(k) ?? 0) + 1); }
  const inset = loggias(d.blocks, d.rooms).length;
  const cantilevers = [...[...reach].sort((p, q) => q[0] - p[0]).map(([projectionM, qty]) => ({ what: 'Balcony', qty, projectionM })), ...(inset ? [{ what: 'Loggia on the structure below', qty: inset, projectionM: 0 }] : [])];

  // Quantities, for a feel of the frame only.
  const slabArea = sum(d.rooms.filter((r) => r.storey > 0), (r) => r.w * r.d) + (flatRoof ? footprint : 0);
  const beamLen = sum(main, (b) => { const i = main.indexOf(b); const g = grids[i]!; const n = b.storeys - 1 + (flatRoof ? 1 : 0); return n * (g.xs.length * b.d + g.ys.length * b.w); });
  const slabM3 = slabArea * solid; const beamM3 = beamLen * (widthMm / 1000) * Math.max(0, depthMm - slab.thicknessMm) / 1000;
  const columnM3 = sum(grids, (g) => sum(Array.from({ length: main.find((b) => b.name === g.block)!.storeys }, (_, s) => by[Math.min(s, by.length - 1)]!.sizeMm), (mm) => (mm / 1000) ** 2 * H * g.columns)) * (kind === 'strip' ? 0 : 1) * 0.8;
  const wallLen = sum(d.walls.filter((w) => w.storey === 0), (w) => w.to - w.from);
  const footingM3 = kind === 'strip' ? wallLen * widthM * 0.225 : kind === 'raft' ? footprint * Math.max(0.3, 0.05 * S + 0.2) : columnCount * (side * 0.8) ** 2 * Math.max(0.3, side / 4);
  const concrete = slabM3 + beamM3 + columnM3 + footingM3;
  const steel = slabM3 * c.steelKgM3.slab + beamM3 * c.steelKgM3.beam + columnM3 * c.steelKgM3.column + footingM3 * (kind === 'strip' ? 25 : c.steelKgM3.footing);

  // What to watch.
  const span = [...d.rooms.filter((r) => main.some((b) => b.id === r.block))].map((r) => ({ r, s: Math.min(r.w, r.d) })).sort((p, q) => q.s - p.s)[0];
  const doubles = d.rooms.filter((r) => r.kind === 'hall' && r.storey < S - 1 && sum(d.rooms.filter((x) => x.storey === r.storey + 1), (x) => Math.max(0, Math.min(x.x + x.w, r.x + r.w) - Math.max(x.x, r.x)) * Math.max(0, Math.min(x.y + x.d, r.y + r.d) - Math.max(x.y, r.y))) < r.w * r.d * 0.5);
  const hallsUnder = d.rooms.filter((r) => ['hall', 'warehouse'].includes(r.kind) && Math.min(r.w, r.d) > c.slab.ribbedMaxM && d.rooms.some((x) => x.storey === r.storey + 1 && x.x < r.x + r.w - 0.2 && x.x + x.w > r.x + 0.2 && x.y < r.y + r.d - 0.2 && x.y + x.d > r.y + 0.2));
  const outT = transfers.filter((x) => x.external); const inT = transfers.filter((x) => !x.external);
  const gridLong = grids.filter((g) => g.maxSpanM > c.slab.ribbedMaxM && (main.find((b) => b.name === g.block)!.storeys > 1 || flatRoof));
  const warnings = [
    ...(slabSpan > c.slab.solidMaxM ? [`A floor span of ${r1(slabSpan)} m is past a solid slab's economy (${c.slab.solidMaxM} m): a ${slab.kind} slab about ${slab.thicknessMm} mm deep, or another line of columns.`] : []),
    ...(beamSpan > c.beam.warnM ? [`Beams of ${r1(beamSpan)} m need about ${depthMm} mm of depth: check headroom and ducts.`] : []),
    ...gridLong.map((g) => `${g.block}: ${g.maxSpanM} m between possible column lines. Add columns in the plan (or steel or post-tensioned beams).`),
    ...grids.filter((g) => g.clear.length).map((g) => `${list(g.clear)}: kept clear of columns, so the floor over needs longer, deeper beams there, or columns along the room's edge with transfer beams.`),
    ...hallsUnder.map((r) => `${r.name} has a floor above it and a clear span of ${r1(Math.min(r.w, r.d))} m: plan columns inside it, deep steel or post-tensioned beams, or keep the floor above off it.`),
    ...doubles.map((r) => `${r.name} is open through two floors: its columns are slender and the floor edge needs a beam.`),
    ...cantilevers.filter((x) => x.projectionM > c.cantileverM).map((x) => `${x.qty > 1 ? `${x.qty} balconies project` : 'A balcony projects'} ${x.projectionM} m: over ${c.cantileverM} m, put columns under it or tie it well back into the slab.`),
    ...(outT.length ? [`About ${r1(sum(outT, (x) => x.lengthM))} m of upper outside wall has no wall under it (${list([...new Set(outT.map((x) => x.over))])}): transfer beams are needed there.`] : []),
    ...(roof.kind === 'steel truss' ? [`The roof spans ${roof.spanM} m: steel trusses or portal frames, designed for wind uplift.`] : []),
  ];
  const system = S === 1 && kind === 'strip' ? 'Load-bearing block walls with a reinforced ring beam, columns at corners and wide openings, and a ground slab'
    : bigHall && S === 1 ? 'Columns round the hall carrying steel trusses or portal frames, block infill walls' : house ? 'Reinforced concrete frame with block infill walls' : `Reinforced concrete frame${S >= c.shearWallStoreys ? ' with shear walls round the stair and lift' : ''}, block infill walls`;
  return {
    result: {
      system, grids, columnCount, longestSpan: { room: span?.r.name ?? '', spanM: r1(span?.s ?? 0) }, loads: { use, deadKnM2: dead, liveKnM2: live, ultimateKnM2: ultimate },
      slab: { kind: slab.kind, spanM: r1(slabSpan), thicknessMm: slab.thicknessMm }, beams: { spanM: r1(beamSpan), depthMm, widthMm },
      columns: { worstLoadKn: worstLoad, tributaryM2: r1(heavy.m2), sizeMm, by, cornerMm: sized(worstLoad / 4) }, foundation, roof, transfers, cantilevers,
      lateral: S < c.shearWallStoreys ? 'Block infill and the frame carry wind at this height; keep solid walls in both directions.'
        : `${S} storeys: wind (and any sway) governs. Make the stair and lift walls reinforced concrete, placed so the building does not twist, continuous from foundation to roof${S >= 6 ? '; the engineer should run a full frame analysis' : ''}.`,
      quantities: { concreteM3: r1(concrete), slabM3: r1(slabM3), beamM3: r1(beamM3), columnM3: r1(columnM3), footingM3: r1(footingM3), steelKg: Math.round(steel), steelKgPerM3: Math.round(concrete ? steel / concrete : 0) },
    },
    steps: [
      { label: 'Column grid', value: columnCount, unit: 'columns', how: `block edges and wall lines at least ${Math.round(c.minSupportShare * 100)}% of the block long, ${c.grid.minM} m or more apart` },
      ...(slabBays.length ? [{ label: 'Floor load', value: ultimate, unit: 'kN/m²', how: `${c.loadFactor.dead} × dead ${dead} (slab, beams, finishes ${c.finishesKnM2}, block partitions ${c.partitionsKnM2}) + ${c.loadFactor.live} × live ${live} (${use})` },
        { label: 'Slab', value: slab.thicknessMm, unit: 'mm', how: `${slab.kind}, ${r1(slabSpan)} m short span ÷ ${{ 'one-way': c.slab.oneWayRatio, 'two-way': c.slab.twoWayRatio, ribbed: c.slab.ribbedRatio, waffle: c.slab.waffleRatio, none: 1 }[slab.kind]}, at least ${c.slab.minMm} mm` },
        { label: 'Main beam depth', value: depthMm, unit: 'mm', how: `${r1(beamSpan)} m ÷ ${c.beam.ratio}, at least ${c.beam.minDepthMm} mm, ${widthMm} mm wide` }] : []),
      ...(kind === 'strip' ? [] : [{ label: 'Busiest column', value: worstLoad, unit: 'kN', how: `${r1(heavy.m2)} m² × (${storeysHere - 1} floors × ${ultimate} + roof ${r1(roofUlt)} kN/m²) + its own weight${tankKn ? ' and the roof tank' : ''}` },
      { label: 'Column size', value: sizeMm, unit: 'mm', how: `load ÷ ${c.columnStressMpa} N/mm² average stress (grade ${c.concreteMpa} concrete), next standard square, and at least the clear height ÷ ${c.slenderRatio}` }]),
      { label: 'Foundation', value: widthM ? foundation.widthM : foundation.loadKn, unit: widthM ? 'm' : 'kN on the busiest column', how: `${kind}: ${foundation.loadKn} kN${kind === 'strip' ? '/m' : ''} ÷ ${bearing} kN/m² assumed bearing` },
      { label: 'Roof span', value: roof.spanM, unit: 'm', how: roof.kind === 'slab' ? 'flat roof slab' : `${roof.kind}s across the short way, ${roof.spacingM} m apart` },
      { label: 'Frame concrete', value: r1(concrete), unit: 'm³', how: `slabs, beams, columns and footings; about ${Math.round(steel)} kg of bars (the ground slab is extra)` },
    ],
    assumptions: [
      `Bearing of ${bearing} kN/m² is a guess: a soil test comes first, and can change the foundation completely.`, `Grade ${c.concreteMpa} concrete and ${c.steelMpa} N/mm² bars, cover for a damp, warm climate (more near the sea).`,
      'Columns are shown only where walls can hide them; the engineer moves and adds lines.', 'Steel and concrete quantities are indicative, for budget only. A registered structural engineer must design and sign the structure.',
      ...(inT.length ? [`About ${r1(sum(inT, (x) => x.lengthM))} m of upper inside wall is not over a wall below: light partitions or beams under them.`] : []),
    ],
    warnings,
  };
}

/** Upper wall lengths of 1.5 m or more with no wall on the same line below. */
function transferLines(d: Design): StructureResult['transfers'] {
  const out: StructureResult['transfers'] = [];
  for (const w of d.walls) {
    if (w.storey === 0) continue;
    const under = d.walls.filter((x) => x.storey === w.storey - 1 && x.dir === w.dir && Math.abs(x.at - w.at) < 0.3 && x.to > w.from && x.from < w.to);
    let covered = 0; let end = w.from;
    for (const x of under.sort((p, q) => p.from - q.from)) { const a = Math.max(end, x.from); const b = Math.min(w.to, x.to); if (b > a) { covered += b - a; end = b; } }
    const bare = w.to - w.from - covered;
    if (bare < 1.5) continue;
    const names = [0.2, 0.5, 0.8].map((k) => {
      const t = w.from + (w.to - w.from) * k; const [px, py] = w.dir === 'h' ? [t, w.at] : [w.at, t];
      return d.rooms.find((r) => r.storey === w.storey - 1 && px >= r.x - 0.05 && px <= r.x + r.w + 0.05 && py >= r.y - 0.05 && py <= r.y + r.d + 0.05)?.name;
    }).filter((x): x is string => !!x);
    out.push({ storey: w.storey, lengthM: r1(bare), external: w.external, over: [...new Set(names)].join(', ') || 'open air' });
  }
  return out;
}
