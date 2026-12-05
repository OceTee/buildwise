import { describe, expect, it } from 'vitest';
import { HOME_ROOMS, HOME_ROOM_KEYS, askFor, askedRooms, candidateDesigns, findDesign, fitAdvice, furnishFloor, gardenRooms, generateDesigns, linkProblems, normaliseBrief, readBriefText, remixGallery, roomCount, type Design, type DesignBrief } from '../src/index';

const P = { widthM: 18.29, depthM: 36.58 }; const BIG = { widthM: 30, depthM: 40 };
const named = (d: Design, re: RegExp) => d.rooms.filter((r) => re.test(r.name)).length;
const gallery = (plot: typeof P, b: Partial<DesignBrief>) => remixGallery(plot, b, { taste: 'modern' }, { seed: 3, count: 8 }).options.map((o) => o.design);

describe('the rooms a person asks for', () => {
  it('counts: asking for a room, more of it, and none; older briefs mean one', () => {
    let b = normaliseBrief({ type: 'duplex', storeys: 2, bedrooms: 4, study: true });
    expect(roomCount(b, 'study')).toBe(1); expect(b.counts).toBeUndefined();
    b = normaliseBrief({ ...b, ...askFor(b, 'study', 3) }); expect(roomCount(b, 'study')).toBe(3);
    b = normaliseBrief({ ...b, ...askFor(b, 'studio', 2) }); expect(b.features).toContain('studio'); expect(roomCount(b, 'studio')).toBe(2);
    b = normaliseBrief({ ...b, ...askFor(b, 'study', 0) }); expect(b.study).toBe(false); expect(roomCount(b, 'study')).toBe(0);
    expect(normaliseBrief({ ...b, counts: { study: 99, gym: 9, castle: 4 } as never }).counts).toEqual({ study: HOME_ROOMS.study.max });
    expect(normaliseBrief({ type: 'hotel', counts: { study: 2 } }).counts).toBeUndefined();
    for (const k of HOME_ROOM_KEYS) expect(askedRooms(normaliseBrief({ ...b, ...askFor(b, k, 1) })).some((x) => x.key === k), k).toBe(true);
  });
  it('every design has exactly the studies asked for; spare space is never passed off as one', () => {
    for (const [type, storeys] of [['bungalow', 1], ['duplex', 2], ['duplex', 3]] as const) for (const n of [0, 1, 2, 3]) {
      const b = normaliseBrief({ type, storeys, bedrooms: 3, study: n > 0, counts: { study: n } });
      const ds = [...candidateDesigns(P, b).slice(0, 4), ...gallery(P, b).slice(0, 6)]; expect(ds.length, `${type} ${n}`).toBeGreaterThan(0);
      for (const d of ds) expect(named(d, /^Study( \d)?$/), `${d.id} ${n}`).toBe(n);
    }
  }, 60_000);
  it('work and family rooms are all there, with a door each, and the drawing is rebuilt from its id', () => {
    for (const [plot, b] of [[P, { type: 'bungalow', storeys: 1, bedrooms: 3, study: true, counts: { study: 2 }, features: ['meeting', 'studio'] }], [P, { type: 'bungalow', storeys: 1, bedrooms: 5, study: true, features: ['meeting', 'library', 'workshop'] }], [P, { type: 'duplex', storeys: 2, bedrooms: 4, study: true, features: ['meeting', 'studio', 'library'] }], [BIG, { type: 'duplex', storeys: 2, bedrooms: 5, study: true, features: ['family-lounge', 'playroom', 'gym', 'laundry', 'prayer'] }]] as [typeof P, Partial<DesignBrief>][]) {
      const brief = normaliseBrief(b); const ds = gallery(plot, brief); expect(ds.length, JSON.stringify(b)).toBeGreaterThan(1);
      for (const d of ds) {
        for (const x of askedRooms(brief)) { const n = named(d, new RegExp(`^${x.name}$`)); if (HOME_ROOMS[x.key].kind === 'store') expect(n).toBeGreaterThan(0); else expect(n, `${d.id} ${x.name}`).toBe(1); }
        expect(d.checks.filter((c) => c.status === 'fail')).toEqual([]); expect(linkProblems(d)).toEqual([]);
        for (const r of d.rooms.filter((q) => q.block === 'garden')) expect(d.openings.some((o) => o.roomId === r.id && o.kind === 'door'), r.name).toBe(true);
        expect(findDesign(plot, brief, d.id)?.rooms, d.id).toEqual(d.rooms);
        for (const r of d.rooms.filter((q) => q.name === 'Meeting room')) expect(furnishFloor(d, r.storey).some((i) => i.roomId === r.id && i.kind === 'dining-table'), d.id).toBe(true);
      }
    }
  }, 60_000);
  it('a garden building takes only rooms that suit it, and only when the house is full', () => {
    expect(gallery(BIG, { type: 'duplex', storeys: 2, bedrooms: 3, study: true }).some((d) => d.blocks.some((b) => b.id === 'garden'))).toBe(false);
    const brief = normaliseBrief({ type: 'bungalow', storeys: 1, bedrooms: 4, study: true, features: ['studio', 'gym', 'workshop', 'library'] });
    const out = gallery(P, brief).filter((d) => d.brief.garden); expect(out.length).toBeGreaterThan(0);
    for (const d of out) {
      const g = d.blocks.find((b) => b.id === 'garden')!; const house = d.blocks.filter((b) => b.kind === 'house');
      expect(d.rooms.filter((r) => r.block === 'garden' && r.kind !== 'bathroom').map((r) => r.name).sort()).toEqual(gardenRooms(brief).slice(0, d.brief.garden).map((x) => x.name).sort());
      for (const b of house) expect(Math.max(g.x - b.x - b.w, b.x - g.x - g.w, g.y - b.y - b.d, b.y - g.y - g.d)).toBeGreaterThan(2.9);
      expect(d.metrics.coveragePct).toBeLessThanOrEqual(50.5);
    }
  }, 30_000);
  it('a wish list that cannot fit gets changes that do', () => {
    const brief = normaliseBrief({ type: 'bungalow', storeys: 1, bedrooms: 5 }); const plot = { widthM: 15.24, depthM: 30.48 };
    const advice = fitAdvice(plot, brief); expect(advice.length).toBeGreaterThan(0); expect(advice[0]!.label).toBe('Build it on two storeys');
    for (const a of advice) { const x = normaliseBrief({ ...brief, ...a.patch }); expect(generateDesigns(plot, x).designs.length + gallery(plot, x).length, a.label).toBeGreaterThan(0); }
    const all = normaliseBrief(HOME_ROOM_KEYS.reduce<DesignBrief>((b, k) => ({ ...b, ...askFor(b, k, 1) }), normaliseBrief({ type: 'bungalow', storeys: 1, bedrooms: 4 })));
    expect(gallery(plot, all)).toEqual([]); expect(fitAdvice(plot, all).length).toBeGreaterThan(0);
  }, 60_000);
  it('reads rooms and how many in plain words', () => {
    const r = (t: string) => readBriefText(t).brief;
    expect(r('4 bedroom duplex with two studies')).toMatchObject({ bedrooms: 4, study: true, counts: { study: 2 } });
    expect(r('bungalow with 3 home offices and a podcast studio')).toMatchObject({ study: true, counts: { study: 3 }, features: ['studio'] });
    expect(r('a house with a workshop, a pantry and a playroom').features).toEqual(expect.arrayContaining(['workshop', 'pantry', 'playroom']));
    expect(r('a 3 bedroom bungalow with a study').counts).toBeUndefined();
    expect(r('a 3 bedroom bungalow, no pantry').features ?? []).not.toContain('pantry');
  }, 120_000);
});
