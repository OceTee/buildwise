/** Landscaping round the chosen design, plus the person's own items; pure, so the 3D view, site plan and materials agree. */
import { DEFAULT_DESIGN_CONFIG, type Design, type DesignConfig, type MaterialLine, type Rect } from './design';
import { courtsOfDesign } from './courts';
import { bends, gardenSteps, groundRects, toGround } from './shape';
import { areaOf as area, inflate, r1, r2, sumOf } from './num';

export type PlaceableKind = 'tree' | 'palm' | 'shrub' | 'bed' | 'light';
export type PavingMaterial = 'interlock' | 'concrete' | 'gravel';

export interface LandscapeOptions {
  fence: 'none' | 'block' | 'block-railing';
  gate: 'sliding' | 'swing';
  driveway: 'none' | PavingMaterial;
  walkway: boolean;
  /** Keeps rain off the foundations. */
  apron: boolean;
  lawn: boolean;
  trees: 'none' | 'few' | 'many';
  hedge: boolean;
  flowerBeds: boolean;
  pool: boolean;
  gazebo: boolean;
  lights: boolean;
  /** Items the person placed (plan metres) and generated ones they removed (ids). */
  added: { kind: PlaceableKind; x: number; y: number }[];
  removed: string[];
}

export const DEFAULT_LANDSCAPE: LandscapeOptions = {
  // Railings: secure but open to the street (a solid wall reads as a compound).
  fence: 'block-railing', gate: 'sliding', driveway: 'interlock', walkway: true, apron: true, lawn: true, trees: 'few',
  hedge: true, flowerBeds: true, pool: false, gazebo: false, lights: true, added: [], removed: [],
};

export type LandscapeKind = 'lawn' | 'fence' | 'gate' | 'paving' | 'hedge' | 'bed' | 'tree' | 'palm' | 'shrub' | 'pool' | 'gazebo' | 'light';

/** A rectangle in plan metres (plants: the canopy's square). */
export interface LandscapeItem extends Rect {
  id: string;
  kind: LandscapeKind;
  label: string;
  material?: PavingMaterial;
  use?: 'driveway' | 'walkway' | 'apron';
  heightM?: number;
  /** A steel railing on top of the wall. */
  railing?: boolean;
  railM?: number;
  placed?: boolean;
}

export interface Landscape { options: LandscapeOptions; items: LandscapeItem[]; notes: string[] }

export const PLACEABLE: Record<PlaceableKind, { label: string; size: number }> = {
  tree: { label: 'Shade tree', size: 4 }, palm: { label: 'Palm', size: 3 }, shrub: { label: 'Shrub', size: 1.2 },
  bed: { label: 'Flower bed', size: 2 }, light: { label: 'Garden light', size: 0.25 },
};

export function normaliseLandscape(o: Partial<LandscapeOptions> | null | undefined): LandscapeOptions {
  const x = { ...DEFAULT_LANDSCAPE, ...(o ?? {}) };
  const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
  return {
    fence: pick(x.fence, ['none', 'block', 'block-railing'], 'block'),
    gate: pick(x.gate, ['sliding', 'swing'], 'sliding'),
    driveway: pick(x.driveway, ['none', 'interlock', 'concrete', 'gravel'], 'interlock'),
    walkway: !!x.walkway, apron: !!x.apron, lawn: !!x.lawn,
    trees: pick(x.trees, ['none', 'few', 'many'], 'few'),
    hedge: !!x.hedge, flowerBeds: !!x.flowerBeds, pool: !!x.pool, gazebo: !!x.gazebo, lights: !!x.lights,
    added: Array.isArray(x.added) ? x.added.filter((a) => a && Object.hasOwn(PLACEABLE, a.kind) && Number.isFinite(a.x) && Number.isFinite(a.y)).slice(0,
      200) : [],
    removed: Array.isArray(x.removed) ? x.removed.filter((r) => typeof r === 'string').slice(0, 500) : [],
  };
}

