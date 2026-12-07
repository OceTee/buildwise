/**
 * The design as physical things: every wall, door, chair, tree and tank as an entity with its materials, mass, joints,
 * supports and weather. Nothing is measured: sizes are `verified` against the design, masses `calculated` from reference
 * densities, the rest `estimated` with a note and a confidence. Not a structural analysis (see `structure.ts`).
 */
import { MATERIALS, PORCH_DROP_M, isVerticalPlane, planeArea, roofPlanes, type Design, type MaterialKey, type Opening } from './design';
import { furnishFloor, type FurnishingKind } from './furnishing';
import { isPainted } from './finishes';
import type { Landscape } from './landscape';
import { GRAVITY_MS2, MATTER, type Matter, type MatterKey, type Origin } from './matter';
import type { ServicesLayout } from './services-layout';
import { risingStairs, stairRun } from './stairs';
import type { StructurePlan } from './structure';
import { r3, sumOf } from './num';

export type EntityClass = 'structural' | 'architectural' | 'mechanical' | 'electrical' | 'plumbing' | 'furniture' | 'vegetation' | 'terrain' | 'water' | 'atmosphere'
  | 'light' | 'loose';
export type Physique = 'rigid' | 'soft' | 'fluid' | 'gas' | 'articulated' | 'granular' | 'procedural';
export type BodyState = 'static' | 'dynamic' | 'kinematic' | 'sleeping' | 'constrained';
export type Known = 'verified' | 'calculated' | 'estimated' | 'unknown';
export type Dependency = 'gravity' | 'wind' | 'rain' | 'sunlight' | 'temperature' | 'humidity';
export interface V3 { x: number; y: number; z: number }
export interface Part { material: MatterKey; volumeM3: number; massKg: number; share: number;
  source: 'design' | 'reference_database' | 'inferred' | 'user_defined' }
export interface Joint { kind: 'fixed' | 'revolute' | 'prismatic' | 'spherical' | 'attachment'; to: string; at: V3; axis?: V3; limits?: [number, number] }
export interface Collider { shape: 'box' | 'sphere' | 'cylinder' | 'capsule' | 'compound' | 'heightfield' | 'mesh'; size: V3 }
export interface Entity {
  id: string; name: string; cls: EntityClass; kind: string; parent: string | null; children: string[]; storey: number | null;
  /** Middle of the thing (plan metres, z up), its size along plan x, plan y and up, and its turn about the vertical (radians). */
  at: V3; size: V3; turn: number;
  parts: Part[]; volumeM3: number; massKg: number; weightN: number; densityKgM3: number;
  centreOfMass: V3; /** Principal moments about the centre of mass (kg·m²): about plan x, plan y and the vertical. */ inertia: V3;
  friction: { static: number; dynamic: number; rolling: number }; restitution: number; linearDamping: number; angularDamping: number;
    hardnessMohs: number | null;
  physique: Physique; body: BodyState; joint: Joint | null; collider: Collider;
  /** How it bends or moves: 0 is stone-stiff, 1 is as loose as a leaf. */
  flex: number; dragArea: number;
  tags: {
    origin: Origin; physical_state: Matter['state']; environmental_system: 'geological' | 'biological' | 'hydrological' | 'atmospheric' | null;
    behaviour: 'static' | 'dynamic' | 'procedural' | 'deformable' | 'reactive';
      simulation_type: 'rigid_body' | 'soft_body' | 'fluid' | 'particle' | 'volumetric' | 'procedural' | 'none';
    environmental_dependencies: Dependency[]; material_source: 'verified' | 'inferred' | 'reference_database' | 'user_defined'; confidence_score: number;
  };
  structure: { role: 'load-bearing' | 'non-load-bearing' | 'foundation' | 'frame' | 'suspended' | 'cantilever' | null; supportedBy: string[];
    loadKn: number | null };
  known: { size: Known; material: Known; mass: Known; inertia: Known; structure: Known };
  notes: string[];
  /** Outdoors: the weather reaches it. */
  outdoors: boolean;
}
export interface Environment {
  gravity: number; latitude: number; day: number; hour: number; temperatureC: number; humidityPct: number; windMs: number; windFrom: number; gust: number;
    rainMmH: number;
  cloud: number; wetness: number;
}
export const CALM: Environment = { gravity: GRAVITY_MS2, latitude: 7.5, day: 80, hour: 10, temperatureC: 30, humidityPct: 70, windMs: 2.5, windFrom: 225,
  gust: 0.35, rainMmH: 0, cloud: 0.4, wetness: 0 };
export type FindingLevel = 'problem' | 'warning' | 'note';
export interface Finding { severity: FindingLevel; code: string; text: string; ids: string[] }
export interface PhysicalScene {
  version: 'scene.v1'; units: 'm, kg, s'; gravity: number; designId: string; entities: Entity[]; findings: Finding[];
  totals: { massT: number; entities: number; natural: number; manufactured: number; byClass: Partial<Record<EntityClass, { n: number; massT: number }>> };
}
/** A person's own corrections, by entity id. */
export type Overrides = Record<string, { massKg?: number; material?: MatterKey; note?: string }>;

const BIO = { system: 'biological', behaviour: 'reactive', sim: 'procedural' } as const;
/** Doors, windows and gates: they swing or slide on what holds them. */
const HUNG = { physique: 'articulated', body: 'constrained', behaviour: 'reactive', sim: 'rigid_body' } as const;
const LIVING: Dependency[] = ['gravity', 'wind', 'rain', 'sunlight', 'humidity'];
const SERVICE_CLASS: Partial<Record<string, EntityClass>> = { power: 'electrical', light: 'electrical', cooling: 'mechanical', air: 'mechanical' };
const WALL: Record<MaterialKey, MatterKey> = {
  'render-white': 'render', 'render-cream': 'render', 'render-sand': 'render', 'render-grey': 'render', 'render-charcoal': 'render', stone: 'stone',
    brick: 'brick',
  timber: 'hardwood', concrete: 'concrete', 'metal-dark': 'aluminium', 'tile-terracotta': 'ceramic',
};

type Mix = [MatterKey, number, Part['source']?][];
/** All an entity needs beyond its id, name, class, kind, parent, place, size and materials (`put`'s first arguments). */
interface New {
  storey?: number | null; turn?: number; physique?: Physique; body?: BodyState; joint?: Joint | null; collider?: Collider['shape']; flex?: number;
    dragArea?: number; com?: V3;
  system?: Entity['tags']['environmental_system']; behaviour?: Entity['tags']['behaviour']; sim?: Entity['tags']['simulation_type']; deps?: Dependency[];
  role?: Entity['structure']['role']; loadKn?: number | null; known?: Partial<Entity['known']>; confidence?: number; notes?: string[]; outdoors?: boolean;
    on?: string[];
}

