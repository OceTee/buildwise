/**
 * Variants of the engine's designs for buildings other than houses (brief 5.3, 5.7), the same plan moved and opened
 * differently: `f` set back behind a front garden (cars still by the gate), `s` the entrance on the side, `g` hugging one
 * side leaving a side garden, `p` the other roof form. Each is rebuilt from its rooms and kept only if it passes; its id
 * is the base id with `-k<letters>`, so `findDesign` rebuilds it.
 */
import { DEFAULT_DESIGN_CONFIG, rebuildDesign, type Design, type DesignConfig } from './design';
import { boundsOf } from './geom';
import { r2, r3 } from './num';

export const VARIANT_KNOBS = ['f', 's', 'g', 'p', 'fs', 'gs', 'fg', 'fp', 'gp', 'sp', 'fsp', 'gsp'] as const;
const KNOB = /-k([fsgp]+)$/;
export const variantOf = (id: string): { base: string; knobs: string } | null => { const m = KNOB.exec(id); return m ? { base: id.slice(0, -m[0].length), knobs: m[1]! } : null; };

export function engineVariant(d: Design, knobs: string, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Design | null {
  const env = d.envelope;
  const { x0, x1, y1 } = boundsOf(d.blocks);
  let dx = 0, dy = 0;
  if (knobs.includes('f')) {
    const slack = env.y + env.d - y1; if (slack < 7) return null;
    dy = r2(Math.min(slack, Math.max(6, slack * 0.7)));
  }
  if (knobs.includes('g')) {
    const left = x0 - env.x, right = env.x + env.w - x1; if (left + right < 4) return null;
    dx = r2(left <= right ? right : -left);
    if (Math.abs(dx) < 2) return null;
  }
  const move = <T extends { x: number; y: number }>(r: T): T => ({ ...r, x: r3(r.x + dx), y: r3(r.y + dy) });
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
