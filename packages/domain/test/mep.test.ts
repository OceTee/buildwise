import { describe, expect, it } from 'vitest';
import {
  BUILDING_TYPES, BUILDING_TYPE_KEYS, DEFAULT_MEP_CONFIG, DEFAULT_PLANNING_CONFIG, DEFAULT_PROJECT, cableFor, coordinationChecks, drainagePlan, ductDiameterMm, ductFor, electricalPlan,
  equivalentDiameterMm, facingOf, firePlan, generateDesigns, hvacPlan, interpolate, loadAmps, lumenFittings, pipeBoreMm, pipeSpeedMs, engineeringPlans, engineeringSummary, normaliseProject, planProject, plumbingPlan, projectChecks, roomFixtures,
  voltDropPct, waterPlan, wetStacks, type BuildingType, type Design, type DesignBrief, type Opening,
} from '../src/index';

const HOUSE_PLOT = { widthM: 18, depthM: 36 }; const BIG_PLOT = { widthM: 60, depthM: 80 };
const cache = new Map<string, Design>();
export function design(type: BuildingType, storeys?: number, over: Partial<DesignBrief> = {}): Design {
  const key = JSON.stringify([type, storeys, over]);
  const i = BUILDING_TYPES[type];
  if (!cache.has(key)) cache.set(key, generateDesigns(type === 'bungalow' || type === 'duplex' ? HOUSE_PLOT : BIG_PLOT, { type, storeys: storeys ?? i.storeys.default, units: i.units?.default ?? 0, features: i.defaultFeatures ?? [], bedrooms: i.bedrooms?.default ?? 3, parking: 2, ...over }).designs.sort((p, q) => Number(p.id.includes('-twin-')) - Number(q.id.includes('-twin-')))[0]!); // one building (two blocks round a court have a stair each)
  return cache.get(key)!;
}

/** Every number anywhere in a value is finite, and no text says NaN, Infinity or undefined. */
export function badNumbers(v: unknown, path = ''): string[] {
  if (typeof v === 'number') return Number.isFinite(v) ? [] : [path];
  if (typeof v === 'string') return /NaN|Infinity|undefined/.test(v) ? [`${path}: ${v}`] : [];
  if (Array.isArray(v)) return v.flatMap((x, i) => badNumbers(x, `${path}[${i}]`));
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => badNumbers(x, `${path}.${k}`));
  return [];
}

const bungalow = design('bungalow');
const duplex = design('duplex');
const flats = design('apartments', 6);

