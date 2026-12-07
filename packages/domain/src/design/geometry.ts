/** Plan geometry shared by the engine: rectangles, their edges, the walls they share and the open air beyond them. */

import { r2, r3 } from '../num';
import type { Opening, Rect, Room, Wall } from './types';

/** A rectangle shrunk to whole centimetres on every side, so plans drawn in it survive the Design Studio's 1 cm snap. */
export function cmInside(r: Rect): Rect {
  const x = Math.ceil(r.x * 100 - 1e-6) / 100; const y = Math.ceil(r.y * 100 - 1e-6) / 100;
  return { x, y, w: r2(Math.floor((r.x + r.w) * 100 + 1e-6) / 100 - x), d: r2(Math.floor((r.y + r.d) * 100 + 1e-6) / 100 - y) };
}

/** Point in polygon (even-odd), plan metres. */
export function pointInPolygon(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** A rectangle wholly inside a polygon: its corners inside (with a little tolerance), no polygon corner poking into it. */
export function rectInPolygon(r: Rect, poly: [number, number][]): boolean {
  const e = 0.03;
  const corners: [number, number][] = [
    [r.x + e, r.y + e], [r.x + r.w - e, r.y + e], [r.x + r.w - e, r.y + r.d - e], [r.x + e, r.y + r.d - e],
  ];
  if (!corners.every(([x, y]) => pointInPolygon(x, y, poly))) return false;
  return !poly.some(([x, y]) => x > r.x + e && x < r.x + r.w - e && y > r.y + e && y < r.y + r.d - e);
}

/** Turned round across the ground it may stand on. */
export const flipIn = (e: Rect) => <T extends Rect>(r: T): T => ({ ...r, x: r3(e.x + e.w - (r.x - e.x) - r.w) });

/** Clear distance between two rectangles (0 when they touch or overlap). */
export function clearance(a: Rect, b: Rect): number {
  const dx = Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w));
  const dy = Math.max(0, b.y - (a.y + a.d), a.y - (b.y + b.d));
  return Math.hypot(dx, dy);
}

/** The rectangle round them all. */
export function bbox(rs: Rect[]): Rect {
  const x = Math.min(...rs.map((r) => r.x)); const y = Math.min(...rs.map((r) => r.y));
  return roundRect({ x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, d: Math.max(...rs.map((r) => r.y + r.d)) - y });
}

export function roundRect(r: Rect): Rect { return { x: r3(r.x), y: r3(r.y), w: r3(r.w), d: r3(r.d) }; }

/** A plan position as whole millimetres, for comparing and keying lines. */
export const key = (n: number) => Math.round(n * 1000);

/** Strictly inside a rectangle (points on its edge are not). */
export const within = (r: Rect, x: number, y: number) =>
  x > r.x + 1e-4 && x < r.x + r.w - 1e-4 && y > r.y + 1e-4 && y < r.y + r.d - 1e-4;
/** A probe this far either side of a plan line tells which side has a room. */
export const PROBE = 0.05;

export type Side = 'front' | 'rear' | 'left' | 'right';
export type Edge = { side: Side; dir: 'h' | 'v'; at: number; from: number; to: number };

export function edges(r: Rect): Edge[] {
  return [
    { side: 'front', dir: 'h', at: r.y, from: r.x, to: r.x + r.w },
    { side: 'rear', dir: 'h', at: r.y + r.d, from: r.x, to: r.x + r.w },
    { side: 'left', dir: 'v', at: r.x, from: r.y, to: r.y + r.d },
    { side: 'right', dir: 'v', at: r.x + r.w, from: r.y, to: r.y + r.d },
  ];
}

const OUTWARD: Record<Side, [number, number]> = { front: [0, -1], rear: [0, 1], left: [-1, 0], right: [1, 0] };

