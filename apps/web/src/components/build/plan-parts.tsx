import type { ReactNode } from 'react';
import { furnishFloor, risingStairs, stairRun, type ArchElement, type Design, type Furnishing, type Opening, type Rect, type Room, type Wall } from '@bw/domain';
import { elementsBy, elementsOnPlan, slatsOf, type ElSides } from './elements';
import type { PlanFrame } from './plan-symbols';

/** What every floor plan draws the same way: the frame, dimensions, stairs, walls round their openings, door swings, labels. */

const INK = '#111';
const FAINT = '#8a8a8a';
const TEXT = '#2b2a28';
const MUTED = '#77736d';
export const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
export const mm = (m: number) => Math.round(m * 1000).toLocaleString('en').replace(/,/g, ' ');

/** Maps plan metres to sheet millimetres: x to the right, the street (y = 0) at the bottom. */
export function planFrame(minX: number, minY: number, maxX: number, maxY: number, scale: number, box: { x: number; y: number; w: number; h: number }) {
  const k = 1000 / scale;
  const ox = box.x + (box.w - (maxX - minX) * k) / 2;
  const oy = box.y + (box.h - (maxY - minY) * k) / 2;
  return { k, X: (x: number) => ox + (x - minX) * k, Y: (y: number) => oy + (maxY - y) * k };
}

export function Dim({ x1, y1, x2, y2, label, off, k }: { x1: number; y1: number; x2: number; y2: number; label: string; off: number; k: number }) {
  // Horizontal or vertical dimension line, offset from the measured points, with architectural ticks.
  const h = Math.abs(y1 - y2) < 1e-6;
  const [ax, ay, bx, by] = h ? [x1, y1 + off, x2, y2 + off] : [x1 + off, y1, x2 + off, y2];
  const t = 1.2;
  const fs = Math.max(1.8, Math.min(2.6, k * 0.25));
  return (
    <g stroke={INK} strokeWidth={0.18}>
      <line x1={x1} y1={y1} x2={ax} y2={ay} stroke={FAINT} />
      <line x1={x2} y1={y2} x2={bx} y2={by} stroke={FAINT} />
      <line x1={ax} y1={ay} x2={bx} y2={by} />
      <line x1={ax - t / 2} y1={ay + t / 2} x2={ax + t / 2} y2={ay - t / 2} strokeWidth={0.35} />
      <line x1={bx - t / 2} y1={by + t / 2} x2={bx + t / 2} y2={by - t / 2} strokeWidth={0.35} />
      <text x={(ax + bx) / 2} y={(ay + by) / 2 - 0.8} fontSize={fs} stroke="none" textAnchor="middle"
        transform={h ? undefined : `rotate(-90 ${(ax + bx) / 2} ${(ay + by) / 2})`}>{label}</text>
    </g>
  );
}

/** A dimension chain: one line split at every break point, plus the overall length. */
export function chain(points: number[], fixed: number, dir: 'h' | 'v', off: number, f: PlanFrame, key: string): ReactNode[] {
  const ps = [...new Set(points.map((p) => Math.round(p * 1000)))].sort((a, b) => a - b).map((p) => p / 1000);
  const out: ReactNode[] = [];
  for (let i = 0; i + 1 < ps.length; i++) {
    const a = ps[i]!; const b = ps[i + 1]!;
    if (b - a < 0.25) continue;
    out.push(dir === 'h'
      ? <Dim key={`${key}${i}`} x1={f.X(a)} y1={f.Y(fixed)} x2={f.X(b)} y2={f.Y(fixed)} off={off} label={mm(b - a)} k={f.k} />
      : <Dim key={`${key}${i}`} x1={f.X(fixed)} y1={f.Y(a)} x2={f.X(fixed)} y2={f.Y(b)} off={off} label={mm(b - a)} k={f.k} />);
  }
  return out;
}

