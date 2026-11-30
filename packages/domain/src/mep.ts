/**
 * Building services at concept stage: cooling and ventilation, electrical, water, drainage and fire, worked out from
 * the actual rooms, walls and openings of a design, and checked against each other. Deterministic, like planning.ts:
 * every number says how it was worked out. Values come from the market pack's `planning.mep` section and are
 * [Proposed]; a licensed engineer must confirm every size before anything is bought or built.
 */
import { HABITABLE, WET, loggias, type Design, type Opening, type Room, type RoomKind } from './design';
import { BUILDING_TYPES, isHouse } from './building';
import { DEFAULT_MEP_CONFIG, DEFAULT_PLANNING_CONFIG, type Calc, type CompassPoint, type FixtureKind, type MepConfig, type PlanningConfig, type RoomServices, type WaterPlan } from './planning';
import type { StructurePlan } from './structure';

const r0 = Math.round;
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = <T>(xs: readonly T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
const pick = (sizes: readonly number[], need: number) => sizes.find((s) => s >= need - 1e-9) ?? sizes[sizes.length - 1]!;
/** The first row big enough, or the largest row. */
const row = <T>(rows: readonly T[], size: (x: T) => number, need: number): T => rows.find((x) => size(x) >= need - 1e-9) ?? rows[rows.length - 1]!;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (xs: string[], max = 5) => (xs.length > max ? `${xs.slice(0, max).join(', ')} and ${xs.length - max} more` : xs.join(', '));
const mepOf = (cfg: PlanningConfig): MepConfig => cfg.mep ?? DEFAULT_MEP_CONFIG;
const ENGINEER = (who: string) => `These are concept sizes: a licensed ${who} must confirm them before anything is bought or built.`;

// ---------------------------------------------------------------- formulas

/** Voltage drop as a percentage: mV/A/m × amps × metres, on one phase (230 V) or three (400 V, 0.866 of the single-phase drop). A ring has two legs, so a quarter of the drop. */
export function voltDropPct(mvAm: number, amps: number, metres: number, phases: 1 | 3 = 1, ring = false, v = { phase: 230, line: 400 }): number {
  const volts = (mvAm * (phases === 3 ? 0.866 : 1) * amps * metres * (ring ? 0.25 : 1)) / 1000;
  return (volts / (phases === 3 ? v.line : v.phase)) * 100;
}
/** Current of a load, A. */
export const loadAmps = (watts: number, phases: 1 | 3 = 1, pf = 1, v = { phase: 230, line: 400 }) => watts / pf / (phases === 3 ? v.line * Math.sqrt(3) : v.phase);
/** Bore that keeps a flow (L/s) at or below a speed (m/s), mm. */
export const pipeBoreMm = (lps: number, ms: number) => Math.sqrt((4 * lps) / 1000 / (Math.PI * ms)) * 1000;
/** Speed of a flow (L/s) in a bore (mm), m/s. */
export const pipeSpeedMs = (lps: number, boreMm: number) => lps / 1000 / ((Math.PI * (boreMm / 1000) ** 2) / 4);
/** Round duct for an airflow (L/s) at a friction rate (Pa/m), not faster than a limit, mm: Darcy with a friction factor of 0.018. */
export function ductDiameterMm(lps: number, paPerM: number, maxMs: number): number {
  const q = lps / 1000;
  return Math.max(((8 * 0.018 * 1.2 * q * q) / (Math.PI ** 2 * paPerM)) ** 0.2, Math.sqrt((4 * q) / (Math.PI * maxMs))) * 1000;
}
/** Round duct with the same friction as a rectangular one, mm. */
export const equivalentDiameterMm = (a: number, b: number) => (1.3 * (a * b) ** 0.625) / (a + b) ** 0.25;
/** Straight-line reading between the points of an ascending table; past the last point it keeps the last ratio. */
export function interpolate(table: readonly [number, number][], x: number): number {
  const first = table[0]!; const last = table[table.length - 1]!;
  if (x <= first[0]) return first[1];
  if (x >= last[0]) return last[0] > 0 ? (last[1] * x) / last[0] : last[1];
  const i = table.findIndex(([k]) => k >= x);
  const [x0, y0] = table[i - 1]!; const [x1, y1] = table[i]!;
  return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
}
/** Number of light fittings by the lumen method: lux × area ÷ (lumens × utilisation × maintenance). */
export const lumenFittings = (lux: number, areaM2: number, lumens: number, uf: number, mf: number) => (lux * areaM2) / (lumens * uf * mf);

// ---------------------------------------------------------------- geometry

export type PlanSide = 'front' | 'rear' | 'left' | 'right';
const COMPASS: CompassPoint[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
const SIDE_TURN: Record<PlanSide, number> = { front: 0, rear: 4, left: 2, right: 6 };
/** Which way a side of the plan faces when the front faces `front` (plan x runs left to right seen from the street). */
export const facingOf = (side: PlanSide, front: CompassPoint): CompassPoint => COMPASS[(COMPASS.indexOf(front) + SIDE_TURN[side]) % 8]!;

const area = (r: { w: number; d: number }) => r.w * r.d;
const near = (a: number, b: number) => Math.abs(a - b) < 0.03;
const cx = (r: Room) => r.x + r.w / 2;
const cy = (r: Room) => r.y + r.d / 2;
const lap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const overlap = (a: { x: number; y: number; w: number; d: number }, b: { x: number; y: number; w: number; d: number }) => lap(a.x, a.x + a.w, b.x, b.x + b.w) * lap(a.y, a.y + a.d, b.y, b.y + b.d);
const toRect = (r: Room, x: number, y: number) => Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w), Math.max(r.y - y, 0, y - r.y - r.d));
const sideOf = (r: Room, dir: 'h' | 'v', at: number): PlanSide | null =>
  dir === 'h' ? (near(at, r.y) ? 'front' : near(at, r.y + r.d) ? 'rear' : null) : near(at, r.x) ? 'left' : near(at, r.x + r.w) ? 'right' : null;

interface Envelope { walls: Partial<Record<PlanSide, number>>; windows: { o: Opening; side: PlanSide; areaM2: number; sun: number }[]; doorsM2: Partial<Record<PlanSide, number>>; roofM2: number; houseBlock: boolean }

/** Each room's outside: wall lengths by side, its windows with the share of sun that gets past the shade, and the roof over it. */
function envelopes(d: Design, m: MepConfig): Map<string, Envelope> {
  const houseIds = new Set(d.blocks.filter((b) => b.kind === 'house').map((b) => b.id));
  const blocks = new Map(d.blocks.map((b) => [b.id, b]));
  const openRooms = loggias(d.blocks, d.rooms);
  const eaves = d.roof.kind === 'flat' || d.roof.kind === 'hidden' ? 0 : d.roof.overhangM;
  const byRoom = new Map<string, Opening[]>();
  for (const o of d.openings) if (o.external) byRoom.set(o.roomId, [...(byRoom.get(o.roomId) ?? []), o]);
  const out = new Map<string, Envelope>();
  for (let s = 0; s < Math.max(1, d.storeys); s++) {
    const rooms = d.rooms.filter((r) => r.storey === s);
    const above = d.rooms.filter((r) => r.storey === s + 1);
    const walls = d.walls.filter((w) => w.storey === s && w.external);
    const covers = d.elements.filter((e) => (e.kind === 'balcony' ? e.storey === s + 1 : e.storey === s && ['porch', 'veranda', 'canopy', 'pergola', 'screen'].includes(e.kind)));
    for (const r of rooms) {
      const env: Envelope = { walls: {}, windows: [], doorsM2: {}, roofM2: Math.max(0, area(r) - sum(above, (a) => overlap(a, r))), houseBlock: houseIds.has(r.block) };
      for (const w of walls) {
        const side = sideOf(r, w.dir, w.at);
        const len = side ? (w.dir === 'h' ? lap(w.from, w.to, r.x, r.x + r.w) : lap(w.from, w.to, r.y, r.y + r.d)) : 0;
        if (side && len > 0.05) env.walls[side] = (env.walls[side] ?? 0) + len;
      }
      for (const o of byRoom.get(r.id) ?? []) {
        const side = sideOf(r, o.dir, o.at);
        if (!side) continue;
        const a = (o.to - o.from) * (o.headM - o.sillM);
        if (o.kind === 'door') { env.doorsM2[side] = (env.doorsM2[side] ?? 0) + a; continue; }
        // Shade: how far something projects over the window, against the window's height below it.
        const tall = o.headM - o.sillM + 0.4;
        let out1 = blocks.get(r.block) && s === blocks.get(r.block)!.storeys - 1 ? eaves : 0;
        let screen = 1;
        for (const e of [...covers, ...openRooms.filter((l) => l.storey === s).map((l) => ({ ...l, kind: 'veranda' as const }))]) {
          const along = o.dir === 'h' ? lap(o.from, o.to, e.x, e.x + e.w) : lap(o.from, o.to, e.y, e.y + e.d);
          if (along < (o.to - o.from) / 2) continue;
          const gap = side === 'front' ? o.at - (e.y + e.d) : side === 'rear' ? e.y - o.at : side === 'left' ? o.at - (e.x + e.w) : e.x - o.at;
          if (gap < -0.35 || gap > 0.5) continue;
          if (e.kind === 'screen') screen = m.shade.screenPass;
          else out1 = Math.max(out1, (o.dir === 'h' ? e.d : e.w) * (e.kind === 'pergola' ? 0.5 : 1));
        }
        env.windows.push({ o, side, areaM2: a, sun: (1 - Math.min(m.shade.max, (m.shade.perRatio * out1) / tall)) * screen });
      }
      out.set(r.id, env);
    }
  }
  return out;
}

const servicesOf = (m: MepConfig, kind: RoomKind): RoomServices => m.rooms[kind] ?? m.defaultRoom;
const isHome = (d: Design) => (BUILDING_TYPES[d.brief.type]?.family ?? 'home') === 'home';
const HOME_ROOMS: ReadonlySet<RoomKind> = new Set(['living', 'living-kitchen', 'dining', 'lounge', 'kitchen', 'master', 'bedroom', 'study', 'flat', 'gaming', 'cinema', 'prayer']);

/** People in a room at its busiest: seats for a main hall, else by area. */
function peopleIn(d: Design, r: Room, m: MepConfig, m2 = servicesOf(m, r.kind).m2PerPerson): number {
  const v = servicesOf(m, r.kind);
  if (v.people === 0) return 0;
  if (r.kind === 'hall' && r.storey === 0 && d.brief.units > 0) return d.brief.units;
  if (r.kind === 'flat') return Math.max(v.people, d.brief.bedrooms + 1);
  return Math.max(v.people, r0(area(r) / m2));
}

// ---------------------------------------------------------------- cooling and ventilation

export interface HvacOptions { airConditioning: boolean; kitchenAc: boolean; roofInsulation: boolean; frontFaces: CompassPoint | null; /** Cool classrooms and other rooms that normally rely on fans. */ coolAll: boolean }
export interface AcUnits { btu: number; units: number }
export interface HvacGains { wallW: number; roofW: number; glassW: number; sunW: number; peopleW: number; lightW: number; equipmentW: number; freshAirW: number }
export interface HvacRoom {
  roomId: string; name: string; kind: RoomKind; storey: number; areaM2: number; people: number; conditioned: boolean;
  sensibleW: number; latentW: number; totalW: number; btu: number; shr: number; wPerM2: number; supplyLps: number; freshLps: number;
  gains: HvacGains; /** Unit sizes; empty when the room has none. */ ac: AcUnits[];
  natural: { openablePct: number; cross: boolean; ok: boolean } | null;
}
export interface DuctSize { serves: string; qty: number; lps: number; roundMm: number; rectMm: [number, number] }
export interface ExtractLine { what: string; qty: number; lps: number; ductMm: number; rooms: string[]; how: string }
export type HvacSystem = 'natural' | 'split' | 'multi-split' | 'vrf' | 'ducted' | 'chilled-water';
export interface HvacResult {
  frontFaces: CompassPoint | null; rooms: HvacRoom[]; conditionedM2: number; sumW: number; blockW: number; tons: number; wPerM2: number; freshLps: number;
  system: { kind: HvacSystem; label: string; why: string }; units: { count: number; bySize: { btu: number; qty: number }[] }; inputKw: number;
  ducts: DuctSize[]; extract: ExtractLine[];
  outdoor: { count: number; positions: { side: PlanSide | 'ledge or roof' | 'plant area'; qty: number }[]; unplaced: string[]; note: string }; condensate: string;
  natural: { rooms: number; ok: number; cross: number; poor: string[] };
}
export type HvacPlan = Calc<HvacResult>;

/** A duct for an airflow: round, and a rectangular one of the same friction that fits the height allowed. */
export function ductFor(serves: string, lps: number, m: MepConfig = DEFAULT_MEP_CONFIG, qty = 1): DuctSize {
  const d = ductDiameterMm(lps, m.duct.frictionPaPerM, m.duct.mainMs);
  const roundMm = pick(m.duct.roundMm, d);
  const h = Math.min(m.duct.maxHeightMm, Math.max(150, Math.ceil((d * 0.75) / 50) * 50));
  let w = h;
  while (equivalentDiameterMm(w, h) < d && w < 3000) w += 50;
  return { serves, qty, lps: r0(lps), roundMm, rectMm: [w, h] };
}

