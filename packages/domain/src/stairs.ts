/**
 * How a stair really runs inside its room: one straight flight, or (where the room is wide enough) two flights folded
 * back on a half landing so it starts and ends at the same end. Which way it runs follows where the halls meet it, so
 * a person can step onto it below and off it above. The 3D model, the walk, the drawings and the openings in the walls
 * all read this one answer.
 */
import type { Rect, Room, RoomKind } from './design';

/** Circulation a stair opens onto. */
const HALLS: ReadonlySet<RoomKind> = new Set(['corridor', 'lobby']);
/** Depth of the strip of floor kept clear at each end of a stair, and the narrowest room that folds. */
export const STAIR_LANDING_M = 0.95;
export const FOLDED_FROM_M = 1.8;

export interface StairStep extends Rect { /** Height of its top above this storey's floor, as a share of the rise to the next. */ up: number }
export interface StairRun {
  kind: 'folded' | 'straight';
  axis: 'x' | 'y';
  /** True when the foot is at the lower coordinate along the axis. */
  low: boolean;
  steps: StairStep[];
  /** Half landing of a folded stair (its top is at `up`). */
  landing: StairStep | null;
  /** Floor strips at the foot (this storey) and at the head (the storey above). */
  foot: Rect; head: Rect;
  /** Hall sides at the foot and the head: 'end' (across the stair) or a side. */
  risers: number;
}
type Like = Pick<Room, 'x' | 'y' | 'w' | 'd' | 'kind' | 'storey'>;
export interface HallEdge { side: 'left' | 'right' | 'front' | 'rear'; dir: 'h' | 'v'; at: number; from: number; to: number }

/** Where halls on a storey meet a rectangle. */
export function hallEdges(rooms: Like[], r: Rect, storey: number): HallEdge[] {
  const out: HallEdge[] = [];
  for (const c of rooms) {
    if (c.storey !== storey || !HALLS.has(c.kind)) continue;
    const y0 = Math.max(c.y, r.y), y1 = Math.min(c.y + c.d, r.y + r.d), x0 = Math.max(c.x, r.x), x1 = Math.min(c.x + c.w, r.x + r.w);
    if (y1 - y0 > 0.3) {
      if (Math.abs(c.x + c.w - r.x) < 0.01) out.push({ side: 'left', dir: 'v', at: r.x, from: y0, to: y1 });
      if (Math.abs(c.x - r.x - r.w) < 0.01) out.push({ side: 'right', dir: 'v', at: r.x + r.w, from: y0, to: y1 });
    }
    if (x1 - x0 > 0.3) {
      if (Math.abs(c.y + c.d - r.y) < 0.01) out.push({ side: 'front', dir: 'h', at: r.y, from: x0, to: x1 });
      if (Math.abs(c.y - r.y - r.d) < 0.01) out.push({ side: 'rear', dir: 'h', at: r.y + r.d, from: x0, to: x1 });
    }
  }
  return out;
}
/** The part of a hall edge that touches a strip of the stair's floor. */
export function edgeOnStrip(e: HallEdge, s: Rect): { from: number; to: number } | null {
  const touches = e.dir === 'v' ? Math.abs(e.at - s.x) < 0.01 || Math.abs(e.at - s.x - s.w) < 0.01 : Math.abs(e.at - s.y) < 0.01 || Math.abs(e.at - s.y - s.d) < 0.01;
  if (!touches) return null;
  const [a, b] = e.dir === 'v' ? [s.y, s.y + s.d] : [s.x, s.x + s.w];
  const from = Math.max(e.from, a), to = Math.min(e.to, b);
  return to - from >= 0.6 ? { from, to } : null;
}
const strip = (r: Rect, axis: 'x' | 'y', low: boolean, depth: number): Rect => (axis === 'x'
  ? { x: low ? r.x : r.x + r.w - depth, y: r.y, w: depth, d: r.d }
  : { x: r.x, y: low ? r.y : r.y + r.d - depth, w: r.w, d: depth });
const score = (rooms: Like[], s: Rect, storey: number) => hallEdges(rooms, s, storey).reduce((m, e) => { const k = edgeOnStrip(e, s); return Math.max(m, k ? k.to - k.from : 0); }, 0);