/** Treads, landings and the way up, as the stair really runs; shared by the technical and the presentation plans. */
export function StairLines({ r, f, rooms, stroke, ink, size, pen = 0.18 }: { r: Room; f: PlanFrame; rooms: Room[]; stroke: string; ink: string; size: number; pen?: number }) {
  // Shown from the floor it rises from; on the top floor, the flight coming up from below.
  const rises = risingStairs(rooms).some((x) => x.id === r.id);
  const from = rises ? r : rooms.find((x) => x.kind === 'stair' && x.storey === r.storey - 1 && Math.abs(x.x - r.x) < 0.3 && Math.abs(x.y - r.y) < 0.3) ?? r;
  const run = stairRun(rooms, from); const c = (k: { x: number; y: number; w: number; d: number }) => [f.X(k.x + k.w / 2), f.Y(k.y + k.d / 2)] as const;
  const path = [c(run.steps[0]!), ...(run.landing ? (() => { const n1 = run.steps.findIndex((k) => k.up > run.landing!.up); const a = run.steps[n1 - 1]!, b = run.steps[n1] ?? a; const l = run.landing!; const at = (k: typeof a) => (run.axis === 'x' ? [f.X(l.x + l.w / 2), f.Y(k.y + k.d / 2)] : [f.X(k.x + k.w / 2), f.Y(l.y + l.d / 2)]) as [number, number]; return [at(a), at(b)]; })() : []), c(run.steps[run.steps.length - 1]!)];
  const pts = rises ? path : [...path].reverse(); const [ax, ay] = pts[pts.length - 1]!; const [bx, by] = pts[pts.length - 2]!; const L = Math.hypot(ax - bx, ay - by) || 1; const ux = (ax - bx) / L, uy = (ay - by) / L; const ah = 0.16 * f.k;
  return (
    <g fill="none">
      <g stroke={stroke} strokeWidth={pen}>{[...run.steps, ...(run.landing ? [run.landing] : [])].map((k, i) => <rect key={i} x={f.X(k.x)} y={f.Y(k.y + k.d)} width={k.w * f.k} height={k.d * f.k} />)}</g>
      <polyline points={pts.map((p) => p.join(',')).join(' ')} stroke={ink} strokeWidth={0.18} />
      <polyline points={`${ax - ux * ah - uy * ah * 0.6},${ay - uy * ah + ux * ah * 0.6} ${ax},${ay} ${ax - ux * ah + uy * ah * 0.6},${ay - uy * ah - ux * ah * 0.6}`} stroke={ink} strokeWidth={0.18} />
      <text x={pts[0]![0] + 0.12 * f.k} y={pts[0]![1] - 0.12 * f.k} fontSize={size} fill={ink}>{rises ? 'UP' : 'DN'}</text>
    </g>
  );
}

export const EL_NAME: Record<ArchElement['kind'], string> = {
  porch: 'PORCH', veranda: 'VERANDA', balcony: 'BALCONY', canopy: 'CANOPY OVER', pergola: 'PERGOLA', screen: 'SCREEN', 'feature-wall': 'FEATURE WALL', planter: 'PLANTER',
};

export const overlapArea = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y));
const FLOOR_NAMES = ['Ground Floor', 'First Floor', 'Second Floor', 'Third Floor', 'Fourth Floor', 'Fifth Floor', 'Sixth Floor', 'Seventh Floor', 'Eighth Floor', 'Ninth Floor'];
export const floorName = (s: number) => FLOOR_NAMES[s] ?? `Level ${s}`;
/** Outdoor furniture for a terrace, veranda, porch or balcony: lounge chairs round a low table, and a dining set when long enough. */
export function outdoorSet(e: ArchElement): Furnishing[] {
  const long = Math.max(e.w, e.d); const short = Math.min(e.w, e.d);
  if (short < 1.9 || e.w * e.d < 5) return [];
  const horiz = e.w >= e.d;
  const cx = e.x + e.w / 2; const cy = e.y + e.d / 2;
  const at = (u: number) => (horiz ? { x: cx + u, y: cy } : { x: cx, y: cy + u });
  const out: Furnishing[] = [];
  const add = (kind: Furnishing['kind'], c: { x: number; y: number }, w: number, d: number, back: Furnishing['back'], id: string) =>
    out.push({ id: `${e.id}:${id}`, roomId: e.id, kind, x: c.x - w / 2, y: c.y - d / 2, w, d, back, turn: back === 'e' || back === 'w' });
  const lounge = (u: number) => {
    const c = at(u);
    add('coffee-table', c, 0.6, 0.6, 'n', `t${u}`);
    // Two lounge chairs facing each other across the table, along the terrace.
    if (horiz) { add('armchair', { x: c.x - 0.85, y: c.y }, 0.8, 0.8, 'w', `a${u}`); add('armchair', { x: c.x + 0.85, y: c.y }, 0.8, 0.8, 'e', `b${u}`); }
    else { add('armchair', { x: c.x, y: c.y - 0.85 }, 0.8, 0.8, 'n', `a${u}`); add('armchair', { x: c.x, y: c.y + 0.85 }, 0.8, 0.8, 's', `b${u}`); }
  };
  if (long >= 6 && short >= 2.6) {
    const L = 2.0; const D = 1.8;
    const c = at(-long / 4);
    add('dining-table', c, horiz ? L : D, horiz ? D : L, horiz ? 'n' : 'w', 'dine');
    lounge(long / 4);
  } else if (long >= 2.8) lounge(0);
  return out;
}

