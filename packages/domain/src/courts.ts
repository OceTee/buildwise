/** Courtyards: the open ground a house stands round, found from its blocks (so an edited house keeps its courts). */
import type { Block, Design, Rect } from './design';

export interface Court extends Rect { /** Built on all four sides, or open on one. */ enclosed: boolean; /** Open towards the street. */ front: boolean }

const r2 = (n: number) => Math.round(n * 100) / 100;

export function courtsOf(blocks: Pick<Block, 'kind' | 'x' | 'y' | 'w' | 'd'>[]): Court[] {
  const bs = blocks.filter((b) => b.kind === 'house'); if (bs.length < 3) return [];
  const uniq = (v: number[]) => [...v].sort((a, b) => a - b).filter((n, i, a) => i === 0 || n - a[i - 1]! > 0.02);
  const xs = uniq(bs.flatMap((b) => [b.x, b.x + b.w])), ys = uniq(bs.flatMap((b) => [b.y, b.y + b.d])); const found: (Court & { area: number })[] = [];
  const along = (pieces: [number, number][], a: number, b: number) => { let t = 0, at = a; for (const [p, q] of pieces.sort((m, n) => m[0] - n[0])) { const s = Math.max(at, p), e = Math.min(b, q); if (e > s) { t += e - s; at = e; } } return t / (b - a); };
  for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) for (let k = 0; k < ys.length; k++) for (let l = k + 1; l < ys.length; l++) {
    const x0 = xs[i]!, x1 = xs[j]!, y0 = ys[k]!, y1 = ys[l]!; if (x1 - x0 < 2.4 || y1 - y0 < 2.4) continue;
    if (bs.some((b) => Math.min(b.x + b.w, x1) - Math.max(b.x, x0) > 0.02 && Math.min(b.y + b.d, y1) - Math.max(b.y, y0) > 0.02)) continue;
    const side = (v: boolean, at: number, hi: boolean) => along(bs.filter((b) => Math.abs((v ? (hi ? b.x : b.x + b.w) : (hi ? b.y : b.y + b.d)) - at) < 0.03).map((b) => (v ? [b.y, b.y + b.d] : [b.x, b.x + b.w]) as [number, number]), v ? y0 : x0, v ? y1 : x1);
    const left = side(true, x0, false), right = side(true, x1, true), front = side(false, y0, false), back = side(false, y1, true);
    const closed = [left, right, front, back].filter((c) => c > 0.8).length; if (closed < 3) continue;
    found.push({ x: r2(x0), y: r2(y0), w: r2(x1 - x0), d: r2(y1 - y0), enclosed: closed === 4, front: front <= 0.8, area: (x1 - x0) * (y1 - y0) });
  }
  const out: Court[] = [];
  for (const { area: _a, ...c } of found.sort((a, b) => Number(b.enclosed) - Number(a.enclosed) || b.area - a.area)) if (!out.some((o) => Math.min(o.x + o.w, c.x + c.w) - Math.max(o.x, c.x) > 0.02 && Math.min(o.y + o.d, c.y + c.d) - Math.max(o.y, c.y) > 0.02)) out.push(c);
  return out;
}

/** A design's courts on the ground: a ring house's is the circle in its middle. */
export function courtsOfDesign(d: Pick<Design, 'blocks' | 'shape'>): Court[] {
  const s = d.shape; if (s?.kind === 'triangle') return []; if (s?.kind !== 'round') return courtsOf(d.blocks);
  const depth = Math.max(...d.blocks.filter((b) => b.kind === 'house').map((b) => b.y + b.d - s.y0)); const a = r2((s.ro - depth) * 1.41);
  return [{ x: r2(s.cx - a / 2), y: r2(s.cy - a / 2), w: a, d: a, enclosed: true, front: false }];
}