describe('engineering formulas', () => {
  it('voltage drop, current and cable size', () => {
    // 16 A along 20 m of 2.5 mm² (18 mV/A/m): 18 × 16 × 20 ÷ 1000 = 5.76 V, 2.5% of 230 V.
    expect(voltDropPct(18, 16, 20)).toBeCloseTo(2.504, 2);
    expect(voltDropPct(18, 16, 20, 1, true)).toBeCloseTo(2.504 / 4, 3);
    // Three phase: 0.866 of the drop, of 400 V.
    expect(voltDropPct(2.8, 60, 30, 3)).toBeCloseTo(((2.8 * 0.866 * 60 * 30) / 1000 / 400) * 100, 6);
    expect(loadAmps(2300)).toBeCloseTo(10, 6);
    expect(loadAmps(11000, 3, 0.9)).toBeCloseTo(17.64, 1);
    expect(cableFor(10, 2, 15, 3).mm2).toBe(1.5);
    expect(cableFor(20, 16, 15, 5, { minMm2: 2.5 }).mm2).toBe(2.5);
    expect(cableFor(32, 26, 20, 5, { ring: true, minMm2: 2.5 }).mm2).toBe(2.5);
    expect(cableFor(32, 30, 10, 5).mm2).toBe(6);
    // A long run needs a bigger cable for the same breaker.
    expect(cableFor(16, 14, 80, 5).mm2).toBeGreaterThan(cableFor(16, 14, 10, 5).mm2);
  });

  it('pipes, ducts, probable flow and light fittings', () => {
    // 1 L/s at 1 m/s fills a 35.7 mm bore.
    expect(pipeBoreMm(1, 1)).toBeCloseTo(35.68, 1);
    expect(pipeSpeedMs(1, 35.68)).toBeCloseTo(1, 2);
    // 1 m³/s at 1 Pa/m is about 445 mm; a slow limit makes it bigger.
    expect(ductDiameterMm(1000, 1, 100)).toBeCloseTo(445, -1);
    expect(ductDiameterMm(1000, 1, 5)).toBeCloseTo(505, -1);
    expect(equivalentDiameterMm(400, 400)).toBeCloseTo(437, 0);
    const duct = ductFor('x', 1000);
    expect(duct.roundMm).toBe(450);
    expect(equivalentDiameterMm(...duct.rectMm)).toBeGreaterThanOrEqual(ductDiameterMm(1000, 1, 6.5) - 0.01);
    expect(interpolate(DEFAULT_MEP_CONFIG.plumbing.demand, 10)).toBe(0.92);
    expect(interpolate(DEFAULT_MEP_CONFIG.plumbing.demand, 12.5)).toBeCloseTo((0.92 + 1.1) / 2, 6);
    expect(interpolate(DEFAULT_MEP_CONFIG.plumbing.demand, 10000)).toBeCloseTo(74.8, 1);
    // 400 lux over 36 m² with 3,600 lm panels at 0.6 × 0.8.
    expect(lumenFittings(400, 36, 3600, 0.6, 0.8)).toBeCloseTo(8.33, 2);
    // A front facing south: left to right seen from the street is west to east.
    expect([facingOf('front', 's'), facingOf('rear', 's'), facingOf('left', 's'), facingOf('right', 's')]).toEqual(['s', 'n', 'w', 'e']);
  });
});

describe('cooling', () => {
  it('a bungalow lands where an HVAC engineer expects', () => {
    const h = hvacPlan(bungalow).result;
    expect(h.wPerM2).toBeGreaterThan(100);
    expect(h.wPerM2).toBeLessThan(220);
    expect(h.system.kind).toBe('split');
    for (const r of h.rooms.filter((x) => x.kind === 'bedroom' || x.kind === 'master')) {
      expect(r.conditioned).toBe(true);
      expect(r.ac[0]!.btu).toBeGreaterThanOrEqual(9000);
      expect(r.ac[0]!.btu).toBeLessThanOrEqual(18000);
      expect(r.shr).toBeGreaterThan(0.6);
      expect(r.shr).toBeLessThanOrEqual(1);
    }
    for (const r of h.rooms) expect(Math.abs(Object.values(r.gains).reduce((a, b) => a + b, 0) - r.totalW)).toBeLessThan(8);
    expect(h.blockW).toBeLessThan(h.sumW);
    expect(h.extract.some((e) => /hood/i.test(e.what))).toBe(true);
    expect(hvacPlan(bungalow, { airConditioning: false }).result).toMatchObject({ sumW: 0, system: { kind: 'natural' } });
  });

  it('insulation lowers the load, bigger windows raise it, a known orientation never exceeds the worst case', () => {
    const base = hvacPlan(bungalow).result;
    expect(hvacPlan(bungalow, { roofInsulation: true }).result.sumW).toBeLessThan(base.sumW * 0.95);
    const wider: Design = { ...bungalow, openings: bungalow.openings.map((o): Opening => (o.kind === 'window' && o.external ? { ...o, headM: o.headM + 0.5 } : o)) };
    expect(hvacPlan(wider).result.sumW).toBeGreaterThan(base.sumW);
    for (const f of ['n', 'e', 's', 'w'] as const) expect(hvacPlan(bungalow, { frontFaces: f }).result.sumW).toBeLessThanOrEqual(base.sumW);
    expect(hvacPlan(bungalow, { frontFaces: 'n' }).result.sumW).not.toBe(hvacPlan(bungalow, { frontFaces: 'e' }).result.sumW);
    // An overhang shades: take the eaves away and the sun gets in.
    const bare: Design = { ...bungalow, roof: { ...bungalow.roof, overhangM: 0 }, elements: [] };
    expect(hvacPlan(bare).result.sumW).toBeGreaterThan(base.sumW);
  });

  it('suits the system to the building', () => {
    const kind = (d: Design) => hvacPlan(d).result.system.kind;
    expect(kind(design('office'))).toBe('vrf');
    expect(kind(design('event-hall'))).toBe('ducted');
    expect(kind(flats)).toBe('split');
    expect(hvacPlan(design('school')).result.rooms.filter((r) => r.kind === 'classroom').every((r) => !r.conditioned)).toBe(true);
    const hall = hvacPlan(design('event-hall')).result;
    expect(hall.rooms.find((r) => r.kind === 'hall')!.people).toBe(design('event-hall').brief.units);
    expect(hall.ducts.length).toBeGreaterThan(0);
    const flat = hvacPlan(flats).result.rooms.find((r) => r.kind === 'flat')!;
    expect(flat.ac.reduce((s, u) => s + u.units, 0)).toBe(flats.brief.bedrooms + 1);
  });
});

