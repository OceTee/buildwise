/**
 * Houses that are not drawn on right angles. A shaped house is planned in its own straight frame (the plan: rooms as
 * rectangles, as everywhere in the engine) and bent onto the ground by a shape: a round house is a row of rooms curled
 * into a ring, a triangular one a plan that narrows towards its point. The plan's y keeps its length; its x is stretched by a
 * factor that depends only on y (`stretchAt`). A split-level house keeps its plan and lifts some of its blocks.
 */
import type { Block, Design, Rect } from './design';

export type Shape =
  /** The plan's front edge (y0) is the outer wall, radius `ro`; plan x runs along the ring, true at radius `rm`. */
  | { kind: 'round'; cx: number; cy: number; ro: number; rm: number; xm: number; y0: number }
  /** The plan is true at y0 and narrows to `k1` of its width at y1, about the line x = xc. */
  | { kind: 'triangle'; xc: number; y0: number; y1: number; k1: number }
  /** Blocks raised above the ground floor (m), and the gallery whose floor climbs to them in steps. */
  | { kind: 'split'; lift: number; raised: string[]; steps: { block: string; x: number; y: number; w: number; d: number; n: number } };

const round3 = (n: number) => Math.round(n * 1000) / 1000;
export const bends = (s: Shape | undefined | null): s is Extract<Shape, { kind: 'round' | 'triangle' }> => !!s && s.kind !== 'split';

/** How much the plan's x is stretched on the ground at this y (1 is true length). */
export function stretchAt(s: Shape | undefined | null, y: number): number {
  if (!bends(s)) return 1;
  if (s.kind === 'round') return Math.max(0.05, (s.ro - (y - s.y0)) / s.rm);
  const t = Math.min(1.2, Math.max(-0.3, (y - s.y0) / (s.y1 - s.y0))); return 1 + (s.k1 - 1) * t;
}
/** A plan point on the ground. */
export function toGround(s: Shape | undefined | null, x: number, y: number): [number, number] {
  if (!bends(s)) return [x, y];
  if (s.kind === 'round') { const a = (x - s.xm) / s.rm, r = s.ro - (y - s.y0); return [s.cx + r * Math.sin(a), s.cy - r * Math.cos(a)]; }
  return [s.xc + (x - s.xc) * stretchAt(s, y), y];
}
/** A point on the ground, in the plan. */
export function toPlan(s: Shape | undefined | null, X: number, Y: number): [number, number] {
  if (!bends(s)) return [X, Y];
  if (s.kind === 'round') { const dx = X - s.cx, dy = s.cy - Y; return [s.xm + Math.atan2(dx, dy) * s.rm, s.y0 + s.ro - Math.hypot(dx, dy)]; }
  return [s.xc + (X - s.xc) / stretchAt(s, Y), Y];
}
/** Which way the plan's x points on the ground there (radians, turning from +x towards +y). */
export function turnAt(s: Shape | undefined | null, x: number): number { return s?.kind === 'round' ? (x - s.xm) / s.rm : 0; }

/** The true area of a plan rectangle on the ground. */
export function trueArea(s: Shape | undefined | null, r: Rect): number {
  if (!bends(s)) return r.w * r.d;
  // The stretch is straight-line in y, so the middle gives it exactly (within the triangle's own length).
  return r.w * r.d * stretchAt(s, r.y + r.d / 2);
}
export function trueWidth(s: Shape | undefined | null, r: Rect): number { return r.w * stretchAt(s, r.y + r.d / 2); }
/** The true length of a straight plan line (a wall, a window, an edge): along the front it is stretched, towards the point it slants. */
export function trueLength(s: Shape | undefined | null, l: { dir: 'h' | 'v'; at: number; from: number; to: number }): number {
  const n = l.to - l.from; if (!bends(s)) return n;
  if (l.dir === 'h') return n * stretchAt(s, l.at);
  return s.kind === 'round' ? n : n * Math.hypot(1, (l.at - s.xc) * ((s.k1 - 1) / (s.y1 - s.y0)));
}
/** The true length round a plan rectangle. */
export function truePerimeter(s: Shape | undefined | null, r: Rect): number {
  if (!bends(s)) return 2 * (r.w + r.d);
  return trueLength(s, { dir: 'h', at: r.y, from: r.x, to: r.x + r.w }) + trueLength(s, { dir: 'h', at: r.y + r.d, from: r.x, to: r.x + r.w })
    + trueLength(s, { dir: 'v', at: r.x, from: r.y, to: r.y + r.d }) + trueLength(s, { dir: 'v', at: r.x + r.w, from: r.y, to: r.y + r.d });
}
/** The shape a block is bent by: the house's, or none for the boys' quarters, which stand straight. */
export function shapeOf(d: Pick<Design, 'blocks' | 'shape'>, block: string): Shape | undefined { return d.blocks.find((b) => b.id === block)?.kind === 'outbuilding' ? undefined : d.shape; }
/** Floor areas of rooms and blocks as they stand on the ground. */
export function roomArea(d: Pick<Design, 'blocks' | 'shape'>, r: Rect & { block: string }): number { return trueArea(shapeOf(d, r.block), r); }
export function blockArea(d: Pick<Design, 'blocks' | 'shape'>, b: Block): number { return trueArea(shapeOf(d, b.id), b); }
/** The true area of a roof plane (plan x, plan y, height), bent as the house is: cut small and measured piece by piece. */
export function bentArea(s: Shape | undefined | null, poly: [number, number, number][]): number {
  type P = [number, number, number]; const minus = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a: P, b: P): P => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const o = poly[0]!; const fan: [P, P, P][] = poly.slice(2).map((c, i) => [o, poly[i + 1]!, c]);
  const face = fan.reduce<P>((t, [a, b, c]) => { const n = cross(minus(b, a), minus(c, a)); return [t[0] + n[0], t[1] + n[1], t[2] + n[2]]; }, [0, 0, 0]);
  const N = 8; let sum = 0;
  for (const [a, b, c] of fan) {
    const u = minus(b, a), v = minus(c, a); const sign = Math.sign(dot(cross(u, v), face)); if (!sign) continue;
    for (let i = 0; i < N; i++) for (let j = 0; i + j < N; j++) for (const up of i + j < N - 1 ? [1 / 3, 2 / 3] : [1 / 3]) {
      const p = (i + up) / N, q = (j + up) / N; const x = a[0] + u[0] * p + v[0] * q, y = a[1] + u[1] * p + v[1] * q;
      const g = (w: P): P => [...stepOnGround(s, x, y, w[0] / N, w[1] / N), w[2] / N]; const n = cross(g(u), g(v)); sum += (sign * Math.hypot(...n)) / 2;
    }
  }
  return Math.abs(sum);
}