const T = 0.225; // fence wall thickness
const hits = (a: Rect, b: Rect) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) > 1e-6;
/** The square of side `s` centred on (x, y). */
const sq = (x: number, y: number, s: number): Rect => ({ x: x - s / 2, y: y - s / 2, w: s, d: s });
const inside = (r: Rect, W: number, D: number) => r.x >= -1e-6 && r.y >= -1e-6 && r.x + r.w <= W + 1e-6 && r.y + r.d <= D + 1e-6;

/** The pieces of a strip, along its long axis, that no obstacle covers. */
function subtract(strip: Rect, obstacles: Rect[], minLen = 0.5): Rect[] {
  const alongX = strip.w >= strip.d;
  let pieces: [number, number][] = [alongX ? [strip.x, strip.x + strip.w] : [strip.y, strip.y + strip.d]];
  for (const o of obstacles) {
    if (!hits(strip, o)) continue;
    const [c0, c1] = alongX ? [o.x, o.x + o.w] : [o.y, o.y + o.d];
    pieces = pieces.flatMap(([a, b]) => [[a, Math.min(b, c0)], [Math.max(a, c1), b]] as [number, number][]).filter(([a, b]) => b - a >= minLen);
  }
  return pieces.map(([a, b]) => (alongX ? { ...strip, x: r2(a), w: r2(b - a) } : { ...strip, y: r2(a), d: r2(b - a) }));
}