describe('electrical', () => {
  const e = electricalPlan(bungalow, { hvac: hvacPlan(bungalow), water: waterPlan(bungalow, { occupants: 5, borehole: true, hotWater: true }), plumbing: plumbingPlan(bungalow, { occupants: 5 }) });
  it('gives a house the circuits an electrician would draw', () => {
    const c = e.result.circuits;
    for (const x of c.filter((k) => k.kind === 'lighting')) expect(x).toMatchObject({ breakerA: 10, mm2: 1.5, rcd: true });
    for (const x of c.filter((k) => k.ring)) expect(x).toMatchObject({ breakerA: 32, mm2: 2.5 });
    expect(c.find((k) => k.kind === 'cooker')).toMatchObject({ breakerA: 32, mm2: 6 });
    expect(c.filter((k) => k.kind === 'ac')).toHaveLength(hvacPlan(bungalow).result.units.count);
    expect(c.filter((k) => k.kind === 'heater')).toHaveLength(bungalow.rooms.filter((r) => ['bathroom', 'ensuite'].includes(r.kind)).length);
    expect(e.result.demandKw).toBeGreaterThan(6);
    expect(e.result.demandKw).toBeLessThan(18);
    expect(e.result.demandKw).toBeLessThan(e.result.connectedKw);
    expect(e.result.boards[0]!.ways).toBeGreaterThanOrEqual(Math.ceil(c.length * 1.25) / (e.result.boards[0]!.phases === 3 ? 3 : 1) - 1);
    const room = bungalow.rooms.find((r) => e.result.boards[0]!.position.startsWith(r.name))!;
    expect(['bathroom', 'ensuite', 'wc', 'kitchen']).not.toContain(room.kind);
  });
  it('keeps every cable inside its breaker and its drop, and balances the phases of a big building', () => {
    for (const d of [bungalow, duplex, flats, design('office', 10), design('hotel'), design('warehouse')]) {
      const r = electricalPlan(d, { hvac: hvacPlan(d), plumbing: plumbingPlan(d) }).result;
      for (const c of r.circuits) {
        expect(c.breakerA).toBeGreaterThanOrEqual(c.designA - 0.5);
        expect(c.dropPct, `${d.brief.type} ${c.name}`).toBeLessThanOrEqual(c.kind === 'lighting' ? 3 : 5);
        const cable = DEFAULT_MEP_CONFIG.electrical.cables.find((k) => k.mm2 === c.mm2)!;
        if (!c.ring) expect(cable.amps * 0.87).toBeGreaterThanOrEqual(c.breakerA - 1e-6);
      }
      expect(r.supply.breakerA).toBeGreaterThanOrEqual(r.supply.amps);
      expect(Math.abs(r.phaseKw.reduce((a, b) => a + b, 0) - r.demandKw)).toBeLessThan(0.4);
    }
    const big = electricalPlan(flats, { hvac: hvacPlan(flats) }).result;
    expect(big.supply.phases).toBe(3);
    expect(big.imbalancePct).toBeLessThan(20);
    expect(big.boards.find((b) => b.name === 'Typical flat')!.qty).toBe(flats.rooms.filter((r) => r.kind === 'flat').length);
    // Coincidence: 24 flats need far less than 24 times one flat.
    expect(big.demandKw).toBeLessThan(24 * big.boards[0]!.demandKw * 0.7);
  });
});

