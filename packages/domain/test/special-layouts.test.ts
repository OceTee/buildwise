import { describe, expect, it } from 'vitest';
import { DESIGN_IDEAS, SPECIAL_ARRANGEMENTS, courtsOf, findDesign, freeDesigns, linkProblems, planLandscape, recipeFromKey, ideaOf, remixGallery, type Design } from '../src/index';

const P60 = { widthM: 18.29, depthM: 36.58 }; const P50 = { widthM: 15.24, depthM: 30.48 };
const kind = (d: Design) => { const a = recipeFromKey(ideaOf(d.id) ?? '')?.arrangement; return a && SPECIAL_ARRANGEMENTS.has(a) ? a : null; };

describe('special layouts: rings, courts and rows of pavilions', () => {
  it('a courtyard in the middle: built on four sides, glazed to it, with doors onto it, on one and two storeys', () => {
    for (const [plot, storeys, bedrooms] of [[P60, 1, 3], [P60, 1, 4], [P60, 2, 4], [P50, 1, 3], [P50, 2, 4]] as const) {
      const found = freeDesigns(plot, { type: storeys === 1 ? 'bungalow' : 'duplex', storeys, bedrooms }, { seed: 4, tries: 200, count: 2, idea: 'heart-court' });
      expect(found.length, `${plot.widthM} ${storeys}s ${bedrooms}b`).toBeGreaterThan(0);
      for (const d of found) {
        const c = courtsOf(d.blocks).filter((x) => x.enclosed);
        expect(c.length, d.id).toBe(1);
        expect(Math.min(c[0]!.w, c[0]!.d), d.id).toBeGreaterThanOrEqual(3.2);
        expect(d.rooms.some((r) => r.x < c[0]!.x + c[0]!.w - 0.05 && r.x + r.w > c[0]!.x + 0.05 && r.y < c[0]!.y + c[0]!.d - 0.05 && r.y + r.d > c[0]!.y + 0.05), 'nothing is built in the court').toBe(false);
        expect(d.openings.filter((o) => o.label === 'Garden doors').length, d.id).toBeGreaterThanOrEqual(2);
        expect(d.openings.filter((o) => /glazed wall/.test(o.label) && d.rooms.find((r) => r.id === o.roomId)?.kind === 'corridor').length, d.id).toBeGreaterThanOrEqual(1);
        expect(linkProblems(d), d.id).toEqual([]);
        expect(findDesign(plot, d.brief, d.id)?.rooms).toEqual(d.rooms);
        expect(planLandscape(d, {}).items.some((i) => i.label === 'Courtyard tree')).toBe(true);
      }
    }
  }, 60_000);
  it('pavilions on a spine, a house round a garden and a house round an entry court', () => {
    for (const [idea, courts] of [['garden-spine', 1], ['garden-embrace', 1], ['entry-court', 1]] as const) {
      const found = freeDesigns(P60, { type: 'bungalow', storeys: 1, bedrooms: 3 }, { seed: 2, tries: 120, count: 2, idea });
      expect(found.length, idea).toBeGreaterThan(0);
      for (const d of found) {
        expect(courtsOf(d.blocks).length, d.id).toBeGreaterThanOrEqual(courts);
        expect(linkProblems(d), d.id).toEqual([]);
        expect(d.openings.filter((o) => o.label === 'Front door')).toHaveLength(1);
        if (idea === 'entry-court') {
          const door = d.openings.find((o) => o.label === 'Front door')!; const c = courtsOf(d.blocks).find((x) => x.front)!;
          expect(door.dir).toBe('h'); expect(Math.abs(door.at - (c.y + c.d)), 'the front door opens from the court').toBeLessThan(0.05);
        }
      }
    }
  }, 60_000);
  it('a page of options always holds some of them where the plot allows', () => {
    for (const [plot, brief, least] of [[P60, { type: 'duplex', storeys: 2, bedrooms: 4 }, 1], [P60, { type: 'bungalow', storeys: 1, bedrooms: 3 }, 3], [P50, { type: 'duplex', storeys: 2, bedrooms: 4 }, 1]] as const) {
      const page = remixGallery(plot, brief, {} as never, { seed: 21, count: 12 });
      const kinds = page.options.map((o) => kind(o.design)).filter(Boolean);
      expect(new Set(kinds).size, `${plot.widthM} ${brief.storeys}s: ${kinds}`).toBeGreaterThanOrEqual(least);
      // One option per layout family, picked by DNA (brief 5.3): four to six.
      expect(page.options.length).toBeGreaterThanOrEqual(4);
    }
  }, 60_000);
  it('every special idea is told in its own words', () => {
    for (const i of DESIGN_IDEAS.filter((x) => SPECIAL_ARRANGEMENTS.has(x.parti))) { expect(i.story.length).toBeGreaterThan(80); expect(i.moves).toHaveLength(3); }
  });
});
