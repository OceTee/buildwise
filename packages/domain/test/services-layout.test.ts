import { describe, expect, it } from 'vitest';
import { SERVICE_SYSTEMS, engineeringPlans, generateDesigns, normaliseProject, planProject, remixGallery, servicesLayout, type Design } from '../src/index';

const layout = (d: Design) => { const p = normaliseProject({}); const base = planProject(d, p); return servicesLayout(d, engineeringPlans(d, p, base), { solarPanels: 8, inverterKw: 5, batteryKwh: 10, generatorKva: 10 }); };
const houses = [1, 2].flatMap((storeys) => remixGallery({ widthM: 18, depthM: 36 }, { type: storeys === 1 ? 'bungalow' : 'duplex', storeys, bedrooms: 4 }, {}, { seed: 4, count: 3 }).options.map((o) => o.design));

describe('the services in the building', () => {
  it('serves every bathroom, kitchen and cooled room of a house, with every system present', () => {
    for (const d of houses) {
      const s = layout(d);
      for (const sys of SERVICE_SYSTEMS) expect(s.items.some((i) => i.system === sys) || s.runs.some((r) => r.system === sys), `${d.id} ${sys}`).toBe(true);
      for (const r of d.rooms.filter((x) => ['bathroom', 'ensuite', 'wc'].includes(x.kind))) {
        expect(s.runs.some((k) => k.system === 'cold' && k.label.includes(r.name)), `${d.id} cold ${r.name}`).toBe(true);
        expect(s.runs.some((k) => k.system === 'waste' && k.label.includes(r.name)), `${d.id} waste ${r.name}`).toBe(true);
        expect(s.items.some((k) => k.kind === 'fan' && k.label.includes(r.name)), `${d.id} fan ${r.name}`).toBe(true);
      }
      for (const r of d.rooms.filter((x) => x.kind === 'living' || x.kind === 'master')) expect(s.items.some((k) => k.kind === 'indoor' && k.label.includes(r.name)), `${d.id} split ${r.name}`).toBe(true);
      expect(s.items.filter((k) => k.kind === 'indoor').length).toBe(s.items.filter((k) => k.kind === 'outdoor').length);
    }
  });
  it('keeps equipment on the plot, outdoor units outdoors, and drains falling', () => {
    for (const d of houses) {
      const s = layout(d);
      for (const i of s.items) { expect(Number.isFinite(i.x + i.y + i.z)).toBe(true); if (i.kind !== 'panel') { expect(i.x, `${d.id} ${i.label}`).toBeGreaterThan(-0.5); expect(i.x).toBeLessThan(d.plot.widthM + 0.5); expect(i.y).toBeGreaterThan(-0.5); expect(i.y).toBeLessThan(d.plot.depthM + 0.5); } }
      for (const i of s.items.filter((k) => k.kind === 'outdoor' && k.z < 1)) expect(d.blocks.some((b) => i.x > b.x + 0.05 && i.x < b.x + b.w - 0.05 && i.y > b.y + 0.05 && i.y < b.y + b.d - 0.05), `${d.id} ${i.label}`).toBe(false);
      for (const r of s.runs.filter((k) => k.system === 'waste')) for (let i = 1; i < r.pts.length; i++) expect(r.pts[i]!.z, `${d.id} ${r.label}`).toBeLessThanOrEqual(r.pts[i - 1]!.z + 0.02);
      for (const r of s.runs) expect(r.pts.length).toBeGreaterThanOrEqual(2);
      const tank = s.items.find((k) => k.kind === 'septic'); if (tank) for (const b of d.blocks) expect(tank.x + tank.w / 2 < b.x || tank.x - tank.w / 2 > b.x + b.w || tank.y + tank.d / 2 < b.y || tank.y - tank.d / 2 > b.y + b.d, `${d.id} septic under the house`).toBe(true);
    }
  });
  it('lays out larger buildings too', () => {
    for (const type of ['apartments', 'office', 'clinic'] as const) { const d = generateDesigns({ widthM: 30, depthM: 40 }, { type, storeys: type === 'clinic' ? 1 : 3, units: 4 }).designs[0]!; const s = layout(d); expect(s.runs.length).toBeGreaterThan(10); expect(s.items.length).toBeGreaterThan(10); }
  });
});
