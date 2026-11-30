/**
 * The design as physical things. Every wall, column, door, chair, tree and tank becomes an entity that knows what it is,
 * what it is made of, what it weighs, how it can move, what holds it up and what the weather does to it. Pure and
 * serialisable: the same picture, the same numbers, whatever the screen can draw.
 *
 * Nothing is measured here. Sizes come from the design (`verified` against it), volumes and masses are `calculated` from
 * those and reference densities, and what the design does not say (a sofa's frame, a tree's trunk) is `estimated`, with
 * a note and a confidence. It is not a structural analysis: see `structure.ts` for concept loads, and an engineer for both.
 */
import { MATERIALS, PORCH_DROP_M, isVerticalPlane, planeArea, roofPlanes, type Design, type MaterialKey, type Opening } from './design';
import { furnishFloor, type FurnishingKind } from './furnishing';
import { isPainted } from './finishes';
import type { Landscape } from './landscape';
import { GRAVITY_MS2, MATTER, type Matter, type MatterKey, type Origin } from './matter';
import type { ServicesLayout } from './services-layout';
import { risingStairs, stairRun } from './stairs';
import type { StructurePlan } from './structure';

export type EntityClass = 'structural' | 'architectural' | 'mechanical' | 'electrical' | 'plumbing' | 'furniture' | 'vegetation' | 'terrain' | 'water' | 'atmosphere' | 'light' | 'loose';
export type Physique = 'rigid' | 'soft' | 'fluid' | 'gas' | 'articulated' | 'granular' | 'procedural';
export type BodyState = 'static' | 'dynamic' | 'kinematic' | 'sleeping' | 'constrained';
export type Known = 'verified' | 'calculated' | 'estimated' | 'unknown';
export type Dependency = 'gravity' | 'wind' | 'rain' | 'sunlight' | 'temperature' | 'humidity';
export interface V3 { x: number; y: number; z: number }
export interface Part { material: MatterKey; volumeM3: number; massKg: number; share: number; source: 'design' | 'reference_database' | 'inferred' | 'user_defined' }
export interface Joint { kind: 'fixed' | 'revolute' | 'prismatic' | 'spherical' | 'attachment'; to: string; at: V3; axis?: V3; limits?: [number, number] }
export interface Collider { shape: 'box' | 'sphere' | 'cylinder' | 'capsule' | 'compound' | 'heightfield' | 'mesh'; size: V3 }
export interface Entity {
  id: string; name: string; cls: EntityClass; kind: string; parent: string | null; children: string[]; storey: number | null;
  /** Middle of the thing (plan metres, z up), its size along plan x, plan y and up, and its turn about the vertical (radians). */
  at: V3; size: V3; turn: number;
  parts: Part[]; volumeM3: number; massKg: number; weightN: number; densityKgM3: number;
  centreOfMass: V3; /** Principal moments about the centre of mass (kg·m²): about plan x, plan y and the vertical. */ inertia: V3;
  friction: { static: number; dynamic: number; rolling: number }; restitution: number; linearDamping: number; angularDamping: number; hardnessMohs: number | null;
  physique: Physique; body: BodyState; joint: Joint | null; collider: Collider;
  /** How it bends or moves: 0 is stone-stiff, 1 is as loose as a leaf. */
  flex: number; dragArea: number;
  tags: { origin: Origin; physical_state: Matter['state']; environmental_system: 'geological' | 'biological' | 'hydrological' | 'atmospheric' | null; behaviour: 'static' | 'dynamic' | 'procedural' | 'deformable' | 'reactive'; simulation_type: 'rigid_body' | 'soft_body' | 'fluid' | 'particle' | 'volumetric' | 'procedural' | 'none'; environmental_dependencies: Dependency[]; material_source: 'verified' | 'inferred' | 'reference_database' | 'user_defined'; confidence_score: number };
  structure: { role: 'load-bearing' | 'non-load-bearing' | 'foundation' | 'frame' | 'suspended' | 'cantilever' | null; supportedBy: string[]; loadKn: number | null };
  known: { size: Known; material: Known; mass: Known; inertia: Known; structure: Known };
  notes: string[];
  /** Outdoors: the weather reaches it. */
  outdoors: boolean;
}
export interface Environment { gravity: number; latitude: number; day: number; hour: number; temperatureC: number; humidityPct: number; windMs: number; windFrom: number; gust: number; rainMmH: number; cloud: number; wetness: number }
export const CALM: Environment = { gravity: GRAVITY_MS2, latitude: 7.5, day: 80, hour: 10, temperatureC: 30, humidityPct: 70, windMs: 2.5, windFrom: 225, gust: 0.35, rainMmH: 0, cloud: 0.4, wetness: 0 };
export type FindingLevel = 'problem' | 'warning' | 'note';
export interface Finding { severity: FindingLevel; code: string; text: string; ids: string[] }
export interface PhysicalScene { version: 'scene.v1'; units: 'm, kg, s'; gravity: number; designId: string; entities: Entity[]; findings: Finding[]; totals: { massT: number; entities: number; natural: number; manufactured: number; byClass: Partial<Record<EntityClass, { n: number; massT: number }>> } }
/** A person's own corrections, by entity id. */
export type Overrides = Record<string, { massKg?: number; material?: MatterKey; note?: string }>;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const WALL: Record<MaterialKey, MatterKey> = { 'render-white': 'render', 'render-cream': 'render', 'render-sand': 'render', 'render-grey': 'render', 'render-charcoal': 'render', stone: 'stone', brick: 'brick', timber: 'hardwood', concrete: 'concrete', 'metal-dark': 'aluminium', 'tile-terracotta': 'ceramic' };

interface New { id?: string; name: string; cls: EntityClass; kind: string; parent: string | null; storey?: number | null; at: V3; size: V3; turn?: number; mix: [MatterKey, number, Part['source']?][]; physique?: Physique; body?: BodyState; joint?: Joint | null; collider?: Collider['shape']; flex?: number; dragArea?: number; com?: V3; system?: Entity['tags']['environmental_system']; behaviour?: Entity['tags']['behaviour']; sim?: Entity['tags']['simulation_type']; deps?: Dependency[]; role?: Entity['structure']['role']; loadKn?: number | null; known?: Partial<Entity['known']>; confidence?: number; notes?: string[]; outdoors?: boolean; on?: string[] }

