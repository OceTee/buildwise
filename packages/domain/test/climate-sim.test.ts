import { describe, expect, it } from 'vitest';
import { freeDesigns, AirFlow, roofHeights, roofRunoff, solarPosition, sunHours, sunOnPlot } from '../src/index';

const house = freeDesigns({ widthM: 18, depthM: 36 }, { type: 'bungalow', storeys: 1, bedrooms: 3, roof: 'hip' }, { seed: 4, tries: 200, count: 1, idea: 'quiet-wing' })[0]!;

describe('the sun', () => {
  it('rises in the east, is overhead near noon in Nigeria and sets in the west', () => {
    const noon = solarPosition(7.5, 80, 12); expect(noon.elev).toBeGreaterThan(80);
    const am = solarPosition(7.5, 80, 8); expect(am.bearing).toBeGreaterThan(70); expect(am.bearing).toBeLessThan(110); expect(am.elev).toBeGreaterThan(20); expect(am.elev).toBeLessThan(40);
    const pm = solarPosition(7.5, 80, 16); expect(pm.bearing).toBeGreaterThan(250); expect(pm.bearing).toBeLessThan(290);
    // June sun stands in the north there, December sun in the south.
    expect(Math.cos((solarPosition(7.5, 172, 12).bearing * Math.PI) / 180)).toBeGreaterThan(0.9); expect(Math.cos((solarPosition(7.5, 355, 12).bearing * Math.PI) / 180)).toBeLessThan(-0.9);
  });
  it('comes from the left of a south-facing plot in the afternoon, and from the street of a west-facing one', () => {
    expect(sunOnPlot(7.5, 80, 16, 's').az).toBeGreaterThan(70); expect(Math.abs(sunOnPlot(7.5, 80, 16, 'w').az)).toBeLessThan(25);
  });
  it('reaches floors near windows only, and less under deep eaves', () => {
    const s = sunHours(house, 0, 7.5, 355, 's'); const lit = [...s.hours].filter((h) => h > 0).length, all = [...s.hours].filter((h) => h >= 0).length;
    expect(all).toBeGreaterThan(500); expect(lit).toBeGreaterThan(10); expect(lit / all).toBeLessThan(0.6); expect(Math.max(...s.hours)).toBeLessThanOrEqual(12);
    const deep = sunHours({ ...house, roof: { ...house.roof, overhangM: 2.4 } }, 0, 7.5, 355, 's'); expect([...deep.hours].reduce((a, h) => a + Math.max(0, h), 0)).toBeLessThan([...s.hours].reduce((a, h) => a + Math.max(0, h), 0));
  });
});

describe('the wind', () => {
  it('keeps its speed in the open, slows in the lee and is stopped by walls; open windows let it through', { timeout: 60_000 }, () => {
    const open = new AirFlow(house, 0, true, 0.2); open.wind(180, 's'); open.run(500);
    const v = open.at(0.4, 0.5); expect(Math.hypot(v.x, v.y)).toBeGreaterThan(0.6); expect(Math.hypot(v.x, v.y)).toBeLessThan(1.6);
    for (let k = 0; k < open.solid.length; k++) { expect(Number.isFinite(open.ux[k]!)).toBe(true); if (open.solid[k]) expect(open.ux[k]).toBe(0); }
    const shut = new AirFlow(house, 0, false, 0.2); shut.wind(180, 's'); shut.run(500);
    const mean = (a: AirFlow) => { const r = a.rooms(); return r.reduce((s, x) => s + x.speed, 0) / r.length; };
    expect(mean(open)).toBeGreaterThan(mean(shut) * 1.5); expect(mean(open)).toBeGreaterThan(0.02); expect(mean(open)).toBeLessThan(0.9);
  });
});

describe('the rain', () => {
  it('runs down every slope to the eaves, and all of it is counted', () => {
    const r = roofHeights(house); const mid = r.surface((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2)!; expect(mid.z).toBeGreaterThan(3); expect(mid.nz).toBeGreaterThan(0.7);
    const run = roofRunoff(house, 150); const area = house.blocks.reduce((s, b) => s + b.w * b.d, 0);
    expect(run.totalLps).toBeGreaterThan((area * 150) / 3600 * 0.9); expect(run.edges.reduce((s, e) => s + e.lps, 0)).toBeCloseTo(run.totalLps, 0);
  });
});