/** The parts of a room's edges with open air beyond them: where outside doors and windows can go. */
export function outsidePieces(r: Room, rooms: Room[]): Edge[] {
  const others = rooms.filter((o) => o.storey === r.storey && o.id !== r.id);
  const out: Edge[] = [];
  for (const e of edges(r)) {
    const cuts = new Set([key(e.from), key(e.to)]);
    for (const o of others) {
      for (const v of e.dir === 'h' ? [o.x, o.x + o.w] : [o.y, o.y + o.d]) if (v > e.from && v < e.to) cuts.add(key(v));
    }
    const ks = [...cuts].sort((p, q) => p - q).map((k) => k / 1000);
    const [nx, ny] = OUTWARD[e.side];
    // Every probe stands on one line just outside the edge: only rooms across it near the span can hold one (`within` decides).
    const line = e.dir === 'h' ? e.at + ny * PROBE : e.at + nx * PROBE;
    const across = others.filter((o) => (e.dir === 'h'
      ? line > o.y + 1e-4 && line < o.y + o.d - 1e-4 && o.x + o.w > e.from - 0.01 && o.x < e.to + 0.01
      : line > o.x + 1e-4 && line < o.x + o.w - 1e-4 && o.y + o.d > e.from - 0.01 && o.y < e.to + 0.01));
    for (let i = 0; i + 1 < ks.length; i++) {
      const a = ks[i]!; const b = ks[i + 1]!; const mid = (a + b) / 2;
      const [px, py] = e.dir === 'h' ? [mid, line] : [line, mid];
      if (across.some((o) => within(o, px, py))) continue;
      const last = out.at(-1);
      if (last && last.side === e.side && Math.abs(last.to - a) < 1e-6) last.to = b;
      else out.push({ ...e, from: a, to: b });
    }
  }
  return out;
}

/** The stretch of wall two rectangles share, if any. */
export function shared(r: Rect, o: Rect): Edge | null {
  // Clearly apart: a looser test than the one below, so it never turns away a real match.
  if (r.x > o.x + o.w + 1e-3 || o.x > r.x + r.w + 1e-3 || r.y > o.y + o.d + 1e-3 || o.y > r.y + r.d + 1e-3) return null;
  for (const e of edges(r)) {
    for (const f of edges(o)) {
      if (e.dir !== f.dir || Math.abs(e.at - f.at) > 1e-6) continue;
      const from = Math.max(e.from, f.from); const to = Math.min(e.to, f.to);
      if (to - from > 0.3) return { ...e, from, to };
    }
  }
  return null;
}

/** How much wall two rectangles share (0 when none). */
export function sharedLength(r: Rect, o: Rect): number {
  const e = shared(r, o);
  return e ? e.to - e.from : 0;
}

/** Longest first, for sorting edges and spans. */
export const longestFirst = (p: { from: number; to: number }, q: { from: number; to: number }) => (q.to - q.from) - (p.to - p.from);

/** On how many different walls a room has windows. */
export const windowWalls = (openings: Opening[], roomId: string) =>
  new Set(openings.filter((o) => o.roomId === roomId && o.kind === 'window').map((o) => `${o.dir}:${key(o.at)}`)).size;

/** A wall on one of a rectangle's two edges across its direction, and that edge's span along it. */
const onEdge = (r: Rect, w: Wall) => {
  const [a0, a1, from, to] = w.dir === 'h' ? [r.y, r.y + r.d, r.x, r.x + r.w] : [r.x, r.x + r.w, r.y, r.y + r.d];
  return { on: Math.abs(w.at - a0) < 1e-6 || Math.abs(w.at - a1) < 1e-6, from, to };
};

/** True when a wall lies along one of the room's edges. */
export function touches(r: Rect, w: Wall): boolean {
  const { on, from, to } = onEdge(r, w);
  return on && Math.min(w.to, to) - Math.max(w.from, from) > 0.05;
}

/** True when a wall lies on the boundary of a block. */
export function onRect(b: Rect, w: Wall): boolean {
  const { on, from, to } = onEdge(b, w); const mid = (w.from + w.to) / 2;
  return on && mid >= from - 1e-6 && mid <= to + 1e-6;
}
