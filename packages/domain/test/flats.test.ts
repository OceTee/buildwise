import { describe, expect, it } from 'vitest';
import { doorBetween, flatFrontM, flatProblems, flatPlan, flatsOf, furnishFloor, generateDesigns, linkProblems, normaliseBrief, roomLinks } from '../src/index';

describe('inside a flat', () => {
  it('one to five bedrooms and up to two studies: every room has its door, its size and, where people live, a window', () => {
    for (const bedrooms of [1, 2, 3, 4, 5]) for (const study of [0, 1, 2]) for (const kitchen of ['open', 'closed'] as const) for (const bathrooms of ['own', 'master', 'shared'] as const) {
      const b = normaliseBrief({ type: 'apartments', storeys: 3, bedrooms, kitchen, allEnsuite: bathrooms === 'own', ensuite: bathrooms !== 'shared', study: study > 0, counts: { study } }); const at = `${bedrooms} ${study} ${kitchen} ${bathrooms}`;
      for (const [L, D] of [[flatFrontM(b), 8], [flatFrontM(b) + 1.7, 9], [flatFrontM(b) + 4, 10.5]] as const) {
        const d = flatPlan(b, L, D)!; expect(d, at).toBeTruthy();
        expect(d.rooms.filter((r) => r.kind === 'bedroom' || r.kind === 'master').length, at).toBe(bedrooms); expect(d.rooms.filter((r) => r.kind === 'study').length, at).toBe(study);
        expect(linkProblems(d), at).toEqual([]);
        expect(d.checks.filter((c) => c.status === 'fail' && ['room-sizes', 'wet-rooms'].includes(c.code)), at).toEqual([]);
        // The rooms fill the flat and nothing but the flat.
        expect(d.rooms.reduce((s, r) => s + r.w * r.d, 0), at).toBeCloseTo(L * D, 0);
        for (const r of d.rooms.filter((q) => ['living', 'living-kitchen', 'bedroom', 'master', 'study'].includes(q.kind))) expect(d.openings.some((o) => o.roomId === r.id && o.kind === 'window' && o.external), `${at} ${r.name}`).toBe(true);
        expect(d.openings.filter((o) => o.external && o.kind === 'door')).toHaveLength(1);
        if (bathrooms === 'own') for (const r of d.rooms.filter((q) => q.kind === 'bedroom' || q.kind === 'master')) expect(d.rooms.some((e) => e.kind === 'ensuite' && doorBetween(d.openings, e, r)), `${at} ${r.name} toilet`).toBe(true);
        for (const r of d.rooms.filter((q) => q.kind === 'bedroom' || q.kind === 'master')) expect(furnishFloor(d, 0).some((i) => i.roomId === r.id && i.kind === 'wardrobe'), `${at} ${r.name} wardrobe`).toBe(true);
        const links = roomLinks(d), living = d.rooms.find((r) => r.kind === 'living' || r.kind === 'living-kitchen')!; const beside = links.filter((l) => l.a === living.id || l.b === living.id).map((l) => d.rooms.find((r) => r.id === (l.a === living.id ? l.b : l.a))!);
        expect(beside.some((r) => r.kind === 'bedroom' || r.kind === 'master'), `${at} living to a bedroom`).toBe(false); expect(beside.some((r) => r.kind === 'corridor'), `${at} living to a hall`).toBe(true);
        // Never one long hall of bedroom doors.
        if (bedrooms > 2 && D < 10) for (const r of d.rooms.filter((q) => q.kind === 'corridor')) expect(Math.max(r.w, r.d), `${at} ${r.name}`).toBeLessThan(12.5);
        for (const r of d.rooms.filter((q) => q.kind === 'bedroom' || q.kind === 'master')) expect(furnishFloor(d, 0).some((i) => i.roomId === r.id && i.kind === 'bed'), `${at} ${r.name} bed`).toBe(true);
      }
      expect(flatPlan(b, flatFrontM(b) - 0.5, 8), at).toBeNull();
    }
  }, 60_000);
  it('a block is planned with flats their rooms fit into, each with its plan', () => {
    for (const [bedrooms, study] of [[1, 0], [2, 1], [3, 1], [4, 0], [5, 2]] as const) {
      const b = normaliseBrief({ type: 'apartments', storeys: 3, units: 4, bedrooms, study: study > 0, counts: { study } }); const ds = generateDesigns({ widthM: 30, depthM: 45 }, b).designs; expect(ds.length).toBeGreaterThan(0);
      for (const d of ds) { const f = flatsOf(d); expect(f.reduce((s, x) => s + x.count, 0), `${bedrooms} ${d.id}`).toBe(d.rooms.filter((r) => r.kind === 'flat').length); expect(flatProblems(d)).toEqual([]); const f0 = d.rooms.find((r) => r.kind === 'flat')!; expect(flatProblems({ ...d, rooms: [{ ...f0, w: 5, d: 4 }] }).join()).toMatch(/needs|need/); }
    }
  }, 30_000);
});
