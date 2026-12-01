/** Changing what a building is clad in, and what each material covers. */
import type { BlockFinish, Design, MaterialKey } from './design';
import { shapeOf, trueLength } from './shape';

export type FinishPart = 'walls' | 'base' | 'accent';
/** Changes per block: only what the person chose; the rest stays as designed. */
export type FinishChanges = Record<string, Partial<Record<FinishPart, MaterialKey>>>;

export function applyFinishes(d: Design, changes: FinishChanges | null | undefined): Design {
  if (!changes || !Object.keys(changes).some((b) => d.blocks.some((x) => x.id === b))) return d;
  const finishes: BlockFinish[] = d.blocks.map((b) => { const have = d.finishes.find((f) => f.block === b.id) ?? d.finishes[0]; return { block: b.id, walls: have?.walls ?? 'render-white', ...(have?.base ? { base: have.base } : {}), ...(have?.accent ? { accent: have.accent } : {}), ...(changes[b.id] ?? {}) }; });
  return { ...d, finishes };
}

/** Square metres of outside wall in each block's material (openings out; no finish set counts as white render). */
export function wallAreas(d: Design): { block: string; name: string; material: MaterialKey; m2: number }[] {
  const out: { block: string; name: string; material: MaterialKey; m2: number }[] = []; const H = d.storeyHeightM;
  for (const b of d.blocks) {
    let m2 = 0; const shape = shapeOf(d, b.id);
    for (const w of d.walls) {
      if (!w.external) continue; const mid = (w.from + w.to) / 2; const [x, y] = w.dir === 'h' ? [mid, w.at] : [w.at, mid];
      const on = w.storey < b.storeys && x >= b.x - 0.02 && x <= b.x + b.w + 0.02 && y >= b.y - 0.02 && y <= b.y + b.d + 0.02; if (!on || blockOf(d, w.storey, x, y) !== b.id) continue;
      const holes = d.openings.filter((o) => o.storey === w.storey && o.dir === w.dir && Math.abs(o.at - w.at) < 1e-6 && o.from >= w.from - 1e-6 && o.to <= w.to + 1e-6).reduce((s, o) => s + trueLength(shape, o) * (o.headM - o.sillM), 0);
      m2 += Math.max(0, trueLength(shape, w) * H - holes);
    }
    out.push({ block: b.id, name: b.name, material: d.finishes.find((f) => f.block === b.id)?.walls ?? d.finishes[0]?.walls ?? 'render-white', m2: Math.round(m2 * 10) / 10 });
  }
  return out;
}
function blockOf(d: Design, s: number, x: number, y: number) { return d.blocks.find((b) => s < b.storeys && x >= b.x - 0.02 && x <= b.x + b.w + 0.02 && y >= b.y - 0.02 && y <= b.y + b.d + 0.02)?.id; }
export const isPainted = (m: MaterialKey) => m.startsWith('render-');
/** Wall area in each clad (not painted) material. */
export function cladAreas(d: Design): { material: MaterialKey; m2: number }[] {
  const m = new Map<MaterialKey, number>(); for (const a of wallAreas(d)) if (!isPainted(a.material)) m.set(a.material, (m.get(a.material) ?? 0) + a.m2);
  return [...m].map(([material, m2]) => ({ material, m2: Math.round(m2 * 10) / 10 })).filter((x) => x.m2 > 0.5);
}
