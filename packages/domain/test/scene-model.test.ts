import { describe, expect, it } from 'vitest';
import { CALM, GRAVITY_MS2, MATTER, engineeringPlans, entityAt, floats, normaliseProject, physicalScene, planLandscape, planProject, remixGallery, servicesLayout, stable, stepWetness, sway, visibilityM, windForce, windToMove, gripOn, type Design, type Entity } from '../src/index';

const sceneOf = (d: Design, over = {}) => { const p = normaliseProject({}); const e = engineeringPlans(d, p, planProject(d, p)); const land = planLandscape(d, { pool: true }); return physicalScene(d, { landscape: land, services: servicesLayout(d, e, { solarPanels: 6 }, land), structure: e.structure, overrides: over }); };
const houses = [['bungalow', 1], ['duplex', 2]].flatMap(([type, storeys]) => remixGallery({ widthM: 18, depthM: 36 }, { type: type as 'duplex', storeys: storeys as number, bedrooms: 4 }, {}, { seed: 2, count: 4 }).options.map((o) => o.design));
const scenes = houses.map((d) => ({ d, s: sceneOf(d) }));

describe('the physical scene', () => {
  it('gives every thing an identity, a material, a mass that follows from its volume, and a place in the tree', () => {
    for (const { s } of scenes) {
      const ids = new Set(s.entities.map((e) => e.id)); expect(ids.size).toBe(s.entities.length);
      for (const e of s.entities) {
        if (e.parent) { expect(ids.has(e.parent), `${e.id} in ${e.parent}`).toBe(true); expect(s.entities.find((x) => x.id === e.parent)!.children).toContain(e.id); }
        expect(e.weightN).toBeCloseTo(e.massKg * GRAVITY_MS2, 1); for (const p of e.parts) expect(p.massKg).toBeCloseTo(p.volumeM3 * MATTER[p.material].density, -1);
        if (e.parts.length) { expect(e.massKg, e.name).toBeCloseTo(e.parts.reduce((t, p) => t + p.massKg, 0), 0); expect(e.parts.reduce((t, p) => t + p.share, 0)).toBeCloseTo(1, 1); expect(e.inertia.z).toBeGreaterThan(0); }
        expect(e.tags.confidence_score).toBeGreaterThan(0); expect(e.tags.confidence_score).toBeLessThanOrEqual(1);
      }
      for (const kind of ['foundation', 'wall', 'slab', 'roofing', 'truss', 'door', 'window', 'ceiling', 'bed', 'sofa', 'tree', 'grass', 'tank', 'pool']) expect(s.entities.some((e) => e.kind === kind), kind).toBe(true);
      expect(s.totals.massT).toBeGreaterThan(150); expect(s.totals.massT).toBeLessThan(2500);
      expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    }
  });
  it('finds nothing floating, sunk into anything or impossibly heavy in generated houses', () => { for (const { d, s } of scenes) expect(s.findings.filter((f) => f.severity === 'problem').map((f) => f.text), d.id).toEqual([]); });
  it('knows how things are held: doors and windows on their walls, fans on ceilings, loose things asleep on floors', () => {
    const s = scenes[0]!.s; const get = (id: string) => s.entities.find((e) => e.id === id)!;
    for (const e of s.entities.filter((x) => x.kind === 'door')) { expect(e.joint!.kind).toBe('revolute'); expect(get(e.joint!.to).kind).toBe('wall'); expect(e.body).toBe('constrained'); }
    for (const e of s.entities.filter((x) => x.kind === 'ceiling-fan')) expect(get(e.joint!.to).kind).toBe('ceiling');
    for (const e of s.entities.filter((x) => x.kind === 'sofa')) { expect(e.body).toBe('sleeping'); expect(e.physique).toBe('soft'); expect(get(e.structure.supportedBy[0]!).kind).toBe('slab'); expect(stable(e)).toBe(true); expect(stable(e, e.weightN * 3)).toBe(false); }
  });
  it('tells nature from manufacture, and never claims to have measured what it assumed', () => {
    const s = scenes[0]!.s; const tree = s.entities.find((e) => e.kind === 'tree')!; expect(tree.tags.origin).toBe('natural'); expect(tree.tags.environmental_system).toBe('biological'); expect(tree.children.length).toBe(2);
    const [trunk, crown] = tree.children.map((c) => s.entities.find((e) => e.id === c)!) as [Entity, Entity]; expect(trunk.flex).toBeLessThan(crown.flex);
    expect(s.entities.find((e) => e.name === 'Partition wall')!.tags.origin).toBe('manufactured'); expect(s.entities.find((e) => e.id === 'ground')!.known.material).toBe('estimated');
    for (const e of s.entities) { expect(e.known.mass).not.toBe('verified'); if (e.known.material === 'estimated' && e.tags.material_source === 'reference_database') expect(e.tags.confidence_score).toBeLessThanOrEqual(0.9); }
  });
  it('takes a person’s own figures over its own', () => {
    const d = houses[0]!; const sofa = scenes[0]!.s.entities.find((e) => e.kind === 'sofa')!; const s = sceneOf(d, { [sofa.id]: { massKg: 61 } }); const e = s.entities.find((x) => x.id === sofa.id)!; expect(e.massKg).toBe(61); expect(e.known.mass).toBe('verified');
  });
  it('finds what a point touches', () => { const s = scenes[0]!.s; const sofa = s.entities.find((e) => e.kind === 'sofa')!; expect(entityAt(s, sofa.at)!.id).toBe(sofa.id); expect(entityAt(s, { x: 1, y: 1, z: 19 })).toBeNull(); });
});