/** Furniture as reference mixtures: what share of the box each thing fills with which material. */
const MIX: Record<FurnishingKind, { h: number; parts: [MatterKey, number][]; note: string; soft?: boolean }> = {
  bed: { h: 0.6, parts: [['hardwood', 0.028], ['foam', 0.36], ['fabric', 0.02], ['steel', 0.0008]], note: 'Timber base, sprung foam mattress, bedding', soft: true },
  sofa: { h: 0.8, parts: [['hardwood', 0.028], ['foam', 0.5], ['fabric', 0.02]], note: 'Timber frame, foam and cloth', soft: true },
  armchair: { h: 0.8, parts: [['hardwood', 0.03], ['foam', 0.5], ['fabric', 0.02]], note: 'Timber frame, foam and cloth', soft: true },
  'coffee-table': { h: 0.41, parts: [['hardwood', 0.13]], note: 'Solid timber top and shelf' }, 'tv-unit': { h: 1.2, parts: [['board', 0.055], ['electronics', 0.03]], note: 'Board cabinet and a television' },
  'side-table': { h: 0.95, parts: [['hardwood', 0.07], ['steel', 0.001]], note: 'Timber drawers and a lamp' }, wardrobe: { h: 2.3, parts: [['board', 0.075], ['fabric', 0.05]], note: 'Board carcass, partly full of clothes' },
  'dining-table': { h: 0.75, parts: [['hardwood', 0.05], ['foam', 0.01], ['fabric', 0.004]], note: 'Table and its chairs' }, counter: { h: 0.9, parts: [['board', 0.1], ['stone', 0.035], ['ceramic', 0.01]], note: 'Cabinets under a stone worktop' },
  fridge: { h: 1.8, parts: [['steel', 0.0045], ['plastic', 0.035], ['foam', 0.12], ['electronics', 0.01]], note: 'Steel and plastic shell, insulated' }, toilet: { h: 0.78, parts: [['ceramic', 0.075], ['plastic', 0.01], ['water', 0.02]], note: 'Vitreous china with a full cistern' },
  shower: { h: 2.1, parts: [['ceramic', 0.02], ['glass', 0.006], ['steel', 0.0006]], note: 'Tray, glass screen and fittings' }, basin: { h: 0.9, parts: [['ceramic', 0.05], ['board', 0.06], ['steel', 0.001]], note: 'Basin on a vanity' }, desk: { h: 0.76, parts: [['board', 0.05], ['electronics', 0.005], ['steel', 0.001]], note: 'Desk, chair and a computer' },
  'gaming-desk': { h: 1.2, parts: [['board', 0.035], ['electronics', 0.02], ['steel', 0.001]], note: 'Desk, screen and computer' }, 'training-bench': { h: 1.1, parts: [['steel', 0.012], ['foam', 0.05]], note: 'Steel frame, padded bench' },
};
/** What a whole thing of each kind weighs in ordinary life (kg), for catching nonsense. */
const USUAL: Record<string, [number, number]> = { bed: [35, 220], sofa: [35, 160], armchair: [18, 80], 'coffee-table': [10, 90], 'tv-unit': [25, 140], 'side-table': [4, 45], wardrobe: [50, 420], 'dining-table': [35, 220], counter: [30, 900], fridge: [50, 130], toilet: [25, 65], shower: [20, 130], basin: [15, 140], desk: [18, 130], 'gaming-desk': [20, 160], 'training-bench': [20, 200], door: [12, 110], window: [8, 400], tank: [200, 12000], panel: [18, 40], indoor: [7, 25], outdoor: [20, 110] };