export function planLandscape(d: Design, optsIn: Partial<LandscapeOptions>): Landscape {
  const o = normaliseLandscape(optsIn);
  const { widthM: W, depthM: D } = d.plot; const front = d.footprint; const bent = bends(d.shape);
  const items: LandscapeItem[] = [];
  const notes: string[] = [];
  const add = (it: LandscapeItem) => { if (it.w > 0.05 && it.d > 0.05) items.push({ ...it, x: r2(it.x), y: r2(it.y), w: r2(it.w), d: r2(it.d) }); };
  const blocks = groundRects(d);
  const paved: Rect[] = [];
  const pave = (id: string, use: LandscapeItem['use'], material: PavingMaterial, label: string,
    r: Rect) => { add({ id, kind: 'paving', use, material, label, ...r }); paved.push(r); };
  const hard = o.driveway === 'gravel' || o.driveway === 'none' ? 'interlock' : o.driveway;
  // Ground-floor porches, verandas, pergolas and planters, and garden steps: nothing is planted in them.
  const outdoor: Rect[] = (d.elements ?? []).filter((e) => e.storey === 0 && ['porch', 'veranda', 'pergola', 'planter'].includes(e.kind))
    .flatMap((e): Rect[] => groundRects({ blocks: [{ ...d.blocks[0]!, kind: 'house', x: e.x, y: e.y, w: e.w, d: e.d }],
      shape: d.shape })).concat(gardenSteps(d));

  if (o.lawn) add({ id: 'lawn', kind: 'lawn', label: 'Lawn', x: T, y: T, w: W - 2 * T, d: D - 2 * T });

  let drive: Rect | null = null;
  if (o.driveway !== 'none') {
    const mat = o.driveway; const bays = d.parking; const end = Math.max(...bays.map((p) => p.y + p.d));
    const drv = (id: string, label: string, r: Rect) => pave(id, 'driveway', mat, `${label} (${PAVING[mat]})`, r);
    if (bays.length && end <= front.y + 0.01 && !d.parkingAisles?.length) {
      const x0 = Math.max(T, Math.min(...bays.map((p) => p.x)) - 0.6);
      drv('driveway', 'Driveway', drive = { x: x0, y: 0, w: Math.min(W - T, Math.max(...bays.map((p) => p.x + p.w)) + 0.6) - x0, d: end });
    } else if (bays.length) {
      // A car park: its aisles and bays paved, and a drive from the gate to it past the house where needed.
      (d.parkingAisles ?? []).forEach((a, i) => drv(`aisle-${i}`, 'Car park aisle', a));
      bays.forEach((b, i) => drv(`bay-${i}`, 'Parking bay', b));
      const y0 = Math.min(...bays.map((p) => p.y));
      const left = front.x - T, right = W - T - (front.x + front.w);
      const w = Math.min(3.3, Math.max(left, right) - 0.3);
      if (y0 > front.y && w >= 2.7) drv('driveway', 'Driveway', drive = { x: left >= right ? T : front.x + front.w + 0.3, y: 0, w, d: y0 });
    } else notes.push('No parking in the brief, so there is no driveway; the walkway leads from the gate.');
  }

  const door = d.openings.find((p) => p.label === 'Front door' && p.storey === 0);
  const doorRoom = door && d.rooms.find((r) => r.id === door.roomId);
  let walk: Rect | null = null;
  if (o.walkway && door && doorRoom) {
    const mid = bent ? toGround(d.shape, (door.from + door.to) / 2, door.at)[0] : (door.from + door.to) / 2;
    const start = drive && mid > drive.x && mid < drive.x + drive.w ? drive.y + drive.d : 0;
    if (door.dir !== 'h') walk = { x: Math.abs(doorRoom.x - door.at) < 1e-6 ? door.at - 1.3 : door.at + 0.1, y: 0, w: 1.2, d: mid + 0.6 };
    else if (door.at - start > 0.3) walk = { x: mid - 0.6, y: start, w: 1.2, d: door.at - start };
    if (walk && inside(walk, W, D)) pave('walkway', 'walkway', hard, 'Walkway to the front door', walk);
    else walk = null;
  }

  // Apron: a 0.9 m paved strip round each building, cut where wings meet; round a bent house the lawn does.
  if (o.apron && !bent) {
    const m = o.driveway === 'interlock' ? 'interlock' : 'concrete';
    blocks.forEach((b, i) => {
      const strips = [
        { x: b.x - 0.9, y: b.y - 0.9, w: b.w + 1.8, d: 0.9 }, { x: b.x - 0.9, y: b.y + b.d, w: b.w + 1.8, d: 0.9 },
        { x: b.x - 0.9, y: b.y, w: 0.9, d: b.d }, { x: b.x + b.w, y: b.y, w: 0.9, d: b.d },
      ];
      strips.flatMap((s) => subtract(s, blocks.filter((k) => k !== b))).forEach((s, j) => {
        const x = Math.max(T, s.x), y = Math.max(T, s.y);
        const c = { x, y, w: Math.min(W - T, s.x + s.w) - x, d: Math.min(D - T, s.y + s.d) - y };
        if (c.w > 0.3 && c.d > 0.3) pave(`apron-${i}-${j}`, 'apron', m, 'Paved apron', c);
      });
    });
  }

  const gates: Rect[] = [];
  if (o.fence !== 'none') {
    const gw = o.gate === 'sliding' ? 4 : 3.6;
    if (drive) {
      const c = drive.x + drive.w / 2; const w = Math.min(gw, drive.w);
      const g = { x: Math.max(0.3, c - w / 2), y: 0, w, d: T };
      gates.push(g);
      add({ id: 'gate', kind: 'gate', label: `${o.gate === 'sliding' ? 'Sliding' : 'Swing'} vehicle gate`, heightM: 2.1, ...g });
    }
    const px = walk && walk.y < 0.5 ? walk.x + walk.w / 2 - 0.5 : gates[0] ? gates[0].x + gates[0].w + 0.4 : W / 2 - 0.5;
    const pg = { x: Math.min(W - 1.4, Math.max(0.3, px)), y: 0, w: 1, d: T };
    if (!gates.some((g) => hits(inflate(g, 0.2), pg))) {
      gates.push(pg);
      add({ id: 'gate-pedestrian', kind: 'gate', label: 'Pedestrian gate', heightM: 2.1, ...pg });
    }
    const h = 2.1; const railing = o.fence === 'block-railing';
    // With railings the street side is a low wall you can see over; the sides and the back stay full height.
    const label = railing ? 'Low wall with railing' : 'Block fence';
    subtract({ x: 0, y: 0, w: W, d: T }, gates, 0.2).forEach((s,
      i) => add({ id: `fence-front-${i}`, kind: 'fence', label, heightM: railing ? 0.75 : h, ...(railing ? { railing, railM: 1.35 } : {}), ...s }));
    for (const [id, x, y, w, dd] of [['left', 0, T, T, D - 2 * T], ['right', W - T, T, T, D - 2 * T], ['rear', 0, D - T, W, T]] as const) {
      add({ id: `fence-${id}`, kind: 'fence', label: 'Block fence', heightM: h, x, y, w, d: dd });
    }
  }

  if (o.hedge) {
    const cut = [...gates, ...paved].map((r) => inflate(r, 0.3));
    subtract({ x: T + 0.1, y: T + 0.1, w: W - 2 * T - 0.2, d: 0.6 },
      cut).forEach((s, i) => add({ id: `hedge-${i}`, kind: 'hedge', label: 'Hedge', heightM: 1.2, ...s }));
  }

  // Flower beds along the street side of the house.
  const beds: Rect[] = [];
  if (o.flowerBeds && !bent) {
    const off = o.apron ? 0.9 : 0.1;
    const blocked = [...paved.filter((p) => !items.some((it) => it.use === 'apron' && it.x === p.x && it.y === p.y)),
      ...d.parking].map((r) => inflate(r, 0.3)).concat(outdoor.map((r) => inflate(r, 0.25)));
    for (const b of blocks.filter((k) => k.kind === 'house' && !blocks.some((q) => q !== k && Math.abs(q.y + q.d - k.y) < 1e-6))) {
      const strip = { x: b.x, y: b.y - off - 0.8, w: b.w, d: 0.8 };
      if (strip.y < T + 0.2) continue;
      subtract(strip, blocked, 1).forEach((s, i) => { beds.push(s); add({ id: `bed-${b.id}-${i}`, kind: 'bed', label: 'Flower bed', ...s }); });
    }
  }

  // Courtyards: paving round an enclosed one, a tree and planting at the heart.
  const courts = courtsOfDesign(d);
  for (const [i, c] of courts.entries()) {
    if (c.front && d.parking.some((p) => hits(p, c))) continue;
    const cx = c.x + c.w / 2, cy = c.y + c.d / 2;
    if (c.enclosed && (!o.apron || bent)) add({ id: `court-${i}`, kind: 'paving', use: 'walkway', material: hard, label: 'Courtyard paving', x: c.x,
      y: c.y, w: c.w, d: c.d });
    if (o.trees !== 'none' && Math.min(c.w, c.d) >= 3.2) add({ id: `court-tree-${i}`, kind: c.w * c.d > 22 ? 'tree' : 'palm', label: 'Courtyard tree',
      heightM: 5, ...sq(cx, cy, 2.2) });
    const w = Math.min(2.4, c.w - 2.4); const bed = { x: cx - w / 2, y: c.y + c.d - (o.apron ? 0.95 : 0.15) - 0.7, w, d: 0.7 };
    if (o.flowerBeds && c.w > 3.6 && c.d > 3.6 && !c.front && bed.y > cy + 0.8) {
      beds.push(bed);
      add({ id: `court-bed-${i}`, kind: 'bed', label: 'Courtyard planting', ...bed });
    }
  }

  const rearY = Math.max(...blocks.filter((b) => b.kind === 'house').map((b) => b.y + b.d));
  const scan = (w: number, dd: number, prefer: (r: Rect) => number): Rect | null => {
    const taken = [...blocks.map((b) => inflate(b, 1)), ...paved, ...outdoor, ...d.parking, ...beds, ...courts,
      ...items.filter((i) => i.kind === 'pool' || i.kind === 'gazebo')];
    const clear = taken.map((r) => inflate(r, 0.5));
    const found: Rect[] = [];
    for (let y = rearY + 2; y + dd <= D - T - 1; y += 0.5) for (let x = T + 1; x + w <= W - T - 1; x += 0.5) {
      const r = { x, y, w, d: dd };
      if (r.y >= T + 1 && !clear.some((c) => hits(c, r))) found.push(r);
    }
    return found.sort((a, b) => prefer(a) - prefer(b))[0] ?? null;
  };
  if (o.pool) {
    const cx = front.x + front.w / 2;
    const p = scan(8, 4, (r) => Math.abs(r.x + r.w / 2 - cx) + (r.y - rearY) * 0.5) ?? scan(6, 3, (r) => Math.abs(r.x + r.w / 2 - cx));
    if (p) add({ id: 'pool', kind: 'pool', label: `Swimming pool (${p.w} × ${p.d} m)`, ...p });
    else notes.push('A swimming pool does not fit in the back garden with paths round it; a larger plot or a smaller house would make room.');
  }
  if (o.gazebo) {
    const bq = blocks.find((b) => b.kind === 'outbuilding');
    const g = scan(3.5, 3.5, (r) => (bq ? -Math.hypot(r.x - bq.x, r.y - bq.y) : -r.y));
    if (g) add({ id: 'gazebo', kind: 'gazebo', label: 'Gazebo', heightM: 3, ...g });
    else notes.push('A gazebo does not fit in the back garden.');
  }

  // Trees round the edges (palms near the street).
  if (o.trees !== 'none') {
    const step = o.trees === 'many' ? 4.5 : 7; const max = o.trees === 'many' ? 18 : 7;
    const pts: { x: number; y: number }[] = [];
    const inset = 2.3; // a 2 m canopy stays inside the boundary
    const walkEdge = (x0: number, y0: number, x1: number, y1: number) => {
      const len = Math.hypot(x1 - x0, y1 - y0); const n = Math.max(1, Math.floor(len / step));
      for (let i = 0; i <= n; i++) pts.push({ x: x0 + ((x1 - x0) * i) / n, y: y0 + ((y1 - y0) * i) / n });
    };
    walkEdge(inset, D - inset, W - inset, D - inset);
    walkEdge(inset, inset + 2, inset, D - inset - step / 2);
    walkEdge(W - inset, inset + 2, W - inset, D - inset - step / 2);
    walkEdge(inset + 2, inset, W - inset - 2, inset);
    const placed: Rect[] = [];
    for (const p of pts) {
      if (placed.length >= max) break;
      const palm = p.y < 5;
      const c = sq(p.x, p.y, 2 * (palm ? 1.5 : 2));
      const clear = [...blocks.map((b) => inflate(b, palm ? 1.5 : 2.5)), ...[...paved, ...d.parking, ...gates].map((q) => inflate(q, 0.6)),
        ...outdoor.map((q) => inflate(q, palm ? 1.2 : 2)), ...items.filter((i) => i.kind === 'pool' || i.kind === 'gazebo').map((q) => inflate(q, 0.5)), ...placed];
      if (clear.some((q) => hits(q, sq(p.x, p.y, 0.8))) || placed.some((q) => hits(q, c))) continue;
      add({ id: `tree-${placed.length}`, kind: palm ? 'palm' : 'tree', label: palm ? 'Palm' : 'Shade tree', heightM: palm ? 6 : 7, ...c });
      placed.push(c);
    }
  }

  if (o.lights) {
    let k = 0;
    const light = (x: number, y: number) => {
      const r = { x: x - 0.12, y: y - 0.12, w: 0.25, d: 0.25 };
      if (!outdoor.some((q) => hits(inflate(q, 0.1), r)) && !blocks.some((q) => hits(q, r))) add({ id: `light-${k++}`, kind: 'light',
        label: 'Garden light', heightM: 0.8, ...r });
    };
    if (walk) for (let y = walk.y + 1.5, i = 0; y < walk.y + walk.d - 0.5; y += 3, i++) light(i % 2 ? walk.x - 0.3 : walk.x + walk.w + 0.3, y);
    if (drive) for (let y = 2; y < drive.y + drive.d - 0.5; y += 4) {
      light(drive.x - 0.3, y);
      if (drive.x + drive.w + 0.3 < W - T) light(drive.x + drive.w + 0.3, y);
    }
    for (const g of gates) { light(g.x - 0.2, T + 0.3); light(g.x + g.w + 0.2, T + 0.3); }
  }

  const kept = items.filter((i) => !o.removed.includes(i.id));
  o.added.forEach((a, i) => {
    const { size: s, label } = PLACEABLE[a.kind];
    const r: Rect = a.kind === 'bed' ? { x: a.x - 1, y: a.y - 0.5, w: 2, d: 1 } : sq(a.x, a.y, s);
    const bad = !inside(r, W, D) || blocks.some((b) => hits(b, sq(a.x, a.y, 0.2)));
    if (bad) notes.push(`A ${label.toLowerCase()} placed on a building or outside the plot was left out.`);
    else kept.push({ id: `added-${i}`, kind: a.kind, label, placed: true, heightM: HEIGHT[a.kind], x: r2(r.x), y: r2(r.y), w: r2(r.w), d: r2(r.d) });
  });
  return { options: o, items: kept, notes };
}