/** Room-by-room heat gains from the real walls, glass, roof, people and air, and the system that suits them. */
export function hvacPlan(d: Design, opts: Partial<HvacOptions> = {}, cfg: PlanningConfig = DEFAULT_PLANNING_CONFIG): HvacPlan {
  const m = mepOf(cfg);
  const o: HvacOptions = { airConditioning: true, kitchenAc: false, roofInsulation: false, frontFaces: null, coolAll: false, ...opts };
  const home = isHome(d);
  const env = envelopes(d, m);
  const ceiling = Math.max(2.2, d.storeyHeightM - d.slabM);
  const { outdoorC, indoorC, outdoorGPerKg, indoorGPerKg } = m.climate;
  const dT = outdoorC - indoorC; const dG = Math.max(0, outdoorGPerKg - indoorGPerKg);
  const worst = (t: Record<CompassPoint, number>) => Math.max(...Object.values(t));
  const at = (t: Record<CompassPoint, number>, side: PlanSide) => (o.frontFaces ? t[facingOf(side, o.frontFaces)] : worst(t));
  const uRoof = o.roofInsulation ? m.uValue.roofInsulated : m.uValue.roof;
  const lumensPerW = (k: RoomKind) => { const f = fittingFor(k, m); return (f.lumens / f.watts) * m.lighting.utilisation * m.lighting.maintenance; };
  const rooms: HvacRoom[] = [];
  const sunBySide: Record<PlanSide, number> = { front: 0, rear: 0, left: 0, right: 0 };

  for (const r of d.rooms) {
    const v = servicesOf(m, r.kind);
    if (!(HABITABLE.has(r.kind) || v.cooled || r.kind === 'warehouse' || r.kind === 'laundry')) continue;
    const e = env.get(r.id);
    if (!e) continue;
    const a = area(r); const people = peopleIn(d, r, m); const pw = m.personW[v.activity];
    let wallW = 0; let glassW = 0; let sunW = 0;
    for (const side of Object.keys(e.walls) as PlanSide[]) {
      const win = e.windows.filter((w) => w.side === side); const glass = sum(win, (w) => w.areaM2); const doors = e.doorsM2[side] ?? 0;
      wallW += Math.max(0, e.walls[side]! * ceiling - glass - doors) * m.uValue.wall * (dT + at(m.solAirK.wall, side)) + doors * m.uValue.door * dT;
      glassW += glass * m.uValue.glass * dT;
      sunW += sum(win, (w) => w.areaM2 * w.sun) * at(m.solarGlassWPerM2, side) * m.glassFactor;
    }
    const roofW = e.roofM2 * uRoof * (dT + m.solAirK.roof);
    const lightW = v.lux ? (v.lux / lumensPerW(r.kind)) * a : 0;
    const equipmentW = v.equipWPerM2 * a;
    const leak = (m.infiltrationAch * a * ceiling) / 3.6;
    const freshLps = HOME_ROOMS.has(r.kind) ? leak : Math.max(leak, people * v.freshLps);
    const freshS = 1.21 * freshLps * dT; const freshL = 3 * freshLps * dG;
    const sensible = wallW + glassW + sunW + roofW + lightW + equipmentW + people * pw.sensible + freshS;
    const latent = people * pw.latent + freshL;
    const total = sensible + latent;
    const conditioned = o.airConditioning && e.houseBlock && (r.kind === 'kitchen' ? o.kitchenAc : v.cooled || (o.coolAll && HABITABLE.has(r.kind)));
    if (conditioned) for (const w of e.windows) sunBySide[w.side] += w.areaM2 * w.sun * at(m.solarGlassWPerM2, w.side) * m.glassFactor;
    const openable = sum(e.windows, (w) => w.areaM2) * m.naturalVent.openableShare;
    const sides = new Set([...e.windows.map((w) => w.side)]);
    const openablePct = (openable / a) * 100;
    const natural = HABITABLE.has(r.kind) ? { openablePct: r1(openablePct), cross: sides.size > 1, ok: openablePct >= m.naturalVent.minPctOfFloor } : null;
    rooms.push({
      roomId: r.id, name: r.name, kind: r.kind, storey: r.storey, areaM2: r1(a), people, conditioned,
      sensibleW: r0(sensible), latentW: r0(latent), totalW: r0(total), btu: r0(total * 3.412), shr: r2(total ? sensible / total : 1), wPerM2: r0(total / a),
      // Air moved over the coil: the room's own sensible heat (fresh air is cooled at the unit).
      supplyLps: r0((sensible - freshS) / (1.21 * m.supplyDeltaK)), freshLps: r1(freshLps),
      gains: { wallW: r0(wallW), roofW: r0(roofW), glassW: r0(glassW), sunW: r0(sunW), peopleW: r0(people * (pw.sensible + pw.latent)), lightW: r0(lightW), equipmentW: r0(equipmentW), freshAirW: r0(freshS + freshL) },
      ac: conditioned ? unitsFor(d, r, total * 3.412, cfg, m) : [], natural,
    });
  }

  const cooled = rooms.filter((r) => r.conditioned);
  const sumW = sum(cooled, (r) => r.totalW); const sunTotal = sum(cooled, (r) => r.gains.sunW); const conditionedM2 = r1(sum(cooled, (r) => r.areaM2));
  // Morning, noon and afternoon sun by facade: the sides never all peak together.
  const hour: [number, number, number] = [0, 0, 0];
  if (o.frontFaces) for (const side of Object.keys(sunBySide) as PlanSide[]) {
    const f = facingOf(side, o.frontFaces);
    const share = f === 'e' || f === 'ne' || f === 'se' ? [1, 0.45, 0.25] : f === 'w' || f === 'nw' || f === 'sw' ? [0.25, 0.5, 1] : [0.7, 1, 0.75];
    for (let i = 0; i < 3; i++) hour[i]! += sunBySide[side] * share[i]!;
  }
  const sunDiv = o.frontFaces && sunTotal > 0 ? Math.max(...hour) / sunTotal : m.blockDiversity.solar;
  const together = home ? m.blockDiversity.home : m.blockDiversity.other;
  const blockW = r0((sumW - sunTotal) * together + sunTotal * Math.min(1, sunDiv) * (home ? m.blockDiversity.home : 1));
  const system = chooseSystem(d, cooled, blockW / 1000, m);
  const sizes = new Map<number, number>();
  for (const r of cooled) for (const u of r.ac) sizes.set(u.btu, (sizes.get(u.btu) ?? 0) + u.units);
  const bySize = [...sizes].sort((a, b) => a[0] - b[0]).map(([btu, qty]) => ({ btu, qty }));
  const count = sum(bySize, (x) => x.qty);
  const central = system.kind === 'vrf' || system.kind === 'ducted' || system.kind === 'chilled-water';
  const inputKw = r1(central ? blockW / 1000 / cfg.cooling.cop : sum(bySize, (x) => (x.btu * x.qty) / 3412) / cfg.cooling.cop);

  // Ducts: each hall or large room on its own (big ones in several mains, one per unit), else one main per floor when the system moves air in ducts.
  const ducts: DuctSize[] = [];
  const perFloor = (what: string, flow: (s: number) => number, least: number) => {
    const same = new Map<number, number[]>();
    for (let s = 0; s < d.storeys; s++) { const q = r0(flow(s)); if (q > least) same.set(q, [...(same.get(q) ?? []), s]); }
    for (const [q, fs] of same) ducts.push(ductFor(`${fs.length > 1 ? 'Each of floors ' : 'Floor '}${fs.map((x) => (x === 0 ? 'G' : x)).join(', ')}: ${what}`, q, m, fs.length));
  };
  const onFloor = (s: number) => cooled.filter((r) => r.storey === s);
  if (system.kind === 'ducted' || system.kind === 'chilled-water') {
    for (const r of cooled.filter((x) => ['hall', 'restaurant', 'cinema'].includes(x.kind) && x.supplyLps > 300)) { const n = Math.ceil(r.supplyLps / m.duct.maxMainLps); ducts.push(ductFor(`${r.name}: supply main`, r.supplyLps / n, m, n)); }
    if (!ducts.length) perFloor('supply main', (s) => sum(onFloor(s), (r) => r.supplyLps) * 0.9, 0);
  } else if (system.kind === 'vrf') perFloor('fresh air main', (s) => sum(onFloor(s), (r) => r.freshLps), 60);
  const extract = extractSchedule(d, m, ceiling);
  const outdoor = outdoorUnits(d, cooled, env, system.kind);
  const nat = rooms.filter((r) => r.natural);
  const poor = nat.filter((r) => !r.natural!.ok).map((r) => r.name);
  const warnings: string[] = [];
  const hot = cooled.filter((r) => r.wPerM2 > 300 && !['hall', 'restaurant', 'gym', 'meeting', 'cinema', 'stage', 'lobby'].includes(r.kind));
  if (hot.length) warnings.push(`${list(hot.map((r) => r.name))}: over 300 W/m². Shade the glass, reduce it, or insulate the roof above before buying bigger units.`);
  if (poor.length) warnings.push(`Windows that open cover less than ${m.naturalVent.minPctOfFloor}% of the floor in ${list(poor)}: these rooms need bigger opening windows or mechanical fresh air.`);
  if (outdoor.unplaced.length) warnings.push(`${list(outdoor.unplaced)}: no clear outside wall for an outdoor unit; plan a ledge, the roof or a longer pipe run.`);
  return {
    result: {
      frontFaces: o.frontFaces, rooms, conditionedM2, sumW, blockW, tons: r1(blockW / 3517), wPerM2: conditionedM2 ? r0(sumW / conditionedM2) : 0, freshLps: r0(sum(cooled, (r) => r.freshLps)), system,
      units: { count, bySize }, inputKw, ducts, extract, outdoor,
      condensate: cooled.length ? 'Drain each indoor unit through a 20–25 mm pipe at 1:100 or steeper to a gully or outside drain, with a trap, never onto a path or a neighbour; units on inside walls need a condensate pump.' : 'No condensate drains needed.',
      natural: { rooms: nat.length, ok: nat.length - poor.length, cross: nat.filter((r) => r.natural!.cross).length, poor },
    },
    steps: [
      { label: 'Heat gain, all cooled rooms', value: sumW, unit: 'W', how: `walls and glass × U × (${outdoorC} − ${indoorC} °C, plus sun on the wall), roof × ${uRoof} W/m²K × (${dT} + ${m.solAirK.roof} K), sun through shaded glass, people, lights, equipment and outside air, room by room` },
      { label: 'Cooling load per m² cooled', value: conditionedM2 ? r0(sumW / conditionedM2) : 0, unit: 'W/m²', how: 'all cooled rooms ÷ their floor area' },
      { label: 'Building load at one time', value: blockW, unit: 'W', how: `rooms do not peak together: ${o.frontFaces ? 'sun by facade through the day' : `${m.blockDiversity.solar} on sun`} and ${together} on the rest` },
      { label: 'Outside air', value: r0(sum(cooled, (r) => r.freshLps)), unit: 'L/s', how: `homes: ${m.infiltrationAch} air change per hour through gaps and doors; other rooms: litres per second per person` },
      { label: 'Indoor units', value: count, unit: 'units', how: 'smallest standard size at or above each room\'s load (5% tolerance)' },
      { label: 'Electrical input', value: inputKw, unit: 'kW', how: `${central ? 'building load' : 'installed capacity'} ÷ COP ${cfg.cooling.cop}` },
    ],
    assumptions: [
      `Design day ${outdoorC} °C and ${outdoorGPerKg} g/kg outside, ${indoorC} °C inside; ${o.roofInsulation ? 'insulated' : 'uninsulated'} ceiling under the roof, hollow block walls rendered both sides, single clear glass with curtains.`,
      o.frontFaces ? `The front is taken to face ${o.frontFaces.toUpperCase()}.` : 'Which way the plot faces is not known, so every facade is taken at its worst sun. Give the direction to cut the load.',
      'Dining rooms, kitchens and halls rely on fans; a dining room open to a cooled living room shares its unit, so size that unit for both.',
      'Split units recirculate room air: homes rely on opening windows; offices, halls and clinics need a fresh air supply as well.',
      ENGINEER('HVAC engineer'),
    ],
    warnings,
  };
}

const acCount = (r: HvacRoom) => sum(r.ac, (u) => u.units);

/** Standard units for a room: a flat gets one in the living room (about 40% of the load) and one per bedroom; a terrace floor one per bedroom. */
function unitsFor(d: Design, r: Room, btu: number, cfg: PlanningConfig, m: MepConfig): AcUnits[] {
  const sizes = [...cfg.cooling.acSizesBtu, ...m.largeAcBtu].sort((a, b) => a - b);
  const max = btu > 2 * m.maxSplitBtu && !HOME_ROOMS.has(r.kind) ? sizes[sizes.length - 1]! : m.maxSplitBtu;
  const pack = (need: number, least = 1): AcUnits => { const units = Math.max(least, Math.ceil((need * 0.95) / max)); return { btu: pick(sizes, (need * 0.95) / units), units }; };
  if (r.kind === 'flat') { const beds = Math.max(1, d.brief.bedrooms); return [pack(btu * 0.4), pack(btu * 0.6, beds)]; }
  return [pack(btu, r.kind === 'bedroom' ? Math.max(1, r0(area(r) / 30)) : 1)];
}