export function stairRun(rooms: Like[], r: Like, riseM = 3): StairRun {
  const risers = Math.max(10, Math.round(riseM / 0.175));
  const short = Math.min(r.w, r.d);
  const axis: 'x' | 'y' = r.w >= r.d ? 'x' : 'y';
  const L = axis === 'x' ? r.w : r.d; const W = axis === 'x' ? r.d : r.w;
  const place = (u0: number, u1: number, v0: number, v1: number, low: boolean): Rect => {
    const a = low ? u0 : L - u1; const b = low ? u1 : L - u0;
    return axis === 'x' ? { x: r.x + a, y: r.y + v0, w: b - a, d: v1 - v0 } : { x: r.x + v0, y: r.y + a, w: v1 - v0, d: b - a };
  };
  if (short >= FOLDED_FROM_M - 1e-6) {
    const at = (low: boolean) => { const s = strip(r, axis, low, STAIR_LANDING_M); return Math.min(score(rooms, s, r.storey), score(rooms, s, r.storey + 1)) * 10 + score(rooms, s, r.storey) + score(rooms, s, r.storey + 1); };
    const low = at(true) >= at(false);
    const n1 = Math.ceil(risers / 2); const well = Math.min(0.12, W * 0.06); const fw = (W - well) / 2;
    const half = Math.min(1.1, Math.max(0.85, fw)); const go = Math.min(0.3, (L - STAIR_LANDING_M - half) / (n1 - 1));
    const first = L - half - (n1 - 1) * go; // the flights stand against the half landing
    const steps: StairStep[] = [];
    for (let i = 0; i < n1 - 1; i++) steps.push({ ...place(first + i * go, first + (i + 1) * go, 0, fw, low), up: (i + 1) / risers });
    const n2 = risers - n1;
    for (let i = 0; i < n2 - 1; i++) steps.push({ ...place(L - half - (i + 1) * go, L - half - i * go, W - fw, W, low), up: (n1 + i + 1) / risers });
    const foot = strip(r, axis, low, Math.max(0.6, first));
    return { kind: 'folded', axis, low, steps, landing: { ...place(L - half, L, 0, W, low), up: n1 / risers }, foot, head: strip(r, axis, low, Math.max(0.6, L - half - (n2 - 1) * go)), risers };
  }
  const at = (low: boolean) => { const f = score(rooms, strip(r, axis, low, STAIR_LANDING_M), r.storey); const h = score(rooms, strip(r, axis, !low, STAIR_LANDING_M), r.storey + 1); return Math.min(f, h) * 10 + f + h + (low ? 0.01 : 0); };
  const low = at(true) >= at(false);
  // Up against the far end, leaving room to step off at the top.
  // A landing at the foot (to step onto from a side door and turn) when the run is long enough to keep the goings
  // comfortable (0.23 m or more); otherwise the flight starts just inside the foot as before.
  const topM = Math.min(0.7, L * 0.16); const footM = (L - topM - 0.9) / (risers - 1) >= 0.23 ? 0.9 : (L - topM - 0.8) / (risers - 1) >= 0.21 ? 0.8 : 0.1;
  const go = Math.min(0.28, (L - topM - footM) / (risers - 1));
  const first = L - topM - (risers - 1) * go;
  const steps = Array.from({ length: risers - 1 }, (_, i): StairStep => ({ ...place(first + i * go, first + (i + 1) * go, 0, W, low), up: (i + 1) / risers }));
  return { kind: 'straight', axis, low, steps, landing: null, foot: strip(r, axis, low, STAIR_LANDING_M), head: strip(r, axis, !low, Math.max(topM, STAIR_LANDING_M)), risers };
}

/** Openings a stair needs in the walls round it: onto the hall at its foot, and onto the hall above at its head. */
export function stairOpenings(rooms: Like[], r: Like, riseM = 3): (HallEdge & { storey: number })[] {
  const out: (HallEdge & { storey: number })[] = [];
  const same = (s: number) => rooms.find((x) => x.kind === 'stair' && x.storey === s && Math.abs(x.x - r.x) < 0.3 && Math.abs(x.y - r.y) < 0.3);
  const pick = (zone: Rect, storey: number) => {
    const all = hallEdges(rooms, r, storey).flatMap((e) => { const k = edgeOnStrip(e, zone); return k ? [{ ...e, from: k.from, to: k.to, storey }] : []; });
    // Across the end of the stair first, else the widest side.
    const run = stairRun(rooms, r, riseM); const across = run.axis === 'x' ? 'v' : 'h';
    return all.sort((a, b) => (b.dir === across ? 1 : 0) - (a.dir === across ? 1 : 0) || (b.to - b.from) - (a.to - a.from))[0];
  };
  if (same(r.storey + 1)) { const e = pick(stairRun(rooms, r, riseM).foot, r.storey); if (e) out.push(e); }
  const below = same(r.storey - 1);
  if (below) { const e = pick(stairRun(rooms, below, riseM).head, r.storey); if (e && !out.some((o) => o.dir === e.dir && Math.abs(o.at - e.at) < 0.01 && Math.min(o.to, e.to) - Math.max(o.from, e.from) > 0.1)) out.push(e); }
  return out;
}

/** The opening a stair needs in the floor above it: everything but the strip at its head. */
export function stairWell(rooms: Like[], r: Like, riseM = 3): { x0: number; x1: number; y0: number; y1: number } {
  const run = stairRun(rooms, r, riseM); const h = { x0: r.x + 0.05, x1: r.x + r.w - 0.05, y0: r.y + 0.05, y1: r.y + r.d - 0.05 }; const g = run.head;
  const lap = run.kind === 'folded' ? 0 : 0.25;
  if (run.axis === 'x') { if (Math.abs(g.x - r.x) < 0.01) h.x0 = g.x + g.w - lap; else h.x1 = g.x + lap; } else if (Math.abs(g.y - r.y) < 0.01) h.y0 = g.y + g.d - lap; else h.y1 = g.y + lap;
  return h;
}
/** Stairs that carry on up to the next floor. */
export const risingStairs = <T extends Like>(rooms: T[]): T[] => rooms.filter((r) => r.kind === 'stair' && rooms.some((u) => u.kind === 'stair' && u.storey === r.storey + 1 && Math.abs(u.x - r.x) < 0.3 && Math.abs(u.y - r.y) < 0.3));
/** Upstairs, the rail across the top of a folded stair's first flight (its ends in plan). */
export function stairRail(rooms: Like[], r: Like, riseM = 3): { x0: number; y0: number; x1: number; y1: number } | null {
  const run = stairRun(rooms, r, riseM); if (run.kind !== 'folded' || !run.steps.length) return null;
  const w = stairWell(rooms, r, riseM); const f = run.steps[0]!;
  if (run.axis === 'x') { const x = run.low ? w.x0 : w.x1; return { x0: x, x1: x, y0: f.y, y1: f.y + f.d }; }
  const y = run.low ? w.y0 : w.y1; return { y0: y, y1: y, x0: f.x, x1: f.x + f.w };
}
