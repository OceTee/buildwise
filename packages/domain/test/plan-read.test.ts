import { describe, expect, it } from 'vitest';
import { planSummary, readPlan, statedScale, type PlanBitmap } from '../src/index';

/** A drawing on white paper, `k` pixels a metre, with helpers to ink it in metres. */
function sheet(wM: number, dM: number, k: number) {
  const width = Math.round(wM * k), height = Math.round(dM * k); const data = new Uint8Array(width * height).fill(255);
  const box = (x: number, y: number, w: number, d: number, grey = 20) => { for (let j = Math.round(y * k); j < Math.round((y + d) * k); j++) for (let i = Math.round(x * k); i < Math.round((x + w) * k); i++) if (i >= 0 && j >= 0 && i < width && j < height) data[j * width + i] = grey; };
  const line = (x1: number, y1: number, x2: number, y2: number) => { const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * k * 2); for (let s = 0; s <= n; s++) { const i = Math.round((x1 + ((x2 - x1) * s) / n) * k), j = Math.round((y1 + ((y2 - y1) * s) / n) * k); if (i >= 0 && j >= 0 && i < width && j < height) data[j * width + i] = 40; } };
  return { bm: { width, height, data } as PlanBitmap, box, line };
}

/** A 10 × 8 m house: 225 mm outside walls, a 150 mm wall inside, a front door, an inside door and two windows, with
 *  furniture, dimension lines, a door swing and some lettering drawn thin, as a plan has them. */
function house(k: number, hollow = false) {
  const s = sheet(14, 12, k); const T = 0.225, t = 0.15; const X = 2, Y = 2, W = 10, D = 8;
  const wall = (x: number, y: number, w: number, d: number) => { if (!hollow) return s.box(x, y, w, d); const e = 1.5 / k; s.box(x, y, w, Math.min(d, e)); s.box(x, y + d - e, w, Math.min(d, e)); s.box(x, y, Math.min(w, e), d); s.box(x + w - e, y, Math.min(w, e), d); };
  // Outside walls; the front (top) wall has a door 0.9 m and a window 1.5 m; the right wall a window 1.2 m.
  wall(X, Y, 3, T); wall(X + 3.9, Y, 2.1, T); wall(X + 7.5, Y, W - 7.5, T);
  wall(X, Y + D - T, W, T); wall(X, Y, T, D);
  wall(X + W - T, Y, T, 3); wall(X + W - T, Y + 4.2, T, D - 4.2);
  // Glazing: two thin lines along each window.
  for (const off of [0.07, 0.15]) { s.line(X + 6, Y + off, X + 7.5, Y + off); s.line(X + W - T + off, Y + 3, X + W - T + off, Y + 4.2); }
  // Inside wall across the house with a 0.8 m door.
  wall(X + 5, Y + T, t, 2.5); wall(X + 5, Y + 3.5, t, D - 3.5 - T);
  // Door swing, furniture, a dimension line, lettering.
  s.line(X + 3, Y + T, X + 3, Y + T + 0.9); for (let a = 0; a < 90; a += 2) { const r = (d: number) => (d * Math.PI) / 180; s.line(X + 3 + 0.9 * Math.cos(r(a)), Y + T + 0.9 * Math.sin(r(a)), X + 3 + 0.9 * Math.cos(r(a + 2)), Y + T + 0.9 * Math.sin(r(a + 2))); }
  s.line(X + 1, Y + 4, X + 3, Y + 4); s.line(X + 3, Y + 4, X + 3, Y + 6); s.line(X + 3, Y + 6, X + 1, Y + 6); s.line(X + 1, Y + 6, X + 1, Y + 4);
  s.line(X, Y - 1, X + W, Y - 1); for (let i = 0; i < 12; i++) s.box(X + 6 + i * 0.12, Y + 5, 0.06, 0.18, 60);
  // The sheet's frame.
  s.line(0.2, 0.2, 13.8, 0.2); s.line(13.8, 0.2, 13.8, 11.8); s.line(13.8, 11.8, 0.2, 11.8); s.line(0.2, 11.8, 0.2, 0.2);
  return s.bm;
}

describe('reading a plan drawing', () => {
  for (const [name, k, hollow] of [['solid walls, 40 px a metre', 40, false], ['solid walls, 80 px a metre', 80, false], ['walls as pairs of lines', 60, true]] as const) {
    it(`finds the walls, doors and windows: ${name}`, () => {
      const r = readPlan(house(k, hollow), { scale: 1 / k, from: 'measured' }); const s = planSummary(r);
      // Outside 4 walls + the inside wall; nothing from the frame, furniture, dimension line or lettering.
      expect(r.walls.length, JSON.stringify(r.walls)).toBe(5);
      expect(s.footprint.w).toBeCloseTo(10 - 0.225, 0); expect(s.footprint.d).toBeCloseTo(8 - 0.225, 0);
      expect(s.wallM).toBeGreaterThan(2 * (10 + 8) + 7.5 - 2); expect(s.wallM).toBeLessThan(2 * (10 + 8) + 8);
      expect([s.doors, s.windows], JSON.stringify(r.openings)).toEqual([2, 2]);
      const widths = r.openings.map((o) => Math.round((o.to - o.from) / k * 10) / 10).sort();
      expect(widths).toEqual([0.8, 0.9, 1.2, 1.5]);
      if (!hollow) expect(r.wallPx / k).toBeCloseTo(0.225, 1);
    });
  }
  it('without a known length, sizes come from the usual wall thickness, and the reading says so', () => {
    const r = readPlan(house(50)); expect(r.scaleFrom).toBe('assumed'); expect(planSummary(r).footprint.w).toBeGreaterThan(9); expect(planSummary(r).footprint.w).toBeLessThan(11);
    expect(r.notes.join(' ')).toMatch(/mark one length/);
  });
  it('a blank sheet or one with only thin lines has no walls, and says why', () => {
    const s = sheet(10, 10, 40); s.line(1, 1, 9, 9); const r = readPlan(s.bm); expect(r.walls).toEqual([]); expect(r.notes.join(' ')).toMatch(/No walls found/);
  });
  it('reads a stated scale', () => {
    expect(statedScale('GROUND FLOOR PLAN  SCALE 1:100', 420, 4200)).toBeCloseTo(0.01); expect(statedScale('1 : 50', 297, 2970)).toBeCloseTo(0.005); expect(statedScale('ROOM 1:7', 297, 2970)).toBeNull();
  });
});