function chooseSystem(d: Design, cooled: HvacRoom[], blockKw: number, m: MepConfig): HvacResult['system'] {
  const t = d.brief.type; const kw = `about ${r0(blockKw)} kW at one time`;
  const units = sum(cooled, acCount);
  if (!cooled.length) return { kind: 'natural', label: 'Natural ventilation with ceiling fans', why: 'No rooms are air-conditioned: opening windows on two sides, ceiling fans and a shaded, insulated roof do the work.' };
  if (blockKw > m.ventSystemKw.chillerKw) return { kind: 'chilled-water', label: 'Central chilled water with air handling units', why: `${kw}: large enough that a chiller plant with standby is worth comparing with VRF on life cost.` };
  if (t === 'school' || t === 'warehouse') return { kind: 'split', label: 'Natural ventilation and fans, with split units in offices and special rooms', why: `Cooling every ${t === 'school' ? 'classroom' : 'bay'} costs far more than cross-ventilation and fans; ${plural(cooled.length, 'room')} with computers, visitors or samples get their own units (${kw}).` };
  if (t === 'event-hall' || t === 'worship') return { kind: 'ducted', label: 'Ducted packaged units for the hall, splits for small rooms', why: `A crowd brings heat, moisture and the need for fresh air that wall splits cannot give (${kw}). Packaged units with fresh air sit outside or on the roof, two or more so one can fail.` };
  if (['apartments', 'shops', 'terrace', 'mixed-use'].includes(t) && blockKw <= m.ventSystemKw.chillerKw) return { kind: 'split', label: 'Split units for each home or letting', why: `Each tenant owns, meters and pays for their own units (${kw} across the building); plan ledges for the outdoor units on every floor.` };
  if (isHouse(t)) {
    return units <= m.ventSystemKw.splitHomeUnits
      ? { kind: 'split', label: 'Inverter split units, one per room', why: `${plural(units, 'unit')}, ${kw}: simplest, cheapest to fix, and only the rooms in use run.` }
      : { kind: 'multi-split', label: 'Multi-split or small VRF (a few outdoor units)', why: `${plural(units, 'indoor unit')} would put as many outdoor units on the walls; sharing outdoor units keeps the facades and garden quiet (${kw}).` };
  }
  if (blockKw > m.ventSystemKw.vrfKw) return { kind: 'vrf', label: 'VRF with a separate fresh air supply', why: `${kw} over ${plural(cooled.length, 'room')} used at different times: VRF follows each room, takes little ceiling space and puts the outdoor units on the roof.` };
  return { kind: 'split', label: 'Inverter split units', why: `${kw} over ${plural(cooled.length, 'room')}: splits are the simplest to buy and maintain; add a small fresh air fan to busy rooms.` };
}

/** Extract fans: hoods, bathrooms, toilets, stores and plant, with a duct at the target speed. Flats and guest rooms count their own. */
function extractSchedule(d: Design, m: MepConfig, ceiling: number): ExtractLine[] {
  const lines = new Map<string, ExtractLine>();
  const commercial = !isHome(d);
  const add = (what: string, room: string, lps: number, ms: number, how: string, qty = 1) => {
    const flow = Math.max(5, Math.ceil(lps / 5) * 5);
    const k = `${what}|${flow}`;
    const l = lines.get(k) ?? { what, qty: 0, lps: flow, ductMm: pick(m.duct.roundMm, pipeBoreMm(flow, ms)), rooms: [], how };
    l.qty += qty; l.rooms.push(room); lines.set(k, l);
  };
  for (const r of d.rooms) {
    const vol = area(r) * ceiling;
    const e = m.extract[r.kind];
    if (e) add(r.kind === 'store' ? 'Store ventilation (grille or fan)' : `${r.kind === 'wc' ? 'WC' : capital(r.kind)} extract`, r.name, Math.max(e.lps, (e.ach * vol) / 3.6), m.duct.extractMs, `the larger of ${e.lps} L/s and ${e.ach} air changes per hour`);
    if (r.kind === 'kitchen' && commercial) add('Commercial kitchen hood, with make-up air', r.name, (m.commercialKitchenAch * vol) / 3.6, m.duct.kitchenMs, `${m.commercialKitchenAch} air changes per hour; size from the cooking line later`);
    else if (r.kind === 'kitchen' || r.kind === 'living-kitchen' || r.kind === 'flat') { if (r.kind !== 'living-kitchen' || r.storey === 0) add('Cooker hood to outside', r.name, m.hoodLps, m.duct.extractMs, `${m.hoodLps} L/s over the cooker`); }
    const baths = sum(roomFixtures(d, r).filter((f) => f.kind === 'shower'), (f) => f.qty);
    if (!WET.has(r.kind) && baths) add(r.kind === 'guest-room' ? 'Guest bathroom extract' : 'Bathroom extract (inside the home)', r.name, r.kind === 'guest-room' ? m.hotelBathLps : 15, m.duct.extractMs, 'per bathroom, to a riser or outside wall', baths);
  }
  return [...lines.values()];
}

/** Where the outdoor units go: the room's own outside wall, away from bedroom windows, rear or side before the front. */
function outdoorUnits(d: Design, cooled: HvacRoom[], env: Map<string, Envelope>, system: HvacSystem): HvacResult['outdoor'] {
  if (!cooled.length) return { count: 0, positions: [], unplaced: [], note: 'No outdoor units.' };
  const units = sum(cooled, acCount);
  if (system === 'vrf' || system === 'ducted' || system === 'chilled-water') {
    const n = Math.max(system === 'ducted' ? 2 : 1, Math.ceil(sum(cooled, (r) => r.totalW) / (system === 'chilled-water' ? 400_000 : 80_000)));
    return { count: n, positions: [{ side: 'plant area', qty: n }], unplaced: [], note: 'Put the outdoor plant on the roof or in a screened yard at the rear, with clear air on all sides, a strong base, vibration pads and safe access.' };
  }
  if (system === 'multi-split') { const n = Math.max(2, Math.ceil(units / 5)); return { count: n, positions: [{ side: 'rear', qty: n }], unplaced: [], note: `About ${n} shared outdoor units at the rear or side on a ground slab, at least 1 m clear in front and away from bedroom windows.` }; }
  const tally = new Map<PlanSide | 'ledge or roof', number>(); const unplaced: string[] = [];
  for (const r of cooled) {
    const e = env.get(r.roomId)!;
    const order: PlanSide[] = ['rear', 'left', 'right', 'front'];
    const free = (s: PlanSide) => (e.walls[s] ?? 0) - sum(e.windows.filter((w) => w.side === s), (w) => w.o.to - w.o.from + (r.kind === 'bedroom' || r.kind === 'master' ? 0.6 : 0));
    const s = order.find((k) => (e.walls[k] ?? 0) > 0 && free(k) >= 0.8) ?? null;
    // A balcony can hold the unit.
    const ledge = d.elements.some((b) => b.kind === 'balcony' && b.storey === r.storey && gapBetween(b, d.rooms.find((x) => x.id === r.roomId)!) < 0.3);
    if (!s && !ledge) unplaced.push(r.name);
    const where = !s || d.storeys > 3 ? 'ledge or roof' : s;
    tally.set(where, (tally.get(where) ?? 0) + acCount(r));
  }
  return { count: units, positions: [...tally].map(([side, qty]) => ({ side, qty })), unplaced, note: 'Keep outdoor units at least 1 m from bedroom windows, with clear air in front, on brackets or a ledge that can be reached for service; screen any on the street side.' };
}

// ---------------------------------------------------------------- fixtures

export interface FixtureCount { kind: FixtureKind; qty: number }

/** Water fixtures in a room. Flats, guest rooms and terrace floors hold their own bathrooms and kitchens (the engine draws them as one room). */
export function roomFixtures(d: Design, r: Room): FixtureCount[] {
  const f = (o: Partial<Record<FixtureKind, number>>) => (Object.entries(o) as [FixtureKind, number][]).filter(([, n]) => n > 0).map(([kind, qty]) => ({ kind, qty }));
  const beds = Math.max(1, d.brief.bedrooms ?? 1);
  switch (r.kind) {
    case 'bathroom': case 'ensuite': return f({ wc: 1, basin: 1, shower: 1 });
    case 'wc': return f({ wc: 1, basin: 1 });
    case 'toilets': { const n = Math.max(2, r0(area(r) / 4)); return f({ wc: n, basin: Math.max(1, Math.ceil(n * 0.75)) }); }
    case 'kitchen': return f({ sink: isHome(d) ? 1 : 3, washer: isHome(d) && !d.rooms.some((x) => x.kind === 'laundry') ? 1 : 0 });
    case 'living-kitchen': return d.brief.type === 'terrace' ? f({ wc: 1, basin: 1, sink: 1, washer: 1 }) : f({ sink: 1, washer: d.rooms.some((x) => x.kind === 'laundry') ? 0 : 1 });
    case 'laundry': return f({ washer: Math.max(1, Math.floor(area(r) / 6)), sink: 1 });
    case 'flat': { const n = 1 + Math.floor(beds / 2); return f({ wc: n, basin: n, shower: n, sink: 1, washer: 1 }); }
    case 'guest-room': return f({ wc: 1, basin: 1, shower: 1 });
    case 'bedroom': { if (d.brief.type !== 'terrace') return []; const n = r.storey === 1 ? 1 + Math.floor((beds - 1) / 2) : 1; return f({ wc: n, basin: n, shower: n }); }
    case 'ward': return f({ wc: 1, basin: 2, shower: 1 });
    case 'consult': return f({ basin: 1 });
    case 'lab': return f({ sink: 2 });
    case 'restaurant': return d.rooms.some((x) => x.kind === 'kitchen') ? [] : f({ sink: 2 });
    default: return [];
  }
}
const PRIVATE: ReadonlySet<RoomKind> = new Set(['bathroom', 'ensuite', 'wc', 'flat', 'guest-room', 'kitchen', 'living-kitchen', 'bedroom', 'laundry']);
const loadingOf = (d: Design, r: Room, m: MepConfig) => sum(roomFixtures(d, r), (f) => f.qty * m.plumbing.loading[f.kind][PRIVATE.has(r.kind) && (isHome(d) || r.kind === 'flat' || r.kind === 'guest-room') ? 'private' : 'public']);
const capital = (t: string) => t.slice(0, 1).toUpperCase() + t.slice(1);
const floorName = (s: number) => (s === 0 ? 'ground floor' : `floor ${s}`);

// ---------------------------------------------------------------- water supply

export interface PlumbingOptions { occupants: number; hotWater: boolean; storageL: number }
export interface PipeLine { what: string; units: number; lps: number; mm: number; speedMs: number; qty: number }
export interface PlumbingResult {
  fixtures: Record<FixtureKind, number>; loadingUnits: number; peakLps: number; pipes: PipeLine[]; risers: number;
  tank: { where: 'stand' | 'roof'; heightM: number; groundTankL: number; highTankL: number }; heads: { storey: number; staticM: number; residualM: number; ok: boolean }[];
  booster: { lps: number; headM: number; kw: number; hp: number; floors: number[] } | null; transfer: { lps: number; headM: number; kw: number; hp: number } | null; pressureZones: number;
  hotWater: { kind: 'none' | 'point' | 'central'; storageL: number; kw: number; units: number; recoveryLPerHour: number };
}
export type PlumbingPlan = Calc<PlumbingResult>;

const pumpOf = (lps: number, headM: number, cfg: PlanningConfig) => {
  const need = (9.81 * lps * headM) / 1000 / cfg.water.pumpEfficiency / 0.746;
  const hp = need > 30 ? Math.ceil(need / 5) * 5 : pick([0.5, 0.75, 1, 1.5, 2, 3, 4, 5.5, 7.5, 10, 15, 20, 30], need);
  return { lps: r2(lps), headM: r1(headM), kw: r2(hp * 0.746), hp };
};

