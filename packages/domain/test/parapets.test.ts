import { describe, expect, it } from 'vitest';
import { generateDesigns, planLandscape, DEFAULT_LANDSCAPE, remixGallery, solidsFor } from '../src/index';

const P = { widthM: 18.29, depthM: 36.58 };
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

describe('parapets and garden walls', () => {
  it('a flat or concealed roof has its parapet on every open side, also above a lower wing', () => {
    for (const roof of ['hidden', 'flat'] as const) for (const storeys of [1, 2] as const) {
      const brief = { type: storeys === 1 ? 'bungalow' : 'duplex', storeys, bedrooms: 4, roof } as const;
      for (const d of [...generateDesigns(P, brief).designs, ...remixGallery(P, brief, {} as never, { seed: 5, count: 4 }).options.map((o) => o.design)]) {
        const parapets = solidsFor(d).filter((s) => s.kind === 'parapet');
        for (const b of d.blocks.filter((x) => x.kind === 'house')) {
          for (const w of d.walls.filter((x) => x.external && x.storey === b.storeys - 1)) {
            const on = w.dir === 'h' ? (Math.abs(w.at - b.y) < 1e-3 || Math.abs(w.at - b.y - b.d) < 1e-3) && w.from > b.x - 1e-3 && w.to < b.x + b.w + 1e-3
              : (Math.abs(w.at - b.x) < 1e-3 || Math.abs(w.at - b.x - b.w) < 1e-3) && w.from > b.y - 1e-3 && w.to < b.y + b.d + 1e-3;
            if (!on) continue;
            const covered = parapets.filter((s) => s.storey === b.storeys).reduce((m, s) => Math.max(m, w.dir === 'h'
              ? (Math.abs(s.cy - w.at) < 0.02 ? overlap(s.cx - s.sx / 2, s.cx + s.sx / 2, w.from, w.to) : 0)
              : (Math.abs(s.cx - w.at) < 0.02 ? overlap(s.cy - s.sy / 2, s.cy + s.sy / 2, w.from, w.to) : 0)), 0);
            expect(covered, `${d.id} ${b.name} ${w.dir}${w.at}`).toBeGreaterThan(w.to - w.from - 0.05);
          }
        }
      }
    }
  }, 30_000);
  it('planting keeps clear of the garden walls', () => {
    for (const trees of ['few', 'many'] as const) for (const d of generateDesigns(P, { type: 'duplex', storeys: 2, bedrooms: 4 }).designs) {
      const items = planLandscape(d, { ...DEFAULT_LANDSCAPE, trees }).items; const walls = items.filter((i) => i.kind === 'fence');
      for (const t of items.filter((i) => ['shrub', 'hedge', 'bed'].includes(i.kind))) for (const w of walls) {
        expect(overlap(t.x, t.x + t.w, w.x, w.x + w.w) * overlap(t.y, t.y + t.d, w.y, w.y + w.d), `${d.id} ${t.id} in ${w.id}`).toBeLessThan(1e-6);
      }
    }
  });
});
