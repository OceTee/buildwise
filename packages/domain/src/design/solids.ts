/** 3D solids: walls cut round their doors and windows, slabs, loggia columns and parapets. */

import { r3 } from '../num';
import { loggias, type Loggia } from './architecture';
import { edges, onRect, shared, type Edge, type Side } from './geometry';
import type { Block, Design, Opening } from './types';

/** A box in plan coordinates: x along the frontage, y into the plot, z up. Centre plus size, in metres. */
export interface Solid {
  kind: 'wall' | 'lintel' | 'sill' | 'slab' | 'parapet'; storey: number; external: boolean;
  cx: number; cy: number; cz: number; sx: number; sy: number; sz: number;
}

/** Each loggia with its open edges (those no room's wall runs along). */
function loggiaEdges(d: Pick<Design, 'blocks' | 'rooms'>): (Loggia & { open: Edge[] })[] {
  return loggias(d.blocks, d.rooms).map((l) => {
    const here = d.rooms.filter((r) => r.storey === l.storey);
    const closed = (e: Edge) => here.some((r) => {
      const s = shared(r, l);
      return !!s && s.dir === e.dir && Math.abs(s.at - e.at) < 1e-3 && s.to - s.from > 0.3;
    });
    return { ...l, open: edges(l).filter((e) => !closed(e)) };
  });
}

/** The columns that carry the roof over each loggia: one at every corner where two open edges meet (plan centres). */
export function loggiaColumns(d: Pick<Design, 'blocks' | 'rooms'>): { storey: number; x: number; y: number; size: number }[] {
  const size = 0.25;
  return loggiaEdges(d).flatMap((l) => {
    const open = new Set(l.open.map((e) => e.side));
    const corners: [Side, Side, number, number][] = [
      ['front', 'left', l.x, l.y], ['front', 'right', l.x + l.w, l.y], ['rear', 'left', l.x, l.y + l.d], ['rear', 'right', l.x + l.w, l.y + l.d],
    ];
    return corners.filter(([a, b]) => open.has(a) && open.has(b)).map(([a, b, x, y]) => ({
      storey: l.storey, x: r3(x + (b === 'left' ? size / 2 : -size / 2)), y: r3(y + (a === 'front' ? size / 2 : -size / 2)), size,
    }));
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

/** A porch or veranda roof sits this far below the storey height, tucked under the eaves and the floor band. */
export const PORCH_DROP_M = 0.2;

/** Walls cut around their doors and windows, plus floor slabs: what the 3D view draws and the quantities count. */
export function solidsFor(d: Design): Solid[] {
  const out: Solid[] = [];
  const H = d.storeyHeightM;
  // A box along a plan line running `dir`, centred `mid` along it and `cz` up.
  const bar = (kind: Solid['kind'], storey: number, external: boolean, dir: 'h' | 'v', at: number, mid: number, len: number, thick: number, cz: number, sz: number) =>
    out.push(dir === 'h'
      ? { kind, storey, external, cx: mid, cy: at, cz, sx: len, sy: thick, sz }
      : { kind, storey, external, cx: at, cy: mid, cz, sx: thick, sy: len, sz });
  for (const w of d.walls) {
    const z0 = w.storey * H;
    const ops = d.openings
      .filter((o) => o.storey === w.storey && o.dir === w.dir && Math.abs(o.at - w.at) < 1e-6 && o.from >= w.from - 1e-6 && o.to <= w.to + 1e-6)
      .sort((a, b) => a.from - b.from);
    const box = (kind: Solid['kind'], a: number, b: number, zA: number, zB: number) => {
      if (b - a < 1e-3 || zB - zA < 1e-3) return;
      bar(kind, w.storey, w.external, w.dir, w.at, (a + b) / 2, b - a, w.thickness, (zA + zB) / 2, zB - zA);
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
    const slab = (storey: number, external: boolean, cz: number): Solid =>
      ({ kind: 'slab', storey, external, cx: b.x + b.w / 2, cy: b.y + b.d / 2, cz, sx: b.w + 0.2, sy: b.d + 0.2, sz: d.slabM });
    for (let s = 0; s < b.storeys; s++) out.push(slab(s, false, s * H - d.slabM / 2 + (s === 0 ? d.slabM : 0)));
    if (d.roof.kind === 'flat') out.push(slab(b.storeys, true, b.storeys * H + d.slabM / 2));
  }
  // Loggias: a column at each corner where two open edges meet (carrying the roof over it), and on a flat or hidden
  // roof a parapet along the open edges that run on the block's outline.
  const flatTop = d.roof.kind === 'flat' || d.roof.kind === 'hidden';
  for (const c of loggiaColumns(d)) {
    out.push({ kind: 'wall', storey: c.storey, external: true, cx: c.x, cy: c.y, cz: c.storey * H + H / 2, sx: c.size, sy: c.size, sz: H });
  }
  // A parapet on top of block `b` along a plan line (it runs past each end by half its thickness).
  const t = 0.225; const ph = d.roof.parapetM;
  const parapet = (b: Block, run: { dir: 'h' | 'v'; at: number; from: number; to: number }) =>
    bar('parapet', b.storeys, true, run.dir, run.at, (run.from + run.to) / 2, run.to - run.from + t, t, b.storeys * H + (d.roof.kind === 'flat' ? d.slabM : 0) + ph / 2, ph);
  const near = (a: number, v: number) => Math.abs(a - v) < 1e-3;
  for (const l of flatTop ? loggiaEdges(d) : []) {
    const b = d.blocks.find((k) => k.id === l.block);
    if (!b || l.storey !== b.storeys - 1) continue;
    for (const e of l.open) if (e.dir === 'h' ? near(e.at, b.y) || near(e.at, b.y + b.d) : near(e.at, b.x) || near(e.at, b.x + b.w)) parapet(b, e);
  }
  // Parapets stand on the outside walls of each block's top floor (on the roof slab, or hiding a pitched roof). Where a
  // lower wing meets a taller block they share the line: the parapet belongs to the block whose top floor the wall is on.
  if (flatTop) {
    for (const w of d.walls.filter((x) => x.external)) {
      const b = d.blocks.find((k) => w.storey === k.storeys - 1 && onRect(k, w));
      if (b) parapet(b, w);
    }
  }
  return out;
}