/** Water: fixtures to loading units to probable flow, pipe sizes, pressure on each floor, boosting and hot water. */
export function plumbingPlan(d: Design, opts: Partial<PlumbingOptions> = {}, cfg: PlanningConfig = DEFAULT_PLANNING_CONFIG): PlumbingPlan {
  const m = mepOf(cfg); const p = m.plumbing;
  const house = isHouse(d.brief.type);
  const people = Math.max(1, opts.occupants ?? r0(d.metrics.grossFloorM2 / (BUILDING_TYPES[d.brief.type]?.m2PerPerson ?? 30)));
  const storageL = opts.storageL ?? people * cfg.water.litresPerPersonDay * cfg.water.storageDays;
  const wet = d.rooms.map((r) => ({ r, fx: roomFixtures(d, r), lu: loadingOf(d, r, m) })).filter((x) => x.fx.length);
  const fixtures = { wc: 0, basin: 0, shower: 0, sink: 0, washer: 0, tap: house ? 2 : 4 } as Record<FixtureKind, number>;
  for (const x of wet) for (const f of x.fx) fixtures[f.kind] += f.qty;
  const units = sum(wet, (x) => x.lu) + fixtures.tap * p.loading.tap.public;
  const flow = (lu: number) => interpolate(p.demand, lu);
  const pipe = (what: string, lu: number, qty = 1): PipeLine => {
    const lps = flow(lu); const s = row(p.pipes, (x) => x.boreMm, pipeBoreMm(lps, p.maxVelocityMs));
    return { what, units: r1(lu), lps: r2(lps), mm: s.mm, speedMs: r2(pipeSpeedMs(lps, s.boreMm)), qty };
  };
  const peakLps = flow(units);
  const stacks = wetStacks(d, wet.map((x) => x.r), m);
  const tall = d.storeys >= 3;
  const risers = d.storeys > 1 ? Math.max(1, house ? Math.min(2, stacks.filter((s) => s.top > 0).length) : stacks.filter((s) => s.top > 0).length) : 0;
  const pipes: PipeLine[] = [pipe('Main from the tank', units)];
  if (d.storeys > 1) pipes.push(pipe('Each cold riser', Math.max(...stacks.filter((s) => s.top > 0).map((s) => sum(s.rooms, (r) => loadingOf(d, r, m))), 1), risers));
  for (const [what, kinds] of [['Branch to a bathroom', ['bathroom', 'ensuite', 'guest-room']], ['Branch to a WC', ['wc']], ['Branch to toilets', ['toilets']], ['Branch to a kitchen', ['kitchen', 'living-kitchen']], ['Branch to a flat', ['flat']], ['Branch to laundry or lab', ['laundry', 'lab']], ['Branch to a ward or consulting room', ['ward', 'consult']]] as [string, RoomKind[]][]) {
    const here = wet.filter((x) => kinds.includes(x.r.kind));
    if (here.length) pipes.push(pipe(what, Math.max(...here.map((x) => x.lu)), here.length));
  }
  pipes.push({ what: 'Drop to each tap, cistern or shower', units: 1, lps: 0.15, mm: 20, speedMs: r2(pipeSpeedMs(0.15, p.pipes[0]!.boreMm)), qty: sum(Object.values(fixtures), (x) => x) });

  // Pressure: water in the tank down to a shower head on each floor, less friction along the run.
  const roofTank = tall || (!house && d.brief.type !== 'terrace' && d.storeys > 1);
  const heightM = roofTank ? d.storeys * d.storeyHeightM + 2 : Math.max(cfg.water.tankHeightM, 0);
  const across = (d.footprint.w + d.footprint.d) / 2;
  const heads = Array.from({ length: Math.max(1, d.storeys) }, (_, s) => {
    const staticM = heightM - (s * d.storeyHeightM + p.showerHeadM);
    const residualM = staticM - (across + Math.abs(staticM)) * p.fittingsFactor * p.frictionMPerM;
    return { storey: s, staticM: r1(staticM), residualM: r1(residualM), ok: residualM >= p.minHeadM };
  });
  const low = heads.filter((h) => !h.ok).map((h) => h.storey);
  const hasWet = (s: number) => wet.some((x) => x.r.storey === s);
  const lowWet = low.filter(hasWet);
  const boostUnits = sum(wet.filter((x) => lowWet.includes(x.r.storey)), (x) => x.lu);
  const booster = lowWet.length ? { ...pumpOf(flow(boostUnits), p.boosterHeadM, cfg), floors: lowWet } : null;
  const groundTankL = roofTank ? r0((storageL * 2) / 3 / 100) * 100 : 0;
  const transfer = roofTank ? pumpOf(Math.max(0.3, storageL / 3 / 3600), heightM * 1.2, cfg) : null;
  const pressureZones = Math.max(1, Math.ceil(Math.max(...heads.map((h) => h.staticM)) / p.maxHeadM));

  // Hot water: a heater per bathroom, or a central plant for many guest rooms and wards.
  const showers = fixtures.shower; const guests = d.rooms.filter((r) => r.kind === 'guest-room').length;
  const hot = opts.hotWater ?? true;
  const central = hot && guests >= p.centralHotRooms;
  const hotDay = guests * 2 * p.hotLitresPerPersonDay;
  const hotKw = central ? r1(((hotDay * 0.25) * 4.186 * p.hotRiseK) / 3600 / 0.95) : cfg.water.heaterKw;
  const recovery = (kw: number) => r0((kw * 3600 * 0.95) / (4.186 * p.hotRiseK));
  const hotWater: PlumbingResult['hotWater'] = !hot || !showers ? { kind: 'none', storageL: 0, kw: 0, units: 0, recoveryLPerHour: 0 }
    : central ? { kind: 'central', storageL: Math.ceil((hotDay * 0.35) / 100) * 100, kw: hotKw, units: 1, recoveryLPerHour: recovery(hotKw) }
      : { kind: 'point', storageL: cfg.water.heaterLitres, kw: cfg.water.heaterKw, units: showers, recoveryLPerHour: recovery(cfg.water.heaterKw) };
  const main = pipes[0]!;
  return {
    result: {
      fixtures, loadingUnits: r1(units), peakLps: r2(peakLps), pipes, risers,
      tank: { where: roofTank ? 'roof' : 'stand', heightM: r1(heightM), groundTankL, highTankL: Math.max(0, r0(storageL - groundTankL)) }, heads, booster, transfer, pressureZones, hotWater,
    },
    steps: [
      { label: 'Loading units', value: r1(units), unit: 'units', how: `${Object.entries(fixtures).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ')}, each by its loading value` },
      { label: 'Probable flow', value: r2(peakLps), unit: 'L/s', how: 'read from a probability (Hunter) curve: not every tap runs at once' },
      { label: 'Main pipe', value: main.mm, unit: 'mm', how: `bore that keeps ${main.lps} L/s at or under ${p.maxVelocityMs} m/s (${main.speedMs} m/s in this size)` },
      { label: 'Pressure on the top floor', value: heads[heads.length - 1]!.residualM, unit: 'm', how: `tank ${r1(heightM)} m up, less the shower height and ${r0(p.frictionMPerM * 100)}% friction along the run with fittings; ${p.minHeadM} m is the least for a shower` },
      ...(booster ? [{ label: 'Booster pump', value: booster.kw, unit: 'kW', how: `${booster.lps} L/s at ${booster.headM} m for ${booster.floors.map(floorName).join(', ')}` }] : []),
      ...(transfer ? [{ label: 'Transfer pump to the roof tank', value: transfer.kw, unit: 'kW', how: `${transfer.lps} L/s lifted ${transfer.headM} m including friction` }] : []),
      ...(hotWater.units ? [{ label: 'Hot water', value: hotWater.kw, unit: 'kW', how: central ? `${hotDay} L a day for ${guests} rooms, a quarter made in the busiest hour, ${hotWater.storageL} L stored` : `one ${hotWater.storageL} L heater per bathroom, recovering ${hotWater.recoveryLPerHour} L an hour` }] : []),
    ],
    assumptions: ['PP-R pressure pipe; cisterns, not flush valves, on WCs.', house ? `The tank outlet is ${r1(heightM)} m above the ground floor on its stand.` : 'Shared tank and risers; each flat or letting has its own valve and meter.', 'Hot pipes run beside the cold at the same size; insulate them, and lag tanks from the sun.', ENGINEER('plumbing or public health engineer')],
    warnings: [
      ...(booster ? [`${capital(booster.floors.map(floorName).join(', '))} would have weak showers from the tank alone: raise the tank or fit a booster pump (${booster.hp} hp).`] : []),
      ...(pressureZones > 1 ? [`The lowest floors would see more than ${p.maxHeadM} m of pressure: use a pressure reducing valve or ${pressureZones} zones.`] : []),
      ...(roofTank && d.roof.kind !== 'flat' && d.roof.kind !== 'hidden' ? ['The roof tank needs a structural tank room or deck inside the pitched roof, designed for its weight.'] : []),
    ],
  };
}

// ---------------------------------------------------------------- drainage

export interface WetStack { x: number; y: number; rooms: Room[]; top: number; storeys: number[] }

/** Rooms drawn as one that hold their own bathrooms: no more than two a floor share a stack. */
const HOLDS_BATHS: ReadonlySet<RoomKind> = new Set(['flat', 'guest-room', 'ward', 'bedroom', 'living-kitchen']);

/** Groups wet rooms into soil stacks: the corner that reaches the most rooms within a branch length, again until all are served. */
export function wetStacks(d: Design, wetRooms: Room[] = d.rooms.filter((r) => roomFixtures(d, r).length > 0), m: MepConfig = DEFAULT_MEP_CONFIG): WetStack[] {
  const out: WetStack[] = [];
  const seen = new Map<string, [number, number]>();
  for (const r of [...wetRooms].sort((a, b) => b.storey - a.storey)) for (const [x, y] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.d], [r.x + r.w, r.y + r.d]] as [number, number][]) { const k = `${r1(x)},${r1(y)}`; if (!seen.has(k)) seen.set(k, [x, y]); }
  const corners = [...seen.values()];
  let left = [...wetRooms];
  while (left.length) {
    let best: { x: number; y: number; rooms: Room[]; score: number } | null = null;
    for (const [x, y] of corners) {
      const reach = left.filter((r) => toRect(r, x, y) <= m.drainage.maxBranchM);
      if (!reach.length) continue;
      const held = new Map<number, number>();
      const rooms = reach.length > 2 ? [...reach].sort((p, q) => toRect(p, x, y) - toRect(q, x, y)).filter((r) => { if (!HOLDS_BATHS.has(r.kind)) return true; const n = held.get(r.storey) ?? 0; held.set(r.storey, n + 1); return n < 2; }) : reach;
      const score = rooms.length * 10 - sum(rooms, (r) => toRect(r, x, y)) + new Set(rooms.map((r) => r.storey)).size;
      if (!best || score > best.score + 1e-9) best = { x, y, rooms, score };
    }
    if (!best) break;
    const taken = new Set(best.rooms.map((r) => r.id));
    out.push({ x: r2(best.x), y: r2(best.y), rooms: best.rooms, top: Math.max(...best.rooms.map((r) => r.storey)), storeys: [...new Set(best.rooms.map((r) => r.storey))].sort((a, b) => a - b) });
    left = left.filter((r) => !taken.has(r.id));
  }
  return out;
}

export interface DrainageOptions { occupants: number; borehole: boolean }
export interface DrainageStack { id: string; x: number; y: number; rooms: string[]; storeys: number[]; dischargeUnits: number; lps: number; mm: number; ventMm: number | null; through: string[] }
export interface DrainageResult {
  dischargeUnits: number; peakLps: number; stacks: DrainageStack[]; groundGroups: number; apart: string[]; branches: { fixture: FixtureKind; mm: number; fall: string }[];
  drain: { mm: number; fall: number; lengthM: number; dropM: number }; chambers: number;
  septic: { persons: number; volumeL: number; soakawayM2: number; openGroundM2: number; treatmentPlant: boolean };
  storm: { roofM2: number; roofLps: number; gutterMm: number; downpipes: number; downpipeMm: number; blocks: { name: string; m2: number; lps: number; downpipes: number }[]; pavedM2: number; pavedLps: number; soakM3: number };
}
export type DrainagePlan = Calc<DrainageResult>;

