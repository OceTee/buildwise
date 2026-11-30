import { describe, expect, it } from 'vitest';
import { applyFinishes, billOfMaterials, cladAreas, normaliseProject, planProject, remixGallery, wallAreas } from '../src/index';

const d0 = remixGallery({ widthM: 18, depthM: 36 }, { type: 'bungalow', storeys: 1, bedrooms: 4, style: 'modern' }, {}, { seed: 4, count: 1 }).options[0]!.design;
const plain = applyFinishes(d0, Object.fromEntries(d0.blocks.map((b) => [b.id, { walls: 'render-white' as const }])));

describe('changing materials', () => {
  it('changes only what was chosen and leaves the original design alone', () => {
    const d = applyFinishes(d0, { [d0.blocks[0]!.id]: { walls: 'brick' } });
    expect(d.finishes.find((f) => f.block === d0.blocks[0]!.id)!.walls).toBe('brick'); expect(d).not.toBe(d0); expect(applyFinishes(d0, {})).toBe(d0); expect(applyFinishes(d0, { nowhere: { walls: 'stone' } })).toBe(d0);
    expect(d.rooms).toBe(d0.rooms);
  });
  it('moves the cost and the materials list with the wall area, and paint makes way for cladding', () => {
    const p = normaliseProject({}); const base = planProject(plain, p).budget.result; expect(base.lines.some((l) => l.key === 'cladding')).toBe(false);
    const stone = applyFinishes(plain, { [plain.blocks[0]!.id]: { walls: 'stone' } }); const after = planProject(stone, p).budget.result;
    const m2 = cladAreas(stone)[0]!.m2; expect(m2).toBeGreaterThan(10); expect(wallAreas(stone).reduce((s, a) => s + a.m2, 0)).toBeGreaterThan(m2);
    expect(after.lines.find((l) => l.key === 'cladding')!.minor).toBe(Math.round(m2 * 26_000_00)); expect(after.totalMinor).toBeGreaterThan(base.totalMinor);
    const bom0 = billOfMaterials(plain), bom1 = billOfMaterials(stone); expect(bom0.some((l) => l.key === 'clad-stone')).toBe(false); expect(bom1.find((l) => l.key === 'clad-stone')!.quantity).toBeGreaterThanOrEqual(Math.ceil(m2));
    expect(bom1.find((l) => l.key === 'paint-exterior')!.quantity).toBeLessThanOrEqual(bom0.find((l) => l.key === 'paint-exterior')!.quantity);
  });
});