export function elementLabel(e: ArchElement, a: ElSides, f: PlanFrame, key: string, furniture: Furnishing[], size?: number): ReactNode {
  const name = (e.label === 'Loggia' ? 'LOGGIA' : e.label && e.label.length < 18 ? e.label.toUpperCase() : EL_NAME[e.kind]);
  const fs = size ?? Math.max(1.2, Math.min(1.9, f.k * 0.14));
  const w = (Math.max(name.length * 0.66, 13 * 0.56) * fs) / f.k; const h = (fs * 2.3) / f.k;
  // At the open edge, clear of the furniture.
  const spots = [
    !a.front && { x: e.x + e.w / 2, y: e.y + h / 2 + 0.15 }, !a.rear && { x: e.x + e.w / 2, y: e.y + e.d - h / 2 - 0.15 },
    !a.left && { x: e.x + w / 2 + 0.15, y: e.y + e.d / 2 }, !a.right && { x: e.x + e.w - w / 2 - 0.15, y: e.y + e.d / 2 },
    // Clear of the corner and middle posts of a long open edge.
    ...(size ? [{ x: e.x + e.w * 0.27, y: e.y + h / 2 + 0.4 }, { x: e.x + e.w * 0.73, y: e.y + h / 2 + 0.4 }, { x: e.x + e.w / 2, y: e.y + e.d * 0.8 }, { x: e.x + e.w / 2, y: e.y + e.d * 0.2 }] : []), { x: e.x + e.w / 2, y: e.y + e.d / 2 },
  ].filter(Boolean) as { x: number; y: number }[];
  const box = (p: { x: number; y: number }) => ({ x: p.x - w / 2, y: p.y - h / 2, w, d: h });
  const best = spots.map((p) => ({ p, s: furniture.reduce((t, i) => t + overlapArea(box(p), i), 0) })).sort((p, q) => p.s - q.s)[0]!.p;
  return (
    <g key={key} textAnchor="middle" fill={TEXT}>
      <text x={f.X(best.x)} y={f.Y(best.y)} fontSize={fs} fontWeight={700} letterSpacing={0.15}>{name}</text>
      <text x={f.X(best.x)} y={f.Y(best.y) + fs * 1.05} fontSize={fs * 0.8} fill={MUTED}>{e.w.toFixed(2)} X {e.d.toFixed(2)}m</text>
    </g>
  );
}

/** A room's name and size where the furniture leaves space: centre first, then round it; turned in a tall narrow room. */
export function roomLabel(r: Room, name: string, size: string | null, mine: Rect[], f: PlanFrame, base: number): ReactNode {
  const measure = (fs: number) => ({ w: (Math.max(name.length * 0.8 * fs, size ? size.length * 0.5 * fs * 0.82 : 0)) / f.k, h: (fs * (size ? 2.2 : 1.2)) / f.k });
  let fs = base; let rot = false;
  for (; fs >= 1.05; fs -= 0.1) {
    const m = measure(fs);
    if (m.w <= r.w - 0.12 && m.h <= r.d - 0.08) { rot = false; break; }
    if (r.d > r.w && m.w <= r.d - 0.12 && m.h <= r.w - 0.08) { rot = true; break; }
  }
  const m = measure(fs);
  const [bw, bh] = rot ? [m.h, m.w] : [m.w, m.h];
  const cands: { x: number; y: number }[] = [];
  for (const fy of [0.5, 0.68, 0.32, 0.82, 0.18]) for (const fx of [0.5, 0.32, 0.68, 0.2, 0.8]) {
    const x = Math.min(Math.max(r.x + r.w * fx, r.x + bw / 2 + 0.06), r.x + r.w - bw / 2 - 0.06);
    const y = Math.min(Math.max(r.y + r.d * fy, r.y + bh / 2 + 0.04), r.y + r.d - bh / 2 - 0.04);
    cands.push({ x, y });
  }
  const cx = r.x + r.w / 2; const cy = r.y + r.d / 2;
  const score = (p: { x: number; y: number }) => {
    const box = { x: p.x - bw / 2, y: p.y - bh / 2, w: bw, d: bh };
    return mine.reduce((t, i) => t + overlapArea(box, i), 0) * 40 + Math.hypot(p.x - cx, p.y - cy) * 0.3;
  };
  const best = cands.reduce((b, p) => (score(p) < score(b) ? p : b), cands[0]!);
  const x = f.X(best.x); const y = f.Y(best.y);
  const lift = size ? fs * 0.25 : -fs * 0.35;
  return (
    <g textAnchor="middle" transform={rot ? `rotate(-90 ${x} ${y})` : undefined}>
      <text x={x} y={y - lift} fontSize={fs} fontWeight={700} fill={TEXT} letterSpacing={0.1}>{name}</text>
      {size && <text x={x} y={y - lift + fs * 1.05} fontSize={fs * 0.82} fill={MUTED}>{size}</text>}
    </g>
  );
}