/** Foul and rain water: branches, stacks, drains and falls, the septic tank and soakaway, gutters and downpipes. */
export function drainagePlan(d: Design, opts: Partial<DrainageOptions> = {}, cfg: PlanningConfig = DEFAULT_PLANNING_CONFIG): DrainagePlan {
  const m = mepOf(cfg); const c = m.drainage;
  const persons = Math.max(2, r0(opts.occupants ?? d.metrics.grossFloorM2 / (BUILDING_TYPES[d.brief.type]?.m2PerPerson ?? 30)));
  const du = (r: Room) => sum(roomFixtures(d, r), (f) => f.qty * c.discharge[f.kind]);
  const wet = d.rooms.filter((r) => roomFixtures(d, r).length > 0);
  const t = d.brief.type;
  const K = ['event-hall', 'worship', 'shops'].includes(t) ? c.frequency.public : ['hotel', 'clinic', 'school'].includes(t) ? c.frequency.frequent : c.frequency.home;
  // Never less than the biggest single discharge (a WC).
  const flow = (units: number, least: number) => Math.max(units ? K * Math.sqrt(units) : 0, least);
  const least = (rs: Room[]) => Math.max(0, ...rs.flatMap((r) => roomFixtures(d, r).map((f) => c.discharge[f.kind])));
  const groups = wetStacks(d, wet, m);
  const roomAt = (s: number, x: number, y: number) => d.rooms.find((r) => r.storey === s && x > r.x + 0.4 && x < r.x + r.w - 0.4 && y > r.y + 0.4 && y < r.y + r.d - 0.4);
  const stacks: DrainageStack[] = groups.filter((g) => g.top > 0).map((g, i) => {
    const units = sum(g.rooms, du); const lps = flow(units, least(g.rooms)); const s = row(c.stacks, (x) => x.maxLps, lps);
    const hasWc = g.rooms.some((r) => roomFixtures(d, r).some((f) => f.kind === 'wc'));
    const through: string[] = [];
    for (let k = 0; k < g.top; k++) { const r = roomAt(k, g.x, g.y); if (r && !WET.has(r.kind) && !['store', 'plant', 'laundry', 'corridor'].includes(r.kind)) through.push(r.name); }
    return { id: `S${i + 1}`, x: g.x, y: g.y, rooms: g.rooms.map((r) => r.name), storeys: g.storeys, dischargeUnits: r1(units), lps: r2(lps), mm: hasWc ? s.mm : Math.max(75, s.mm === 110 ? 75 : s.mm), ventMm: g.top >= 5 || lps > 0.8 * s.maxLps ? 75 : null, through };
  });
  // Upper wet rooms on their own, with nothing wet under or beside them.
  const apart = groups.filter((g) => g.top > 0 && g.rooms.every((r) => r.storey > 0) && g.rooms.length <= d.storeys - 1 && !groups.some((h) => h !== g && Math.hypot(h.x - g.x, h.y - g.y) < 2)).flatMap((g) => g.rooms.map((r) => r.name));
  const units = sum(wet, du); const lps = wet.length ? flow(units, least(wet)) : 0;
  const drain = row(c.drains, (x) => x.maxLps, lps);
  const lengthM = r0(d.footprint.d + d.footprint.w / 2 + 6);
  const chambers = Math.max(2, groups.length + Math.ceil(lengthM / c.chamberSpacingM));
  const volumeL = Math.ceil((persons * c.septicLPerPerson + c.septicBaseL) / 100) * 100;
  const treatmentPlant = persons > c.treatmentPlantPersons;
  const soakawayM2 = r0(persons * c.percolationSPerMm * c.soakawayFactor);
  const openGroundM2 = Math.max(0, r0(d.metrics.plotM2 - d.metrics.footprintM2 - sum(d.parking, area)));

  // Rain: each block's roof, with the eaves, at the design intensity.
  const pitched = d.roof.kind !== 'flat' && d.roof.kind !== 'hidden'; const eave = pitched ? d.roof.overhangM : 0;
  const rain = (m2: number, run = 1) => (m2 * run * c.rainMmPerHour) / 3600;
  const perBlock = d.blocks.map((b) => {
    const m2 = (b.w + 2 * eave) * (b.d + 2 * eave); const q = rain(m2);
    const hip = ['hip', 'dutch', 'mansard'].includes(d.roof.kind);
    const spread = 2 * c.outletSpacingM;
    const n = hip ? Math.ceil((2 * (b.w + b.d)) / spread) : 2 * Math.ceil(Math.max(b.w, b.d) / spread);
    const comfortable = c.gutters[Math.max(0, c.gutters.length - 2)]!.maxLps;
    return { b, m2, q, n: Math.max(b.kind === 'outbuilding' ? 1 : 2, n, Math.ceil(q / comfortable)) };
  });
  const widest = Math.max(...perBlock.map((x) => x.q / x.n), 0);
  const dp = row(c.downpipes, (x) => x.maxLps, widest);
  const blocks = perBlock.map((x) => ({ name: x.b.name, m2: r1(x.m2), lps: r2(x.q), downpipes: Math.max(x.n, Math.ceil(x.q / dp.maxLps)) }));
  const gutter = row(c.gutters, (x) => x.maxLps, Math.max(...blocks.map((x) => x.lps / x.downpipes), 0));
  const roofM2 = sum(blocks, (x) => x.m2);
  const pavedM2 = r0(sum(d.parking, area) * 1.4 + d.plot.widthM * 0.5 + 2 * (d.footprint.w + d.footprint.d));
  const roofLps = rain(roofM2); const pavedLps = rain(pavedM2, c.pavedRunoff);
  const soakM3 = r1(((roofLps + pavedLps) * 60 * c.stormMinutes) / 1000 / 2);
  return {
    result: {
      dischargeUnits: r1(units), peakLps: r2(lps), stacks, groundGroups: groups.filter((g) => g.top === 0).length, apart,
      branches: (Object.entries(c.branches) as [FixtureKind, number][]).filter(([k]) => wet.some((r) => roomFixtures(d, r).some((f) => f.kind === k))).map(([fixture, mm]) => ({ fixture, mm, fall: mm >= 100 ? '1:40' : '1:40 to 1:20' })),
      drain: { mm: drain.mm, fall: drain.fall, lengthM, dropM: r2(lengthM / drain.fall) }, chambers,
      septic: { persons, volumeL, soakawayM2, openGroundM2, treatmentPlant },
      storm: { roofM2: r0(roofM2), roofLps: r1(roofLps), gutterMm: gutter.mm, downpipes: sum(blocks, (b) => b.downpipes), downpipeMm: dp.mm, blocks, pavedM2, pavedLps: r1(pavedLps), soakM3 },
    },
    steps: [
      { label: 'Discharge units', value: r1(units), unit: 'units', how: `each WC ${c.discharge.wc}, shower ${c.discharge.shower}, basin ${c.discharge.basin}, sink ${c.discharge.sink}` },
      { label: 'Foul flow', value: r2(lps), unit: 'L/s', how: `${K} × √(discharge units), and never under one WC flush` },
      { label: 'Soil stacks', value: stacks.length, unit: 'stacks', how: `wet rooms within ${c.maxBranchM} m of one point share a stack; ${plural(groups.filter((g) => g.top === 0).length, 'ground-floor group')} drain straight to a chamber` },
      { label: 'Main drain', value: drain.mm, unit: 'mm', how: `smallest size for ${r2(lps)} L/s, laid at 1:${drain.fall}: ${r2(lengthM / drain.fall)} m of fall over about ${lengthM} m` },
      { label: 'Septic tank', value: volumeL, unit: 'litres', how: `${persons} people × ${c.septicLPerPerson} L + ${c.septicBaseL} L` },
      { label: 'Soakaway trench floor', value: soakawayM2, unit: 'm²', how: `${persons} people × ${c.percolationSPerMm} s/mm percolation × ${c.soakawayFactor}` },
      { label: 'Rain on the roof', value: r1(roofLps), unit: 'L/s', how: `${r0(roofM2)} m² of roof in plan × ${c.rainMmPerHour} mm/h` },
      { label: 'Downpipes', value: sum(blocks, (b) => b.downpipes), unit: `× ${dp.mm} mm`, how: `by flow per pipe (${dp.maxLps} L/s each) and no more than ${c.outletSpacingM} m of gutter to an outlet` },
    ],
    assumptions: [
      `Soil takes water at ${c.percolationSPerMm} s/mm: test it on site before sizing the soakaway; clay or high ground water needs another method.`,
      `Rain of ${c.rainMmPerHour} mm/h for a short storm; check local records.`, 'Flats, guest rooms and terrace floors are drawn as one room, so their bathrooms are placed when the inside is planned: two a floor share a stack here.', 'Every stack carries up above the roof as its vent; every fixture has a trap.', ENGINEER('public health or plumbing engineer'),
    ],
    warnings: [
      ...(apart.length ? [`${list(apart)}: no wet room near or below, so a stack of its own has to come down through the rooms under it. Line it up with another wet room if you can.`] : []),
      ...stacks.filter((s) => s.through.length).slice(0, 4).map((s) => `Stack ${s.id} would pass through the middle of ${list(s.through, 3)}: box it in, offset it along a wall, or move the wet room.`),
      ...(treatmentPlant ? [`About ${persons} people is too many for a septic tank and soakaway on most plots: plan a package treatment plant or a sewer connection.`] : soakawayM2 > openGroundM2 * 0.5 ? [`The soakaway needs about ${soakawayM2} m² of the ${openGroundM2} m² open ground: consider a treatment plant or a sewer connection.`] : []),
      ...(opts.borehole && d.plot.depthM < c.boreholeClearanceM + 3 ? [`Keep the borehole ${c.boreholeClearanceM} m or more from any septic tank or soakaway, yours and the neighbours': this plot is only ${d.plot.depthM} m deep, so test and treat the water or share a supply.`] : []),
      ...(!pitched ? ['Flat and concealed roofs need two outlets per area and overflow spouts through the parapet, so a blocked outlet cannot flood the roof.'] : []),
    ],
  };
}

// ---------------------------------------------------------------- electrical

const fittingFor = (kind: RoomKind, m: MepConfig) => m.lighting.fittings.find((f) => f.kinds.includes(kind)) ?? m.lighting.fittings[m.lighting.fittings.length - 1]!;

export interface ElectricalOptions { electricCooking: boolean; hvac: HvacPlan | null; water: WaterPlan | null; plumbing: PlumbingPlan | null; generatorKva: number | null }
export interface RoomElectrical { roomId: string; name: string; kind: RoomKind; storey: number; lux: number; fitting: string; fittings: number; lightingW: number; sockets: number }
export type CircuitKind = 'lighting' | 'sockets' | 'ac' | 'cooker' | 'heater' | 'motor' | 'lift' | 'common';
export interface Circuit { board: string; name: string; kind: CircuitKind; phases: 1 | 3; serves: string[]; loadW: number; designA: number; breakerA: number; mm2: number; ring: boolean; runM: number; dropPct: number; rcd: boolean }
export interface Board { name: string; qty: number; storey: number; position: string; circuits: number; ways: number; phases: 1 | 3; demandKw: number; mainA: number; feederMm2: number; feederM: number; feederDropPct: number }
export interface ElectricalResult {
  rooms: RoomElectrical[]; lightingW: number; fittings: number; sockets: number; circuits: Circuit[]; boards: Board[];
  connectedKw: number; demandKw: number; demandKva: number; supply: { phases: 1 | 3; amps: number; breakerA: number; cableMm2: number; cablesPerPhase: number; transformerKva: number | null };
  phaseKw: [number, number, number]; imbalancePct: number; earthing: { mainMm2: number; bondingMm2: number; targetOhms: number; notes: string[] }; standby: string;
}
export type ElectricalPlan = Calc<ElectricalResult>;

/** The smallest copper cable that carries the breaker in a warm place and keeps the voltage drop within the limit. */
export function cableFor(breakerA: number, designA: number, runM: number, limitPct: number, o: { phases?: 1 | 3; ring?: boolean; minMm2?: number } = {}, e: MepConfig['electrical'] = DEFAULT_MEP_CONFIG.electrical) {
  // Each leg of a ring must carry a good share of the breaker (20 A of a 32 A ring).
  const need = o.ring ? breakerA * 0.625 : breakerA;
  const rows = e.cables.filter((c) => c.mm2 >= (o.minMm2 ?? 1.5));
  const drop = (c: { mvAm: number }) => voltDropPct(c.mvAm, designA, runM, o.phases ?? 1, o.ring, { phase: e.phaseV, line: e.lineV });
  const c = rows.find((x) => x.amps * e.ambientFactor >= need && drop(x) <= limitPct) ?? rows[rows.length - 1]!;
  return { mm2: c.mm2, dropPct: drop(c), amps: c.amps * e.ambientFactor };
}

interface BoardSpec { name: string; qty: number; rooms: Room[]; tenant: boolean; landlord: boolean; storey: number }

/** How the building is split into boards: one per house, flat or letting (typical ones counted once), else one per floor. */
function boardSpecs(d: Design): BoardSpec[] {
  const t = d.brief.type; const out: BoardSpec[] = [];
  const spec = (name: string, rooms: Room[], qty: number, tenant: boolean, landlord: boolean): BoardSpec => ({ name, rooms, qty, tenant, landlord, storey: Math.min(...rooms.map((r) => r.storey)) });
  if (isHouse(t)) return [spec('Main board', d.rooms, 1, false, true)];
  const groups = new Map<string, Room[]>(); const rest: Room[] = [];
  for (const r of d.rooms) {
    const k = t === 'terrace' ? /^House \d+/.exec(r.name)?.[0] : ['apartments', 'mixed-use', 'shops'].includes(t) && ['flat', 'shop', 'open-office'].includes(r.kind) ? `${r.kind}:${r.id}` : undefined;
    if (k) groups.set(k, [...(groups.get(k) ?? []), r]); else rest.push(r);
  }
  if (groups.size) {
    const kinds = new Map<string, Room[][]>();
    for (const [k, rs] of groups) { const kind = k.includes(':') ? k.split(':')[0]! : 'house'; kinds.set(kind, [...(kinds.get(kind) ?? []), rs]); }
    const label: Record<string, string> = { house: 'Typical house', flat: 'Typical flat', shop: 'Typical shop', 'open-office': 'Typical office suite' };
    for (const [kind, all] of kinds) { const big = [...all].sort((a, b) => sum(b, area) - sum(a, area))[0]!; out.push(spec(label[kind] ?? 'Typical unit', big, all.length, true, false)); }
    if (rest.length) out.push(spec('Landlord board', rest, 1, false, true));
    else out[0]!.landlord = t !== 'terrace';
    return out;
  }
  // One board per floor; floors with the same rooms are one typical board.
  const floors = new Map<string, { rooms: Room[]; storeys: number[] }>();
  for (let s = 0; s < d.storeys; s++) {
    const rooms = d.rooms.filter((r) => r.storey === s);
    if (!rooms.length) continue;
    const key = rooms.map((r) => r.kind).sort().join();
    const f = floors.get(key);
    if (f && f.storeys[0] !== 0) f.storeys.push(s); else floors.set(s === 0 ? `g${key}` : key, { rooms, storeys: [s] });
  }
  for (const f of floors.values()) out.push(spec(f.storeys[0] === 0 ? 'Ground floor board' : f.storeys.length > 1 ? `Typical floor board (floors ${f.storeys[0]}–${f.storeys[f.storeys.length - 1]})` : `Floor ${f.storeys[0]} board`, f.rooms, f.storeys.length, false, f.storeys[0] === 0));
  return out;
}

/** A dry place for the board: a store, plant room, lobby or hall near the entrance and the middle of the load; in a flat or shop, by its door. */
function boardPosition(d: Design, b: BoardSpec): { x: number; y: number; text: string } {
  if (b.tenant && b.rooms.length === 1) { const r = b.rooms[0]!; return { x: r.x + r.w / 2, y: r.y, text: 'inside by the entrance door, at eye level, away from the kitchen and bathrooms' }; }
  const here = b.rooms.filter((r) => r.storey === b.storey);
  const dry = here.filter((r) => ['plant', 'store', 'corridor', 'lobby', 'stair', 'study', 'laundry', 'office', 'living-kitchen'].includes(r.kind) && d.blocks.find((k) => k.id === r.block)?.kind !== 'outbuilding');
  const pool = dry.length ? dry : here.filter((r) => !WET.has(r.kind) && r.kind !== 'kitchen');
  const a = sum(here, area) || 1; const mx = sum(here, (r) => cx(r) * area(r)) / a; const my = sum(here, (r) => cy(r) * area(r)) / a;
  const entry = d.openings.find((o) => o.storey === b.storey && o.kind === 'door' && o.external && here.some((r) => r.id === o.roomId && !WET.has(r.kind) && r.kind !== 'kitchen'));
  const [ex, ey] = entry ? (entry.dir === 'h' ? [(entry.from + entry.to) / 2, entry.at] : [entry.at, (entry.from + entry.to) / 2]) : [mx, my];
  const prefer: Partial<Record<RoomKind, number>> = { plant: -3, store: -2, corridor: -1.5, lobby: -1, laundry: 1, stair: 1, 'living-kitchen': 3, study: 1 };
  const score = (r: Room) => Math.abs(cx(r) - mx) + Math.abs(cy(r) - my) + toRect(r, ex!, ey!) + (prefer[r.kind] ?? 0) + here.filter((w) => WET.has(w.kind) && toRect(w, cx(r), cy(r)) < Math.max(r.w, r.d) / 2 + 0.2).length;
  const best = [...pool].sort((p, q) => score(p) - score(q))[0] ?? here[0]!;
  return { x: cx(best), y: cy(best), text: `${best.name} (dry, close to the entrance and the load); on a wall with no water pipes behind it` };
}

