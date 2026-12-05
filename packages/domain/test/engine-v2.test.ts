import { describe, expect, it } from 'vitest';
import {
  STARTING_BRIEF, LIBRARY_PATTERNS, accessibleBays, buildabilityChecks, designPage, dnaDifferent, findDesign, layoutDna, layoutFamily, layoutParking, normaliseBrief,
  parkingDepthFor, rectInPolygon, remixGallery, roomScaleFor, sharedTraits, type Design,
} from '../src/index';

/** Engine v2 (brief sections 4 and 5): DNA, the picker, clusters, three storeys, parking, buildability, the ladder, regions and size. */
const page = (plot: { widthM: number; depthM: number }, b: object, extra: object = {}) => designPage(plot, normaliseBrief({ ...STARTING_BRIEF, ...b }), {}, { patterns: LIBRARY_PATTERNS, seed: 5, count: 6, ...extra });
const ok = (d: Design) => d.checks.every((c) => c.status !== 'fail');

describe('layout DNA and the page', () => {
  it('reads six traits, and the page leads with options that share at most two of them', () => {
    const p = page({ widthM: 30.48, depthM: 30.48 }, { type: 'bungalow', storeys: 1, bedrooms: 3 });
    expect(p.options.length).toBeGreaterThanOrEqual(4);
    const dna = p.options.map((o) => layoutDna(o.design));
    expect(new Set(p.options.map((o) => layoutFamily(o.design))).size).toBe(p.options.length);
    expect(dna[0]!.stairs).toBe('none');
    expect(dnaDifferent(dna[0]!, dna[1]!)).toBe(true);
    expect(sharedTraits(dna[0]!, dna[0]!)).not.toContain('stairs');
    for (const o of p.options) expect(o.differs.length).toBeGreaterThan(3);
  }, 60_000);
});

describe('large households and three storeys', () => {
  it('plans ten bedrooms in clusters, every one rebuilt from its id', () => {
    const plot = { widthM: 45, depthM: 60 };
    const brief = normaliseBrief({ ...STARTING_BRIEF, type: 'duplex', storeys: 2, bedrooms: 10 });
    const p = remixGallery(plot, brief, {}, { patterns: LIBRARY_PATTERNS, seed: 2, count: 6 });
    const c = p.options.find((o) => ['clusters', 'comb'].includes(layoutFamily(o.design)));
    expect(c).toBeTruthy();
    expect(ok(c!.design)).toBe(true);
    expect(c!.design.rooms.filter((r) => r.kind === 'bedroom' || r.kind === 'master').length).toBe(10);
    expect(findDesign(plot, brief, c!.design.id)?.id).toBe(c!.design.id);
  }, 60_000);
  it('draws three-storey houses with the master suite on top', () => {
    const p = page({ widthM: 18.29, depthM: 36.58 }, { type: 'duplex', storeys: 3, bedrooms: 4 });
    expect(p.options.length).toBeGreaterThan(0);
    const d = p.options[0]!.design; expect(d.storeys).toBe(3); expect(ok(d)).toBe(true);
    expect(d.rooms.find((r) => r.kind === 'master')?.storey).toBe(2);
  }, 60_000);
});

describe('parking', () => {
  it('lays out a car park with aisles and accessible bays for a hundred and fifty cars', () => {
    const p = layoutParking({ x: 0, y: 0, w: 80, d: 60 }, 150);
    expect(p.bays.length).toBe(150); expect(p.aisles.length).toBeGreaterThan(1); expect(p.accessible).toBe(accessibleBays(150));
    for (const b of p.bays) for (const a of p.aisles) expect(Math.min(b.x + b.w, a.x + a.w) - Math.max(b.x, a.x) > 0.01 && Math.min(b.y + b.d, a.y + a.d) - Math.max(b.y, a.y) > 0.01).toBe(false);
    expect(layoutParking({ x: 0, y: 0, w: 14, d: 6 }, 2).aisles).toEqual([]);
    expect(parkingDepthFor(2, 14)).toBeLessThan(parkingDepthFor(40, 14));
  });
  it('parks eight cars beside a house when asked, and many more at an event hall', () => {
    const d = page({ widthM: 30.48, depthM: 30.48 }, { type: 'duplex', storeys: 2, bedrooms: 4, parking: 8, parkingPosition: 'side' }).options[0]!.design;
    expect(d.parking.length).toBe(8);
    const hall = designPage({ widthM: 90, depthM: 90 }, { type: 'event-hall', storeys: 1, units: 600, parking: 150 }, {}, { seed: 1 }).options[0]!.design;
    expect(hall.parking.length).toBe(150); expect(hall.parkingAisles?.length).toBeGreaterThan(0);
  }, 60_000);
});

