import { PORCH_DROP_M, type ArchElement, type Design } from '@bw/domain';

/** Porches, balconies, pergolas, screens and the like as the plans, the elevations and the 3D view all read them. */

export const elementsOf = (d: Design): ArchElement[] => (d.elements ?? []).filter((e) => e.w > 0.01 && e.d > 0.01);
/** Height range of an element above ground (screens and feature walls can run up several storeys). */
export function elementSpan(d: Design, e: ArchElement): [number, number] {
  const H = d.storeyHeightM; const z = Math.max(0, e.storey) * H;
  switch (e.kind) {
    case 'porch': case 'veranda': return [z, z + H - PORCH_DROP_M];
    case 'balcony': return [z - 0.23, z + 1.1];
    case 'canopy': return [z, z + (e.heightM ?? 2.4) + 0.15];
    case 'pergola': return [z, z + (e.heightM ?? 2.7) + 0.14];
    case 'screen': return [z, z + (e.heightM ?? d.storeys * H)];
    case 'feature-wall': return [z, z + (e.heightM ?? H)];
    default: return [z, z + (e.heightM ?? 0.6)];
  }
}

/** Elements to show on a storey's plan: balconies on their own floor; screens and feature walls on every floor they reach; the rest on the ground floor. */
export function elementsOnPlan(d: Design, storey: number): ArchElement[] {
  const H = d.storeyHeightM;
  return elementsOf(d).filter((e) => {
    if (e.kind === 'screen' || e.kind === 'feature-wall') { const [a, b] = elementSpan(d, e); return b > storey * H + 0.3 && a < (storey + 1) * H; }
    return Math.max(0, e.storey) === storey;
  });
}

export interface ElSides { front: boolean; rear: boolean; left: boolean; right: boolean }
export function elSides(d: Design, e: ArchElement): ElSides {
  const s = Math.max(0, e.storey);
  const inside = (x: number, y: number) => d.blocks.some((b) => s < b.storeys && x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.d);
  const mx = e.x + e.w / 2, my = e.y + e.d / 2, p = 0.12;
  return { front: inside(mx, e.y - p), rear: inside(mx, e.y + e.d + p), left: inside(e.x - p, my), right: inside(e.x + e.w + p, my) };
}

/** Columns: open outer corners and every `spacing` m or less along the open sides (as the 3D view places them). */
export function elPosts(e: ArchElement, a: ElSides, inset: number, spacing: number): [number, number][] {
  const x0 = e.x + inset, x1 = e.x + e.w - inset, y0 = e.y + inset, y1 = e.y + e.d - inset;
  const pts = new Map<string, [number, number]>();
  const put = (x: number, y: number) => pts.set(`${x.toFixed(2)},${y.toFixed(2)}`, [x, y]);
  if (!a.front && !a.left) put(x0, y0);
  if (!a.front && !a.right) put(x1, y0);
  if (!a.rear && !a.right) put(x1, y1);
  if (!a.rear && !a.left) put(x0, y1);
  const edges: [boolean, number, number, number, number][] = [[!a.front, x0, y0, x1, y0], [!a.rear, x0, y1, x1, y1], [!a.left, x0, y0, x0, y1], [!a.right, x1, y0, x1, y1]];
  for (const [open, ax, ay, bx, by] of edges) {
    if (!open) continue;
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / spacing - 1e-6);
    for (let i = 1; i < n; i++) put(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n);
  }
  return [...pts.values()];
}

/** Elements that belong to these blocks: on them or within 0.3 m. */
export const elementsBy = (els: ArchElement[], blocks: Design['blocks']) => els.filter((e) => blocks.some((b) => e.x <= b.x + b.w + 0.3 && e.x + e.w >= b.x - 0.3 && e.y <= b.y + b.d + 0.3 && e.y + e.d >= b.y - 0.3));
/** A balcony's rails along its open sides, `t` m thick. */
export function balconyRails(e: ArchElement, a: ElSides, t: number): { x: number; y: number; w: number; d: number }[] {
  return [...(a.front ? [] : [{ x: e.x, y: e.y, w: e.w, d: t }]), ...(a.rear ? [] : [{ x: e.x, y: e.y + e.d - t, w: e.w, d: t }]), ...(a.left ? [] : [{ x: e.x, y: e.y, w: t, d: e.d }]), ...(a.right ? [] : [{ x: e.x + e.w - t, y: e.y, w: t, d: e.d }])];
}
/** Pergola slats about `gap` m apart (across the span from the house), or a screen's fins: where each stands, and whether they run along y. */
export function slatsOf(e: ArchElement, a: ElSides, gap: number): { alongY: boolean; at: number[] } {
  const screen = e.kind === 'screen'; const alongY = screen ? e.w >= e.d : a.front || a.rear || (!a.left && !a.right && e.d <= e.w);
  const L = alongY ? e.w : e.d; const edge = screen ? 0 : 0.05; const n = Math.max(2, Math.floor((L - 2 * edge) / gap) + 1);
  return { alongY, at: Array.from({ length: n }, (_, i) => (alongY ? e.x : e.y) + edge + ((L - 2 * edge) * i) / (n - 1)) };
}