const PAVING: Record<PavingMaterial, string> = { interlock: 'interlocking paving', concrete: 'concrete', gravel: 'gravel' };
const HEIGHT: Partial<Record<PlaceableKind, number>> = { tree: 7, palm: 6, shrub: 1.2, light: 0.8 };

/** What the landscape takes to build. */
export function landscapeMaterials(l: Landscape, d: Design, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): MaterialLine[] {
  const m = cfg.materials;
  const lines: MaterialLine[] = [];
  type Shop = MaterialLine['shop'];
  const add = (key: string, name: string, unit: string, quantity: number, basis: string, shop: Shop, provisional?: true) => {
    if (quantity > 0) lines.push({ section: 'external', key, name, unit, quantity, basis, shop, ...(provisional && { provisional }) });
  };
  const ls = (q: string) => ({ category: 'landscaping', q });
  const of = (k: LandscapeKind) => l.items.filter((i) => i.kind === k);
  const len = (f: Rect) => Math.max(f.w, f.d);
  const bags = (m3: number) => Math.ceil((m3 * m.cementKgPerM3) / m.bagKg);
  const tonnes = (m3: number, t: number) => r1(Math.ceil(m3 * t * 2) / 2);
  const [c, sd, g] = m.concreteMix; const parts = c + sd + g;

  // Fence: 9" blockwork on a strip footing with reinforced pillars every 3 m, plastered both sides.
  const fence = of('fence');
  const L = sumOf(fence, len);
  if (L > 0) {
    const h = r2(sumOf(fence, (f) => len(f) * (f.heightM ?? 2.1)) / L); // average over its length
    const low = fence.filter((f) => f.railing);
    const wallArea = L * (h + m.foundation.coursesBelowDpc * m.block.faceHeightM);
    const blocks = Math.ceil(wallArea / (m.block.faceLengthM * m.block.faceHeightM) * (1 + m.block.wastePct / 100));
    const pillars = Math.ceil(L / 3) + 1;
    const dry = (L * 0.45 * 0.225 + pillars * (0.225 * 0.225 * (h + 0.6))) * m.dryFactor.concrete;
    const mortar = blocks * m.mortarM3PerBlock.external * m.dryFactor.mortar;
    const plaster = L * h * 2 * m.plasterM * m.dryFactor.mortar;
    const cement = (dry * c) / parts + mortar / (1 + m.mortarMix) + plaster / (1 + m.plasterMix);
    const sand = (dry * sd) / parts + mortar - mortar / (1 + m.mortarMix) + plaster - plaster / (1 + m.plasterMix);
    add('fence-excavation', 'Fence trench excavation', 'm³', r1(L * 0.45 * 0.6), `${Math.round(L)} m of fence × 0.45 m × 0.6 m deep`, EXCAVATOR, true);
    add('fence-blocks', 'Fence blocks, 9 inch sandcrete', 'piece', blocks,
      `${Math.round(L)} m of fence, ${low.length ? `${h} m high on average` : `${h} m high`} plus ${m.foundation.coursesBelowDpc} courses below ground, + ${m.block.wastePct}% waste`,
      { category: 'blocks', q: '9 inch block', attrs: { size: '9in' } });
    add('fence-cement', 'Cement for the fence (50 kg bags)', 'bag', bags(cement),
      `Footing and ${pillars} pillars at 1:2:4, block mortar, plaster both sides`, CEMENT);
    add('fence-sand', 'Sharp sand for the fence', 'tonne', tonnes(sand, m.sandTPerM3), 'Concrete, mortar and plaster', SAND);
    add('fence-granite', 'Granite chippings for the fence', 'tonne', tonnes((dry * g) / parts, m.graniteTPerM3), 'Footing and pillars', GRANITE);
    add('fence-rebar', 'Fence pillar bars, 12 mm', 'piece', Math.ceil((pillars * 4 * (h + 0.9)) / m.bar.lengthM),
      `${pillars} pillars with 4 bars each; ${m.bar.lengthM} m lengths`,
      { category: 'reinforcement', q: '12mm' });
    if (low.length) add('fence-railing', `Steel railing on the street wall (${low[0]!.railM ?? 1.35} m high)`, 'm', Math.ceil(sumOf(low, len)),
      'Along the street side', { q: 'railing' });
  }
  for (const gt of of('gate')) {
    const name = gt.label === 'Pedestrian gate' ? 'Pedestrian steel gate (1 m)' : `${gt.label.split(' ')[0]} steel gate (${r1(gt.w)} m)`;
    add(gt.id, name, 'piece', 1, 'Fabricated and installed, with lock', ls('gate'));
  }

  const byMat = (mt: PavingMaterial) => of('paving').filter((p) => p.material === mt);
  const sum = (rs: Rect[]) => sumOf(rs, area);
  const inter = sum(byMat('interlock')); const conc = sum(byMat('concrete')); const grav = sum(byMat('gravel'));
  if (inter > 0) {
    add('paving-interlock', 'Interlocking paving stones (60–80 mm)', 'm²', Math.ceil(inter * 1.05),
      `${Math.round(inter)} m² of driveway, walkway and apron + 5%`, ls('interlocking stones'));
    const kerbs = sumOf(byMat('interlock').filter((p) => p.use !== 'apron'), (p) => 2 * len(p));
    add('paving-kerbs', 'Kerb stones', 'piece', Math.ceil(kerbs / 0.5), `${Math.round(kerbs)} m of edging along the driveway and walkway, 0.5 m kerbs`,
      ls('kerb'));
    add('paving-sand', 'Sharp sand for the paving bed (50 mm)', 'tonne', tonnes(inter * 0.05, m.sandTPerM3), 'Bedding and joint sand', SAND);
  }
  if (conc > 0) {
    const dry = conc * 0.1 * m.dryFactor.concrete;
    add('paving-concrete-cement', 'Cement for concrete paving (100 mm, 1:2:4)', 'bag', bags((dry * c) / parts),
      `${Math.round(conc)} m² of concrete paving`, CEMENT);
    add('paving-concrete-granite', 'Granite chippings for concrete paving', 'tonne', tonnes((dry * g) / parts, m.graniteTPerM3), 'Concrete paving', GRANITE);
    add('paving-concrete-sand', 'Sharp sand for concrete paving', 'tonne', tonnes((dry * sd) / parts, m.sandTPerM3), 'Concrete paving', SAND);
  }
  if (grav > 0) add('paving-gravel', 'Granite chippings for a gravel driveway (80 mm)', 'tonne', tonnes(grav * 0.08, m.graniteTPerM3),
    `${Math.round(grav)} m² of gravel`, GRANITE);
  if (inter + conc + grav > 0) add('paving-base', 'Laterite base for paving (150 mm, compacted)', 'm³', Math.ceil((inter + conc + grav) * 0.15),
    'Under all paving', { q: 'laterite filling' });

  if (of('lawn').length) {
    const lawnM2 = lawnArea(l, d);
    add('lawn-grass', 'Carpet grass (turf)', 'm²', Math.ceil(lawnM2 * 1.05), `${lawnM2} m² of lawn + 5%`, ls('carpet grass'));
    add('lawn-topsoil', 'Topsoil for the lawn (100 mm)', 'm³', Math.ceil(lawnM2 * 0.1), 'Spread and levelled under the grass', ls('topsoil'));
  }
  const hedge = sumOf(of('hedge'), len);
  add('hedge-plants', 'Hedge plants (ixora, hibiscus or similar)', 'piece', Math.ceil(hedge * 3), `${Math.round(hedge)} m of hedge, 3 plants per metre`,
    ls('hedge plants'));
  const bedArea = sum(of('bed'));
  if (bedArea > 0) {
    add('bed-plants', 'Flowers and bedding plants', 'piece', Math.ceil(bedArea * 6), `${r1(bedArea)} m² of beds, 6 plants per m²`, ls('flowers'));
    add('bed-soil', 'Garden soil and compost for beds', 'm³', Math.ceil(bedArea * 0.25), '250 mm deep', ls('garden soil'));
  }
  add('trees', 'Shade and ornamental trees (nursery stock)', 'piece', of('tree').length, 'Planted at least 2.5 m from the house', ls('trees'));
  add('palms', 'Palm trees (nursery stock)', 'piece', of('palm').length, 'Along the street side', ls('palm'));
  add('shrubs', 'Shrubs', 'piece', of('shrub').length, 'Placed by you', ls('shrubs'));
  for (const p of of('pool')) {
    add('pool-excavation', 'Pool excavation', 'm³', Math.ceil(area(p) * 1.6), `${p.w} × ${p.d} m, about 1.6 m deep on average`, EXCAVATOR, true);
    add('pool', `Swimming pool (shell, tiling, pump and filter), ${p.w} × ${p.d} m`, 'lot', 1,
      'Designed and built by a pool contractor; reinforced shell sized by the engineer',
      { category: 'trades', q: 'swimming pool' }, true);
  }
  for (const gz of of('gazebo')) add('gazebo', `Gazebo, ${gz.w} × ${gz.d} m`, 'piece', 1, 'Timber or steel frame with a roof', ls('gazebo'));
  const lights = of('light').length;
  add('garden-lights', 'Outdoor bollard and gate lights', 'piece', lights, 'Along the paths and at the gates', ls('outdoor light'));
  add('garden-cable', 'Armoured cable for outdoor lights', 'm', Math.ceil(lights * 6), 'About 6 m per light, routed by the electrician',
    { q: 'armoured cable' }, true);
  return lines;
}
const SAND = { category: 'sand-granite', q: 'sharp sand', attrs: { material: 'sharp-sand' } };
const GRANITE = { category: 'sand-granite', q: 'granite', attrs: { material: 'granite-3-4' } };
const CEMENT = { category: 'cement', q: 'cement', pack: { value: 50, unit: 'kg' } };
const EXCAVATOR = { category: 'plant-hire', q: 'excavator' };

/** Open ground left for the lawn. */
export function lawnArea(l: Landscape, d: Design): number {
  const lawn = l.items.find((i) => i.kind === 'lawn');
  if (!lawn) return 0;
  const hard = sumOf(l.items.filter((i) => ['paving', 'bed', 'pool', 'gazebo', 'hedge'].includes(i.kind)), area);
  return Math.max(0, Math.round(area(lawn) - hard - (bends(d.shape) ? d.metrics.footprintM2 : sumOf(d.blocks, area)) - sumOf(d.parking, area)));
}
