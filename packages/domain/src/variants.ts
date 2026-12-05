/**
 * Variants of the engine's own designs for buildings other than houses (brief 5.3, 5.7): the same plan moved and
 * opened differently, so options differ in what a person sees: `f` the building stands back behind a front garden
 * (cars still by the gate), `s` the main entrance is on the side, `g` it hugs one side of the land leaving a side
 * garden, `p` the other roof form. Every variant is rebuilt from its rooms (walls, doors, windows, parking, checks) and kept only if it passes;
 * its id is the base design's id with `-k<letters>`, so `findDesign` rebuilds it.
 */
import { DEFAULT_DESIGN_CONFIG, rebuildDesign, type Design, type DesignConfig } from './design';

export const VARIANT_KNOBS = ['f', 's', 'g', 'p', 'fs', 'gs', 'fg', 'fp', 'gp', 'sp', 'fsp', 'gsp'] as const;
const KNOB = /-k([fsgp]+)$/;
export const variantOf = (id: string): { base: string; knobs: string } | null => { const m = KNOB.exec(id); return m ? { base: id.slice(0, -m[0].length), knobs: m[1]! } : null; };

export function engineVariant(d: Design, knobs: string, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Design | null {
  const env = d.envelope;
  const all = d.blocks;
  const x0 = Math.min(...all.map((b) => b.x)), x1 = Math.max(...all.map((b) => b.x + b.w));
  const y1 = Math.max(...all.map((b) => b.y + b.d));
  let dx = 0, dy = 0;
  if (knobs.includes('f')) {
    const slack = env.y + env.d - y1; if (slack < 7) return null;
    dy = Math.round(Math.min(slack, Math.max(6, slack * 0.7)) * 100) / 100;
  }
  if (knobs.includes('g')) {
    const left = x0 - env.x, right = env.x + env.w - x1; if (left + right < 4) return null;
    dx = Math.round((left <= right ? right : -left) * 100) / 100;
    if (Math.abs(dx) < 2) return null;
  }
  const move = <T extends { x: number; y: number }>(r: T): T => ({ ...r, x: Math.round((r.x + dx) * 1000) / 1000, y: Math.round((r.y + dy) * 1000) / 1000 });
  const id = `${d.id}-k${[...new Set(knobs)].sort().join('')}`;
  // Knob p: the other roof form (a flat roof behind a parapet for a pitched one, a hipped roof for a flat one).
  const brief = knobs.includes('p') ? { ...d.brief, roof: ['flat', 'hidden'].includes(d.brief.roof) ? 'hip' as const : 'flat' as const } : d.brief;
  const out = rebuildDesign({ ...d, id, brief }, d.blocks.map(move), d.rooms.map(move), 0, knobs.includes('s') ? { ...cfg, entrySide: true } : cfg);
  out.edits = 0;
  if (out.checks.some((c) => c.status === 'fail')) return null;
  // A side entrance only counts where one was really drawn on a side wall.
  if (knobs.includes('s') && !out.openings.some((o) => o.storey === 0 && o.external && o.dir === 'v' && /front door|main entrance/i.test(o.label))) return null;
  return out;
}

/** The base design and its passing variants. */
export function withVariants(d: Design, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Design[] {
  return [d, ...VARIANT_KNOBS.map((k) => engineVariant(d, k, cfg)).filter((x): x is Design => !!x)];
}
