/** 3D solids: walls cut round their doors and windows, slabs, loggia columns and parapets. */

import { round } from '../num';
import { loggias } from './architecture';
import { edges, onRect, shared, type Edge, type Side } from './geometry';
import type { Design, Opening } from './types';

/** A box in plan coordinates: x along the frontage, y into the plot, z up. Centre plus size, in metres. */
export interface Solid { kind: 'wall' | 'lintel' | 'sill' | 'slab' | 'parapet'; storey: number; external: boolean; cx: number; cy: number; cz: number; sx: number; sy: number; sz: number }

/** Walls cut around their doors and windows, plus floor slabs: what the 3D view draws and the quantities count. */
/** Each loggia with its open edges (those no room's wall runs along). */
function loggiaEdges(d: Pick<Design, 'blocks' | 'rooms'>): (ReturnType<typeof loggias>[number] & { open: Edge[] })[] {
  return loggias(d.blocks, d.rooms).map((l) => {
    const here = d.rooms.filter((r) => r.storey === l.storey);
    const closed = (e: Edge) => here.some((r) => { const s = shared(r, l); return !!s && s.dir === e.dir && Math.abs(s.at - e.at) < 1e-3 && s.to - s.from > 0.3; });
    return { ...l, open: edges(l).filter((e) => !closed(e)) };
  });
}

/** The columns that carry the roof over each loggia: one at every corner where two open edges meet (plan centres). */
export function loggiaColumns(d: Pick<Design, 'blocks' | 'rooms'>): { storey: number; x: number; y: number; size: number }[] {
  const size = 0.25;
  return loggiaEdges(d).flatMap((l) => {
    const open = new Set(l.open.map((e) => e.side));
    const corners: [Side, Side, number, number][] = [['front', 'left', l.x, l.y], ['front', 'right', l.x + l.w, l.y], ['rear', 'left', l.x, l.y + l.d], ['rear', 'right', l.x + l.w, l.y + l.d]];
    return corners.filter(([a, b]) => open.has(a) && open.has(b))
      .map(([a, b, x, y]) => ({ storey: l.storey, x: round(x + (b === 'left' ? size / 2 : -size / 2), 3), y: round(y + (a === 'front' ? size / 2 : -size / 2), 3), size }));
  });
}

/** Sample the curved head of an arch for both the solids and the area deducted from wall quantities. */
export function openingHeadBands(o: Opening): { from: number; to: number; head: number }[] {
  const rise = o.archRiseM ?? 0;
  if (o.passage !== 'arch' || rise <= 0) return [{ from: o.from, to: o.to, head: o.headM }];
  const count = 32;
  const span = (o.to - o.from) / count;
  return Array.from({ length: count }, (_, i) => {
    const x = (i + 0.5) * 2 / count - 1;
    return { from: o.from + i * span, to: o.from + (i + 1) * span, head: o.headM - rise + rise * Math.sqrt(1 - x * x) };
  });
}

/** A porch or veranda roof sits this far below the storey height, so it tucks under the eaves and the floor band. */
export const PORCH_DROP_M = 0.2;