/** The outline of a plan rectangle on the ground, as points round it. */
export function groundOutline(s: Shape | undefined | null, r: Rect, step = 0.5): [number, number][] {
  const out: [number, number][] = []; const nx = bends(s) && s.kind === 'round' ? Math.max(1, Math.ceil(r.w / step)) : 1;
  for (let i = 0; i <= nx; i++) out.push(toGround(s, r.x + (r.w * i) / nx, r.y));
  for (let i = nx; i >= 0; i--) out.push(toGround(s, r.x + (r.w * i) / nx, r.y + r.d));
  return out;
}

/** The ground a house stands on as straight rectangles: its blocks, or for a shaped house strips that cover it. */
export function groundRects(d: Pick<Design, 'blocks' | 'shape'>): (Rect & { kind: Block['kind']; storeys: number; id: string })[] {
  const s = d.shape; if (!bends(s)) return d.blocks.map(({ x, y, w, d: dd, kind, storeys, id }) => ({ x, y, w, d: dd, kind, storeys, id }));
  return d.blocks.flatMap((b) => {
    if (b.kind !== 'house') return [{ x: b.x, y: b.y, w: b.w, d: b.d, kind: b.kind, storeys: b.storeys, id: b.id }];
    const out: (Rect & { kind: Block['kind']; storeys: number; id: string })[] = [];
    if (s.kind === 'triangle') {
      const n = Math.max(1, Math.round(b.d / 1)); for (let i = 0; i < n; i++) { const y = b.y + (b.d * i) / n, h = b.d / n; const k = stretchAt(s, y); const x0 = s.xc + (b.x - s.xc) * k, x1 = s.xc + (b.x + b.w - s.xc) * k; out.push({ x: round3(x0), y: round3(y), w: round3(x1 - x0), d: round3(h), kind: b.kind, storeys: b.storeys, id: b.id }); }
    } else {
      const n = Math.max(2, Math.ceil(b.w / 0.9)); for (let i = 0; i < n; i++) { const pts = groundOutline(s, { x: b.x + (b.w * i) / n, y: b.y, w: b.w / n, d: b.d }, 0.3); const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); const x = Math.min(...xs), y = Math.min(...ys); out.push({ x: round3(x), y: round3(y), w: round3(Math.max(...xs) - x), d: round3(Math.max(...ys) - y), kind: b.kind, storeys: b.storeys, id: b.id }); }
    }
    return out;
  });
}
/** The box round a shaped house on the ground. */
export function groundBox(s: Shape | undefined | null, rects: Rect[]): Rect {
  const pts = rects.flatMap((r) => groundOutline(s, r)); const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); const x = Math.min(...xs), y = Math.min(...ys);
  return { x: round3(x), y: round3(y), w: round3(Math.max(...xs) - x), d: round3(Math.max(...ys) - y) };
}

// ---------------------------------------------------------------- split levels

