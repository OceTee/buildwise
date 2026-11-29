import { describe, expect, it } from 'vitest';
import { BUILDING_TYPES, DEFAULT_STRUCTURE_CONFIG as C, beamDepthMm, columnSizeMm, generateDesigns, padSideM, slabFor, structurePlan, type BuildingType, type Design } from '../src/index';

const make = (type: BuildingType, storeys?: number): Design => {
  const i = BUILDING_TYPES[type];
  return generateDesigns(type === 'bungalow' || type === 'duplex' ? { widthM: 18, depthM: 36 } : { widthM: 60, depthM: 80 }, { type, storeys: storeys ?? i.storeys.default, units: i.units?.default ?? 0, features: i.defaultFeatures ?? [], bedrooms: i.bedrooms?.default ?? 3 }).designs[0]!;
};

describe('structural formulas', () => {
  it('slabs, beams, columns and pads from span and load', () => {
    expect(slabFor(4, 5)).toEqual({ kind: 'two-way', thicknessMm: 150 });
    // 5.6 ÷ 28 = 200 one way; 5.6 ÷ 34 = 165, up to 175 two ways.
    expect(slabFor(5.6, 12)).toEqual({ kind: 'one-way', thicknessMm: 200 });
    expect(slabFor(5.6, 6)).toEqual({ kind: 'two-way', thicknessMm: 175 });
    expect(slabFor(7, 16).kind).toBe('ribbed');
    expect(slabFor(10, 12).kind).toBe('waffle');
    expect(slabFor(0, 0).kind).toBe('none');
    // 6 m ÷ 13 = 462, up to 475.
    expect(beamDepthMm(6, 13, 300)).toBe(475);
    expect(beamDepthMm(2, 13, 300)).toBe(300);
    // 500 kN ÷ 10 N/mm² = 50,000 mm², 224 mm square.
    expect(columnSizeMm(500, 10, C.columnSizesMm)).toBe(225);
    expect(columnSizeMm(1500, 10, C.columnSizesMm)).toBe(400);
    expect(columnSizeMm(9000, 10, C.columnSizesMm)).toBe(1000);
    // 400 kN × 1.1 ÷ 100 = 4.4 m².
    expect(padSideM(400, 100, 0.9)).toBeCloseTo(2.1, 6);
    expect(padSideM(10, 100, 0.9)).toBe(0.9);
  });
});

describe('structural concept', () => {
  it('a bungalow stands on strips with no floor slab; a duplex gets a thin slab and 225 mm columns', () => {
    const b = structurePlan(make('bungalow')).result;
    expect(b.foundation).toMatchObject({ kind: 'strip', widthM: 0.68 });
    expect(b.slab.kind).toBe('none');
    expect(b.roof.kind).toBe('timber truss');
    const d = structurePlan(make('duplex')).result;
    expect(d.foundation.kind).toBe('pad');
    expect(d.columns.sizeMm).toBe(225);
    expect(d.slab.thicknessMm).toBeGreaterThanOrEqual(150);
    expect(d.slab.thicknessMm).toBeLessThanOrEqual(200);
    expect(d.beams.depthMm).toBeGreaterThanOrEqual(300);
    expect(d.beams.depthMm).toBeLessThanOrEqual(600);
    expect(d.loads.ultimateKnM2).toBeGreaterThan(10);
    expect(d.loads.ultimateKnM2).toBeLessThan(20);
  });

  it('columns grow with storeys and thin going up; soft ground changes the foundation', () => {
    const low = structurePlan(make('apartments', 3)).result; const high = structurePlan(make('apartments', 10)).result;
    expect(high.columns.worstLoadKn).toBeGreaterThan(low.columns.worstLoadKn * 2);
    expect(high.columns.sizeMm).toBeGreaterThan(low.columns.sizeMm);
    const sizes = high.columns.by.map((x) => x.sizeMm);
    expect([...sizes].sort((a, b) => b - a)).toEqual(sizes);
    expect(high.foundation.kind).toBe('piles');
    expect(structurePlan(make('duplex'), { bearingKpa: 50 }).result.foundation.kind).toBe('raft');
    expect(high.lateral).toMatch(/wind/);
    // Flats hide extra columns, so the grid stays economical.
    expect(high.grids[0]!.maxSpanM).toBeLessThanOrEqual(7.5);
    expect(structurePlan(make('duplex'), { tankLitres: 0 }).result.columns).toEqual(structurePlan(make('duplex')).result.columns);
  });

  it('halls get steel roofs and clear floors, and long spans and cantilevers are flagged', () => {
    const w = structurePlan(make('warehouse')).result;
    expect(w.roof.kind).toBe('steel truss');
    expect(w.columns.sizeMm).toBeGreaterThanOrEqual(350);
    expect(structurePlan(make('event-hall', 2)).warnings.join(' ')).toMatch(/clear span/);
    const s = structurePlan(make('school'));
    expect(s.result.slab.kind).not.toBe('none');
    expect(s.warnings.join(' ')).toMatch(/Beams of/);
    const d = make('duplex');
    const deep: Design = { ...d, elements: [...d.elements, { id: 'big', kind: 'balcony', storey: 1, x: d.footprint.x, y: d.footprint.y - 2.2, w: 4, d: 2.2 }] };
    expect(structurePlan(deep).warnings.join(' ')).toMatch(/projects? 2.2 m/);
    for (const x of ['duplex', 'apartments', 'office', 'hotel'] as BuildingType[]) {
      const dd = make(x); const r = structurePlan(dd).result;
      const perM2 = r.quantities.concreteM3 / dd.metrics.grossFloorM2;
      expect(perM2, x).toBeGreaterThan(0.1);
      expect(perM2, x).toBeLessThan(0.5);
      expect(r.quantities.steelKgPerM3).toBeGreaterThan(60);
      expect(r.quantities.steelKgPerM3).toBeLessThan(160);
    }
  });
});
