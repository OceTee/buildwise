/**
 * The shape a hipped roof really takes over a house of several wings: one roof over the whole outline, with valleys
 * where wings meet, instead of a roof per wing poking through the next. Every wing that touches another of the same
 * height is joined, the outline is pushed out by the overhang, and the roof rises from its edge at one pitch. Over a
 * right-angled outline that is the upper surface of a hip over each of its largest rectangles.
 *
 * For pictures: quantities keep the wing-by-wing planes of `roofParts`.
 */
import { roofParts, roofPitchDeg, roofPlanes, type Block, type Design, type Rect, type RoofPlane } from './design';
import { liftOfBlock } from './shape';

export interface RoofEave { x0: number; y0: number; x1: number; y1: number; z: number; /** Outward direction in plan. */ nx: number; ny: number }
export interface RoofForm { planes: RoofPlane[]; eaves: RoofEave[]; soffits: (Rect & { z: number })[]; topM: number }

const uniq = (v: number[]) => [...new Set(v.map((x) => Math.round(x * 1000) / 1000))].sort((a, b) => a - b);

function hip(r: { x0: number; x1: number; y0: number; y1: number }, z: number, t: number): RoofPlane[] {
  const X = r.x1 - r.x0 >= r.y1 - r.y0;
  const [a0, a1, b0, b1] = X ? [r.x0, r.x1, r.y0, r.y1] : [r.y0, r.y1, r.x0, r.x1];
  const P = (a: number, b: number, h: number): [number, number, number] => (X ? [a, b, h] : [b, a, h]);
  const half = (b1 - b0) / 2; const bm = (b0 + b1) / 2; const zr = z + half * t; const ra = a0 + half, rb = a1 - half;
  const long = (b: number): RoofPlane => (rb - ra > 1e-3 ? [P(a0, b, z), P(a1, b, z), P(rb, bm, zr), P(ra, bm, zr)] : [P(a0, b, z), P(a1, b, z), P((a0 + a1) / 2, bm, zr)]);
  return [long(b0), long(b1), [P(a0, b0, z), P(a0, b1, z), P(ra, bm, zr)], [P(a1, b0, z), P(a1, b1, z), P(rb, bm, zr)]];
}

/** Blocks of one height that touch each other. */
function groups(blocks: Block[]): Block[][] {
  const left = [...blocks]; const out: Block[][] = [];
  const touch = (a: Block, b: Block) => a.storeys === b.storeys && a.x <= b.x + b.w + 0.05 && b.x <= a.x + a.w + 0.05 && a.y <= b.y + b.d + 0.05 && b.y <= a.y + a.d + 0.05;
  while (left.length) {
    const g = [left.pop()!];
    for (let i = 0; i < g.length; i++) for (let j = left.length - 1; j >= 0; j--) if (touch(g[i]!, left[j]!)) g.push(left.splice(j, 1)[0]!);
    out.push(g);
  }
  return out;
}