/** The house's front door: an outside door on the ground floor, from the entrance hall or lobby if there is one, nearest the street. */
export function entranceDoor(d: Design, rooms: Room[]): { o: Design['openings'][number]; room: Room } | null {
  const doors = d.openings.filter((o) => o.storey === 0 && o.kind === 'door' && o.external)
    .map((o) => ({ o, room: rooms.find((r) => r.id === o.roomId) }))
    .filter((x): x is { o: Design['openings'][number]; room: Room } => !!x.room);
  if (!doors.length) return null;
  const rank = (x: { o: Design['openings'][number]; room: Room }) => (/entrance|lobby|foyer/i.test(x.room.name) || x.room.kind === 'lobby' ? 0 : x.room.kind === 'corridor' ? 1 : x.room.kind === 'living' ? 2 : 3) * 100
    + (x.o.dir === 'h' ? x.o.at : 50 + x.room.y);
  return [...doors].sort((a, b) => rank(a) - rank(b))[0]!;
}

// ---------------------------------------------------------------- one floor

/** The box round some blocks and everything built onto them on these floors, `pad` m clear. */
export function extentOf(d: Design, blocks: Design['blocks'], storeys: number[], pad: number) {
  const rs: Rect[] = [...blocks, ...elementsBy(storeys.flatMap((s) => elementsOnPlan(d, s)), blocks)];
  return { minX: Math.min(...rs.map((r) => r.x)) - pad, maxX: Math.max(...rs.map((r) => r.x + r.w)) + pad, minY: Math.min(...rs.map((r) => r.y)) - pad, maxY: Math.max(...rs.map((r) => r.y + r.d)) + pad };
}
/** What stands on one floor of these blocks. */
export function floorOf(d: Design, storey: number, blocks: Design['blocks']) {
  const ids = new Set(blocks.map((b) => b.id));
  const rooms = d.rooms.filter((r) => r.storey === storey && ids.has(r.block)); const mine = new Set(rooms.map((r) => r.id));
  const inBlocks = (x: number, y: number) => blocks.some((b) => b.storeys > storey && x >= b.x - 0.3 && x <= b.x + b.w + 0.3 && y >= b.y - 0.3 && y <= b.y + b.d + 0.3);
  return {
    rooms,
    walls: d.walls.filter((w) => w.storey === storey && (w.dir === 'h' ? inBlocks((w.from + w.to) / 2, w.at) : inBlocks(w.at, (w.from + w.to) / 2))),
    ops: d.openings.filter((o) => o.storey === storey && mine.has(o.roomId)),
    items: furnishFloor(d, storey).filter((i) => mine.has(i.roomId)),
    els: elementsBy(elementsOnPlan(d, storey), blocks),
  };
}
/** A plan rectangle on the sheet. */
export const rectOn = (f: PlanFrame) => (r: Rect) => ({ x: f.X(r.x), y: f.Y(r.y + r.d), width: r.w * f.k, height: r.d * f.k });
/** A line along a wall or opening, `off` m to one side of it. */
export const lineOn = (f: PlanFrame, o: { dir: 'h' | 'v'; at: number; from: number; to: number }, off = 0, more = 0) => (o.dir === 'h'
  ? { x1: f.X(o.from - more), x2: f.X(o.to + more), y1: f.Y(o.at + off), y2: f.Y(o.at + off) } : { y1: f.Y(o.from - more), y2: f.Y(o.to + more), x1: f.X(o.at + off), x2: f.X(o.at + off) });