describe('water and drainage', () => {
  it('sizes a house supply and finds the weak upper floor', () => {
    const b = plumbingPlan(bungalow, { occupants: 5 }).result;
    expect(b.pipes[0]!.mm).toBeGreaterThanOrEqual(32);
    expect(b.pipes[0]!.mm).toBeLessThanOrEqual(50);
    for (const p of b.pipes) expect(p.speedMs).toBeLessThanOrEqual(DEFAULT_MEP_CONFIG.plumbing.maxVelocityMs + 0.05);
    expect(b.booster).toBeNull();
    expect(plumbingPlan(duplex, { occupants: 6 }).result.booster).toMatchObject({ floors: [1] });
    const t = plumbingPlan(flats, { occupants: 72 }).result;
    expect(t.tank.where).toBe('roof');
    expect(t.heads[0]!.staticM).toBeGreaterThan(t.heads[5]!.staticM);
    expect(t.transfer!.hp).toBeGreaterThan(0);
    expect(plumbingPlan(design('hotel')).result.hotWater.kind).toBe('central');
    expect(roomFixtures(flats, flats.rooms.find((r) => r.kind === 'flat')!).find((f) => f.kind === 'wc')!.qty).toBe(2);
  });

  it('stacks, drains, septic tank and rain', () => {
    const d = drainagePlan(duplex, { occupants: 6 }).result;
    expect(d.stacks.length).toBeGreaterThan(0);
    expect(d.stacks.filter((s) => s.rooms.length).every((s) => s.mm >= 75 && s.mm <= 160)).toBe(true);
    expect(d.drain.mm).toBe(110);
    // 6 people × 180 L + 2,000 L, to the next 100 L.
    expect(d.septic.volumeL).toBe(3100);
    expect(d.septic.soakawayM2).toBe(Math.round(6 * 25 * 0.25));
    // Every wet room belongs to exactly one stack or ground group, within reach.
    const served = wetStacks(duplex).flatMap((s) => s.rooms.map((r) => r.id));
    expect(new Set(served).size).toBe(served.length);
    expect(served).toHaveLength(duplex.rooms.filter((r) => roomFixtures(duplex, r).length).length);
    // Rain: 150 mm/h on the roof plan.
    expect(d.storm.roofLps).toBeCloseTo((d.storm.roofM2 * 150) / 3600, 0);
    expect(d.storm.downpipes).toBeGreaterThanOrEqual(4);
    expect(drainagePlan(bungalow).result.stacks).toEqual([]);
    expect(drainagePlan(design('office', 10), { occupants: 158 }).result.septic.treatmentPlant).toBe(true);
  });
});