export function solidsFor(d: Design): Solid[] {
  const out: Solid[] = [];
  const H = d.storeyHeightM;
  for (const w of d.walls) {
    const z0 = w.storey * H;
    const ops = d.openings.filter((o) => o.storey === w.storey && o.dir === w.dir && Math.abs(o.at - w.at) < 1e-6 && o.from >= w.from - 1e-6 && o.to <= w.to + 1e-6).sort((a, b) => a.from - b.from);
    const box = (kind: Solid['kind'], a: number, b: number, zA: number, zB: number) => {
      if (b - a < 1e-3 || zB - zA < 1e-3) return;
      const len = b - a; const mid = (a + b) / 2;
      out.push(w.dir === 'h'
        ? { kind, storey: w.storey, external: w.external, cx: mid, cy: w.at, cz: (zA + zB) / 2, sx: len, sy: w.thickness, sz: zB - zA }
        : { kind, storey: w.storey, external: w.external, cx: w.at, cy: mid, cz: (zA + zB) / 2, sx: w.thickness, sy: len, sz: zB - zA });
    };
    let cur = w.from;
    for (const o of ops) {
      box('wall', cur, o.from, z0, z0 + H);
      box('sill', o.from, o.to, z0, z0 + o.sillM);
      for (const band of openingHeadBands(o)) box('lintel', band.from, band.to, z0 + band.head, z0 + H);
      cur = o.to;
    }
    box('wall', cur, w.to, z0, z0 + H);
  }
  for (const b of d.blocks) {
    for (let s = 0; s < b.storeys; s++) {
      out.push({ kind: 'slab', storey: s, external: false, cx: b.x + b.w / 2, cy: b.y + b.d / 2, cz: s * H - d.slabM / 2 + (s === 0 ? d.slabM : 0), sx: b.w + 0.2, sy: b.d + 0.2, sz: d.slabM });
    }
    if (d.roof.kind === 'flat') {
      const z = b.storeys * H;
      out.push({ kind: 'slab', storey: b.storeys, external: true, cx: b.x + b.w / 2, cy: b.y + b.d / 2, cz: z + d.slabM / 2, sx: b.w + 0.2, sy: b.d + 0.2, sz: d.slabM });
    }
  }
  // Loggias: a column at each corner where two open edges meet (the roof over a loggia stands on them), and on a
  // flat or hidden roof a parapet along the open edges that run on the block's outline.
  const flatTop = d.roof.kind === 'flat' || d.roof.kind === 'hidden';
  for (const c of loggiaColumns(d)) out.push({ kind: 'wall', storey: c.storey, external: true, cx: c.x, cy: c.y, cz: c.storey * H + H / 2, sx: c.size, sy: c.size, sz: H });
  for (const l of flatTop ? loggiaEdges(d) : []) {
    const b = d.blocks.find((k) => k.id === l.block);
    if (!b || l.storey !== b.storeys - 1) continue;
    const t = 0.225; const ph = d.roof.parapetM; const zc = b.storeys * H + (d.roof.kind === 'flat' ? d.slabM : 0) + ph / 2;
    for (const e of l.open) {
      const onOutline = e.dir === 'h' ? Math.abs(e.at - b.y) < 1e-3 || Math.abs(e.at - (b.y + b.d)) < 1e-3 : Math.abs(e.at - b.x) < 1e-3 || Math.abs(e.at - (b.x + b.w)) < 1e-3;
      if (!onOutline) continue;
      const len = e.to - e.from + t; const mid = (e.from + e.to) / 2;
      out.push(e.dir === 'h'
        ? { kind: 'parapet', storey: b.storeys, external: true, cx: mid, cy: e.at, cz: zc, sx: len, sy: t, sz: ph }
        : { kind: 'parapet', storey: b.storeys, external: true, cx: e.at, cy: mid, cz: zc, sx: t, sy: len, sz: ph });
    }
  }
  if (flatTop) {
    // Parapets stand on the outside walls of each block's top floor (on the roof slab, or hiding a pitched roof).
    const t = 0.225; const ph = d.roof.parapetM;
    for (const w of d.walls.filter((x) => x.external)) {
      // Where a lower wing meets a taller block they share this line: the parapet belongs to the block whose top floor the wall is on.
      const b = d.blocks.find((k) => w.storey === k.storeys - 1 && onRect(k, w));
      if (!b) continue;
      const z = b.storeys * H; const zc = z + (d.roof.kind === 'flat' ? d.slabM : 0) + ph / 2; const len = w.to - w.from + t; const mid = (w.from + w.to) / 2;
      out.push(w.dir === 'h'
        ? { kind: 'parapet', storey: b.storeys, external: true, cx: mid, cy: w.at, cz: zc, sx: len, sy: t, sz: ph }
        : { kind: 'parapet', storey: b.storeys, external: true, cx: w.at, cy: mid, cz: zc, sx: t, sy: len, sz: ph });
    }
  }
  return out;
}