/** How high a block's floors stand above where they would be (m). */
export function liftOfBlock(s: Shape | undefined | null, block: string): number { return s?.kind === 'split' && (s.raised.includes(block) || s.steps.block === block) ? s.lift : 0; }
/** The lift at a plan point: the raised block it is in (or on the edge of). */
export function liftAt(d: Pick<Design, 'blocks' | 'shape'>, x: number, y: number): number {
  const s = d.shape; if (s?.kind !== 'split') return 0;
  let edge = 0;
  for (const b of d.blocks) {
    const gap = Math.max(b.x - x, x - b.x - b.w, b.y - y, y - b.y - b.d);
    if (gap < -0.13) return liftOfBlock(s, b.id); // well inside it
    if (gap <= 0.25) edge = Math.max(edge, liftOfBlock(s, b.id)); // on a shared line the wall goes with the higher side
  }
  return edge;
}
/** The steps up to the raised part: boxes by plan rectangle and the height of their tops. */
export function splitSteps(d: Pick<Design, 'shape'>): { x: number; y: number; w: number; d: number; top: number }[] {
  const s = d.shape; if (s?.kind !== 'split') return [];
  const { x, y, w, d: dd, n } = s.steps; const go = dd / n;
  return Array.from({ length: n }, (_, i) => ({ x, y: round3(y + go * i), w, d: round3(go), top: round3((s.lift * (i + 1)) / n) }));
}

// ---------------------------------------------------------------- directions

/** A small step in the plan, on the ground. */
export function stepOnGround(s: Shape | undefined | null, x: number, y: number, dx: number, dy: number): [number, number] {
  if (!bends(s)) return [dx, dy];
  const k = stretchAt(s, y);
  if (s.kind === 'round') { const a = (x - s.xm) / s.rm; return [k * dx * Math.cos(a) - dy * Math.sin(a), k * dx * Math.sin(a) + dy * Math.cos(a)]; }
  const slope = (s.k1 - 1) / (s.y1 - s.y0); return [k * dx + (x - s.xc) * slope * dy, dy];
}
/** A small step on the ground, in the plan. */
export function stepInPlan(s: Shape | undefined | null, x: number, y: number, gx: number, gy: number): [number, number] {
  if (!bends(s)) return [gx, gy];
  const k = stretchAt(s, y);
  if (s.kind === 'round') { const a = (x - s.xm) / s.rm; return [(gx * Math.cos(a) + gy * Math.sin(a)) / k, -gx * Math.sin(a) + gy * Math.cos(a)]; }
  const slope = (s.k1 - 1) / (s.y1 - s.y0); return [(gx - (x - s.xc) * slope * gy) / k, gy];
}

/** How high something fixed to the house stands: balconies, canopies, screens and panels go up with the raised wing they are on; what stands on the ground stays there. */
export function liftOfElement(d: Pick<Design, 'blocks' | 'shape'>, e: { kind: string; x: number; y: number; w: number; d: number }): number {
  const s = d.shape; if (s?.kind !== 'split' || !['balcony', 'canopy', 'screen', 'feature-wall'].includes(e.kind)) return 0;
  return Math.max(0, ...d.blocks.filter((b) => e.x < b.x + b.w + 0.4 && e.x + e.w > b.x - 0.4 && e.y < b.y + b.d + 0.4 && e.y + e.d > b.y - 0.4).map((b) => liftOfBlock(s, b.id)));
}

/** Steps down to the garden from each outside door of a raised wing: a landing, then treads, by plan rectangle and height. */
export function gardenSteps(d: Pick<Design, 'blocks' | 'shape' | 'openings' | 'slabM'>): { x: number; y: number; w: number; d: number; top: number }[] {
  const s = d.shape; if (s?.kind !== 'split') return [];
  return d.openings.filter((o) => o.external && o.kind === 'door' && o.storey === 0).flatMap((o) => {
    const mid = (o.from + o.to) / 2; const [mx, my] = o.dir === 'h' ? [mid, o.at] : [o.at, mid]; const b = d.blocks.find((q) => liftOfBlock(s, q.id) > 0 && mx > q.x - 0.05 && mx < q.x + q.w + 0.05 && my > q.y - 0.05 && my < q.y + q.d + 0.05); if (!b) return [];
    const out = o.dir === 'h' ? (Math.abs(o.at - b.y) < 0.05 ? -1 : 1) : Math.abs(o.at - b.x) < 0.05 ? -1 : 1; const w = o.to - o.from + 0.5; const H = s.lift + d.slabM; const n = Math.ceil(H / 0.17); const first = 0.9, going = 0.28;
    const rect = (a: number, len: number, top: number) => { const lo = o.at + out * a, hi = o.at + out * (a + len); const p = Math.min(lo, hi); return o.dir === 'h' ? { x: mid - w / 2, y: p, w, d: len, top } : { x: p, y: mid - w / 2, w: len, d: w, top }; };
    return [rect(0.1, first, H - 0.02), ...Array.from({ length: n - 1 }, (_, i) => rect(0.1 + first + going * i, going, (H * (n - 1 - i)) / n))];
  });
}