export function roofForm(d: Design): RoofForm | null {
  if (d.roof.kind !== 'hip' || d.shape?.kind === 'split') return null;
  const o = d.roof.overhangM; const t = Math.tan((roofPitchDeg(d.roof) * Math.PI) / 180);
  const planes: RoofPlane[] = []; const eaves: RoofEave[] = []; const soffits: (Rect & { z: number })[] = []; let topM = 0;
  for (const g of groups(d.blocks)) {
    const s = g[0]!.storeys; const z = s * d.storeyHeightM;
    const big = g.map((b) => ({ x0: b.x - o, x1: b.x + b.w + o, y0: b.y - o, y1: b.y + b.d + o }));
    const walls = d.blocks.filter((b) => b.storeys > s);
    const xs = uniq([...big.flatMap((r) => [r.x0, r.x1]), ...g.flatMap((b) => [b.x, b.x + b.w]), ...walls.flatMap((b) => [b.x, b.x + b.w])]);
    const ys = uniq([...big.flatMap((r) => [r.y0, r.y1]), ...g.flatMap((b) => [b.y, b.y + b.d]), ...walls.flatMap((b) => [b.y, b.y + b.d])]);
    const nx = xs.length - 1, ny = ys.length - 1;
    const mid = (v: number[], i: number) => (v[i]! + v[i + 1]!) / 2;
    const under = (x: number, y: number) => g.some((b) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.d);
    const tall = (x: number, y: number) => walls.some((b) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.d);
    const on = Array.from({ length: nx }, (_, i) => Array.from({ length: ny }, (_, j) => { const x = mid(xs, i), y = mid(ys, j); return !tall(x, y) && big.some((r) => x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1); }));
    const at = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < ny && on[i]![j]!;
    // Every rectangle of cells that cannot grow on any side.
    const full = (i0: number, i1: number, j0: number, j1: number) => { if (i0 < 0 || j0 < 0 || i1 >= nx || j1 >= ny) return false; for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) if (!on[i]![j]) return false; return true; };
    for (let i0 = 0; i0 < nx; i0++) for (let j0 = 0; j0 < ny; j0++) {
      if (!on[i0]![j0]) continue;
      for (let i1 = i0; i1 < nx && on[i1]![j0]; i1++) for (let j1 = j0; j1 < ny && full(i0, i1, j0, j1); j1++) {
        if (full(i0 - 1, i1, j0, j1) || full(i0, i1 + 1, j0, j1) || full(i0, i1, j0 - 1, j1) || full(i0, i1, j0, j1 + 1)) continue;
        const r = { x0: xs[i0]!, x1: xs[i1 + 1]!, y0: ys[j0]!, y1: ys[j1 + 1]! };
        planes.push(...hip(r, z, t)); topM = Math.max(topM, z + (Math.min(r.x1 - r.x0, r.y1 - r.y0) / 2) * t);
      }
    }
    // The outline's edges, joined into straight runs; an edge against a taller wall has no gutter.
    const run = (horizontal: boolean, side: 1 | -1) => {
      const A = horizontal ? nx : ny, B = horizontal ? ny : nx; const va = horizontal ? xs : ys, vb = horizontal ? ys : xs;
      for (let b = 0; b < B; b++) {
        let from: number | null = null;
        for (let a = 0; a <= A; a++) {
          const cell = a < A && (horizontal ? at(a, b) && !at(a, b + side) : at(b, a) && !at(b + side, a));
          const edge = vb[side === 1 ? b + 1 : b]!;
          const free = cell && !(horizontal ? tall(mid(va, a), edge + side * 0.02) : tall(edge + side * 0.02, mid(va, a)));
          if (free && from === null) from = va[a]!;
          if (!free && from !== null) {
            const to = va[a]!;
            eaves.push(horizontal ? { x0: from, x1: to, y0: edge, y1: edge, z, nx: 0, ny: side } : { x0: edge, x1: edge, y0: from, y1: to, z, nx: side, ny: 0 });
            from = null;
          }
        }
      }
    };
    run(true, 1); run(true, -1); run(false, 1); run(false, -1);
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) if (on[i]![j] && !under(mid(xs, i), mid(ys, j))) soffits.push({ x: xs[i]!, y: ys[j]!, w: xs[i + 1]! - xs[i]!, d: ys[j + 1]! - ys[j]!, z });
  }
  return { planes, eaves, soffits, topM };
}

/** The roof as it is drawn: the joined hip, or the wing-by-wing planes of the other forms. */
export const roofSurface = (d: Design): RoofPlane[] => roofForm(d)?.planes ?? (d.shape?.kind === 'split'
  // Each wing's roof stands on its own level.
  ? roofParts(d).flatMap((q) => q.planes.map((poly) => poly.map(([x, y, z]) => [x, y, z + liftOfBlock(d.shape, q.blockId)] as [number, number, number])))
  : roofPlanes(d));