/** Furniture as reference mixtures: what share of the box each thing fills with which material. */
const m = (h: number, parts: [MatterKey, number][], note: string, soft?: boolean) => ({ h, parts, note, soft });
const MIX: Record<FurnishingKind, ReturnType<typeof m>> = {
  bed: m(0.6, [['hardwood', 0.028], ['foam', 0.36], ['fabric', 0.02], ['steel', 0.0008]], 'Timber base, sprung foam mattress, bedding', true),
  sofa: m(0.8, [['hardwood', 0.028], ['foam', 0.5], ['fabric', 0.02]], 'Timber frame, foam and cloth', true),
  armchair: m(0.8, [['hardwood', 0.03], ['foam', 0.5], ['fabric', 0.02]], 'Timber frame, foam and cloth', true),
  'coffee-table': m(0.41, [['hardwood', 0.13]], 'Solid timber top and shelf'),
  'tv-unit': m(1.2, [['board', 0.055], ['electronics', 0.03]], 'Board cabinet and a television'),
  'side-table': m(0.95, [['hardwood', 0.07], ['steel', 0.001]], 'Timber drawers and a lamp'),
  wardrobe: m(2.3, [['board', 0.075], ['fabric', 0.05]], 'Board carcass, partly full of clothes'),
  'dining-table': m(0.75, [['hardwood', 0.05], ['foam', 0.01], ['fabric', 0.004]], 'Table and its chairs'),
  counter: m(0.9, [['board', 0.1], ['stone', 0.035], ['ceramic', 0.01]], 'Cabinets under a stone worktop'),
  fridge: m(1.8, [['steel', 0.0045], ['plastic', 0.035], ['foam', 0.12], ['electronics', 0.01]], 'Steel and plastic shell, insulated'),
  toilet: m(0.78, [['ceramic', 0.075], ['plastic', 0.01], ['water', 0.02]], 'Vitreous china with a full cistern'),
  shower: m(2.1, [['ceramic', 0.02], ['glass', 0.006], ['steel', 0.0006]], 'Tray, glass screen and fittings'),
  basin: m(0.9, [['ceramic', 0.05], ['board', 0.06], ['steel', 0.001]], 'Basin on a vanity'),
  desk: m(0.76, [['board', 0.05], ['electronics', 0.005], ['steel', 0.001]], 'Desk, chair and a computer'),
  'gaming-desk': m(1.2, [['board', 0.035], ['electronics', 0.02], ['steel', 0.001]], 'Desk, screen and computer'),
  'training-bench': m(1.1, [['steel', 0.012], ['foam', 0.05]], 'Steel frame, padded bench'),
};
/** What a whole thing of each kind weighs in ordinary life (kg), for catching nonsense. */
const USUAL: Record<string, [number, number]> = {
  bed: [35, 220], sofa: [35, 160], armchair: [18, 80], 'coffee-table': [10, 90], 'tv-unit': [25, 140], 'side-table': [4, 45], wardrobe: [50, 420],
    'dining-table': [35, 220],
  counter: [30, 900], fridge: [50, 130], toilet: [25, 65], shower: [20, 130], basin: [15, 140], desk: [18, 130], 'gaming-desk': [20, 160],
    'training-bench': [20, 200],
  door: [12, 110], window: [8, 400], tank: [200, 12000], panel: [18, 40], indoor: [7, 25], outdoor: [20, 110],
};
/** Service items by kind as reference mixtures of their box. */
const SERVICE_MIX: Record<string, [MatterKey, number][]> = {
  tank: [['hdpe', 0.03], ['water', 0.8]], 'ground-tank': [['hdpe', 0.03], ['water', 0.7]], stand: [['steel', 0.12]],
    septic: [['concrete', 0.3], ['water', 0.45]],
  soakaway: [['sandcrete', 0.25], ['gravel', 0.4]], chamber: [['sandcrete', 0.4]], borehole: [['pvc', 0.2]],
    heater: [['steel', 0.03], ['water', 0.75], ['foam', 0.1]],
  panel: [['glass', 0.08], ['aluminium', 0.05], ['plastic', 0.06]], battery: [['battery', 0.35]], generator: [['steel', 0.04], ['electronics', 0.3]],
  indoor: [['plastic', 0.1], ['copper', 0.006], ['aluminium', 0.02]], outdoor: [['steel', 0.015], ['copper', 0.01], ['aluminium', 0.03]],
};