describe('the shared environment', () => {
  it('pushes with the square of the wind, and moves light things before heavy ones', () => {
    const s = scenes[0]!.s; const table = s.entities.find((e) => e.kind === 'side-table')!, bed = s.entities.find((e) => e.kind === 'bed')!;
    expect(windForce(table, { ...CALM, windMs: 10 })).toBeCloseTo(4 * windForce(table, { ...CALM, windMs: 5 }), 3); expect(windToMove(table, CALM).tipMs).toBeLessThan(windToMove(bed, CALM).tipMs); expect(windToMove(bed, { ...CALM, wetness: 1 }).slideMs).toBeLessThan(windToMove(bed, CALM).slideMs);
  });
  it('wets in the rain, dries in sun and wind, and costs grip while wet', () => {
    const rain = { ...CALM, rainMmH: 40, humidityPct: 95, cloud: 0.95 }; const wet = stepWetness(rain, 300); expect(wet).toBeGreaterThan(0.9);
    const after = stepWetness({ ...CALM, wetness: 1 }, 1800); expect(after).toBeLessThan(0.6); expect(stepWetness({ ...CALM, wetness: 1, humidityPct: 98, windMs: 0.2, cloud: 1 }, 1800)).toBeGreaterThan(after);
    expect(gripOn('ceramic', 1)).toBeLessThan(gripOn('ceramic', 0)); expect(visibilityM(rain)).toBeLessThan(visibilityM(CALM));
  });
  it('sways a crown more than a trunk, and floats what is lighter than water', () => {
    const s = scenes[0]!.s; const crown = s.entities.find((e) => e.kind === 'crown')!, trunk = s.entities.find((e) => e.kind === 'trunk')!; const storm = { ...CALM, windMs: 15 };
    expect(sway(crown, storm).lean).toBeGreaterThan(sway(trunk, storm).lean * 5); expect(sway(crown, storm).lean).toBeGreaterThan(sway(crown, CALM).lean);
    expect(floats(s.entities.find((e) => e.kind === 'coffee-table')!).floats).toBe(true); expect(floats(s.entities.find((e) => e.kind === 'toilet')!).floats).toBe(false);
  });
});