/** Lighting, sockets, circuits, boards, demand, phases and the incoming supply. */
export function electricalPlan(d: Design, opts: Partial<ElectricalOptions> = {}, cfg: PlanningConfig = DEFAULT_PLANNING_CONFIG): ElectricalPlan {
  const m = mepOf(cfg); const e = m.electrical;
  const o: ElectricalOptions = { electricCooking: true, hvac: null, water: null, plumbing: null, generatorKva: null, ...opts };
  const home = isHome(d); const house = isHouse(d.brief.type);
  const v = { phase: e.phaseV, line: e.lineV };
  const acByRoom = new Map((o.hvac?.result.rooms ?? []).map((r) => [r.roomId, r.ac]));
  const acCentral = o.hvac ? ['vrf', 'ducted', 'chilled-water'].includes(o.hvac.result.system.kind) : false;
  const pointHeaters = o.plumbing ? o.plumbing.result.hotWater.kind === 'point' : o.water ? o.water.result.heaters > 0 : true;

  const rooms: RoomElectrical[] = d.rooms.map((r) => {
    const s = servicesOf(m, r.kind); const f = fittingFor(r.kind, m); const a = area(r);
    const n = s.lux ? Math.max(1, Math.ceil(lumenFittings(s.lux, a, f.lumens, m.lighting.utilisation, m.lighting.maintenance) - 0.2)) : 0;
    return { roomId: r.id, name: r.name, kind: r.kind, storey: r.storey, lux: s.lux, fitting: f.name, fittings: n, lightingW: n * f.watts, sockets: s.sockets || s.m2PerSocket < 100 ? Math.max(s.sockets, Math.ceil(a / s.m2PerSocket - 0.2)) : 0 };
  });
  const byId = new Map(rooms.map((r) => [r.roomId, r]));
  const circuits: Circuit[] = []; const boards: Board[] = [];
  const specs = boardSpecs(d);
  const main = specs.find((b) => b.landlord) ?? specs[0]!;
  const intake = boardPosition(d, main);
  let connected = 0; let tenants = 0; let tenantKw = 0; let otherKw = 0;
  const phaseItems: number[] = [];

  for (const b of specs) {
    const pos = boardPosition(d, b);
    const run = (rs: Room[]) => r1(Math.max(...rs.map((r) => (b.tenant && b.rooms.length === 1 ? r.w / 2 + r.d : Math.abs(cx(r) - pos.x) + Math.abs(cy(r) - pos.y) + (r.w + r.d) / 4 + Math.abs(r.storey - b.storey) * d.storeyHeightM) * 1.1 + 2.5), 4));
    const mine: Circuit[] = [];
    const dwelling = house || (b.tenant && home);
    const add = (name: string, kind: CircuitKind, rs: Room[], loadW: number, x: { phases?: 1 | 3; breakerA?: number; minA?: number; designA?: number; ring?: boolean; minMm2?: number; rcd: boolean; serves?: string[] }) => {
      const phases = x.phases ?? 1;
      const designA = x.designA ?? loadAmps(loadW, phases, kind === 'cooker' || kind === 'heater' ? 1 : e.powerFactor, v);
      const breakerA = x.breakerA ?? pick(e.breakersA, Math.max(x.minA ?? 0, designA * (kind === 'motor' || kind === 'lift' || kind === 'ac' ? 1.25 : 1)));
      const runM = run(rs.length ? rs : b.rooms.filter((r) => r.storey === b.storey).slice(0, 1));
      const c = cableFor(breakerA, designA, runM, kind === 'lighting' ? e.dropPct.lighting : e.dropPct.power, { phases, ring: x.ring, minMm2: x.minMm2 ?? (kind === 'lighting' ? 1.5 : 2.5) }, e);
      mine.push({ board: b.name, name, kind, phases, serves: x.serves ?? rs.map((r) => r.name), loadW: r0(loadW), designA: r1(designA), breakerA, mm2: c.mm2, ring: !!x.ring, runM, dropPct: r2(c.dropPct), rcd: x.rcd });
    };
    // Lights and sockets, floor by floor, in homes; by count on a floor or landlord board.
    for (const s of dwelling ? [...new Set(b.rooms.map((r) => r.storey))].sort((p, q) => p - q) : [b.storey]) {
      const floor = dwelling ? b.rooms.filter((r) => r.storey === s) : b.rooms; const tag = isHouse(d.brief.type) && d.storeys > 1 || (b.tenant && b.rooms.length > 1) ? `, ${floorName(s)}` : '';
      const lit = floor.flatMap((r) => splitRoom(r, byId.get(r.id)!, m));
      const packs: { rooms: Room[]; w: number; n: number }[] = [];
      for (const x of lit) {
        const last = packs[packs.length - 1];
        if (last && last.n + x.n <= m.lighting.pointsPerCircuit && last.w + x.w <= m.lighting.wattsPerCircuit) { last.n += x.n; last.w += x.w; if (!last.rooms.includes(x.room)) last.rooms.push(x.room); } else packs.push({ rooms: [x.room], w: x.w, n: x.n });
      }
      packs.forEach((p, i) => add(`Lighting ${i + 1}${tag}`, 'lighting', p.rooms, p.w, { breakerA: pick(e.breakersA, Math.max(10, loadAmps(p.w, 1, e.powerFactor, v))), rcd: dwelling }));
      const kitchens = floor.filter((r) => ['kitchen', 'living-kitchen', 'flat'].includes(r.kind)); const general = floor.filter((r) => !kitchens.includes(r) || r.kind !== 'kitchen').filter((r) => byId.get(r.id)!.sockets);
      if (dwelling) {
        const ga = sum(general, area); const n = general.length ? Math.max(1, Math.ceil(ga / e.ringAreaM2)) : 0;
        chunk(general, n).forEach((rs, i) => add(`Socket ring ${i + 1}${tag}`, 'sockets', rs, sum(rs, area) * e.smallPowerWPerM2.home, { breakerA: 32, designA: 26, ring: true, rcd: true }));
        if (kitchens.length) add(`Kitchen socket ring${tag}`, 'sockets', kitchens, 3000, { breakerA: 32, designA: 26, ring: true, rcd: true });
      } else {
        const flats = floor.filter((r) => r.kind === 'flat');
        if (flats.length) for (const name of ['Socket ring', 'Kitchen socket ring']) add(name, 'sockets', flats, name === 'Socket ring' ? sum(flats, area) * e.smallPowerWPerM2.home : 3000, { breakerA: 32, designA: 26, ring: true, rcd: true });
        const points = sum(general.filter((r) => r.kind !== 'flat'), (r) => byId.get(r.id)!.sockets); const n = Math.ceil(points / e.socketsPerRadial);
        const ord = general.filter((r) => r.kind !== 'flat');
        for (let i = 0; i < n; i++) { const rs = socketShare(ord, byId, i, e.socketsPerRadial); add(`Sockets ${i + 1}${tag}`, 'sockets', rs, (sum(ord, area) * Math.min(e.smallPowerWPerM2.other, sum(ord, (r) => servicesOf(m, r.kind).equipWPerM2 * area(r)) / Math.max(1, sum(ord, area)) + 5)) / n, { breakerA: 20, designA: 16, rcd: true }); }
      }
    }
    for (const r of b.rooms) {
      const ac = (acByRoom.get(r.id) ?? []).flatMap((u) => Array.from({ length: u.units }, () => u.btu));
      if (!acCentral) for (const [i, btu] of ac.entries()) { const w = (btu / 3412 / cfg.cooling.cop) * 1000; const three = w > 5000; add(`Air conditioner, ${r.name}${ac.length > 1 ? ` ${i + 1}` : ''}`, 'ac', [r], w, { phases: three ? 3 : 1, minA: 16, rcd: false }); }
      if (['kitchen', 'living-kitchen', 'flat'].includes(r.kind) && (home || r.kind === 'flat') && o.electricCooking) add(`Cooker, ${r.name}`, 'cooker', [r], e.cookerKw * 1000, { breakerA: 32, minMm2: 6, rcd: false });
      else if (r.kind === 'kitchen' && !home) add(`Kitchen equipment, ${r.name}`, 'cooker', [r], 20000, { phases: 3, minA: 40, rcd: true });
      const baths = sum(roomFixtures(d, r).filter((f) => f.kind === 'shower'), (f) => f.qty);
      if (pointHeaters) for (let i = 0; i < baths; i++) add(`Water heater, ${r.name}${baths > 1 ? ` ${i + 1}` : ''}`, 'heater', [r], cfg.water.heaterKw * 1000, { minA: 16, rcd: true });
    }
    if (b.landlord) {
      const g = b.rooms.filter((r) => r.storey === b.storey).slice(0, 1);
      add('Outside lights, gate and cameras', 'common', g, house ? 500 : 1200, { minA: 10, minMm2: 2.5, rcd: true, serves: ['Outside'] });
      const motors: [string, number][] = [];
      if (o.water?.result.pump) motors.push(['Borehole pump', o.water.result.pump.kw]);
      if (o.plumbing?.result.booster) motors.push(['Water booster pump', o.plumbing.result.booster.kw]);
      if (o.plumbing?.result.transfer) motors.push(['Water transfer pump', o.plumbing.result.transfer.kw]);
      for (const [name, kw] of motors) add(name, 'motor', g, (kw * 1000) / 0.8, { phases: kw > 2.3 ? 3 : 1, minA: 16, rcd: true, serves: ['Pump'] });
      const shafts = new Set(d.rooms.filter((r) => r.kind === 'lift').map((r) => `${r.x},${r.y}`)).size;
      for (let i = 0; i < shafts; i++) add(`Lift ${shafts > 1 ? i + 1 : ''}`.trim(), 'lift', d.rooms.filter((r) => r.kind === 'lift').slice(-1), e.liftKw * (d.storeys <= 3 ? 500 : 1000), { phases: 3, rcd: false, serves: ['Lift machine'] });
      if (acCentral && o.hvac) { const n = Math.max(1, o.hvac.result.outdoor.count); for (let i = 0; i < n; i++) add(`Cooling plant ${i + 1}`, 'ac', g, (o.hvac.result.inputKw * 1000) / n, { phases: 3, rcd: false, serves: ['Outdoor units'] }); }
      if (o.plumbing?.result.hotWater.kind === 'central') add('Central hot water', 'heater', g, o.plumbing.result.hotWater.kw * 1000, { phases: 3, rcd: false, serves: ['Plant'] });
      if (!home || d.storeys > 3) add('Fire alarm panel', 'common', g, 200, { minA: 10, minMm2: 2.5, rcd: false, serves: ['Panel'] });
    }
    circuits.push(...mine);
    // Demand after diversity.
    const w = (k: CircuitKind) => sum(mine.filter((c) => c.kind === k), (c) => c.loadW);
    const dv = e.diversity; const smallPower = dwelling || b.rooms.some((r) => r.kind === 'flat') ? 0.6 : 0.7;
    const kw = (w('lighting') * (dwelling ? dv.lightingHome : dv.lightingOther) + w('sockets') * smallPower + w('ac') * (acCentral ? 1 : dv.cooling) + w('cooker') * dv.cooker + w('heater') * dv.heaters + (w('motor') + w('lift')) * dv.motors + w('common')) / 1000;
    connected += (sum(mine, (c) => c.loadW) / 1000) * b.qty;
    const forced = mine.some((c) => c.phases === 3) || (!dwelling && mine.length > 12);
    const single = loadAmps(kw * 1000, 1, e.powerFactor, v);
    const phases: 1 | 3 = forced || single > e.maxSinglePhaseA ? 3 : 1;
    const amps = loadAmps(kw * 1000, phases, e.powerFactor, v);
    const mainA = pick(e.breakersA, Math.max(b.tenant ? 32 : 40, amps));
    const feederM = r1(b === main ? 10 : 8 + Math.abs(pos.x - intake.x) * (b.tenant ? 0.5 : 1) + Math.abs(pos.y - intake.y) * (b.tenant ? 0.5 : 1) + Math.max(b.storey, b.qty > 1 && !b.tenant ? d.storeys - 1 : 0, b.tenant && d.brief.type !== 'terrace' ? d.storeys - 1 : 0) * d.storeyHeightM);
    const feed = cableFor(mainA, amps, feederM, 2, { phases, minMm2: 10 }, e);
    const ways = phases === 3 ? Math.ceil((sum(mine, (c) => c.phases) * (1 + e.spareWaysPct / 100)) / 3) : mine.length * (1 + e.spareWaysPct / 100);
    boards.push({ name: b.name, qty: b.qty, storey: b.storey, position: pos.text, circuits: mine.length, ways: pick(e.boardWays, ways) < ways ? Math.ceil(ways / 4) * 4 : pick(e.boardWays, ways), phases, demandKw: r1(kw), mainA, feederMm2: feed.mm2, feederM, feederDropPct: r2(feed.dropPct) });
    if (b.tenant) { tenants += b.qty; tenantKw += kw * b.qty; } else otherKw += kw * b.qty;
    if (phases === 1 && b.qty === 1 && specs.length === 1) phaseItems.push(...mine.map((c) => c.loadW / 1000)); else if (phases === 1) for (let i = 0; i < b.qty; i++) phaseItems.push(kw);
    else for (let i = 0; i < b.qty; i++) for (const c of [...mine]) { if (c.phases === 3) phaseItems.push(-c.loadW / 1000); else phaseItems.push(c.loadW / 1000); }
  }

  const demandKw = tenantKw * interpolateDown(e.coincidence, tenants) + otherKw * (specs.filter((b) => !b.tenant).length > 2 || otherKw > 150 ? 0.9 : 1);
  const single = loadAmps(demandKw * 1000, 1, e.powerFactor, v);
  const phases: 1 | 3 = boards.some((b) => b.phases === 3) || single > e.maxSinglePhaseA ? 3 : 1;
  const amps = loadAmps(demandKw * 1000, phases, e.powerFactor, v);
  const breakerA = pick(e.breakersA, Math.max(40, amps));
  const perPhase = Math.max(1, Math.ceil(breakerA / 350));
  const cable = cableFor(breakerA / perPhase, amps / perPhase, 25, 2, { phases, minMm2: 16 }, e);
  const kva = demandKw / e.powerFactor;
  // Balance: heaviest first onto the lightest phase; three-phase loads spread evenly.
  const ph: [number, number, number] = [0, 0, 0];
  for (const kw of [...phaseItems].sort((a, b) => Math.abs(b) - Math.abs(a))) { if (kw < 0) for (let i = 0; i < 3; i++) ph[i]! += -kw / 3; else ph[ph.indexOf(Math.min(...ph))]! += kw; }
  const total = ph[0] + ph[1] + ph[2] || 1; const mean = total / 3;
  const phaseKw = (phases === 1 ? [demandKw, 0, 0] : ph.map((x) => (x / total) * demandKw)).map(r1) as [number, number, number];
  const imbalancePct = phases === 1 ? 0 : r0((Math.max(...ph.map((x) => Math.abs(x - mean))) / mean) * 100);
  const S = cable.mm2; const mainEarth = S <= 16 ? S : S <= 35 ? 16 : row(e.cables, (c) => c.mm2, S / 2).mm2;
  const transformerKva = kva > e.ownTransformerKva ? pick(e.transformerKva, kva * 1.2) : null;
  const long = circuits.filter((c) => c.dropPct > (c.kind === 'lighting' ? e.dropPct.lighting : e.dropPct.power));
  const lightingW = sum(specs, (b) => sum(b.rooms, (r) => byId.get(r.id)!.lightingW) * b.qty);
  const gen = o.generatorKva && house ? o.generatorKva : pick([5, 7.5, 10, 15, 20, 30, 45, 60, 80, 100, 150, 200, 250, 315, 400, 500, 650, 800, 1000, 1500, 2000], kva * 0.8);
  return {
    result: {
      rooms, lightingW: r0(lightingW), fittings: sum(rooms, (r) => r.fittings), sockets: sum(rooms, (r) => r.sockets), circuits, boards,
      connectedKw: r1(connected), demandKw: r1(demandKw), demandKva: r1(kva), supply: { phases, amps: r1(amps), breakerA, cableMm2: cable.mm2, cablesPerPhase: perPhase, transformerKva },
      phaseKw, imbalancePct,
      earthing: { mainMm2: mainEarth, bondingMm2: pick([10, 16, 25], mainEarth / 2), targetOhms: e.earthOhms, notes: [
        `Earth rods or a foundation earth; aim for ${e.earthOhms} ohms or less and measure it before switching on.`, 'Bond metal water and gas pipes, the structural steel and the tank stand to the main earth bar.',
        'Surge protection at the main board; a lightning conductor for tall or exposed buildings.', 'Earth-leakage (RCD) protection of 30 mA on sockets, bathrooms, pumps and outside circuits.'] },
      standby: `${phases === 3 ? 'A four-pole' : 'A two-pole'} changeover switch of ${breakerA} A between mains and generator${isHouse(d.brief.type) ? '' : ' (automatic, with mains-fail start)'}, so the two can never connect; a ${gen} kVA set carries ${house ? 'the house' : 'about 80% of the demand'}${d.storeys >= 5 || d.brief.type === 'clinic' ? ', with lifts, fire pumps, emergency lights and medical loads on an essential board' : ''}. Put inverter-fed circuits on their own essential section.`,
    },
    steps: [
      { label: 'Lighting', value: r0(lightingW), unit: 'W', how: `lumen method: lux × area ÷ (lumens × ${m.lighting.utilisation} utilisation × ${m.lighting.maintenance} maintenance), room by room` },
      { label: 'Connected load', value: r1(connected), unit: 'kW', how: 'every circuit at full load' },
      { label: 'Maximum demand', value: r1(demandKw), unit: 'kW', how: `diversity: lights ${home ? e.diversity.lightingHome : e.diversity.lightingOther}, sockets by area, cooling ${e.diversity.cooling}, cooker ${e.diversity.cooker}, heaters ${e.diversity.heaters}${tenants > 1 ? `, and ${r2(interpolateDown(e.coincidence, tenants))} across ${tenants} units` : ''}` },
      { label: 'Supply current', value: r1(amps), unit: 'A', how: `${r1(kva)} kVA at ${phases === 3 ? `${e.lineV} V three phase` : `${e.phaseV} V single phase`}` },
      { label: 'Incoming breaker', value: breakerA, unit: 'A', how: `next standard size above the current, on ${perPhase > 1 ? `${perPhase} × ` : ''}${cable.mm2} mm² copper` },
      { label: 'Longest voltage drop', value: r2(Math.max(0, ...circuits.map((c) => c.dropPct))), unit: '%', how: `mV/A/m × amps × run; limits ${e.dropPct.lighting}% lighting, ${e.dropPct.power}% power` },
    ],
    assumptions: [
      'Copper PVC cable in conduit at 40 °C, runs estimated along walls from the board; breakers are standard sizes.', `Phase balance is a first split of the circuits; the electrician balances by measurement.`,
      o.electricCooking ? 'An electric cooker point is allowed; with gas cooking it can be a smaller socket.' : 'Gas cooking is assumed.', ENGINEER('electrical engineer or certified electrician'),
    ],
    warnings: [
      ...(phases === 3 && house ? [`Demand of about ${r0(demandKw)} kW (or a three-phase appliance) calls for a three-phase supply: ask the distribution company early.`] : []),
      ...(transformerKva ? [`About ${r0(kva)} kVA: plan a dedicated ${transformerKva} kVA transformer and its space with the distribution company.`] : []),
      ...(imbalancePct > 20 ? [`Phases differ by about ${imbalancePct}%: move air conditioners and heaters between phases.`] : []),
      ...(long.length ? [`${plural(long.length, 'circuit')} run too far for the largest cable: add a board closer to them.`] : []),
    ],
  };
}