describe('fire and coordination', () => {
  it('counts people, stairs, detectors and risers', () => {
    const house = firePlan(bungalow).result;
    expect(house).toMatchObject({ riser: 'none', hoseReels: 0, emergencyLights: 0 });
    expect(house.detectors.heat).toBeGreaterThanOrEqual(1);
    const tall = firePlan(design('office', 10)).result;
    expect(tall.riser).toBe('wet');
    expect(tall.tankL).toBe(45000);
    expect(tall.floors.slice(1).every((f) => f.stairs >= 2)).toBe(true);
    expect(firePlan(design('office', 4)).warnings.join(' ')).toMatch(/plan 2/);
    expect(firePlan(design('event-hall')).result.finalExits.need).toBe(2);
  });
  it('finds wet rooms that do not stack, and the space plant needs', () => {
    const checks = coordinationChecks(flats, { hvac: hvacPlan(flats), electrical: electricalPlan(flats), plumbing: plumbingPlan(flats) });
    expect(checks.some((c) => c.topic === 'Plant space')).toBe(true);
    expect(checks.some((c) => c.topic === 'Risers')).toBe(true);
    const moved: Design = { ...duplex, rooms: duplex.rooms.map((r) => (r.storey === 0 && ['bathroom', 'ensuite', 'wc', 'kitchen', 'store', 'laundry'].includes(r.kind) ? { ...r, kind: 'study' as const } : r)) };
    expect(coordinationChecks(moved).some((c) => c.topic === 'Wet rooms' && c.level === 'warn')).toBe(true);
    expect(coordinationChecks(duplex).length).toBeGreaterThan(0);
  });
});

describe('the whole project', () => {
  it('works for every building type and height, with no NaN, and the same answer twice', () => {
    for (const type of BUILDING_TYPE_KEYS) {
      const { min, max, default: mid } = BUILDING_TYPES[type].storeys;
      for (const s of new Set([min, mid, max])) {
        const d = design(type, s);
        if (!d) continue;
        const base = planProject(d, DEFAULT_PROJECT); const p = engineeringPlans(d, DEFAULT_PROJECT, base);
        expect(badNumbers(p), `${type} ${s}`).toEqual([]);
        expect(badNumbers(engineeringSummary(p)), `${type} ${s}`).toEqual([]);
        expect(engineeringPlans(d, DEFAULT_PROJECT, base)).toEqual(p);
        for (const k of ['hvac', 'electrical', 'plumbing', 'drainage', 'fire', 'structure'] as const) {
          expect(p[k].steps.length).toBeGreaterThan(1);
          expect(p[k].assumptions.join(' ')).toMatch(/licensed|registered/);
        }
        const h = p.hvac.result;
        if (h.conditionedM2) { expect(h.wPerM2, `${type} ${s}`).toBeGreaterThan(60); expect(h.wPerM2, `${type} ${s}`).toBeLessThan(450); }
        expect(p.electrical.result.demandKw).toBeGreaterThan(0);
        expect(projectChecks(DEFAULT_PROJECT, d, { ...base, coordination: p.coordination }).length).toBeGreaterThan(0);
      }
    }
  }, 60_000);

  it('keeps the earlier plans as they were, survives a design with no openings or walls, and an older config', () => {
    const eng = (d: Design, cfg?: typeof DEFAULT_PLANNING_CONFIG, o?: Record<string, unknown>) => engineeringPlans(d, DEFAULT_PROJECT, planProject(d, DEFAULT_PROJECT, cfg), cfg, o);
    expect(Object.keys(planProject(duplex, DEFAULT_PROJECT))).toEqual(['cooling', 'water', 'energy', 'budget', 'loads']);
    expect(eng(duplex, undefined, { frontFaces: 'e', roofInsulation: true }).hvac.result.frontFaces).toBe('e');
    expect(normaliseProject({ systems: { ...DEFAULT_PROJECT.systems, site: { frontFaces: 'up', bearingKpa: 5 } as never } }).systems.site).toEqual({ frontFaces: null, roofInsulation: false, electricCooking: true, bearingKpa: null });
    expect(badNumbers(eng({ ...bungalow, openings: [], walls: [], elements: [] }))).toEqual([]);
    const { mep: _m, structure: _s, ...old } = DEFAULT_PLANNING_CONFIG;
    expect(eng(bungalow, old as typeof DEFAULT_PLANNING_CONFIG)).toEqual(eng(bungalow));
    expect(projectChecks(DEFAULT_PROJECT, bungalow, {}).length).toBeGreaterThan(0);
  });
});
