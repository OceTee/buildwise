/** Small plan geometry shared by the modules that read a finished design (concepts, DNA, the remix page). */
import type { Block, Design, Opening } from './design';

type Box = { x: number; y: number; w: number; d: number };

/** The main building's blocks (not outbuildings). */
export const houseBlocks = (d: Pick<Design, 'blocks'>): Block[] => d.blocks.filter((b) => b.kind === 'house');

/** The box round a set of rectangles: `x0`/`y0` the front-left corner, `x1`/`y1` the back-right. */
export function boundsOf(rs: readonly Box[]): { x0: number; y0: number; x1: number; y1: number } {
  return {
    x0: Math.min(...rs.map((r) => r.x)), y0: Math.min(...rs.map((r) => r.y)),
    x1: Math.max(...rs.map((r) => r.x + r.w)), y1: Math.max(...rs.map((r) => r.y + r.d)),
  };
}

/** How far two spans [a0, a1] and [b0, b1] overlap (0 when apart). */
export const lap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** The ground-floor front door (or main entrance) in an outside wall. */
export const frontDoor = (d: Pick<Design, 'openings'>): Opening | undefined =>
  d.openings.find((o) => o.storey === 0 && o.kind === 'door' && o.external && /front door|main entrance/i.test(o.label));