/** A room's lights in pieces small enough for one circuit. */
function splitRoom(room: Room, e: RoomElectrical, m: MepConfig): { room: Room; n: number; w: number }[] {
  const out: { room: Room; n: number; w: number }[] = []; let left = e.fittings; const each = e.fittings ? e.lightingW / e.fittings : 0;
  const most = Math.max(1, Math.min(m.lighting.pointsPerCircuit, each ? Math.floor(m.lighting.wattsPerCircuit / each) : 1));
  while (left > 0) { const n = Math.min(left, most); out.push({ room, n, w: n * each }); left -= n; }
  return out;
}
/** The rooms whose sockets fall on the i-th radial when they are counted off in order. */
function socketShare(rooms: Room[], byId: Map<string, RoomElectrical>, i: number, per: number): Room[] {
  let at = 0; const out: Room[] = [];
  for (const r of rooms) { const n = byId.get(r.id)!.sockets; if (at + n > i * per && at < (i + 1) * per) out.push(r); at += n; }
  return out.length ? out : rooms.slice(-1);
}
function chunk<T>(xs: T[], n: number): T[][] { const size = Math.max(1, Math.ceil(xs.length / Math.max(1, n))); return Array.from({ length: Math.ceil(xs.length / size) }, (_, i) => xs.slice(i * size, (i + 1) * size)); }
/** Coincidence for a count of similar users: read between the table's points, flat past the end. */
function interpolateDown(table: readonly [number, number][], n: number): number { const last = table[table.length - 1]!; return n <= 1 ? 1 : n >= last[0] ? last[1] : interpolate(table, n); }

// ---------------------------------------------------------------- fire

export interface FireFloor { storey: number; people: number; stairs: number; stairsNeeded: number; exits: number; travelM: number; limitM: number; ok: boolean }
export interface FireResult {
  people: number; floors: FireFloor[]; finalExits: { have: number; need: number; widthM: number; widthNeededM: number };
  detectors: { smoke: number; heat: number; rooms: { name: string; kind: 'smoke' | 'heat'; qty: number }[] }; extinguishers: { water: number; co2: number; blankets: number }; emergencyLights: number;
  hoseReels: number; riser: 'none' | 'dry' | 'wet'; tankL: number; sprinklers: boolean; alarm: string; separation: string[];
}
export type FirePlan = Calc<FireResult>;

/** Escape, detection and fire fighting at concept: people, stairs, exits, travel, detectors, extinguishers, risers and tank. */
export function firePlan(d: Design, cfg: PlanningConfig = DEFAULT_PLANNING_CONFIG): FirePlan {
  const m = mepOf(cfg); const f = m.fire; const home = isHome(d); const t = d.brief.type; const house = isHouse(t);
  const escape = (r: Room) => (r.kind === 'restaurant' || !f.m2PerPerson[r.kind] ? peopleIn(d, r, m) : peopleIn(d, r, m, f.m2PerPerson[r.kind]!));
  // In a home people move between rooms: count sleepers, not every seat.
  const homePeople = (rs: Room[]) => sum(rs, (r) => (r.kind === 'flat' ? d.brief.bedrooms + 1 : r.kind === 'master' ? 2 : r.kind === 'bedroom' ? Math.max(1, r0(area(r) / 12)) : 0));
  const floorsOf = Array.from({ length: Math.max(1, d.storeys) }, (_, s) => d.rooms.filter((r) => r.storey === s));
  const peopleOn = (rs: Room[]) => (home ? homePeople(rs) : sum(rs.filter((r) => !WET.has(r.kind)), escape));
  // Doors to outside that people would use: not out of a bathroom or store, and not over 1 m up.
  const mainIds = new Set(d.blocks.filter((b) => b.kind === 'house').map((b) => b.id));
  const roomOf = new Map(d.rooms.map((r) => [r.id, r]));
  const doors = d.openings.filter((o) => { const r = roomOf.get(o.roomId); return o.kind === 'door' && o.external && o.storey === 0 && r && mainIds.has(r.block) && !WET.has(r.kind) && r.kind !== 'store' && r.kind !== 'plant'; });
  const doorAt = doors.map((o) => (o.dir === 'h' ? [(o.from + o.to) / 2, o.at] : [o.at, (o.from + o.to) / 2]) as [number, number]);
  const floors: FireFloor[] = floorsOf.map((rs, s) => {
    const inside = rs.filter((r) => mainIds.has(r.block)); const people = peopleOn(inside);
    const stairs = inside.filter((r) => r.kind === 'stair');
    const targets: [number, number][] = s === 0 ? (doorAt.length ? doorAt : stairs.map((r) => [cx(r), cy(r)])) : stairs.map((r) => [cx(r), cy(r)]);
    const travel = targets.length ? Math.max(0, ...inside.filter((r) => r.kind !== 'stair' && r.kind !== 'lift').map((r) => Math.min(...targets.map(([x, y]) => Math.abs(cx(r) - x) + Math.abs(cy(r) - y))) + Math.hypot(r.w, r.d) / 4)) : 0;
    const stairsNeeded = s === 0 ? 0 : house || t === 'terrace' ? 1 : d.storeys >= f.twoStairStoreys || people > f.oneStairPeople ? (people > 600 ? 3 : 2) : 1;
    const limitM = s > 0 && stairs.length < 2 || s === 0 && doorAt.length < 2 ? f.onewayTravelM : f.travelM;
    return { storey: s, people, stairs: stairs.length, stairsNeeded, exits: s === 0 ? doors.length : stairs.length, travelM: r1(travel), limitM, ok: (s === 0 || stairs.length >= stairsNeeded) && travel <= limitM };
  });
  const people = sum(floors, (x) => x.people);
  const ground = floors[0]!.people; const upper = Math.max(0, ...floors.slice(1).map((x) => x.people));
  const need = house || t === 'terrace' ? 1 : ground + upper <= 60 && d.storeys < f.twoStairStoreys ? 1 : ground + upper <= 600 ? 2 : ground + upper <= 1000 ? 3 : 4;
  const widthM = sum(doors, (o) => o.to - o.from); const widthNeededM = house ? 0.8 : Math.max(0.8 * need, ((ground + upper) * f.exitMmPerPerson) / 1000);
  const detRooms: FireResult['detectors']['rooms'] = [];
  for (const r of d.rooms) {
    if (WET.has(r.kind) || r.kind === 'lift') continue;
    const heat = r.kind === 'kitchen' || r.kind === 'living-kitchen' || r.kind === 'plant' || r.kind === 'laundry';
    const per = heat ? f.detectorM2.heat : f.detectorM2.smoke;
    // Houses: escape routes, living rooms and kitchens; everywhere else every dry room, and a hall and kitchen head in each flat.
    if (house && !['corridor', 'stair', 'living', 'lounge', 'living-kitchen', 'kitchen', 'plant', 'cinema'].includes(r.kind)) continue;
    detRooms.push({ name: r.name, kind: heat ? 'heat' : 'smoke', qty: Math.max(1, Math.ceil(area(r) / per)) });
    if (r.kind === 'flat') detRooms.push({ name: `${r.name} kitchen`, kind: 'heat', qty: 1 });
  }
  const count = (k: 'smoke' | 'heat') => sum(detRooms.filter((x) => x.kind === k), (x) => x.qty);
  const floorM2 = floorsOf.map((rs) => sum(rs, area));
  const kitchens = d.rooms.filter((r) => ['kitchen', 'flat'].includes(r.kind) || (r.kind === 'living-kitchen' && r.storey === 0)).length;
  const water = house ? 1 : sum(floorM2, (a) => (a > 0 ? Math.max(2, Math.ceil(a / f.extinguisherM2)) : 0));
  const heightM = (d.storeys - 1) * d.storeyHeightM;
  const emergencyLights = house || t === 'terrace' ? 0 : sum(d.rooms, (r) => (r.kind === 'stair' ? 1 : r.kind === 'corridor' || r.kind === 'lobby' ? Math.max(1, Math.ceil(Math.max(r.w, r.d) / 10)) : ['hall', 'open-office', 'restaurant', 'warehouse', 'classroom', 'library', 'toilets'].includes(r.kind) && area(r) > 30 ? Math.ceil(area(r) / f.emergencyM2 / 2) : 0)) + doors.length;
  const hoseReels = house || t === 'terrace' || (d.storeys < 3 && d.metrics.grossFloorM2 < 500) ? 0 : sum(floorM2, (a) => (a > 0 ? Math.max(1, Math.ceil(a / f.hoseReelM2)) : 0));
  const riser = heightM > f.wetRiserM ? 'wet' : heightM > f.dryRiserM ? 'dry' : 'none';
  const sprinklers = heightM > f.wetRiserM || (['warehouse', 'shops', 'event-hall', 'hotel'].includes(t) && Math.max(...floorM2) > f.sprinklerM2);
  const tankL = riser === 'wet' ? f.wetRiserTankL : hoseReels ? f.hoseReelTankL : 0;
  const alarm = house ? 'Linked smoke and heat alarms on mains with battery back-up (no panel).' : t === 'terrace' ? 'Linked smoke and heat alarms in each house (no shared panel).'
    : detRooms.length > 40 || d.storeys > 4 ? `Addressable panel in the entrance, ${plural(d.storeys, 'zone')} or more, call points at every exit and stair, sounders on each floor.` : `Conventional panel in the entrance, ${plural(d.storeys, 'zone')}, call points at every exit and stair.`;
  const bad = floors.filter((x) => !x.ok);
  return {
    result: {
      people, floors, finalExits: { have: doors.length, need, widthM: r1(widthM), widthNeededM: r1(widthNeededM) }, detectors: { smoke: count('smoke'), heat: count('heat'), rooms: detRooms },
      extinguishers: { water, co2: house ? 0 : Math.max(1, d.storeys), blankets: kitchens }, emergencyLights, hoseReels, riser, tankL, sprinklers, alarm,
      separation: [
        'Keep LPG cylinders outside, upright, in open air at ground level, at least 1.5 m from doors, windows, drains and sparks; pipe the gas in with a shut-off valve.',
        'Keep the generator outside, at least 6 m from windows, doors and vents (yours and the neighbours\') with the exhaust away from bedrooms, and store its fuel apart from it.',
        'Never run a generator in a garage, store or under a window: the exhaust kills.',
      ],
    },
    steps: [
      { label: 'People', value: people, unit: 'people', how: home ? 'sleepers: bedrooms and flats' : 'floor area ÷ m² per person by room, or seats' },
      { label: 'Longest way out', value: Math.max(0, ...floors.map((x) => x.travelM)), unit: 'm', how: `along walls from the far part of each room to the nearest outside door or stair; ${f.onewayTravelM} m with one way out, ${f.travelM} m with two` },
      { label: 'Detectors', value: count('smoke') + count('heat'), unit: 'heads', how: `one smoke head per ${f.detectorM2.smoke} m², one heat head per ${f.detectorM2.heat} m² in kitchens and plant` },
      { label: 'Extinguishers', value: water, unit: 'water or foam', how: house ? 'one near the kitchen, with a fire blanket' : `one per ${f.extinguisherM2} m² and at least two a floor` },
      ...(tankL ? [{ label: 'Fire water', value: tankL, unit: 'litres', how: riser === 'wet' ? 'a wet riser reserve for about 45 minutes' : `kept back for ${plural(hoseReels, 'hose reel')}` }] : []),
    ],
    assumptions: ['Travel is measured along the plan, not a fire engineer\'s route; doors on escape routes open outward and are never locked while people are inside.', 'Stairs in buildings over two floors need fire-resisting walls and self-closing doors.', ENGINEER('fire engineer, and the state fire service,')],
    warnings: [
      ...bad.filter((x) => x.storey > 0 && x.stairs < x.stairsNeeded).slice(0, 1).map((x) => `${capital(floorName(x.storey))} has about ${x.people} people and ${plural(x.stairs, 'stair')}: plan ${x.stairsNeeded}, apart from each other.`),
      ...[...new Set(bad.filter((x) => x.travelM > x.limitM).map((x) => `${x.travelM}|${x.limitM}`))].slice(0, 3).map((k) => { const xs = bad.filter((x) => `${x.travelM}|${x.limitM}` === k); return `${capital(xs.length > 1 ? `floors ${xs.map((x) => (x.storey === 0 ? 'G' : x.storey)).join(', ')}` : floorName(xs[0]!.storey))}: about ${xs[0]!.travelM} m to the nearest way out, over the ${xs[0]!.limitM} m to aim for. Add an exit or stair nearer.`; }),
      ...(doors.length < need || widthM < widthNeededM - 0.05 ? [`About ${ground + upper} people could leave through the ground floor at once: plan at least ${plural(need, 'exit')} with ${r1(widthNeededM)} m of clear door width in all (the plan shows ${doors.length} with ${r1(widthM)} m).`] : []),
      ...(sprinklers ? ['This height or size usually calls for sprinklers: ask the fire engineer at the start, for the tank and pump room.'] : []),
    ],
  };
}