export function physicalScene(d: Design, o: { landscape?: Landscape | null; services?: ServicesLayout | null; structure?: StructurePlan | null;
  overrides?: Overrides } = {}): PhysicalScene {
  const list: Entity[] = []; const by = new Map<string, Entity>(); const H = d.storeyHeightM;
  const put = (id: string, name: string, cls: EntityClass, kind: string, parent: string | null, at: V3, s: V3, given: Mix, e: New = {}): Entity => {
    const over = o.overrides?.[id];
    const mix: Mix = over?.material && given.length ? [[over.material, sumOf(given, (x) => x[1]), 'user_defined']] : given;
    const total = sumOf(mix, ([k, v]) => MATTER[k].density * v); const vol = sumOf(mix, ([, v]) => v); const mass = over?.massKg ?? total;
    const parts = mix.map(([material, v, source]): Part => ({
      material, volumeM3: r3(v), massKg: r3(MATTER[material].density * v), share: total ? r3((MATTER[material].density * v) / total) : 0,
        source: source ?? 'reference_database',
    }));
    // Friction, bounce and hardness are the heaviest material's.
    const main: Matter = MATTER[(parts.length ? [...parts].sort((a, b) => b.massKg - a.massKg)[0]!.material : 'air')];
    const body = e.body ?? 'static'; const soft = e.physique === 'soft';
    const ent: Entity = {
      id, name, cls, kind, parent, children: [], storey: e.storey ?? null, at: v3(at), size: v3(s), turn: e.turn ?? 0,
      parts, volumeM3: r3(vol), massKg: r3(mass), weightN: r3(mass * GRAVITY_MS2), densityKgM3: vol > 0 ? Math.round(mass / vol) : 0,
        centreOfMass: v3(e.com ?? at),
      inertia: xyz(r3((mass * (s.y * s.y + s.z * s.z)) / 12), r3((mass * (s.x * s.x + s.z * s.z)) / 12), r3((mass * (s.x * s.x + s.y * s.y)) / 12)),
      friction: main.friction, restitution: main.restitution, linearDamping: soft ? 0.3 : 0.02, angularDamping: soft ? 0.5 : 0.05,
        hardnessMohs: main.hardnessMohs,
      physique: e.physique ?? 'rigid', body, joint: e.joint ?? null, collider: { shape: e.collider ?? 'box', size: v3(s) }, flex: e.flex ?? 0,
      dragArea: r3(e.dragArea ?? Math.max(s.x, s.y) * s.z * 1.1),
      tags: {
        origin: originOf(parts), physical_state: main.state, environmental_system: e.system ?? null,
        behaviour: e.behaviour ?? (body === 'dynamic' || body === 'sleeping' ? 'dynamic' : 'static'),
          simulation_type: e.sim ?? (body === 'static' ? 'none' : 'rigid_body'),
        environmental_dependencies: e.deps ?? (e.outdoors ? ['gravity', 'wind', 'rain', 'sunlight'] : ['gravity']),
        material_source: over?.material ? 'user_defined' : 'reference_database', confidence_score: e.confidence ?? 0.85,
      },
      structure: { role: e.role ?? null, supportedBy: e.on ?? [], loadKn: e.loadKn ?? null },
      known: {
        size: 'verified', material: 'estimated', mass: 'calculated', inertia: 'estimated', structure: e.role ? 'estimated' : 'unknown', ...(e.known ?? {}),
        ...(over?.massKg !== undefined ? { mass: 'verified' as const } : {}), ...(over?.material ? { material: 'verified' as const } : {}),
      },
      notes: [...(e.notes ?? []), ...(over ? [over.note ?? 'Corrected by you'] : [])], outdoors: e.outdoors ?? false,
    };
    list.push(ent); by.set(id, ent);
    if (parent && by.has(parent)) by.get(parent)!.children.push(id);
    return ent;
  };
  const group = (id: string, name: string, parent: string | null, cls: EntityClass, at: V3, size: V3) =>
    put(id, name, cls, 'group', parent, at, size, [], { known: { material: 'unknown', mass: 'unknown', inertia: 'unknown' }, confidence: 1 });
  const W = d.plot.widthM, D = d.plot.depthM; const mid = xyz(W / 2, D / 2, 0);
  group('world', 'World', null, 'terrain', mid, xyz(W, D, 20));

  // Ground and air
  put('ground', 'Laterite ground', 'terrain', 'terrain', 'world', xyz(W / 2, D / 2, -1), xyz(W, D, 2),
    [['laterite', W * D * 1.85], ['topsoil', W * D * 0.15]],
    { physique: 'granular', collider: 'heightfield', system: 'geological', behaviour: 'reactive', sim: 'procedural', deps: ['gravity', 'rain', 'humidity'],
    outdoors: true, known: { size: 'estimated', material: 'estimated' }, confidence: 0.4,
    notes: ['Soil type and depth are assumed (a common laterite profile): a soil test says what is really there.',
    'Taken as level; a survey gives the real fall.'] });
  put('air', 'Air over the plot', 'atmosphere', 'air', 'world', xyz(W / 2, D / 2, 10), xyz(W, D, 20), [['air', W * D * 20]],
    { physique: 'gas', collider: 'box', system: 'atmospheric', behaviour: 'dynamic', sim: 'volumetric',
    deps: ['wind', 'temperature', 'humidity', 'sunlight'], outdoors: true, flex: 1, confidence: 0.9, notes: ['About 1.16 kg/m³ at 30 °C.'] });
  put('sun', 'The sun', 'light', 'sun', 'world', xyz(W / 2, D / 2, 60), xyz(0.01, 0.01, 0.01), [],
    { physique: 'procedural', body: 'kinematic', collider: 'sphere', system: 'atmospheric', behaviour: 'procedural', sim: 'procedural', deps: ['sunlight'],
    known: { size: 'calculated', material: 'unknown', mass: 'unknown', inertia: 'unknown' }, confidence: 0.95, notes: ['Placed by latitude, date and time.'] });

  // The building's structure
  const fp = d.footprint;
  group('building', d.name, 'world', 'structural', centre(fp, (d.storeys * H) / 2), xyz(fp.w, fp.d, d.storeys * H));
  for (let s = 0; s < d.storeys; s++) {
    group(`floor-${s}`, s === 0 ? 'Ground floor' : `Floor ${s}`, 'building', 'structural', centre(fp, s * H + H / 2), xyz(fp.w, fp.d, H));
  }
  group('roof', 'Roof', 'building', 'structural', centre(fp, d.storeys * H + 1), xyz(fp.w, fp.d, 2));
  const st = o.structure?.result; const wide = st?.foundation.widthM && st.foundation.widthM > 0 ? st.foundation.widthM : 0.675;
  const wallIds: { id: string; w: Design['walls'][number] }[] = [];
  for (const w of d.walls) {
    const L = w.to - w.from; if (L < 0.05) continue;
    const m = (w.from + w.to) / 2; const [x, y] = w.dir === 'h' ? [m, w.at] : [w.at, m];
    const along = (a: number, b: number, z: number) => (w.dir === 'h' ? xyz(a, b, z) : xyz(b, a, z));
    const holes = d.openings.filter((k) => k.storey === w.storey && k.dir === w.dir && Math.abs(k.at - w.at) < 1e-6 && k.from >= w.from - 1e-6
      && k.to <= w.to + 1e-6);
    const area = Math.max(0, L * H - sumOf(holes, (k) => (k.to - k.from) * (k.headM - k.sillM)));
    const block = d.blocks.find((b) => w.storey < b.storeys && x >= b.x - 0.02 && x <= b.x + b.w + 0.02 && y >= b.y - 0.02 && y <= b.y + b.d + 0.02);
    const fin = d.finishes.find((f) => f.block === block?.id)?.walls ?? 'render-white'; const clad = w.external && !isPainted(fin);
    let on = `foundation-${w.id}`;
    if (w.storey === 0) {
      put(on, 'Strip foundation', 'structural', 'foundation', 'building', xyz(x, y, -0.75), along(L, wide, 0.9),
        [['concrete', L * wide * 0.225], ['sandcrete', L * w.thickness * 0.675 * 0.72]],
        { role: 'foundation', known: { size: 'estimated', structure: 'estimated' }, confidence: st ? 0.6 : 0.45,
        notes: [st ? `Width from the concept loads (${st.foundation.kind} foundation).` : 'Assumed strip; sized by an engineer from a soil test.'],
        deps: ['gravity', 'humidity'], on: ['ground'] });
    } else {
      const below = d.walls.find((k) => k.storey === w.storey - 1 && k.dir === w.dir && Math.abs(k.at - w.at) < 0.05 && k.from < m && k.to > m);
      on = below ? `wall-${below.id}` : `slab-${w.storey}`;
    }
    const solid = w.external ? 0.62 : 0.7; // a hollow block's solid share
    const outside = clad ? `, ${MATERIALS[fin].label.toLowerCase()} outside` : ', rendered and painted';
    const cladding: Mix = clad ? [[WALL[fin], area * (fin === 'stone' ? 0.03 : fin === 'brick' ? 0.1 : 0.02), 'design']] : [];
    const e = put(`wall-${w.id}`, w.external ? 'Outside wall' : 'Partition wall', 'structural', 'wall',
      `floor-${w.storey}`, xyz(x, y, w.storey * H + H / 2), along(L, w.thickness, H),
      [['sandcrete', area * (w.thickness - 0.03) * solid, 'design'], ['render', area * 0.03], ...cladding],
      { storey: w.storey, role: w.external ? 'load-bearing' : 'non-load-bearing', on: [on], outdoors: w.external, known: { material: 'estimated' },
      confidence: 0.8, notes: [`${Math.round(w.thickness * 1000)} mm hollow sandcrete block${outside}; openings taken out.`] });
    wallIds.push({ id: e.id, w });
  }
  for (const b of d.blocks) for (let s = 0; s < b.storeys; s++) {
    const t = s === 0 ? d.slabM : st?.slab.thicknessMm ? st.slab.thicknessMm / 1000 : d.slabM; const a = b.w * b.d;
    const spans = st ? `, ${st.slab.kind} spanning (${st.slab.thicknessMm} mm from the concept loads)` : '';
    put(by.has(`slab-${s}`) ? `slab-${s}-${b.id}` : `slab-${s}`,
      s === 0 ? `Ground slab, ${b.name}` : `Floor slab, ${b.name}`, 'structural', 'slab',
      `floor-${s}`, centre(b, s * H + (s === 0 ? t / 2 : -t / 2)), xyz(b.w, b.d, t),
      [['concrete', a * t, 'design'], ['ceramic', a * 0.01], ['steel', a * t * (s === 0 ? 0.002 : 0.009)]],
      { storey: s, role: 'load-bearing', on: s === 0 ? ['ground'] : wallIds.filter((k) => k.w.storey === s - 1).map((k) => k.id).slice(0, 4), confidence: 0.7,
        notes: [s === 0 ? 'Concrete on hardcore, with mesh and tiles.' : `Reinforced concrete${spans}; an engineer sizes it.`] });
  }
  for (const g of st?.grids ?? []) {
    const b = d.blocks.find((k) => k.id === g.block); if (!b || d.storeys < 2) continue;
    const cs = (st!.columns.sizeMm || 225) / 1000; let k = 0;
    for (const x of g.xs) for (const y of g.ys) for (let s = 0; s < b.storeys; s++) {
      const inWall = (w: Design['walls'][number]) => w.storey === s && (w.dir === 'h' ? Math.abs(w.at - y) < 0.2 && x > w.from - 0.2 && x < w.to + 0.2
        : Math.abs(w.at - x) < 0.2 && y > w.from - 0.2 && y < w.to + 0.2);
      if (!d.walls.some(inWall)) continue;
      put(`column-${b.id}-${k++}`, 'Column', 'structural', 'column',
        `floor-${s}`, xyz(x, y, s * H + H / 2), xyz(cs, cs, H), [['concrete', cs * cs * H], ['steel', cs * cs * H * 0.015]],
        { storey: s, role: 'frame', loadKn: st!.columns.by.find((q) => q.storey === s)?.loadKn ?? st!.columns.worstLoadKn,
        on: [s === 0 ? 'ground' : `slab-${s}`], known: { size: 'estimated', structure: 'estimated' }, confidence: 0.5,
        notes: ['Concept grid and size: the structural engineer sets both.'] });
    }
  }
  for (const r of risingStairs(d.rooms)) {
    const run = stairRun(d.rooms, r, H); const area = sumOf([...run.steps, ...(run.landing ? [run.landing] : [])], (k) => k.w * k.d);
    put(`stair-${r.id}`, run.kind === 'folded' ? 'Folded stair' : 'Straight stair', 'structural', 'stair',
      `floor-${r.storey}`, centre(r, r.storey * H + H / 2), xyz(r.w, r.d, H), [['concrete', area * 0.22], ['hardwood', area * 0.03], ['steel', 0.004]],
      { storey: r.storey, collider: 'compound', role: 'load-bearing',
      on: [`slab-${r.storey}`], confidence: 0.7, notes: [`${run.risers} risers of ${Math.round((H / run.risers) * 1000)} mm.`] });
  }
  const roofM2 = sumOf(roofPlanes(d).filter((p) => !isVerticalPlane(p)), planeArea);
  const topWalls = wallIds.filter((k) => k.w.external && k.w.storey === d.storeys - 1).map((k) => k.id);
  if (roofM2 > 0) {
    const stone: Mix = d.roof.finish === 'stone-coated' ? [['gravel', roofM2 * 0.0012]] : [];
    put('trusses', 'Roof timbers', 'structural', 'truss', 'roof', centre(fp, d.storeys * H + 0.8), xyz(fp.w, fp.d, 1.6), [['hardwood', roofM2 * 0.018]],
      { role: 'load-bearing', on: topWalls.slice(0, 6), collider: 'compound', known: { size: 'estimated' }, confidence: 0.55,
      notes: ['Hardwood trusses or rafters at about 13 kg per m² of slope.'] });
    put('covering', 'Roof covering', 'architectural', 'roofing', 'roof', centre(fp, d.storeys * H + 1), xyz(fp.w + 1, fp.d + 1, 2),
      d.roof.finish === 'concrete-tile' ? [['concrete', roofM2 * 0.018, 'design']] : [['aluminium', roofM2 * 0.0007, 'design'], ...stone],
      { collider: 'mesh', role: 'non-load-bearing', on: ['trusses'], outdoors: true, confidence: 0.75,
      notes: [`${Math.round(roofM2)} m² of ${d.roof.finish.replace('-', ' ')}; sheds rain to the gutters.`] });
  }
  for (const r of d.rooms) {
    const above = r.storey + 1 < d.storeys ? `slab-${r.storey + 1}` : 'trusses'; const wet = ['bathroom', 'ensuite', 'wc'].includes(r.kind);
    put(`ceiling-${r.id}`, `Ceiling, ${r.name}`, 'architectural', 'ceiling',
      `floor-${r.storey}`, centre(r, (r.storey + 1) * H - d.slabM - 0.02), xyz(r.w, r.d, 0.012), [[wet ? 'pvc' : 'gypsum', r.w * r.d * 0.01]],
      { storey: r.storey, role: 'suspended', on: [above], joint: { kind: 'attachment', to: above, at: centre(r, (r.storey + 1) * H) }, confidence: 0.6 });
  }

  // Doors and windows
  const hostOf = (k: Opening) => wallIds.find((q) => q.w.storey === k.storey && q.w.dir === k.dir && Math.abs(q.w.at - k.at) < 1e-6
    && k.from >= q.w.from - 1e-6 && k.to <= q.w.to + 1e-6)?.id ?? null;
  for (const k of d.openings) {
    if (k.passage === 'open' || k.passage === 'arch') continue;
    const w = k.to - k.from, h = k.headM - k.sillM; const m = (k.from + k.to) / 2; const [x, y] = k.dir === 'h' ? [m, k.at] : [k.at, m];
    const z = k.storey * H + k.sillM + h / 2; const host = hostOf(k); const room = d.rooms.find((r) => r.id === k.roomId)?.name ?? '';
    const at = xyz(x, y, z); const size = k.dir === 'h' ? xyz(w, 0.05, h) : xyz(0.05, w, h);
    const common = { ...HUNG, storey: k.storey, role: 'non-load-bearing', on: host ? [host] : [] } as const;
    if (k.kind === 'window') {
      const slide = k.sillM < 0.3;
      put(`window-${k.id}`, `Window, ${room}`.trim(), 'architectural', 'window', host, at, size,
        [['glass', w * h * 0.82 * 0.006], ['aluminium', (w + h) * 2 * 0.0007 + w * h * 0.0004]],
        { ...common, joint: { kind: slide ? 'prismatic' : 'revolute', to: host ?? 'building', at: xyz(x, y, z),
        axis: slide ? (k.dir === 'h' ? xyz(1, 0, 0) : xyz(0, 1, 0)) : xyz(0, 0, 1), limits: slide ? [0, w / 2] : [0, 1.4] }, outdoors: true,
        confidence: 0.75, notes: ['6 mm glass in an aluminium frame; opens to let air through.'] });
    } else {
      put(`door-${k.id}`, k.label || `Door, ${room}`, 'architectural', 'door', host, at, size,
        [[k.external ? 'hardwood' : 'board', w * h * (k.external ? 0.042 : 0.022)], ['steel', 0.0004]],
        { ...common, joint: { kind: 'revolute', to: host ?? 'building', at: k.dir === 'h' ? xyz(k.from, k.at, z) : xyz(k.at, k.from, z),
        axis: xyz(0, 0, 1), limits: [-1.75, 1.75] }, outdoors: k.external, confidence: 0.7,
        notes: [k.external ? 'Solid timber leaf on hinges.' : 'Board-faced hollow leaf on hinges.'] });
    }
  }
  for (const e of d.elements ?? []) {
    const s = Math.max(0, e.storey); const z0 = s * H; const a = e.w * e.d; const mat = e.material ? WALL[e.material] : 'hardwood';
    const mk = (name: string, kind: string, h: number, z: number, mix: Mix, role: Entity['structure']['role'],
      notes: string[]) => put(`el-${e.id}`, name, 'architectural', kind, 'building', centre(e, z), xyz(e.w, e.d, h), mix,
      { storey: s, role, on: e.storey === 0 && kind !== 'canopy' ? ['ground'] : topWalls.slice(0, 1), outdoors: true, collider: 'compound',
      confidence: 0.6, notes });
    if (e.kind === 'porch' || e.kind === 'veranda') mk(e.label ?? 'Porch', e.kind, H - PORCH_DROP_M, z0 + (H - PORCH_DROP_M) / 2,
      [['concrete', a * 0.3], [mat, a * 0.03]], 'load-bearing', ['Paved floor, posts and a thin roof slab.']);
    else if (e.kind === 'balcony') {
      mk(e.label ?? 'Balcony', 'balcony', 1.3, z0 + 0.4, [['concrete', a * 0.2], ['glass', 2 * (e.w + e.d) * 0.6 * 0.012],
        ['aluminium', 2 * (e.w + e.d) * 0.0008]], 'cantilever',
        ['Cantilevered from the floor slab: the engineer checks its deflection.']);
    } else if (e.kind === 'planter') mk('Planter', 'planter', e.heightM ?? 0.6, z0 + 0.3, [['concrete', a * 0.15], ['topsoil', a * 0.4]], null, []);
    else {
      const share = e.kind === 'pergola' ? 0.05 : e.kind === 'screen' ? 1.1 : e.kind === 'canopy' ? 0.012 : 0.12;
      mk(e.label ?? e.kind, e.kind, e.heightM ?? 2.4, z0 + (e.heightM ?? 2.4) / 2, [[mat, a * share]],
        e.kind === 'canopy' ? 'cantilever' : 'non-load-bearing', []);
    }
  }

  // What stands in the rooms
  for (let s = 0; s < d.storeys; s++) for (const f of furnishFloor(d, s)) {
    const mx = MIX[f.kind]; const box = f.w * f.d * mx.h; const z0 = s * H + (s === 0 ? d.slabM : 0);
    const fixed = ['counter', 'toilet', 'shower', 'basin'].includes(f.kind);
    const room = d.rooms.find((r) => r.id === f.roomId);
    put(`f-${f.id}`, `${cap(f.kind.replace(/-/g, ' '))}, ${room?.name ?? ''}`, 'furniture', f.kind,
      `floor-${s}`, centre(f, z0 + mx.h / 2), xyz(f.w, f.d, mx.h), mx.parts.map(([k, v]) => [k, box * v]),
      { storey: s, physique: mx.soft ? 'soft' : 'rigid', body: fixed ? 'constrained' : 'sleeping',
      joint: fixed ? { kind: 'fixed', to: `slab-${s}`, at: centre(f, z0) } : null, collider: mx.soft ? 'compound' : 'box',
      com: centre(f, z0 + mx.h * (f.kind === 'fridge' ? 0.42 : f.kind === 'wardrobe' ? 0.45 : 0.38)), flex: mx.soft ? 0.35 : 0,
      behaviour: mx.soft ? 'deformable' : fixed ? 'static' : 'dynamic', sim: mx.soft ? 'soft_body' : fixed ? 'none' : 'rigid_body',
      on: [`slab-${s}`], known: { material: 'estimated', mass: 'estimated' }, confidence: 0.5,
      notes: [`${mx.note}. A typical piece of this size, not one you own.`] });
  }
  for (const r of d.rooms.filter((x) => ['bedroom', 'master', 'living', 'lounge', 'living-kitchen'].includes(x.kind))) {
    const z = (r.storey + 1) * H - d.slabM; const ceiling = `ceiling-${r.id}`;
    put(`fan-${r.id}`, `Ceiling fan, ${r.name}`, 'mechanical', 'ceiling-fan', ceiling, centre(r, z - 0.35), xyz(1.3, 1.3, 0.4),
      [['steel', 0.0005], ['aluminium', 0.0006], ['copper', 0.0001]],
      { storey: r.storey, physique: 'articulated', body: 'kinematic', joint: { kind: 'revolute', to: ceiling, at: centre(r, z), axis: xyz(0, 0, 1) },
      collider: 'cylinder', role: 'suspended', on: [ceiling], behaviour: 'reactive', confidence: 0.6,
      notes: ['Hung from the structure above, not the ceiling board.'] });
  }

  // Services
  if (o.services) {
    group('services', 'Building services', 'building', 'mechanical', by.get('building')!.at, by.get('building')!.size);
    for (const i of o.services.items) {
      if (['light', 'socket', 'detector', 'diffuser'].includes(i.kind)) continue;
      const box = i.w * i.d * i.h * (i.shape !== 'box' ? Math.PI / 4 : 1); const low = i.z < 1.2;
        const sup = low ? 'ground' : i.kind === 'panel' ? 'covering' : 'building';
      put(`s-${i.id}`, i.label, SERVICE_CLASS[i.system] ?? 'plumbing', i.kind, 'services', xyz(i.x, i.y, i.z), xyz(i.w, i.d, i.h),
        (SERVICE_MIX[i.kind] ?? [['electronics', 0.4]]).map(([k, v]) => [k, box * v]),
        { body: 'constrained', joint: { kind: 'fixed', to: !low && i.kind === 'tank' ? 'services' : sup, at: xyz(i.x, i.y, i.z - i.h / 2) },
        collider: i.shape === 'box' ? 'box' : 'cylinder', on: [sup],
        outdoors: ['tank', 'stand', 'panel', 'outdoor', 'generator', 'borehole', 'meter', 'chamber'].includes(i.kind),
        known: { size: 'estimated', mass: 'estimated' }, confidence: 0.5,
        notes: [i.detail, ...(i.kind === 'tank' ? ['Weight when nearly full: the stand must carry it.'] : [])].filter(Boolean) });
    }
  }

  // The garden
  if (o.landscape) {
    group('garden', 'Garden and grounds', 'world', 'vegetation', mid, xyz(W, D, 6));
    for (const i of o.landscape.items) {
      const a = i.w * i.d; const x = i.x + i.w / 2, y = i.y + i.d / 2; const id = `g-${i.id}`;
      if (i.kind === 'lawn') {
        put(id, 'Lawn', 'vegetation', 'grass', 'garden', xyz(x, y, 0.03), xyz(i.w, i.d, 0.06), [['grass', a * 0.04 * 0.3], ['topsoil', a * 0.1]],
          { outdoors: true, physique: 'procedural', flex: 0.9, system: 'biological', behaviour: 'procedural', sim: 'procedural', deps: LIVING,
          collider: 'heightfield', on: ['ground'], confidence: 0.6, notes: ['Blades bend with the wind; the ground under them drinks the rain.'] });
      } else if (i.kind === 'paving') {
        const loose = i.material === 'gravel';
        put(id, i.label, 'architectural', 'paving', 'garden', xyz(x, y, 0), xyz(i.w, i.d, 0.1),
          loose ? [['gravel', a * 0.08, 'design']] : [['paver', a * 0.06, 'design'], ['gravel', a * 0.05]],
          { outdoors: true, physique: loose ? 'granular' : 'rigid', on: ['ground'], behaviour: 'reactive', confidence: 0.75,
          notes: [loose ? 'Loose: shifts underfoot and lets rain through.' : 'Sheds rain; darker and smoother when wet.'] });
      } else if (i.kind === 'fence') {
        const h = i.heightM ?? 2.1; const rail: Mix = i.railing ? [['steel', Math.max(i.w, i.d) * 0.004]] : [];
        put(id, i.label, 'architectural', 'fence', 'garden', xyz(x, y, h / 2), xyz(i.w, i.d, h),
          [['sandcrete', a * h * 0.65, 'design'], ['render', Math.max(i.w, i.d) * h * 0.03], ...rail],
          { outdoors: true, role: 'non-load-bearing', on: ['ground'], confidence: 0.75 });
      } else if (i.kind === 'gate') {
        const h = i.heightM ?? 2.1; const slide = /Sliding/.test(i.label);
        put(id, i.label, 'architectural', 'gate', 'garden', xyz(x, y, h / 2), xyz(i.w, 0.06, h), [['steel', i.w * h * 0.0045, 'design']],
          { outdoors: true, ...HUNG, joint: { kind: slide ? 'prismatic' : 'revolute', to: 'ground', at: xyz(i.x, y, h / 2),
          axis: slide ? xyz(1, 0, 0) : xyz(0, 0, 1), limits: slide ? [0, i.w] : [0, 1.6] }, on: ['ground'], confidence: 0.7 });
      } else if (i.kind === 'pool') {
        const shell = a + 2 * (i.w + i.d) * 1.5;
        put(id, 'Swimming pool', 'water', 'pool', 'garden', xyz(x, y, -0.7), xyz(i.w, i.d, 1.5),
          [['water', a * 1.4, 'design'], ['concrete', shell * 0.2], ['ceramic', shell * 0.008]],
          { outdoors: true, physique: 'fluid', flex: 1, system: 'hydrological', behaviour: 'dynamic', sim: 'fluid',
          deps: ['gravity', 'wind', 'rain', 'sunlight', 'temperature'], collider: 'box', on: ['ground'], known: { size: 'estimated' }, confidence: 0.65,
          notes: ['1.4 m deep assumed. Light things float in it: what floats pushes aside its own weight of water.'] });
      } else if (i.kind === 'tree' || i.kind === 'palm') {
        const palm = i.kind === 'palm'; const h = i.heightM ?? (palm ? 6 : 7); const dbh = palm ? 0.28 : 0.045 * i.w + 0.06;
        const trunkV = Math.PI * (dbh / 2) ** 2 * h * (palm ? 0.75 : 0.42); const leafKg = palm ? 60 : 4.2 * i.w * i.w;
        const t = put(id, palm ? 'Palm' : 'Shade tree', 'vegetation', i.kind, 'garden', xyz(x, y, h / 2), xyz(i.w, i.d, h),
          [['greenwood', trunkV + (palm ? 0 : trunkV * 0.55)], ['leaf', leafKg / MATTER.leaf.density]],
          { outdoors: true, ...BIO, physique: 'procedural', body: 'constrained', joint: { kind: 'fixed', to: 'ground', at: xyz(x, y, 0) },
          collider: 'capsule', com: xyz(x, y, h * (palm ? 0.52 : 0.5)), flex: palm ? 0.5 : 0.3, dragArea: palm ? 5 : 0.5 * i.w * h * 0.6, deps: LIVING,
          on: ['ground'], known: { size: 'verified', material: 'estimated', mass: 'estimated' }, confidence: 0.45,
          notes: ['Mass from a general height and trunk-width rule; species not chosen.'] });
        // Its parts answer the wind differently: the trunk hardly, the branches more, the leaves at once.
        put(`g-${i.id}-trunk`, 'Trunk', 'vegetation', 'trunk', t.id, xyz(x, y, h * 0.3), xyz(dbh, dbh, h * (palm ? 0.9 : 0.5)), [],
          { ...BIO, collider: 'capsule', flex: palm ? 0.25 : 0.04, outdoors: true, known: { mass: 'unknown' }, confidence: 0.4 });
        put(`g-${i.id}-crown`, palm ? 'Fronds' : 'Branches and leaves', 'vegetation', 'crown', t.id, xyz(x, y, h * 0.75), xyz(i.w, i.d, h * 0.5), [],
          { collider: 'sphere', flex: 0.85, physique: 'soft', system: 'biological', behaviour: 'deformable', sim: 'procedural', outdoors: true,
          deps: ['wind', 'rain', 'sunlight'], known: { mass: 'unknown' }, confidence: 0.4 });
      } else if (i.kind === 'shrub' || i.kind === 'hedge' || i.kind === 'bed') {
        const soil: Mix = i.kind === 'bed' ? [['topsoil', a * 0.15]] : [];
        put(id, i.label, 'vegetation', i.kind === 'bed' ? 'flower-bed' : i.kind, 'garden', xyz(x, y, 0.4), xyz(i.w, i.d, i.heightM ?? 0.8),
          [['greenwood', a * 0.006], ['leaf', a * 0.004], ...soil],
          { outdoors: true, ...BIO, physique: 'procedural', flex: 0.7, deps: LIVING, collider: 'compound', on: ['ground'], confidence: 0.45 });
      } else if (i.kind === 'gazebo') {
        put(id, 'Gazebo', 'architectural', 'gazebo', 'garden', xyz(x, y, 1.5), xyz(i.w, i.d, 3), [['hardwood', a * 0.06], ['paver', a * 0.06]],
          { outdoors: true, role: 'load-bearing', on: ['ground'], collider: 'compound', confidence: 0.6 });
      } else if (i.kind === 'light') {
        put(id, 'Garden light', 'light', 'lamp', 'garden', xyz(x, y, 0.45), xyz(0.14, 0.14, 0.9), [['aluminium', 0.0009], ['glass', 0.0003]],
          { outdoors: true, body: 'constrained', joint: { kind: 'fixed', to: 'ground', at: xyz(x, y, 0) }, on: ['ground'], confidence: 0.6 });
      }
    }
  }
  const findings = checkScene(d, list, by);
  const physical = list.filter((e) => e.kind !== 'group' && !['ground', 'air', 'sun'].includes(e.id)); const byClass: PhysicalScene['totals']['byClass'] = {};
  for (const e of physical) { const k = (byClass[e.cls] ??= { n: 0, massT: 0 }); k.n++; k.massT = r3(k.massT + e.massKg / 1000); }
  const count = (origin: Origin) => physical.filter((e) => e.tags.origin === origin).length;
  return {
    version: 'scene.v1', units: 'm, kg, s', gravity: GRAVITY_MS2, designId: d.id, entities: list, findings,
    totals: { massT: Math.round(sumOf(physical, (e) => e.massKg) / 100) / 10, entities: physical.length, natural: count('natural'),
      manufactured: count('manufactured'), byClass },
  };
}
const xyz = (x: number, y: number, z: number): V3 => ({ x, y, z });
const centre = (r: { x: number; y: number; w: number; d: number }, z: number) => xyz(r.x + r.w / 2, r.y + r.d / 2, z);
const v3 = (v: V3): V3 => xyz(r3(v.x), r3(v.y), r3(v.z));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
function originOf(parts: Part[]): Origin {
  const o = new Set(parts.filter((p) => p.share > 0.03).map((p) => MATTER[p.material].origin));
  if (!o.size) return 'manufactured';
  return o.size > 1 && o.has('manufactured') && (o.has('natural') || o.has('modified_natural')) ? 'hybrid' : [...o][0]!;
}