describe('buildability', () => {
  it('fails an upper room standing out past the floor below', () => {
    const d = page({ widthM: 18.29, depthM: 36.58 }, { type: 'duplex', storeys: 2, bedrooms: 4 }).options[0]!.design;
    expect(buildabilityChecks(d).filter((c) => c.status === 'fail')).toEqual([]);
    const up = d.rooms.find((r) => r.storey === 1 && r.kind === 'bedroom')!;
    const moved = { ...d, rooms: d.rooms.map((r) => (r === up ? { ...r, y: r.y + 25 } : r)) };
    expect(buildabilityChecks(moved).find((c) => c.code === 'build-support')?.status).toBe('fail');
  }, 60_000);
});

describe('the fallback ladder, regions and size', () => {
  it('never comes back empty on a half plot: it says what it changed', () => {
    const p = page({ widthM: 9.14, depthM: 18.29 }, { type: 'bungalow', storeys: 1, bedrooms: 2 });
    expect(p.options.length).toBeGreaterThan(0);
    expect(p.adjusted?.steps.map((s) => s.key)).toContain('storey');
    expect(p.adjusted?.line).toMatch(/two storeys/);
    expect(page({ widthM: 9.14, depthM: 18.29 }, { type: 'bungalow', storeys: 1, bedrooms: 2 }, { ladder: false }).adjusted).toBeUndefined();
  }, 120_000);
  it('keeps every design inside the region marked, any shape', () => {
    const region: [number, number][] = [[40, 30], [85, 30], [85, 85], [60, 85], [60, 55], [40, 55]];
    const p = page({ widthM: 90, depthM: 90 }, { type: 'duplex', storeys: 2, bedrooms: 4, region });
    expect(p.options.length).toBeGreaterThan(0);
    for (const o of p.options) for (const b of o.design.blocks.filter((x) => x.kind === 'house')) expect(rectInPolygon(b, region)).toBe(true);
  }, 60_000);
  it('sizes the houses to a floor-area range', () => {
    const plot = { widthM: 30.48, depthM: 30.48 };
    const k = roomScaleFor(plot, { ...STARTING_BRIEF, type: 'duplex', storeys: 2, bedrooms: 4, areaM2: [330, 380] })!;
    expect(k).toBeGreaterThan(1);
    const p = page(plot, { type: 'duplex', storeys: 2, bedrooms: 4, areaM2: [330, 380] });
    expect(p.roomScale).toBe(k);
    expect(p.options.some((o) => o.design.metrics.grossFloorM2 >= 330 * 0.9 && o.design.metrics.grossFloorM2 <= 380 * 1.1)).toBe(true);
  }, 90_000);
});

describe('after choosing', () => {
  it('moves the building on the land, turns it the other way round, and refuses to cross the building line', async () => {
    const { applyEdits } = await import('../src/index');
    const d = page({ widthM: 30.48, depthM: 30.48 }, { type: 'bungalow', storeys: 1, bedrooms: 3 }).options.find((o) => !o.design.shape || o.design.shape.kind === 'split')!.design;
    const moved = applyEdits(d, [{ op: 'shift', dx: 0, dy: 0.5 }]);
    expect(moved.results).toEqual([null]);
    expect(moved.design.footprint.y).toBeCloseTo(d.footprint.y + 0.5, 2);
    expect(moved.design.checks.every((c) => c.status !== 'fail')).toBe(true);
    const flipped = applyEdits(d, [{ op: 'flip' }]);
    expect(flipped.results).toEqual([null]);
    expect(applyEdits(d, [{ op: 'shift', dx: 0, dy: -50 }]).results[0]).toMatch(/building line/);
  }, 60_000);
  it('leans the page towards the garden side asked for, without dropping anything', async () => {
    const { gardenSide } = await import('../src/index');
    const plot = { widthM: 30.48, depthM: 30.48 };
    const plain = page(plot, { type: 'bungalow', storeys: 1, bedrooms: 3 });
    const back = designPage(plot, normaliseBrief({ ...STARTING_BRIEF, type: 'bungalow', storeys: 1, bedrooms: 3 }), { gardenSide: 'back' }, { patterns: LIBRARY_PATTERNS, seed: 5, count: 6 });
    expect(back.options.length).toBe(plain.options.length);
    expect(back.options.filter((o) => gardenSide(o.design) === 'back').length).toBeGreaterThanOrEqual(plain.options.filter((o) => gardenSide(o.design) === 'back').length);
  }, 90_000);
});