// ---------------------------------------------------------------- coordination

export interface CoordinationCheck { level: 'info' | 'warn' | 'action'; topic: string; text: string }
export interface EngineeringPlans { hvac?: HvacPlan | null; electrical?: ElectricalPlan | null; plumbing?: PlumbingPlan | null; drainage?: DrainagePlan | null; fire?: FirePlan | null; structure?: StructurePlan | null }

/** Where the services, the rooms and the structure meet: what clashes, what lines up well and the space to leave. */
export function coordinationChecks(d: Design, plans: EngineeringPlans = {}, cfg: PlanningConfig = DEFAULT_PLANNING_CONFIG): CoordinationCheck[] {
  const m = mepOf(cfg); const out: CoordinationCheck[] = [];
  const add = (level: CoordinationCheck['level'], topic: string, text: string) => out.push({ level, topic, text });
  const t = d.brief.type; const house = isHouse(t);

  // Wet rooms over wet rooms.
  const wetUp = d.rooms.filter((r) => WET.has(r.kind) && r.storey > 0);
  const below = (r: Room) => d.rooms.filter((x) => x.storey === r.storey - 1 && overlap(x, r) > Math.max(0.3, area(r) * 0.1));
  const offStack = wetUp.filter((r) => !d.rooms.some((x) => x.storey === r.storey - 1 && (roomFixtures(d, x).length > 0 || x.kind === 'store' || x.kind === 'plant') && gapBetween(x, r) < 0.5));
  if (wetUp.length && !offStack.length) add('info', 'Wet rooms', 'Every upstairs wet room sits over or beside a wet room or store below, so pipes can run straight down.');
  if (offStack.length) add('warn', 'Wet rooms', `${list([...new Set(offStack.map((r) => r.name))])}: no wet room, kitchen or store directly below. Allow a boxed stack and a lowered ceiling for the pipes, or line them up.`);
  const food: RoomKind[] = ['kitchen', 'dining', 'restaurant', 'living-kitchen']; const dry: RoomKind[] = ['plant']; const rest: RoomKind[] = ['master', 'bedroom'];
  const over = (kinds: RoomKind[]) => wetUp.map((r) => ({ r, under: below(r).find((x) => kinds.includes(x.kind)) })).filter((x) => x.under);
  const f1 = over(food); const f2 = over(dry); const f3 = over(rest);
  if (f1.length) add('warn', 'Wet over food', `${list(f1.map((x) => `${x.r.name} over ${x.under!.name}`))}: waterproof the floor, keep every joint outside the room below and box the pipes.`);
  if (f2.length) add('action', 'Wet over electrical', `${list(f2.map((x) => `${x.r.name} over ${x.under!.name}`))}: never run water over switchgear. Move one of them.`);
  if (f3.length) add('info', 'Wet over bedroom', `${list(f3.map((x) => `${x.r.name} over ${x.under!.name}`))}: insulate the waste pipes against noise.`);
  const dbRoom = plans.electrical?.result.boards.find((b) => WET.has((d.rooms.find((r) => b.position.startsWith(r.name))?.kind ?? 'store') as RoomKind));
  if (dbRoom) add('action', 'Boards', `${dbRoom.name} falls in a wet room: move it to a dry hall or store.`);
  for (const s of plans.drainage?.result.stacks.filter((x) => x.through.length).slice(0, 3) ?? []) add('warn', 'Stacks', `Stack ${s.id} comes down inside ${list(s.through, 2)}: move it to a wall, or box it in.`);

  // Shafts and risers.
  const hosts = (s: number) => d.rooms.filter((r) => r.storey === s && ['store', 'plant', 'lobby', 'lift', 'laundry'].includes(r.kind)).map((r) => r.name);
  if (d.storeys > 2 && !house && t !== 'terrace') {
    const plate = Math.max(...Array.from({ length: d.storeys }, (_, s) => sum(d.rooms.filter((r) => r.storey === s), area)));
    const shaft = r1(Math.max(1, (plate * m.plant.shaftPctOfFloor) / 100 + (plans.hvac?.result.system.kind === 'ducted' || plans.hvac?.result.system.kind === 'chilled-water' ? plate * 0.01 : 0)));
    const bare = Array.from({ length: d.storeys - 1 }, (_, i) => i + 1).filter((s) => !hosts(s).length);
    add(bare.length ? 'action' : 'info', 'Risers', `Leave about ${shaft} m² of shaft on each floor (power, water, data and fire in separate parts)${bare.length ? `; ${bare.length === d.storeys - 1 ? 'no upper floor has' : `floors ${bare.join(', ')} have no`} store, plant room or lift to host it, so take it out of the corridor beside the stair.` : `, beside the lift or store (${list([...new Set(hosts(1))], 2)}).`}`);
  }
  // Ceiling void.
  const deep = Math.max(0, ...(plans.hvac?.result.ducts ?? []).map((x) => x.rectMm[1]));
  if (deep) {
    const beam = (plans.structure?.result.beams.depthMm ?? 450) / 1000; const clear = d.storeyHeightM - beam - deep / 1000 - 0.15;
    const need = ['event-hall', 'worship'].includes(t) ? 3 : 2.4;
    add(clear < need ? 'action' : 'info', 'Ceiling void', `Ducts up to ${deep} mm deep under ${r0(beam * 1000)} mm beams leave about ${r1(clear)} m of ceiling height${clear < need ? `: less than ${need} m, so raise the storey, run ducts between beams, or split the main into two.` : '.'}`);
  }
  // Plant space.
  const tall = d.storeys >= 4 || (!house && d.metrics.grossFloorM2 > 800);
  if (tall) {
    const have = d.rooms.filter((r) => r.kind === 'plant'); const scale = Math.min(3, Math.max(1, d.metrics.grossFloorM2 / 2500));
    const need: [string, number][] = [['pump room', r0(m.plant.pumpM2 * scale)], ['electrical room', r0(m.plant.electricalM2 * scale)], ['generator yard', r0(m.plant.generatorM2 * scale)]];
    if (plans.electrical?.result.supply.transformerKva) need.push(['transformer space', 16]);
    const total = sum(need, (x) => x[1]);
    add(sum(have, area) >= total ? 'info' : 'action', 'Plant space', `Allow ${need.map(([n, a]) => `${n} ${a} m²`).join(', ')}${have.length ? ` (the plan has ${list(have.map((r) => r.name), 2)}, ${r0(sum(have, area))} m²)` : ': the plan has no plant room, so set it at the rear of the site or the ground floor'}. The generator goes outside.`);
  }
  // Outdoor units, tanks, lifts and roof.
  const oud = plans.hvac?.result.outdoor;
  if (oud?.unplaced.length) add(d.storeys > 3 ? 'action' : 'warn', 'Outdoor AC units', `${list(oud.unplaced)} have no clear outside wall: agree ledges or roof space now, with sleeves and drains in the structure.`);
  else if (oud?.count) add('info', 'Outdoor AC units', `${plural(oud.count, 'outdoor unit')}: ${oud.positions.map((p) => `${p.qty} ${p.side === 'plant area' ? 'in the' : p.side === 'ledge or roof' ? 'on a' : 'on the'} ${p.side}`).join(', ')}. ${oud.note}`);
  const front = oud?.positions.find((p) => p.side === 'front');
  if (front) add('warn', 'Outdoor AC units', `${plural(front.qty, 'unit')} would show on the street front: screen them, or use a longer pipe run to the side.`);
  const tank = plans.plumbing?.result.tank;
  if (tank && tank.highTankL > 0) add(tank.highTankL >= 5000 ? 'action' : 'info', 'Water tank', `${tank.where === 'roof' ? 'The roof' : 'The tank stand'} carries about ${r1(tank.highTankL / 1000)} tonnes of water: the structural engineer must allow for it.`);
  if (d.rooms.some((r) => r.kind === 'lift')) add('info', 'Lift', 'Leave a pit about 1.5 m deep and about 4 m clear above the top floor, with a power supply of its own and a vent at the top of the shaft.');
  const s = plans.structure?.result;
  if (s?.transfers.some((x) => x.external)) add('action', 'Structure', `Upper outside walls stand where there is no wall below (about ${r1(sum(s.transfers.filter((x) => x.external), (x) => x.lengthM))} m): beams under them need depth the ceiling and pipes must allow for.`);
  if (plans.fire?.result.floors.some((x) => !x.ok)) add('action', 'Escape', plans.fire.warnings[0] ?? 'The ways out need another look.');
  return out;
}

/** Gap between two rectangles in plan, m (0 when they overlap or touch). */
function gapBetween(a: { x: number; y: number; w: number; d: number }, b: { x: number; y: number; w: number; d: number }): number {
  return Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.d, b.y - a.y - a.d));
}