/** Looks for things that could not be so. */
function checkScene(d: Design, list: Entity[], by: Map<string, Entity>): Finding[] {
  const out: Finding[] = []; const add = (severity: FindingLevel, code: string, text: string, ids: string[]) => out.push({ severity, code, text, ids });
  const real = list.filter((e) => e.kind !== 'group');
  for (const e of real) {
    const one = [e.id];
    const shapeless = !(e.size.x > 0 && e.size.y > 0 && e.size.z > 0) || ![e.at.x, e.at.y, e.at.z].every(Number.isFinite);
    if (shapeless) add('problem', 'collider', `${e.name} has no usable shape.`, one);
    const held = e.structure.supportedBy.length || e.joint || ['ground', 'air', 'sun'].includes(e.id) || e.cls === 'vegetation'
      || e.parent === null || e.parent.startsWith('g-');
    if (['static', 'sleeping', 'dynamic', 'constrained'].includes(e.body) && !held) add('problem', 'floating', `${e.name} has nothing holding it up.`, one);
    for (const s of e.structure.supportedBy) if (!by.has(s)) add('warning', 'support',
      `${e.name} is said to stand on something that is not in the scene.`, one);
    if (e.joint && !by.has(e.joint.to)) add('problem', 'attachment', `${e.name} is attached to something that is not in the scene.`, one);
    const u = USUAL[e.kind];
    if (u && e.massKg > 0 && e.known.mass !== 'verified' && (e.massKg < u[0] * 0.6 || e.massKg > u[1] * 1.6)) add('warning', 'mass',
      `${e.name} works out at ${Math.round(e.massKg)} kg; ${u[0]} to ${u[1]} kg is usual.`, one);
    if (e.parts.length && (e.densityKgM3 < 0.5 || e.densityKgM3 > 12000)) add('problem', 'density', `${e.name} has an impossible density.`, one);
    if (e.body === 'sleeping' && !stable(e)) add('warning', 'tipping', `${e.name} would tip over: its weight is outside its base.`, one);
    if (e.kind === 'ceiling-fan' && e.joint?.kind !== 'revolute') add('problem', 'attachment', `${e.name} does not turn on anything.`, one);
  }
  // Furniture standing in walls or in other furniture.
  const loose = real.filter((e) => e.cls === 'furniture'); const walls = real.filter((e) => e.kind === 'wall');
  for (const a of loose) {
    for (const b of loose) if (a.id < b.id && a.storey === b.storey && overlap(a, b) > 0.04) add('problem', 'intersection',
      `${a.name} and ${b.name} are in the same place.`, [a.id, b.id]);
    for (const w of walls) if (w.storey === a.storey && overlap(a, w) > 0.1) add('problem', 'intersection', `${a.name} stands inside a wall.`, [a.id, w.id]);
  }
  // Trees too near the house for their crowns and roots, and planted like soldiers.
  const trees = real.filter((e) => e.kind === 'tree' || e.kind === 'palm');
  for (const t of trees) {
    const gap = Math.min(...d.blocks.map((b) => Math.hypot(Math.max(b.x - t.at.x, 0, t.at.x - b.x - b.w), Math.max(b.y - t.at.y, 0, t.at.y - b.y - b.d))));
    if (gap < (t.kind === 'palm' ? 1 : 1.8)) add('warning', 'planting',
      `${t.name} stands ${gap.toFixed(1)} m from the house: roots and branches will reach it.`, [t.id]);
  }
  const gaps = trees.map((t) => Math.min(...trees.filter((q) => q !== t).map((q) => Math.hypot(q.at.x - t.at.x, q.at.y - t.at.y)))).filter(Number.isFinite);
  if (gaps.length > 5 && Math.max(...gaps) - Math.min(...gaps) < 0.2) add('note', 'pattern', 'The trees are spaced like a fence; nature is less even.',
    trees.map((t) => t.id));
  for (const e of real.filter((x) => x.kind === 'balcony' && Math.min(x.size.x, x.size.y) > 1.6)) {
    add('note', 'cantilever', `${e.name} reaches out ${Math.min(e.size.x, e.size.y).toFixed(1)} m: an engineer must check it.`, [e.id]);
  }
  const tank = real.find((e) => e.kind === 'tank');
  if (tank) add('note', 'load', `The full overhead tank weighs about ${(tank.massKg / 1000).toFixed(1)} tonnes on its stand.`, [tank.id]);
  add('note', 'limits',
    'Real-time physics shows how things move. It does not show that a structure is safe: that needs an engineer, and finite element analysis where stresses matter.', []);
  return out;
}
/** How far two things overlap in plan (the lesser of the two directions). */
function overlap(a: Entity, b: Entity) {
  const span = (k: 'x' | 'y') => Math.min(a.at[k] + a.size[k] / 2, b.at[k] + b.size[k] / 2) - Math.max(a.at[k] - a.size[k] / 2, b.at[k] - b.size[k] / 2);
  return Math.min(span('x'), span('y'));
}

