import { describe, expect, it } from 'vitest';
import { applyEdits, bends, courtsOfDesign, findDesign, freeDesigns, furnishFloor, groundRects, linkProblems, liftAt, Navigator, planLandscape, splitSteps, stepInPlan, stepOnGround, toGround, toPlan, trueArea, tryHouseRequest, worldFor, type Design } from '../src/index';

const P = { widthM: 22, depthM: 40 };
const make = (idea: string, storeys: 1 | 2, bedrooms: number): Design[] => freeDesigns(P, { type: storeys === 1 ? 'bungalow' : 'duplex', storeys, bedrooms }, { seed: 6, tries: 80, count: 2, idea });
const CASES = [['ring', 1, 3], ['ring', 2, 4], ['arrow', 1, 3], ['arrow', 2, 4], ['half-level', 1, 3], ['half-level', 2, 4]] as const;

describe('round, triangular and split-level houses', () => {
  it('pass every check, link every room, stay inside the building lines and are rebuilt from their id', () => {
    for (const [idea, storeys, bedrooms] of CASES) {
      const ds = make(idea, storeys, bedrooms); expect(ds.length, `${idea} ${storeys}s`).toBeGreaterThan(0);
      for (const d of ds) {
        expect(d.shape?.kind).toBe({ ring: 'round', arrow: 'triangle', 'half-level': 'split' }[idea]);
        expect(d.checks.filter((c) => c.status === 'fail'), d.id).toEqual([]); expect(linkProblems(d), d.id).toEqual([]);
        for (const r of groundRects(d)) { expect(r.x).toBeGreaterThanOrEqual(d.envelope.x - 0.03); expect(r.x + r.w).toBeLessThanOrEqual(d.envelope.x + d.envelope.w + 0.03); expect(r.y + r.d).toBeLessThanOrEqual(d.envelope.y + d.envelope.d + 0.03); }
        expect(findDesign(P, d.brief, d.id)?.rooms, d.id).toEqual(d.rooms);
        expect(d.openings.filter((o) => o.label === 'Front door')).toHaveLength(1);
        expect(planLandscape(d, {}).items.length).toBeGreaterThan(5);
        expect(furnishFloor(d, 0).some((i) => i.kind === 'sofa'), d.id).toBe(true);
      }
    }
  }, 120_000);
  it('the plan and the ground agree: points, directions and areas go there and back', () => {
    for (const [idea, storeys, bedrooms] of CASES) for (const d of make(idea, storeys, bedrooms).slice(0, 1)) {
      const s = d.shape; let sum = 0;
      for (const r of d.rooms) {
        const [x, y] = [r.x + r.w / 2, r.y + r.d / 2]; const [X, Y] = toGround(s, x, y); const [bx, by] = toPlan(s, X, Y);
        expect(bx).toBeCloseTo(x, 5); expect(by).toBeCloseTo(y, 5);
        const g = stepOnGround(s, x, y, 0.3, -0.2); const b = stepInPlan(s, x, y, ...g); expect(b[0]).toBeCloseTo(0.3, 6); expect(b[1]).toBeCloseTo(-0.2, 6);
        sum += trueArea(s, r);
      }
      // Every floor is fully roomed: the rooms' true areas make the floor area.
      expect(Math.abs(sum - d.metrics.grossFloorM2) / d.metrics.grossFloorM2, d.id).toBeLessThan(0.03);
      if (bends(s)) expect(Math.abs(d.footprint.w - Math.max(...groundRects(d).map((r) => r.x + r.w)) + Math.min(...groundRects(d).map((r) => r.x)))).toBeLessThan(0.3);
    }
  }, 60_000);
  it('a ring keeps an open circular court, a split-level house climbs by steps a person can take', () => {
    const ring = make('ring', 1, 3)[0]!; const c = courtsOfDesign(ring)[0]!; expect(c.enclosed).toBe(true); expect(c.w).toBeGreaterThan(2.2);
    for (const storeys of [1, 2] as const) {
      const d = make('half-level', storeys, storeys === 1 ? 3 : 4)[0]!; const st = splitSteps(d); const s = d.shape!; if (s.kind !== 'split') throw new Error('not split');
      expect(st.length).toBeGreaterThanOrEqual(5); st.forEach((q, i) => expect(q.top - (st[i - 1]?.top ?? 0)).toBeLessThan(0.18)); expect(st[0]!.d).toBeGreaterThanOrEqual(0.27); expect(st[st.length - 1]!.top).toBeCloseTo(s.lift, 2);
      const b = d.blocks.find((x) => x.id === s.raised[0])!; expect(liftAt(d, b.x + b.w / 2, b.y + b.d / 2)).toBe(s.lift); expect(liftAt(d, d.blocks[0]!.x + 1, d.blocks[0]!.y + 1)).toBe(0);
    }
  }, 60_000);
  it('a person can walk from the street to the bedrooms', () => {
    for (const [idea, storeys, bedrooms] of CASES) {
      const d = make(idea, storeys, bedrooms)[0]!; const w = worldFor(d, null), nav = new Navigator(d, w); const door = d.openings.find((o) => o.label === 'Front door')!; const from = nav.spot((door.from + door.to) / 2, door.at - 2, 0)!;
      for (const r of d.rooms.filter((x) => x.kind === 'master' || x.kind === 'bedroom')) expect(nav.into(from, r), `${d.id} ${r.name}`).toBeTruthy();
    }
  }, 60_000);
  it('grow as a whole and keep their shape', () => {
    for (const [idea, storeys, bedrooms] of CASES) {
      const d = make(idea, storeys, bedrooms)[0]!; const c = tryHouseRequest(d, [], { grow: 1, share: 0.1, toM2: null, byM2: null, words: '', amount: 'a little' });
      if (!c.ok) { expect(c.message).toMatch(/cannot be made larger/); continue; }
      expect(c.after).toBeGreaterThan(c.before * 1.02); expect(c.design.shape?.kind).toBe(d.shape!.kind); expect(c.design.checks.filter((x) => x.status === 'fail'), d.id).toEqual([]); expect(applyEdits(d, c.edits).design.metrics.grossFloorM2).toBe(c.after);
    }
  }, 60_000);
});