export function physicalScene(d: Design, o: { landscape?: Landscape | null; services?: ServicesLayout | null; structure?: StructurePlan | null; overrides?: Overrides } = {}): PhysicalScene {
  const list: Entity[] = []; const by = new Map<string, Entity>(); let n = 0; const H = d.storeyHeightM;
  const put = (e: New): Entity => {
    const over = o.overrides?.[e.id ?? '']; const mix = over?.material && e.mix.length ? [[over.material, e.mix.reduce((s, x) => s + x[1], 0), 'user_defined'] as [MatterKey, number, Part['source']]] : e.mix;
    const total = mix.reduce((s, [k, v]) => s + MATTER[k].density * v, 0); const vol = mix.reduce((s, [, v]) => s + v, 0); const mass = over?.massKg ?? total;
    const parts = mix.map(([material, v, source]): Part => ({ material, volumeM3: r3(v), massKg: r3(MATTER[material].density * v), share: total ? r3((MATTER[material].density * v) / total) : 0, source: source ?? 'reference_database' }));
    const main: Matter = MATTER[(parts.length ? [...parts].sort((a, b) => b.massKg - a.massKg)[0]!.material : 'air')]; const s = e.size;
    // What touches the floor: the main material; a soft thing grips and gives with its covering.
    const id = e.id ?? `e${++n}`; const com = e.com ?? e.at; const body = e.body ?? 'static';
    const ent: Entity = {
      id, name: e.name, cls: e.cls, kind: e.kind, parent: e.parent, children: [], storey: e.storey ?? null, at: v3(e.at), size: v3(s), turn: e.turn ?? 0, parts, volumeM3: r3(vol), massKg: r3(mass), weightN: r3(mass * GRAVITY_MS2), densityKgM3: vol > 0 ? Math.round(mass / vol) : 0,
      centreOfMass: v3(com), inertia: { x: r3((mass * (s.y * s.y + s.z * s.z)) / 12), y: r3((mass * (s.x * s.x + s.z * s.z)) / 12), z: r3((mass * (s.x * s.x + s.y * s.y)) / 12) },
      friction: main.friction, restitution: main.restitution, linearDamping: e.physique === 'soft' ? 0.3 : 0.02, angularDamping: e.physique === 'soft' ? 0.5 : 0.05, hardnessMohs: main.hardnessMohs,
      physique: e.physique ?? 'rigid', body, joint: e.joint ?? null, collider: { shape: e.collider ?? 'box', size: v3(s) }, flex: e.flex ?? 0, dragArea: r3(e.dragArea ?? Math.max(s.x, s.y) * s.z * 1.1),
      tags: { origin: originOf(parts), physical_state: main.state, environmental_system: e.system ?? null, behaviour: e.behaviour ?? (body === 'dynamic' || body === 'sleeping' ? 'dynamic' : 'static'), simulation_type: e.sim ?? (body === 'static' ? 'none' : 'rigid_body'), environmental_dependencies: e.deps ?? (e.outdoors ? ['gravity', 'wind', 'rain', 'sunlight'] : ['gravity']), material_source: over?.material ? 'user_defined' : 'reference_database', confidence_score: e.confidence ?? 0.85 },
      structure: { role: e.role ?? null, supportedBy: e.on ?? [], loadKn: e.loadKn ?? null }, known: { size: 'verified', material: 'estimated', mass: 'calculated', inertia: 'estimated', structure: e.role ? 'estimated' : 'unknown', ...(e.known ?? {}), ...(over?.massKg !== undefined ? { mass: 'verified' as const } : {}), ...(over?.material ? { material: 'verified' as const } : {}) }, notes: [...(e.notes ?? []), ...(over ? [over.note ?? 'Corrected by you'] : [])], outdoors: e.outdoors ?? false,
    };
    list.push(ent); by.set(id, ent); if (e.parent && by.has(e.parent)) by.get(e.parent)!.children.push(id);
    return ent;
  };
  const group = (id: string, name: string, parent: string | null, cls: EntityClass, at: V3, size: V3) => put({ id, name, cls, kind: 'group', parent, at, size, mix: [], known: { material: 'unknown', mass: 'unknown', inertia: 'unknown' }, confidence: 1 });
  const W = d.plot.widthM, D = d.plot.depthM; const mid = { x: W / 2, y: D / 2, z: 0 };
  group('world', 'World', null, 'terrain', mid, { x: W, y: D, z: 20 });

  // ------------------------------------------------------------------ ground and air
  put({ id: 'ground', name: 'Laterite ground', cls: 'terrain', kind: 'terrain', parent: 'world', at: { x: W / 2, y: D / 2, z: -1 }, size: { x: W, y: D, z: 2 }, mix: [['laterite', W * D * 1.85], ['topsoil', W * D * 0.15]], physique: 'granular', collider: 'heightfield', system: 'geological', behaviour: 'reactive', sim: 'procedural', deps: ['gravity', 'rain', 'humidity'], outdoors: true, known: { size: 'estimated', material: 'estimated' }, confidence: 0.4, notes: ['Soil type and depth are assumed (a common laterite profile): a soil test says what is really there.', 'Taken as level; a survey gives the real fall.'] });
  put({ id: 'air', name: 'Air over the plot', cls: 'atmosphere', kind: 'air', parent: 'world', at: { x: W / 2, y: D / 2, z: 10 }, size: { x: W, y: D, z: 20 }, mix: [['air', W * D * 20]], physique: 'gas', collider: 'box', system: 'atmospheric', behaviour: 'dynamic', sim: 'volumetric', deps: ['wind', 'temperature', 'humidity', 'sunlight'], outdoors: true, flex: 1, confidence: 0.9, notes: ['About 1.16 kg/m³ at 30 °C.'] });
  put({ id: 'sun', name: 'The sun', cls: 'light', kind: 'sun', parent: 'world', at: { x: W / 2, y: D / 2, z: 60 }, size: { x: 0.01, y: 0.01, z: 0.01 }, mix: [], physique: 'procedural', body: 'kinematic', collider: 'sphere', system: 'atmospheric', behaviour: 'procedural', sim: 'procedural', deps: ['sunlight'], known: { size: 'calculated', material: 'unknown', mass: 'unknown', inertia: 'unknown' }, confidence: 0.95, notes: ['Placed by latitude, date and time.'] });

  // ------------------------------------------------------------------ the building's structure
  group('building', d.name, 'world', 'structural', { x: d.footprint.x + d.footprint.w / 2, y: d.footprint.y + d.footprint.d / 2, z: (d.storeys * H) / 2 }, { x: d.footprint.w, y: d.footprint.d, z: d.storeys * H });
  for (let s = 0; s < d.storeys; s++) group(`floor-${s}`, s === 0 ? 'Ground floor' : `Floor ${s}`, 'building', 'structural', { x: d.footprint.x + d.footprint.w / 2, y: d.footprint.y + d.footprint.d / 2, z: s * H + H / 2 }, { x: d.footprint.w, y: d.footprint.d, z: H });
  group('roof', 'Roof', 'building', 'structural', { x: d.footprint.x + d.footprint.w / 2, y: d.footprint.y + d.footprint.d / 2, z: d.storeys * H + 1 }, { x: d.footprint.w, y: d.footprint.d, z: 2 });
  const st = o.structure?.result; const wide = st?.foundation.widthM && st.foundation.widthM > 0 ? st.foundation.widthM : 0.675;
  const wallIds: { id: string; w: Design['walls'][number] }[] = [];
  for (const w of d.walls) {
    const L = w.to - w.from; if (L < 0.05) continue; const m = (w.from + w.to) / 2; const [x, y] = w.dir === 'h' ? [m, w.at] : [w.at, m]; const z0 = w.storey * H; const along = (a: number, b: number) => (w.dir === 'h' ? { x: a, y: b } : { x: b, y: a });
    const holes = d.openings.filter((k) => k.storey === w.storey && k.dir === w.dir && Math.abs(k.at - w.at) < 1e-6 && k.from >= w.from - 1e-6 && k.to <= w.to + 1e-6); const area = Math.max(0, L * H - holes.reduce((s, k) => s + (k.to - k.from) * (k.headM - k.sillM), 0));
    const block = d.blocks.find((b) => w.storey < b.storeys && x >= b.x - 0.02 && x <= b.x + b.w + 0.02 && y >= b.y - 0.02 && y <= b.y + b.d + 0.02); const fin = d.finishes.find((f) => f.block === block?.id)?.walls ?? 'render-white'; const clad = w.external && !isPainted(fin);
    let on = `foundation-${w.id}`;
    if (w.storey === 0) put({ id: on, name: 'Strip foundation', cls: 'structural', kind: 'foundation', parent: 'building', at: { x, y, z: -0.75 }, size: { ...along(L, wide), z: 0.9 }, mix: [['concrete', L * wide * 0.225], ['sandcrete', L * w.thickness * 0.675 * 0.72]], role: 'foundation', known: { size: st ? 'estimated' : 'estimated', structure: 'estimated' }, confidence: st ? 0.6 : 0.45, notes: [st ? `Width from the concept loads (${st.foundation.kind} foundation).` : 'Assumed strip; sized by an engineer from a soil test.'], deps: ['gravity', 'humidity'], on: ['ground'] });
    else on = d.walls.some((k) => k.storey === w.storey - 1 && k.dir === w.dir && Math.abs(k.at - w.at) < 0.05 && k.from < m && k.to > m) ? `wall-${d.walls.find((k) => k.storey === w.storey - 1 && k.dir === w.dir && Math.abs(k.at - w.at) < 0.05 && k.from < m && k.to > m)!.id}` : `slab-${w.storey}`;
    const solid = w.external ? 0.62 : 0.7; // a hollow block's solid share
    const e = put({ id: `wall-${w.id}`, name: w.external ? 'Outside wall' : 'Partition wall', cls: 'structural', kind: 'wall', parent: `floor-${w.storey}`, storey: w.storey, at: { x, y, z: z0 + H / 2 }, size: { ...along(L, w.thickness), z: H }, mix: [['sandcrete', area * (w.thickness - 0.03) * solid, 'design'], ['render', area * 0.03], ...(clad ? [[WALL[fin], area * (fin === 'stone' ? 0.03 : fin === 'brick' ? 0.1 : 0.02), 'design'] as [MatterKey, number, Part['source']]] : [])], role: w.external ? 'load-bearing' : 'non-load-bearing', on: [on], outdoors: w.external, known: { material: 'estimated' }, confidence: 0.8, notes: [`${Math.round(w.thickness * 1000)} mm hollow sandcrete block${clad ? `, ${MATERIALS[fin].label.toLowerCase()} outside` : ', rendered and painted'}; openings taken out.`] });
    wallIds.push({ id: e.id, w });
  }
  for (const b of d.blocks) for (let s = 0; s < b.storeys; s++) {
    const t = s === 0 ? d.slabM : st?.slab.thicknessMm ? st.slab.thicknessMm / 1000 : d.slabM; const a = b.w * b.d; const under = wallIds.filter((k) => k.w.storey === s - 1).map((k) => k.id).slice(0, 4);
    put({ id: by.has(`slab-${s}`) ? `slab-${s}-${b.id}` : `slab-${s}`, name: s === 0 ? `Ground slab, ${b.name}` : `Floor slab, ${b.name}`, cls: 'structural', kind: 'slab', parent: `floor-${s}`, storey: s, at: { x: b.x + b.w / 2, y: b.y + b.d / 2, z: s * H + (s === 0 ? t / 2 : -t / 2) }, size: { x: b.w, y: b.d, z: t }, mix: [['concrete', a * t, 'design'], ['ceramic', a * 0.01], ['steel', a * t * (s === 0 ? 0.002 : 0.009)]], role: 'load-bearing', on: s === 0 ? ['ground'] : under, confidence: 0.7, notes: [s === 0 ? 'Concrete on hardcore, with mesh and tiles.' : `Reinforced concrete${st ? `, ${st.slab.kind} spanning (${st.slab.thicknessMm} mm from the concept loads)` : ''}; an engineer sizes it.`] });
  }
  for (const g of st?.grids ?? []) {
    const b = d.blocks.find((k) => k.id === g.block); if (!b || d.storeys < 2) continue; const cs = (st!.columns.sizeMm || 225) / 1000; let k = 0;
    for (const x of g.xs) for (const y of g.ys) for (let s = 0; s < b.storeys; s++) { if (!d.walls.some((w) => w.storey === s && (w.dir === 'h' ? Math.abs(w.at - y) < 0.2 && x > w.from - 0.2 && x < w.to + 0.2 : Math.abs(w.at - x) < 0.2 && y > w.from - 0.2 && y < w.to + 0.2))) continue; put({ id: `column-${b.id}-${k++}`, name: 'Column', cls: 'structural', kind: 'column', parent: `floor-${s}`, storey: s, at: { x, y, z: s * H + H / 2 }, size: { x: cs, y: cs, z: H }, mix: [['concrete', cs * cs * H], ['steel', cs * cs * H * 0.015]], role: 'frame', loadKn: st!.columns.by.find((q) => q.storey === s)?.loadKn ?? st!.columns.worstLoadKn, on: [s === 0 ? 'ground' : `slab-${s}`], known: { size: 'estimated', structure: 'estimated' }, confidence: 0.5, notes: ['Concept grid and size: the structural engineer sets both.'] }); }
  }
  for (const r of risingStairs(d.rooms)) { const run = stairRun(d.rooms, r, H); const area = [...run.steps, ...(run.landing ? [run.landing] : [])].reduce((s, k) => s + k.w * k.d, 0); put({ id: `stair-${r.id}`, name: run.kind === 'folded' ? 'Folded stair' : 'Straight stair', cls: 'structural', kind: 'stair', parent: `floor-${r.storey}`, storey: r.storey, at: { x: r.x + r.w / 2, y: r.y + r.d / 2, z: r.storey * H + H / 2 }, size: { x: r.w, y: r.d, z: H }, mix: [['concrete', area * 0.22], ['hardwood', area * 0.03], ['steel', 0.004]], collider: 'compound', role: 'load-bearing', on: [`slab-${r.storey}`], confidence: 0.7, notes: [`${run.risers} risers of ${Math.round((H / run.risers) * 1000)} mm.`] }); }
  const planes = roofPlanes(d).filter((p) => !isVerticalPlane(p)); const roofM2 = planes.reduce((s, p) => s + planeArea(p), 0); const topWalls = wallIds.filter((k) => k.w.external && k.w.storey === d.storeys - 1).map((k) => k.id);
  if (roofM2 > 0) {
    const tile = d.roof.finish === 'concrete-tile'; const bx = d.footprint;
    put({ id: 'trusses', name: 'Roof timbers', cls: 'structural', kind: 'truss', parent: 'roof', at: { x: bx.x + bx.w / 2, y: bx.y + bx.d / 2, z: d.storeys * H + 0.8 }, size: { x: bx.w, y: bx.d, z: 1.6 }, mix: [['hardwood', roofM2 * 0.018]], role: 'load-bearing', on: topWalls.slice(0, 6), collider: 'compound', known: { size: 'estimated' }, confidence: 0.55, notes: ['Hardwood trusses or rafters at about 13 kg per m² of slope.'] });
    put({ id: 'covering', name: 'Roof covering', cls: 'architectural', kind: 'roofing', parent: 'roof', at: { x: bx.x + bx.w / 2, y: bx.y + bx.d / 2, z: d.storeys * H + 1 }, size: { x: bx.w + 1, y: bx.d + 1, z: 2 }, mix: tile ? [['concrete', roofM2 * 0.018, 'design']] : [['aluminium', roofM2 * 0.0007, 'design'], ...(d.roof.finish === 'stone-coated' ? [['gravel', roofM2 * 0.0012] as [MatterKey, number]] : [])], collider: 'mesh', role: 'non-load-bearing', on: ['trusses'], outdoors: true, confidence: 0.75, notes: [`${Math.round(roofM2)} m² of ${d.roof.finish.replace('-', ' ')}; sheds rain to the gutters.`] });
  }
  for (const r of d.rooms) { const wet = ['bathroom', 'ensuite', 'wc'].includes(r.kind); put({ id: `ceiling-${r.id}`, name: `Ceiling, ${r.name}`, cls: 'architectural', kind: 'ceiling', parent: `floor-${r.storey}`, storey: r.storey, at: { x: r.x + r.w / 2, y: r.y + r.d / 2, z: (r.storey + 1) * H - d.slabM - 0.02 }, size: { x: r.w, y: r.d, z: 0.012 }, mix: [[wet ? 'pvc' : 'gypsum', r.w * r.d * 0.01]], role: 'suspended', on: [r.storey + 1 < d.storeys ? `slab-${r.storey + 1}` : 'trusses'], joint: { kind: 'attachment', to: r.storey + 1 < d.storeys ? `slab-${r.storey + 1}` : 'trusses', at: { x: r.x + r.w / 2, y: r.y + r.d / 2, z: (r.storey + 1) * H } }, confidence: 0.6 }); }

  // ------------------------------------------------------------------ doors and windows
  const hostOf = (k: Opening) => wallIds.find((q) => q.w.storey === k.storey && q.w.dir === k.dir && Math.abs(q.w.at - k.at) < 1e-6 && k.from >= q.w.from - 1e-6 && k.to <= q.w.to + 1e-6)?.id ?? null;
  for (const k of d.openings) {
    if (k.passage === 'open' || k.passage === 'arch') continue; const w = k.to - k.from, h = k.headM - k.sillM; const m = (k.from + k.to) / 2; const [x, y] = k.dir === 'h' ? [m, k.at] : [k.at, m]; const z = k.storey * H + k.sillM + h / 2; const size = k.dir === 'h' ? { x: w, y: 0.05, z: h } : { x: 0.05, y: w, z: h }; const host = hostOf(k); const room = d.rooms.find((r) => r.id === k.roomId);
    if (k.kind === 'window') put({ id: `window-${k.id}`, name: `Window, ${room?.name ?? ''}`.trim(), cls: 'architectural', kind: 'window', parent: host, storey: k.storey, at: { x, y, z }, size, mix: [['glass', w * h * 0.82 * 0.006], ['aluminium', (w + h) * 2 * 0.0007 + w * h * 0.0004]], physique: 'articulated', body: 'constrained', joint: { kind: k.sillM < 0.3 ? 'prismatic' : 'revolute', to: host ?? 'building', at: { x, y, z }, axis: k.sillM < 0.3 ? (k.dir === 'h' ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 }) : { x: 0, y: 0, z: 1 }, limits: k.sillM < 0.3 ? [0, w / 2] : [0, 1.4] }, outdoors: true, role: 'non-load-bearing', on: host ? [host] : [], behaviour: 'reactive', sim: 'rigid_body', confidence: 0.75, notes: ['6 mm glass in an aluminium frame; opens to let air through.'] });
    else { const hinge = k.dir === 'h' ? { x: k.from, y: k.at, z } : { x: k.at, y: k.from, z }; put({ id: `door-${k.id}`, name: k.label || `Door, ${room?.name ?? ''}`, cls: 'architectural', kind: 'door', parent: host, storey: k.storey, at: { x, y, z }, size, mix: [[k.external ? 'hardwood' : 'board', w * h * (k.external ? 0.042 : 0.022)], ['steel', 0.0004]], physique: 'articulated', body: 'constrained', joint: { kind: 'revolute', to: host ?? 'building', at: hinge, axis: { x: 0, y: 0, z: 1 }, limits: [-1.75, 1.75] }, outdoors: k.external, role: 'non-load-bearing', on: host ? [host] : [], behaviour: 'reactive', sim: 'rigid_body', confidence: 0.7, notes: [k.external ? 'Solid timber leaf on hinges.' : 'Board-faced hollow leaf on hinges.'] }); }
  }
  for (const e of d.elements ?? []) {
    const s = Math.max(0, e.storey); const z0 = s * H; const mk = (name: string, kind: string, h: number, z: number, mix: New['mix'], role: Entity['structure']['role'], notes: string[]) => put({ id: `el-${e.id}`, name, cls: 'architectural', kind, parent: 'building', storey: s, at: { x: e.x + e.w / 2, y: e.y + e.d / 2, z }, size: { x: e.w, y: e.d, z: h }, mix, role, on: e.storey === 0 && kind !== 'canopy' ? ['ground'] : topWalls.slice(0, 1), outdoors: true, collider: 'compound', confidence: 0.6, notes });
    const a = e.w * e.d; const mat = e.material ? WALL[e.material] : 'hardwood';
    if (e.kind === 'porch' || e.kind === 'veranda') mk(e.label ?? 'Porch', e.kind, H - PORCH_DROP_M, z0 + (H - PORCH_DROP_M) / 2, [['concrete', a * 0.3], [mat, a * 0.03]], 'load-bearing', ['Paved floor, posts and a thin roof slab.']);
    else if (e.kind === 'balcony') mk(e.label ?? 'Balcony', 'balcony', 1.3, z0 + 0.4, [['concrete', a * 0.2], ['glass', 2 * (e.w + e.d) * 0.6 * 0.012], ['aluminium', 2 * (e.w + e.d) * 0.0008]], 'cantilever', ['Cantilevered from the floor slab: the engineer checks its deflection.']);
    else if (e.kind === 'planter') mk('Planter', 'planter', e.heightM ?? 0.6, z0 + 0.3, [['concrete', a * 0.15], ['topsoil', a * 0.4]], null, []);
    else mk(e.label ?? e.kind, e.kind, e.heightM ?? 2.4, z0 + (e.heightM ?? 2.4) / 2, [[mat, a * (e.kind === 'pergola' ? 0.05 : e.kind === 'screen' ? 1.1 : e.kind === 'canopy' ? 0.012 : 0.12)]], e.kind === 'canopy' ? 'cantilever' : 'non-load-bearing', []);
  }

  // ------------------------------------------------------------------ what stands in the rooms
  for (let s = 0; s < d.storeys; s++) for (const f of furnishFloor(d, s)) {
    const mx = MIX[f.kind]; const box = f.w * f.d * mx.h; const z0 = s * H + (s === 0 ? d.slabM : 0); const fixed = ['counter', 'toilet', 'shower', 'basin'].includes(f.kind); const room = d.rooms.find((r) => r.id === f.roomId);
    put({ id: `f-${f.id}`, name: `${cap(f.kind.replace(/-/g, ' '))}, ${room?.name ?? ''}`, cls: 'furniture', kind: f.kind, parent: `floor-${s}`, storey: s, at: { x: f.x + f.w / 2, y: f.y + f.d / 2, z: z0 + mx.h / 2 }, size: { x: f.w, y: f.d, z: mx.h }, mix: mx.parts.map(([k, v]) => [k, box * v]), physique: mx.soft ? 'soft' : 'rigid', body: fixed ? 'constrained' : 'sleeping', joint: fixed ? { kind: 'fixed', to: `slab-${s}`, at: { x: f.x + f.w / 2, y: f.y + f.d / 2, z: z0 } } : null, collider: mx.soft ? 'compound' : 'box', com: { x: f.x + f.w / 2, y: f.y + f.d / 2, z: z0 + mx.h * (f.kind === 'fridge' ? 0.42 : f.kind === 'wardrobe' ? 0.45 : 0.38) }, flex: mx.soft ? 0.35 : 0, behaviour: mx.soft ? 'deformable' : fixed ? 'static' : 'dynamic', sim: mx.soft ? 'soft_body' : fixed ? 'none' : 'rigid_body', on: [`slab-${s}`], known: { material: 'estimated', mass: 'estimated' }, confidence: 0.5, notes: [`${mx.note}. A typical piece of this size, not one you own.`] });
  }
  for (const r of d.rooms) if (['bedroom', 'master', 'living', 'lounge', 'living-kitchen'].includes(r.kind)) { const z = (r.storey + 1) * H - d.slabM; put({ id: `fan-${r.id}`, name: `Ceiling fan, ${r.name}`, cls: 'mechanical', kind: 'ceiling-fan', parent: `ceiling-${r.id}`, storey: r.storey, at: { x: r.x + r.w / 2, y: r.y + r.d / 2, z: z - 0.35 }, size: { x: 1.3, y: 1.3, z: 0.4 }, mix: [['steel', 0.0005], ['aluminium', 0.0006], ['copper', 0.0001]], physique: 'articulated', body: 'kinematic', joint: { kind: 'revolute', to: `ceiling-${r.id}`, at: { x: r.x + r.w / 2, y: r.y + r.d / 2, z }, axis: { x: 0, y: 0, z: 1 } }, collider: 'cylinder', role: 'suspended', on: [`ceiling-${r.id}`], behaviour: 'reactive', confidence: 0.6, notes: ['Hung from the structure above, not the ceiling board.'] }); }

  // ------------------------------------------------------------------ services
  if (o.services) {
    group('services', 'Building services', 'building', 'mechanical', by.get('building')!.at, by.get('building')!.size);
    const M: Record<string, [MatterKey, number][]> = { tank: [['hdpe', 0.03], ['water', 0.8]], 'ground-tank': [['hdpe', 0.03], ['water', 0.7]], stand: [['steel', 0.12]], septic: [['concrete', 0.3], ['water', 0.45]], soakaway: [['sandcrete', 0.25], ['gravel', 0.4]], chamber: [['sandcrete', 0.4]], borehole: [['pvc', 0.2]], heater: [['steel', 0.03], ['water', 0.75], ['foam', 0.1]], panel: [['glass', 0.08], ['aluminium', 0.05], ['plastic', 0.06]], battery: [['battery', 0.35]], generator: [['steel', 0.04], ['electronics', 0.3]], indoor: [['plastic', 0.1], ['copper', 0.006], ['aluminium', 0.02]], outdoor: [['steel', 0.015], ['copper', 0.01], ['aluminium', 0.03]] };
    for (const i of o.services.items) {
      if (['light', 'socket', 'detector', 'diffuser'].includes(i.kind)) continue; const round = i.shape !== 'box' ? Math.PI / 4 : 1; const box = i.w * i.d * i.h * round; const mix = (M[i.kind] ?? [['electronics', 0.4]]).map(([k, v]) => [k, box * v] as [MatterKey, number]); const buried = i.z < 0; const cls: EntityClass = i.system === 'power' || i.system === 'light' ? 'electrical' : i.system === 'cooling' || i.system === 'air' ? 'mechanical' : 'plumbing';
      put({ id: `s-${i.id}`, name: i.label, cls, kind: i.kind, parent: 'services', at: { x: i.x, y: i.y, z: i.z }, size: { x: i.w, y: i.d, z: i.h }, mix, body: 'constrained', joint: { kind: 'fixed', to: buried || i.z < 1.2 ? 'ground' : i.kind === 'panel' ? 'covering' : i.kind === 'tank' ? 'services' : 'building', at: { x: i.x, y: i.y, z: i.z - i.h / 2 } }, collider: i.shape === 'box' ? 'box' : 'cylinder', on: [buried || i.z < 1.2 ? 'ground' : i.kind === 'panel' ? 'covering' : 'building'], outdoors: ['tank', 'stand', 'panel', 'outdoor', 'generator', 'borehole', 'meter', 'chamber'].includes(i.kind), known: { size: 'estimated', mass: 'estimated' }, confidence: 0.5, notes: [i.detail, ...(i.kind === 'tank' ? ['Weight when nearly full: the stand must carry it.'] : [])].filter(Boolean) });
    }
  }

  // ------------------------------------------------------------------ the garden
  if (o.landscape) {
    group('garden', 'Garden and grounds', 'world', 'vegetation', mid, { x: W, y: D, z: 6 });
    for (const i of o.landscape.items) {
      const a = i.w * i.d; const x = i.x + i.w / 2, y = i.y + i.d / 2; const base = { id: `g-${i.id}`, parent: 'garden', outdoors: true } as const;
      if (i.kind === 'lawn') put({ ...base, name: 'Lawn', cls: 'vegetation', kind: 'grass', at: { x, y, z: 0.03 }, size: { x: i.w, y: i.d, z: 0.06 }, mix: [['grass', a * 0.04 * 0.3], ['topsoil', a * 0.1]], physique: 'procedural', flex: 0.9, system: 'biological', behaviour: 'procedural', sim: 'procedural', deps: ['gravity', 'wind', 'rain', 'sunlight', 'humidity'], collider: 'heightfield', on: ['ground'], confidence: 0.6, notes: ['Blades bend with the wind; the ground under them drinks the rain.'] });
      else if (i.kind === 'paving') put({ ...base, name: i.label, cls: 'architectural', kind: 'paving', at: { x, y, z: 0 }, size: { x: i.w, y: i.d, z: 0.1 }, mix: i.material === 'gravel' ? [['gravel', a * 0.08, 'design']] : [['paver', a * 0.06, 'design'], ['gravel', a * 0.05]], physique: i.material === 'gravel' ? 'granular' : 'rigid', on: ['ground'], behaviour: 'reactive', confidence: 0.75, notes: [i.material === 'gravel' ? 'Loose: shifts underfoot and lets rain through.' : 'Sheds rain; darker and smoother when wet.'] });
      else if (i.kind === 'fence') put({ ...base, name: i.label, cls: 'architectural', kind: 'fence', at: { x, y, z: (i.heightM ?? 2.1) / 2 }, size: { x: i.w, y: i.d, z: i.heightM ?? 2.1 }, mix: [['sandcrete', a * (i.heightM ?? 2.1) * 0.65, 'design'], ['render', Math.max(i.w, i.d) * (i.heightM ?? 2.1) * 0.03], ...(i.railing ? [['steel', Math.max(i.w, i.d) * 0.004] as [MatterKey, number]] : [])], role: 'non-load-bearing', on: ['ground'], confidence: 0.75 });
      else if (i.kind === 'gate') { const h = i.heightM ?? 2.1; put({ ...base, name: i.label, cls: 'architectural', kind: 'gate', at: { x, y, z: h / 2 }, size: { x: i.w, y: 0.06, z: h }, mix: [['steel', i.w * h * 0.0045, 'design']], physique: 'articulated', body: 'constrained', joint: { kind: /Sliding/.test(i.label) ? 'prismatic' : 'revolute', to: 'ground', at: { x: i.x, y, z: h / 2 }, axis: /Sliding/.test(i.label) ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 }, limits: /Sliding/.test(i.label) ? [0, i.w] : [0, 1.6] }, on: ['ground'], behaviour: 'reactive', sim: 'rigid_body', confidence: 0.7 }); }
      else if (i.kind === 'pool') put({ ...base, name: 'Swimming pool', cls: 'water', kind: 'pool', at: { x, y, z: -0.7 }, size: { x: i.w, y: i.d, z: 1.5 }, mix: [['water', a * 1.4, 'design'], ['concrete', (a + 2 * (i.w + i.d) * 1.5) * 0.2], ['ceramic', (a + 2 * (i.w + i.d) * 1.5) * 0.008]], physique: 'fluid', flex: 1, system: 'hydrological', behaviour: 'dynamic', sim: 'fluid', deps: ['gravity', 'wind', 'rain', 'sunlight', 'temperature'], collider: 'box', on: ['ground'], known: { size: 'estimated' }, confidence: 0.65, notes: ['1.4 m deep assumed. Light things float in it: what floats pushes aside its own weight of water.'] });
      else if (i.kind === 'tree' || i.kind === 'palm') {
        const palm = i.kind === 'palm'; const h = i.heightM ?? (palm ? 6 : 7); const dbh = palm ? 0.28 : 0.045 * i.w + 0.06; const trunkV = Math.PI * (dbh / 2) ** 2 * h * (palm ? 0.75 : 0.42); const crownV = palm ? 0 : trunkV * 0.55; const leafKg = palm ? 60 : 4.2 * i.w * i.w; const leafV = leafKg / MATTER.leaf.density;
        const t = put({ ...base, name: palm ? 'Palm' : 'Shade tree', cls: 'vegetation', kind: i.kind, at: { x, y, z: h / 2 }, size: { x: i.w, y: i.d, z: h }, mix: [['greenwood', trunkV + crownV], ['leaf', leafV]], physique: 'procedural', body: 'constrained', joint: { kind: 'fixed', to: 'ground', at: { x, y, z: 0 } }, collider: 'capsule', com: { x, y, z: h * (palm ? 0.52 : 0.5) }, flex: palm ? 0.5 : 0.3, dragArea: palm ? 5 : 0.5 * i.w * h * 0.6, system: 'biological', behaviour: 'reactive', sim: 'procedural', deps: ['gravity', 'wind', 'rain', 'sunlight', 'humidity'], on: ['ground'], known: { size: 'verified', material: 'estimated', mass: 'estimated' }, confidence: 0.45, notes: ['Mass from a general height and trunk-width rule; species not chosen.'] });
        // Its parts answer the wind differently: the trunk hardly, the branches more, the leaves at once.
        put({ id: `g-${i.id}-trunk`, name: 'Trunk', cls: 'vegetation', kind: 'trunk', parent: t.id, at: { x, y, z: h * 0.3 }, size: { x: dbh, y: dbh, z: h * (palm ? 0.9 : 0.5) }, mix: [], collider: 'capsule', flex: palm ? 0.25 : 0.04, system: 'biological', behaviour: 'reactive', sim: 'procedural', outdoors: true, known: { mass: 'unknown' }, confidence: 0.4 });
        put({ id: `g-${i.id}-crown`, name: palm ? 'Fronds' : 'Branches and leaves', cls: 'vegetation', kind: 'crown', parent: t.id, at: { x, y, z: h * 0.75 }, size: { x: i.w, y: i.d, z: h * 0.5 }, mix: [], collider: 'sphere', flex: 0.85, physique: 'soft', system: 'biological', behaviour: 'deformable', sim: 'procedural', outdoors: true, deps: ['wind', 'rain', 'sunlight'], known: { mass: 'unknown' }, confidence: 0.4 });
      } else if (i.kind === 'shrub' || i.kind === 'hedge' || i.kind === 'bed') put({ ...base, name: i.label, cls: 'vegetation', kind: i.kind === 'bed' ? 'flower-bed' : i.kind, at: { x, y, z: 0.4 }, size: { x: i.w, y: i.d, z: i.heightM ?? 0.8 }, mix: [['greenwood', a * 0.006], ['leaf', a * 0.004], ...(i.kind === 'bed' ? [['topsoil', a * 0.15] as [MatterKey, number]] : [])], physique: 'procedural', flex: 0.7, system: 'biological', behaviour: 'reactive', sim: 'procedural', deps: ['gravity', 'wind', 'rain', 'sunlight', 'humidity'], collider: 'compound', on: ['ground'], confidence: 0.45 });
      else if (i.kind === 'gazebo') put({ ...base, name: 'Gazebo', cls: 'architectural', kind: 'gazebo', at: { x, y, z: 1.5 }, size: { x: i.w, y: i.d, z: 3 }, mix: [['hardwood', a * 0.06], ['paver', a * 0.06]], role: 'load-bearing', on: ['ground'], collider: 'compound', confidence: 0.6 });
      else if (i.kind === 'light') put({ ...base, name: 'Garden light', cls: 'light', kind: 'lamp', at: { x, y, z: 0.45 }, size: { x: 0.14, y: 0.14, z: 0.9 }, mix: [['aluminium', 0.0009], ['glass', 0.0003]], body: 'constrained', joint: { kind: 'fixed', to: 'ground', at: { x, y, z: 0 } }, on: ['ground'], confidence: 0.6 });
    }
  }
  const findings = checkScene(d, list, by);
  const physical = list.filter((e) => e.kind !== 'group' && !['ground', 'air', 'sun'].includes(e.id)); const byClass: PhysicalScene['totals']['byClass'] = {};
  for (const e of physical) { const k = (byClass[e.cls] ??= { n: 0, massT: 0 }); k.n++; k.massT = r3(k.massT + e.massKg / 1000); }
  return { version: 'scene.v1', units: 'm, kg, s', gravity: GRAVITY_MS2, designId: d.id, entities: list, findings, totals: { massT: Math.round(physical.reduce((s, e) => s + e.massKg, 0) / 100) / 10, entities: physical.length, natural: physical.filter((e) => e.tags.origin === 'natural').length, manufactured: physical.filter((e) => e.tags.origin === 'manufactured').length, byClass } };
}
const v3 = (v: V3): V3 => ({ x: r3(v.x), y: r3(v.y), z: r3(v.z) });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
function originOf(parts: Part[]): Origin { const o = new Set(parts.filter((p) => p.share > 0.03).map((p) => MATTER[p.material].origin)); if (!o.size) return 'manufactured'; if (o.size === 1) return [...o][0]!; return o.has('manufactured') && (o.has('natural') || o.has('modified_natural')) ? 'hybrid' : [...o][0]!; }