/** The part of a wall an opening fills. */
export const rectAlong = (o: { dir: 'h' | 'v'; at: number; from: number; to: number }, t: number): Rect => (o.dir === 'h' ? { x: o.from, y: o.at - t / 2, w: o.to - o.from, d: t } : { x: o.at - t / 2, y: o.from, w: t, d: o.to - o.from });
const inWall = (o: Opening, w: Wall) => o.dir === w.dir && near(o.at, w.at) && o.from >= w.from - 1e-3 && o.to <= w.to + 1e-3;
export const thicknessAt = (walls: Wall[], o: Opening) => walls.find((w) => inWall(o, w))?.thickness ?? 0.2;
/** Walls cut round their openings. */
export function wallPieces(walls: Wall[], ops: Opening[]): { key: string; external: boolean; r: Rect }[] {
  return walls.flatMap((w) => {
    const t = w.thickness; const out: { key: string; external: boolean; r: Rect }[] = []; let at = w.from;
    const seg = (a: number, b: number) => { if (b - a >= 0.01) out.push({ key: `${w.id}-${out.length}`, external: w.external, r: rectAlong({ dir: w.dir, at: w.at, from: a - (near(a, w.from) ? t / 2 : 0), to: b + (near(b, w.to) ? t / 2 : 0) }, t) }); };
    for (const o of ops.filter((x) => inWall(x, w)).sort((a, b) => a.from - b.from)) { seg(at, o.from); at = o.to; }
    seg(at, w.to);
    return out;
  });
}
/** The side of a wall the opening's room is on: 1 towards larger coordinates. */
export const sideOf = (o: Opening, room?: Room) => (!room || near(o.dir === 'h' ? room.y : room.x, o.at) ? 1 : -1);
/** Each leaf of a door: its line when open and the arc it swings through, into the room it serves. */
export function doorLeaves(o: Opening, room: Room | undefined, t: number, f: PlanFrame) {
  const sign = sideOf(o, room); const mid = (o.from + o.to) / 2;
  return (o.passage === 'double' ? [[o.from, mid], [o.to, mid]] as const : [[o.from, o.to]] as const).map(([hinge, closed]) => {
    const l = Math.abs(closed - hinge); const across = o.at + (sign * t) / 2; const swing = across + sign * l;
    const [x1, y1, x2, y2, cx, cy] = o.dir === 'h' ? [f.X(hinge), f.Y(across), f.X(hinge), f.Y(swing), f.X(closed), f.Y(across)] : [f.X(across), f.Y(hinge), f.X(swing), f.Y(hinge), f.X(across), f.Y(closed)];
    const sweep = (o.dir === 'h' ? sign : -sign) * Math.sign(closed - hinge) > 0 ? 1 : 0;
    return { key: hinge, line: { x1, y1, x2, y2 }, arc: `M ${x2} ${y2} A ${l * f.k} ${l * f.k} 0 0 ${sweep} ${cx} ${cy}` };
  });
}
/** Doorways count as furniture: a name never sits in one. */
export const swingZones = (ops: Opening[]): Rect[] => ops.filter((o) => o.kind === 'door' && o.passage !== 'open')
  .map((o) => { const n = o.to - o.from; return o.dir === 'h' ? { x: o.from, y: o.at - n, w: n, d: 2 * n } : { x: o.at - n, y: o.from, w: 2 * n, d: n }; });
/** The arrow at the front door. */
export function entryArrow(o: Opening, room: Room, f: PlanFrame, tipM: number, backM: number, half: number): string {
  const sign = sideOf(o, room); const mid = (o.from + o.to) / 2; const tip = o.at - sign * tipM, back = o.at - sign * backM;
  return (o.dir === 'h' ? [[mid, tip], [mid - half, back], [mid + half, back]] : [[tip, mid], [back, mid - half], [back, mid + half]]).map(([x, y]) => `${f.X(x!)},${f.Y(y!)}`).join(' ');
}
/** Pergola slats or screen fins as lines. */
export function slatLines(e: ArchElement, a: ElSides, gap: number, f: PlanFrame) {
  const { alongY, at } = slatsOf(e, a, gap);
  return at.map((u) => lineOn(f, alongY ? { dir: 'v', at: u, from: e.y, to: e.y + e.d } : { dir: 'h', at: u, from: e.x, to: e.x + e.w }));
}