// How things answer the world
/** Upright on its own base: the weight falls inside it, with a tenth to spare. */
export function stable(e: Entity, sidewaysN = 0): boolean {
  const base = Math.min(e.size.x, e.size.y) / 2; const off = Math.hypot(e.centreOfMass.x - e.at.x, e.centreOfMass.y - e.at.y);
    const h = e.centreOfMass.z - (e.at.z - e.size.z / 2);
  return e.weightN * (base * 0.9 - off) >= sidewaysN * h;
}
export const airDensity = (c: number) => 353.05 / (273.15 + c);
/** Force of a wind on a thing (N), as a bluff body. */
export const windForce = (e: Entity, env: Environment, gust = 0) => 0.5 * airDensity(env.temperatureC) * (env.windMs * (1 + gust)) ** 2 * 1.15 * e.dragArea;
/** Grip left on a surface in the rain. */
export const gripOn = (k: MatterKey, wetness: number) => { const m: Matter = MATTER[k];
  return m.friction.static * (1 - (1 - m.wet.grip) * Math.min(1, wetness)); };
/** The wind that would start a loose thing sliding or tip it over (m/s). */
export function windToMove(e: Entity, env: Environment, on: MatterKey = 'ceramic'): { slideMs: number; tipMs: number } {
  const per = 0.5 * airDensity(env.temperatureC) * 1.15 * Math.max(0.01, e.dragArea);
    const grip = Math.min(e.friction.static, gripOn(on, env.wetness)) * e.weightN;
  const h = Math.max(0.05, e.size.z / 2); const base = Math.min(e.size.x, e.size.y) / 2;
  return { slideMs: Math.round(Math.sqrt(grip / per) * 10) / 10, tipMs: Math.round(Math.sqrt((e.weightN * base) / (per * h)) * 10) / 10 };
}
/** Whether it floats in fresh water, and how much of its material would be under (its own solid volume: open things fill with water). */
export function floats(e: Entity): { floats: boolean; submerged: number } {
  const rho = e.volumeM3 > 0 ? e.massKg / e.volumeM3 : 9999;
  return { floats: rho < MATTER.water.density, submerged: Math.min(1, Math.round((rho / MATTER.water.density) * 100) / 100) };
}
/** Surface wetness over time: rain wets in minutes, sun, wind and dry air dry it. */
export function stepWetness(env: Environment, seconds: number): number {
  const wet = env.rainMmH > 0 ? Math.min(1, env.rainMmH / 12) / 90 : 0;
    const dry = ((1 - env.humidityPct / 100) * 0.6 + 0.1) * (0.4 + env.windMs * 0.15) * (0.5 + (1 - env.cloud)) / 1000;
  return Math.min(1, Math.max(0, env.wetness + (wet - (env.rainMmH > 0 ? 0 : dry)) * seconds));
}
/** How far something bends and sways (0 to 1), and how fast, in this wind. */
export function sway(e: Pick<Entity, 'flex' | 'size'>, env: Environment): { lean: number; hz: number } {
  const q = env.windMs * env.windMs;
  return { lean: Math.min(1, (e.flex * q) / 140), hz: Math.max(0.15, 1.6 / Math.sqrt(Math.max(0.4, e.size.z))) * (0.6 + 0.4 * e.flex) };
}
/** How far one can see (m), from rain and damp air. */
export const visibilityM = (env: Environment) => Math.round(Math.min(40000,
  env.rainMmH > 0 ? 3900 * env.rainMmH ** -0.5 * 4 : env.humidityPct > 95 ? 900 : 40000 - 300 * Math.max(0, env.humidityPct - 60)));

/** What a point touches: the smallest thing that holds it. */
export function entityAt(scene: PhysicalScene, p: V3, slack = 0.06): Entity | null {
  let best: Entity | null = null, bv = Infinity;
  for (const e of scene.entities) {
    if (e.kind === 'group' || e.id === 'air' || e.id === 'sun') continue;
    if ((['x', 'y', 'z'] as const).some((k) => Math.abs(p[k] - e.at[k]) > e.size[k] / 2 + slack)) continue;
    const v = e.size.x * e.size.y * e.size.z; if (v < bv) { bv = v; best = e; }
  }
  return best;
}