/** Looks for things that could not be so. */
function checkScene(d: Design, list: Entity[], by: Map<string, Entity>): Finding[] {
  const out: Finding[] = []; const add = (severity: FindingLevel, code: string, text: string, ids: string[]) => out.push({ severity, code, text, ids });
  const real = list.filter((e) => e.kind !== 'group');
  for (const e of real) {
    if (!(e.size.x > 0 && e.size.y > 0 && e.size.z > 0) || ![e.at.x, e.at.y, e.at.z].every(Number.isFinite)) add('problem', 'collider', `${e.name} has no usable shape.`, [e.id]);
    if (['static', 'sleeping', 'dynamic', 'constrained'].includes(e.body) && !e.structure.supportedBy.length && !e.joint && !['ground', 'air', 'sun'].includes(e.id) && e.cls !== 'vegetation' && e.parent !== null && !e.parent.startsWith('g-')) add('problem', 'floating', `${e.name} has nothing holding it up.`, [e.id]);
    for (const s of e.structure.supportedBy) if (!by.has(s)) add('warning', 'support', `${e.name} is said to stand on something that is not in the scene.`, [e.id]);
    if (e.joint && !by.has(e.joint.to)) add('problem', 'attachment', `${e.name} is attached to something that is not in the scene.`, [e.id]);
    const u = USUAL[e.kind]; if (u && e.massKg > 0 && e.known.mass !== 'verified' && (e.massKg < u[0] * 0.6 || e.massKg > u[1] * 1.6)) add('warning', 'mass', `${e.name} works out at ${Math.round(e.massKg)} kg; ${u[0]} to ${u[1]} kg is usual.`, [e.id]);
    if (e.kind !== 'group' && e.parts.length && (e.densityKgM3 < 0.5 || e.densityKgM3 > 12000)) add('problem', 'density', `${e.name} has an impossible density.`, [e.id]);
    if (e.body === 'sleeping' && !stable(e)) add('warning', 'tipping', `${e.name} would tip over: its weight is outside its base.`, [e.id]);
    if (e.kind === 'ceiling-fan' && e.joint?.kind !== 'revolute') add('problem', 'attachment', `${e.name} does not turn on anything.`, [e.id]);
  }
  // Furniture standing in walls or in other furniture.
  const loose = real.filter((e) => e.cls === 'furniture'); const walls = real.filter((e) => e.kind === 'wall');
  for (const a of loose) {
    for (const b of loose) if (a.id < b.id && a.storey === b.storey && overlap(a, b) > 0.04) add('problem', 'intersection', `${a.name} and ${b.name} are in the same place.`, [a.id, b.id]);
    for (const w of walls) if (w.storey === a.storey && overlap(a, w) > 0.1) add('problem', 'intersection', `${a.name} stands inside a wall.`, [a.id, w.id]);
  }
  // Trees too near the house for their crowns and roots, and planted like soldiers.
  const trees = real.filter((e) => e.kind === 'tree' || e.kind === 'palm');
  for (const t of trees) { const gap = Math.min(...d.blocks.map((b) => Math.hypot(Math.max(b.x - t.at.x, 0, t.at.x - b.x - b.w), Math.max(b.y - t.at.y, 0, t.at.y - b.y - b.d)))); if (gap < (t.kind === 'palm' ? 1 : 1.8)) add('warning', 'planting', `${t.name} stands ${gap.toFixed(1)} m from the house: roots and branches will reach it.`, [t.id]); }
  const gaps = trees.map((t) => Math.min(...trees.filter((q) => q !== t).map((q) => Math.hypot(q.at.x - t.at.x, q.at.y - t.at.y)))).filter(Number.isFinite); if (gaps.length > 5 && Math.max(...gaps) - Math.min(...gaps) < 0.2) add('note', 'pattern', 'The trees are spaced like a fence; nature is less even.', trees.map((t) => t.id));
  const bal = real.filter((e) => e.kind === 'balcony' && Math.min(e.size.x, e.size.y) > 1.6); for (const e of bal) add('note', 'cantilever', `${e.name} reaches out ${Math.min(e.size.x, e.size.y).toFixed(1)} m: an engineer must check it.`, [e.id]);
  const tank = real.find((e) => e.kind === 'tank'); if (tank) add('note', 'load', `The full overhead tank weighs about ${(tank.massKg / 1000).toFixed(1)} tonnes on its stand.`, [tank.id]);
  add('note', 'limits', 'Real-time physics shows how things move. It does not show that a structure is safe: that needs an engineer, and finite element analysis where stresses matter.', []);
  return out;
}
function overlap(a: Entity, b: Entity) { const ox = Math.min(a.at.x + a.size.x / 2, b.at.x + b.size.x / 2) - Math.max(a.at.x - a.size.x / 2, b.at.x - b.size.x / 2), oy = Math.min(a.at.y + a.size.y / 2, b.at.y + b.size.y / 2) - Math.max(a.at.y - a.size.y / 2, b.at.y - b.size.y / 2); return Math.min(ox, oy); }

