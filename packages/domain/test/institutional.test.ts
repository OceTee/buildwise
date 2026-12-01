import { describe, expect, it } from 'vitest';
import { LIBRARY_PATTERNS, accessProblems, doorBetween, furnishFloor, generateDesigns, institutionalProblems, livable, normaliseBrief, remixGallery, roomLinks, sharedEdge, STARTING_BRIEF, type BuildingType } from '../src/index';

const TYPES: BuildingType[] = ['apartments', 'hotel', 'office', 'school', 'clinic', 'worship', 'event-hall', 'shops', 'mixed-use', 'warehouse'];
const PLOTS = [{ widthM: 22, depthM: 40 }, { widthM: 40, depthM: 60 }, { widthM: 60, depthM: 90 }];

describe('never a prison', () => {
  it('no long hall of doors, no row of equal cells, no long blank wall, and every room reached by halls, in buildings of every kind and size', () => {
    let made = 0; const bad: string[] = [];
    for (const type of TYPES) for (const plot of PLOTS) for (const storeys of [1, 3]) for (const k of [1, 2]) {
      const b = normaliseBrief({ type, storeys }); const brief = normaliseBrief({ type, storeys, units: Math.round(b.units * k) });
      for (const d of generateDesigns(plot, brief).designs) { made++; bad.push(...[...institutionalProblems(d), ...accessProblems(d)].map((p) => `${d.id} on ${plot.widthM} m: ${p}`)); }
    }
    expect(bad).toEqual([]); expect(made).toBeGreaterThan(200);
  }, 120_000);
  it('a larger building is offered as wings round a garden, its halls lit', () => {
    for (const [type, units, storeys] of [['hotel', 20, 2], ['school', 8, 1], ['clinic', 8, 1], ['office', 4, 2]] as const) {
      const d = generateDesigns({ widthM: 40, depthM: 60 }, normaliseBrief({ type, units, storeys })).designs.find((x) => x.typology === 'wings')!; expect(d, type).toBeTruthy();
      for (const h of d.rooms.filter((r) => r.name === 'Garden hall' && r.storey === 0 && r.block !== 'b1')) expect(d.openings.some((o) => o.roomId === h.id && o.kind === 'window'), `${type} ${h.name}`).toBe(true);
    }
  }, 30_000);
  it('says what is wrong with a bar of cells', () => {
    const d = generateDesigns({ widthM: 40, depthM: 60 }, normaliseBrief({ type: 'school', units: 8 })).designs[0]!;
    const cells = Array.from({ length: 7 }, (_, i) => ({ id: `c${i}`, kind: 'classroom' as const, name: `Classroom ${i + 1}`, storey: 0, block: 'b1', x: 2 + i * 7, y: 8, w: 7, d: 7 }));
    const bar = { ...d, rooms: [...cells, { id: 'h', kind: 'corridor' as const, name: 'Corridor', storey: 0, block: 'b1', x: 2, y: 15, w: 49, d: 2 }] };
    expect(institutionalProblems(bar).join(' ')).toMatch(/runs 49 m in a straight line past 7 doors.*7 equal classrooms stand in one unbroken row/);
  });
});

describe('what every home starts with', () => {
  const homes = ([['bungalow', 1, 3], ['bungalow', 1, 5], ['duplex', 2, 4], ['duplex', 2, 6]] as const).flatMap(([type, storeys, bedrooms]) => remixGallery({ widthM: 18.29, depthM: 36.58 }, normaliseBrief({ ...STARTING_BRIEF, type, storeys, bedrooms }), {}, { patterns: LIBRARY_PATTERNS, seed: 5, avoidIds: [], count: 12 }).options.map((o) => o.design));
  it('has options for them', () => { expect(homes.length).toBeGreaterThanOrEqual(40); expect(homes.every(livable)).toBe(true); });
  it('every bedroom has its own toilet and its own wardrobe', () => {
    for (const d of homes) for (const r of d.rooms.filter((x) => x.kind === 'bedroom' || x.kind === 'master')) {
      expect(d.rooms.some((e) => e.kind === 'ensuite' && doorBetween(d.openings, e, r)), `${d.id} ${r.name} toilet`).toBe(true);
      expect(furnishFloor(d, r.storey).some((f) => f.roomId === r.id && f.kind === 'wardrobe') || d.rooms.some((w) => /wardrobe/i.test(w.name) && doorBetween(d.openings, w, r)), `${d.id} ${r.name} wardrobe`).toBe(true);
    }
  });
  it('the kitchen, its store and the living space beside it are one: no walls between, unless they asked for walls', () => {
    const between = (d: (typeof homes)[number]) => { const k = d.rooms.find((r) => r.kind === 'kitchen'); if (!k) return []; const links = roomLinks(d); return d.rooms.filter((r) => r.storey === k.storey && (['living', 'dining'].includes(r.kind) || /^(pantry|store)/i.test(r.name)) && (sharedEdge(k, r)?.to ?? 0) - (sharedEdge(k, r)?.from ?? 0) >= 1.2).map((r) => links.find((l) => (l.a === r.id && l.b === k.id) || (l.b === r.id && l.a === k.id))?.kind); };
    for (const d of homes) for (const kind of between(d)) expect(kind, d.id).toBe('open');
    const walled = remixGallery({ widthM: 18.29, depthM: 36.58 }, normaliseBrief({ ...STARTING_BRIEF, bedrooms: 3, kitchenWalls: true }), {}, { patterns: LIBRARY_PATTERNS, seed: 5, avoidIds: [], count: 6 }).options;
    expect(walled.length).toBeGreaterThan(0); for (const o of walled) for (const kind of between(o.design)) expect(kind).not.toBe('open');
  });
});