// ------------------------------------------------------------------ how things answer the world

/** Upright on its own base: the weight falls inside it, with a tenth to spare. */
export function stable(e: Entity, sidewaysN = 0): boolean {
  const base = Math.min(e.size.x, e.size.y) / 2; const off = Math.hypot(e.centreOfMass.x - e.at.x, e.centreOfMass.y - e.at.y); const h = e.centreOfMass.z - (e.at.z - e.size.z / 2);
  return e.weightN * (base * 0.9 - off) >= sidewaysN * h;
}
export const airDensity = (c: number) => 353.05 / (273.15 + c);
/** Force of a wind on a thing (N), as a bluff body. */
export const windForce = (e: Entity, env: Environment, gust = 0) => 0.5 * airDensity(env.temperatureC) * (env.windMs * (1 + gust)) ** 2 * 1.15 * e.dragArea;
/** Grip left on a surface in the rain. */
export const gripOn = (k: MatterKey, wetness: number) => { const m: Matter = MATTER[k]; return m.friction.static * (1 - (1 - m.wet.grip) * Math.min(1, wetness)); };
/** The wind that would start a loose thing sliding or tip it over (m/s). */
export function windToMove(e: Entity, env: Environment, on: MatterKey = 'ceramic'): { slideMs: number; tipMs: number } {
  const per = 0.5 * airDensity(env.temperatureC) * 1.15 * Math.max(0.01, e.dragArea); const grip = Math.min(e.friction.static, gripOn(on, env.wetness)) * e.weightN; const h = Math.max(0.05, e.size.z / 2); const base = Math.min(e.size.x, e.size.y) / 2;
  return { slideMs: Math.round(Math.sqrt(grip / per) * 10) / 10, tipMs: Math.round(Math.sqrt((e.weightN * base) / (per * h)) * 10) / 10 };
}
/** Whether it floats in fresh water, and how much of its material would be under (its own solid volume: open things fill with water). */
export function floats(e: Entity): { floats: boolean; submerged: number } { const rho = e.volumeM3 > 0 ? e.massKg / e.volumeM3 : 9999; return { floats: rho < MATTER.water.density, submerged: Math.min(1, Math.round((rho / MATTER.water.density) * 100) / 100) }; }
/** Surface wetness over time: rain wets in minutes, sun, wind and dry air dry it. */
export function stepWetness(env: Environment, seconds: number): number {
  const wet = env.rainMmH > 0 ? Math.min(1, env.rainMmH / 12) / 90 : 0; const dry = ((1 - env.humidityPct / 100) * 0.6 + 0.1) * (0.4 + env.windMs * 0.15) * (0.5 + (1 - env.cloud)) / 1000;
  return Math.min(1, Math.max(0, env.wetness + (wet - (env.rainMmH > 0 ? 0 : dry)) * seconds));
}
/** How far something bends and sways (0 to 1), and how fast, in this wind. */
export function sway(e: Pick<Entity, 'flex' | 'size'>, env: Environment): { lean: number; hz: number } { const q = env.windMs * env.windMs; return { lean: Math.min(1, (e.flex * q) / 140), hz: Math.max(0.15, 1.6 / Math.sqrt(Math.max(0.4, e.size.z))) * (0.6 + 0.4 * e.flex) }; }
/** How far one can see (m), from rain and damp air. */
export const visibilityM = (env: Environment) => Math.round(Math.min(40000, env.rainMmH > 0 ? 3900 * env.rainMmH ** -0.5 * 4 : env.humidityPct > 95 ? 900 : 40000 - 300 * Math.max(0, env.humidityPct - 60)));

/** What a point touches: the smallest thing that holds it. */
export function entityAt(scene: PhysicalScene, p: V3, slack = 0.06): Entity | null {
  let best: Entity | null = null, bv = Infinity;
  for (const e of scene.entities) { if (e.kind === 'group' || e.id === 'air' || e.id === 'sun') continue; if (Math.abs(p.x - e.at.x) > e.size.x / 2 + slack || Math.abs(p.y - e.at.y) > e.size.y / 2 + slack || Math.abs(p.z - e.at.z) > e.size.z / 2 + slack) continue; const v = e.size.x * e.size.y * e.size.z; if (v < bv) { bv = v; best = e; } }
  return best;
}
