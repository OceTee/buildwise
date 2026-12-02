/**
 * Furniture laid out the way an interior designer would, from the plan's own walls, doors and windows: not one item
 * pushed into a corner.
 *
 * Every item stands with its back to a wall side (`back`: n = the street side of the room, s, e, w), and the room's
 * doors keep a clear swing zone and a clear walk between them. Room by room:
 *  - living rooms and lounges: a focal wall (a TV or display unit on the longest solid wall, never the entrance wall,
 *    best without windows), the main sofa facing it 2.2–3.2 m away, a coffee table between, and armchairs or a second
 *    sofa closing the conversation group when the room is wide enough;
 *  - bedrooms: the bed's head on a solid wall (no door, ideally no window), not in line with the door, with clear space
 *    both sides and at the foot, bedside tables, and a wardrobe on another solid wall unless a walk-in wardrobe opens off
 *    the room;
 *  - dining rooms: a table sized to the room (four, six or eight seats) along its length, with room to pull chairs out;
 *  - kitchens: worktop runs on the door-free walls (an L or a galley with 1.1 m between), and a fridge at a run's end;
 *  - bathrooms, ensuites and WCs: the WC not facing the door, the shower in the far corner, a basin near the door;
 *  - studies, gyms and games rooms: a desk at the window, a bench in the middle.
 * Essential items give up clearance before they are left out; the rest are left out rather than squeezed in.
 */
import { DEFAULT_DESIGN_CONFIG, ENGINE, type Design, type Opening, type Rect, type Room, type RoomKind } from './design';
import { bends, stretchAt } from './shape';
import { inflate, r2 } from './num';
import { isHouse } from './building';
import { doorBetween } from './links';

export type FurnishingKind =
  | 'bed' | 'sofa' | 'armchair' | 'coffee-table' | 'tv-unit' | 'side-table' | 'wardrobe'
  | 'dining-table' | 'counter' | 'fridge' | 'toilet' | 'shower' | 'basin' | 'desk' | 'gaming-desk' | 'training-bench';
/** The side of the room an item has its back to: n (towards the street, low y), s, e (high x), w. */
export type Side = 'n' | 's' | 'e' | 'w';

export interface Furnishing extends Rect {
  id: string;
  roomId: string;
  kind: FurnishingKind;
  /** The wall the item's back is to (a sofa faces away from it, a bed's head is against it). */
  back: Side;
  /** True when the item's back is to an east or west wall (its width runs along y). */
  turn: boolean;
}

// ---------------------------------------------------------------- geometry

const EPS = 1e-6;
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w - EPS && a.x + a.w > b.x + EPS && a.y < b.y + b.d - EPS && a.y + a.d > b.y + EPS;
const inside = (a: Rect, r: Rect) => a.x >= r.x - EPS && a.y >= r.y - EPS && a.x + a.w <= r.x + r.w + EPS && a.y + a.d <= r.y + r.d + EPS;
const along = (s: Side) => (s === 'n' || s === 's' ? 'x' : 'y');
/** The length of a room side. */
const sideLength = (r: Rect, s: Side) => (along(s) === 'x' ? r.w : r.d);
/** The room's depth measured away from a side. */
const depthFrom = (r: Rect, s: Side) => (along(s) === 'x' ? r.d : r.w);
const opposite: Record<Side, Side> = { n: 's', s: 'n', e: 'w', w: 'e' };

/**
 * An item `w` wide and `d` deep with its back to side `s`, its centre `at` metres along that side and `off` metres out
 * from the wall: the plan rectangle it covers.
 */
function against(r: Rect, s: Side, at: number, w: number, d: number, off = 0.03): Rect {
  switch (s) {
    case 'n': return { x: r.x + at - w / 2, y: r.y + off, w, d };
    case 's': return { x: r.x + at - w / 2, y: r.y + r.d - off - d, w, d };
    case 'w': return { x: r.x + off, y: r.y + at - w / 2, w: d, d: w };
    default: return { x: r.x + r.w - off - d, y: r.y + at - w / 2, w: d, d: w };
  }
}

interface Wall { side: Side; doors: [number, number][]; windows: [number, number][]; /** Stretches with no wall at all (an open edge to the next room). */ open: [number, number][] }
/** Each side of a room with its doors and windows, as intervals measured along the side from its start. */
function wallsOf(room: Room, openings: Opening[], openTo: Room[] = []): Wall[] {
  return (['n', 's', 'e', 'w'] as Side[]).map((side) => {
    const horiz = along(side) === 'x';
    const line = side === 'n' ? room.y : side === 's' ? room.y + room.d : side === 'w' ? room.x : room.x + room.w;
    const start = horiz ? room.x : room.y; const len = horiz ? room.w : room.d;
    const on = openings.filter((o) => o.storey === room.storey && o.dir === (horiz ? 'h' : 'v') && Math.abs(o.at - line) < 0.02
      && o.to > start + EPS && o.from < start + len - EPS);
    const span = (o: Opening): [number, number] => [Math.max(0, o.from - start), Math.min(len, o.to - start)];
    return { side, doors: on.filter((o) => o.kind === 'door').map(span), windows: on.filter((o) => o.kind === 'window').map(span),
      open: openTo.flatMap((x): [number, number][] => {
        const edge = side === 'n' ? x.y + x.d : side === 's' ? x.y : side === 'w' ? x.x + x.w : x.x;
        if (Math.abs(edge - line) > 0.02) return [];
        const a = Math.max(0, (horiz ? x.x : x.y) - start); const b = Math.min(len, (horiz ? x.x + x.w : x.y + x.d) - start);
        return b - a > 0.1 ? [[a, b]] : [];
      }) };
  });
}
/** The free stretches of a wall (no door), longest first. */
function solidStretches(room: Room, wall: Wall, avoidWindows = false): [number, number][] {
  const len = sideLength(room, wall.side);
  const cuts = [...wall.doors.map(([a, b]): [number, number] => [a - 0.15, b + 0.15]), ...wall.open, ...(avoidWindows ? wall.windows : [])].sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  let at = 0;
  for (const [a, b] of cuts) { if (a > at + 0.3) out.push([at, a]); at = Math.max(at, b); }
  if (len > at + 0.3) out.push([at, len]);
  return out.sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
}

/**
 * The swing and step zone inside the room in front of each of its doors, and (with `walks`) the walk between its
 * doors. People walk round a dining table and along worktops, so those rooms keep only the doorways clear.
 */
function keepClear(room: Room, walls: Wall[], walks = true, swing = 1.0): Rect[] {
  const zones: Rect[] = [];
  const centres: { x: number; y: number }[] = [];
  for (const wall of walls) for (const [a, b] of wall.doors) {
    const w = b - a + 0.2; const mid = (a + b) / 2;
    // A leaf sweeps no further into the room than its own width.
    const z = against(room, wall.side, mid, w, Math.min(swing, b - a + 0.05, depthFrom(room, wall.side)), 0);
    zones.push(z);
    centres.push({ x: z.x + z.w / 2, y: z.y + z.d / 2 });
  }
  // The walk between each pair of doors: an L of 0.9 m wide strips through the room.
  if (walks) for (let i = 0; i < centres.length; i++) for (let j = i + 1; j < centres.length; j++) {
    const p = centres[i]!; const q = centres[j]!; const h = 0.45;
    zones.push({ x: Math.min(p.x, q.x) - h, y: p.y - h, w: Math.abs(p.x - q.x) + 2 * h, d: 2 * h });
    zones.push({ x: q.x - h, y: Math.min(p.y, q.y) - h, w: 2 * h, d: Math.abs(p.y - q.y) + 2 * h });
  }
  return zones;
}

// ---------------------------------------------------------------- the layouts, room by room

type Piece = { kind: FurnishingKind; rect: Rect; back: Side };
const piece = (kind: FurnishingKind, rect: Rect, back: Side): Piece => ({ kind, rect: { x: r2(rect.x), y: r2(rect.y), w: r2(rect.w), d: r2(rect.d) }, back });
/** Pieces fit when every one is inside the room, clear of the doors' zones and of each other. */
function fits(room: Room, clear: Rect[], ps: Piece[], soft: Rect[] = []): boolean {
  return ps.every((p, i) => inside(p.rect, room) && !clear.some((c) => overlaps(p.rect, c)) && !soft.some((c) => overlaps(p.rect, c))
    && ps.every((q, j) => j <= i || !overlaps(p.rect, q.rect)));
}
/** Positions along a stretch for an item `w` long: its centre first, then either way in 0.1 m steps. */
function positions([a, b]: [number, number], w: number): number[] {
  const mid = (a + b) / 2; const room = (b - a - w) / 2;
  if (room < -EPS) return [];
  const out = [mid];
  for (let k = 1; k * 0.1 <= room + EPS; k++) out.push(mid - k * 0.1, mid + k * 0.1);
  return out;
}

function livingOptions(room: Room, walls: Wall[], clear: Rect[], entrance: Side | null, tight = false): { ps: Piece[]; score: number }[] {
  const options: { ps: Piece[]; score: number }[] = [];
  for (const wall of walls) {
    const s = wall.side; const depth = depthFrom(room, s);
    if (depth < (tight ? 2.6 : 3.2)) continue;
    for (const stretch of solidStretches(room, wall).slice(0, 2)) {
      if (stretch[1] - stretch[0] < 1.6) continue;
      const tvW = Math.min(1.8, stretch[1] - stretch[0] - 0.1);
      for (const at of positions(stretch, tvW).slice(0, 7)) {
        // The sofa faces the focal wall from 2.2–3.2 m (to its front), its back free or against the far wall.
        const sofaW = !tight && sideLength(room, s) >= 3.4 ? 2.25 : 1.7; const sofaD = 0.9;
        const viewing = Math.min(3.2, Math.max(tight ? 1.7 : 2.2, depth - sofaD - 0.15));
        const tv = against(room, s, at, tvW, 0.45);
        const sofa = against(room, s, at, sofaW, sofaD, 0.45 + viewing - 0.45);
        const sofaBackOff = depth - (0.45 + viewing - 0.45) - sofaD;
        const sofaPiece = piece('sofa', sofa, opposite[s]);
        const table = against(room, s, at, Math.min(1.2, sofaW - 0.5), 0.6, 0.45 + viewing - 0.45 - 0.45 - 0.6);
        const ps = [piece('tv-unit', tv, s), sofaPiece, piece('coffee-table', table, s)];
        if (tight && !fits(room, clear, ps)) ps.pop(); // no coffee table rather than no sofa
        if (!fits(room, clear, ps)) continue;
        // Close the group with two armchairs (or a second sofa in a big room) either side of the coffee table.
        const sideD = 0.85; const gap = 0.35;
        const sideKind: FurnishingKind = depthFrom(room, s) >= 4.6 && sideLength(room, s) >= 5 ? 'sofa' : 'armchair';
        const sideLen = sideKind === 'sofa' ? 1.7 : 0.85;
        const tableMid = { x: table.x + table.w / 2, y: table.y + table.d / 2 };
        const flank = (dir: -1 | 1): Piece => {
          const horiz = along(s) === 'x';
          const halfSpan = (horiz ? table.w : table.d) / 2 + gap + sideD / 2;
          const cx = horiz ? tableMid.x + dir * halfSpan : tableMid.x;
          const cy = horiz ? tableMid.y : tableMid.y + dir * halfSpan;
          const backSide: Side = horiz ? (dir < 0 ? 'w' : 'e') : (dir < 0 ? 'n' : 's');
          const w = horiz ? sideD : sideLen; const d = horiz ? sideLen : sideD;
          return piece(sideKind, { x: cx - w / 2, y: cy - d / 2, w, d }, backSide);
        };
        const flanks = [flank(-1), flank(1)].filter((f) => fits(room, clear, [...ps, f]));
        const all = [...ps, ...flanks];
        const glare = wall.windows.length ? 3 : 0;
        const score = 10 - glare - (entrance === s ? 6 : 0) + flanks.length * 2 - Math.abs(at - sideLength(room, s) / 2) * 0.4 + (sofaBackOff < 0.4 ? 1 : 0);
        options.push({ ps: all, score });
      }
    }
  }
  return options.sort((p, q) => q.score - p.score);
}

function living(room: Room, walls: Wall[], clear: Rect[], entrance: Side | null): Piece[] {
  return (livingOptions(room, walls, clear, entrance)[0] ?? livingOptions(room, walls, clear, entrance, true)[0]
    ?? livingOptions(room, walls, keepClear(room, walls, false), entrance, true)[0])?.ps ?? [];
}

/** Open plan: a seating group, a worktop with its fridge and a table, taking the seating that leaves room for the rest. */
function openPlan(room: Room, walls: Wall[], clear: Rect[], entrance: Side | null): Piece[] {
  let chosen: Piece[] = []; let most = -1;
  const doorways = keepClear(room, walls, false);
  const groups = [...livingOptions(room, walls, clear, entrance).slice(0, 24), ...livingOptions(room, walls, clear, entrance, true).slice(0, 24), ...livingOptions(room, walls, doorways, entrance, true).slice(0, 24)];
  for (const [k, g] of [...groups, { ps: [] as Piece[], score: 0 }].entries()) {
    const taken = g.ps.map((p) => inflate(p.rect, 0.35));
    const kit = kitchen(room, walls, [...doorways, ...taken]);
    let table = dining(room, [...doorways, ...taken, ...kit.map((p) => inflate(p.rect, 0.75))], true);
    if (!table.length) table = dining(room, [...keepClear(room, walls, false, 0.7), ...g.ps.map((p) => inflate(p.rect, 0.1)), ...kit.map((p) => inflate(p.rect, 0.6))], true);
    const has = (x: FurnishingKind) => kit.some((p) => p.kind === x);
    const score = (g.ps.length ? 10 : 0) + (has('counter') ? 8 : 0) + (has('fridge') ? 4 : 0) + (table.length ? 7 : 0) + g.ps.length * 0.3 - k * 0.02;
    if (score > most) { most = score; chosen = [...g.ps, ...kit, ...table]; }
    if (score > 29 && k < 24) break;
  }
  return chosen;
}


function bedroom(room: Room, walls: Wall[], clear: Rect[], hasWalkIn: boolean): Piece[] {
  const minDim = Math.min(room.w, room.d); const area = room.w * room.d;
  // The bed the room deserves first, then smaller ones: a smaller bed beats no bed. A master never drops to a single.
  const sizes: [number, number][] = room.kind === 'master' && minDim >= 3.5 && area >= 13 ? [[1.8, 2.0], [1.5, 2.0], [1.35, 1.9]]
    : minDim >= 3.0 ? [[1.5, 2.0], [1.35, 1.9]] : minDim >= 2.7 ? [[1.35, 1.9], [0.9, 1.9]] : [[0.9, 1.9]];
  if (room.kind !== 'master' && !sizes.some(([w]) => w < 1)) sizes.push([0.9, 1.9]);
  let options: { ps: Piece[]; score: number }[] = [];
  for (const [bedW, bedD] of sizes) {
    for (const wall of walls) {
      const s = wall.side;
      if (depthFrom(room, s) < bedD + 0.7) continue; // room at the foot of the bed
      const len = sideLength(room, s);
      for (const stretch of [...solidStretches(room, wall, true), ...solidStretches(room, wall)].slice(0, 4)) {
        // Every place the bed itself fits; the bedside space either side is scored, not demanded.
        for (const at of positions(stretch, bedW + 0.1)) {
          const bed = piece('bed', against(room, s, at, bedW, bedD), s);
          if (!fits(room, clear, [bed])) continue;
          const tables = [-1, 1].map((k) => piece('side-table', against(room, s, at + k * (bedW / 2 + 0.25), 0.42, 0.4), s)).filter((t) => fits(room, clear, [bed, t]));
          // Getting into bed: a double wants 0.45 m clear beside it on both sides, a single on one.
          const sides = [at - bedW / 2, len - at - bedW / 2].filter((g) => g >= 0.45).length;
          // In line with a door: you would look straight at the bed from the landing.
          const facing = walls.find((x) => x.side === opposite[s])!.doors.some(([a, b]) => a < at + bedW / 2 && b > at - bedW / 2);
          const underWindow = wall.windows.some(([a, b]) => a < at + bedW / 2 && b > at - bedW / 2);
          const access = bedW >= 1.35 ? (sides === 2 ? 3 : sides === 1 ? 0 : -6) : (sides ? 2 : -4);
          const score = 10 + tables.length + access - (underWindow ? 3 : 0) - (facing ? 2 : 0) - Math.abs(at - len / 2) * 0.3;
          options.push({ ps: [bed, ...tables], score });
        }
      }
    }
    if (options.length) break;
  }
  options.sort((p, q) => q.score - p.score);
  if (!options.length || hasWalkIn) return options[0]?.ps ?? [];
  // Every bedroom needs somewhere for clothes: of the best places for the bed, the one that leaves the best wardrobe.
  const seen = new Set<string>(); let pick: { ps: Piece[]; score: number } = options[0]!;
  let tried = 0; let found = -Infinity;
  for (const o of options) {
    const bed = o.ps[0]!; const key = `${bed.back}:${Math.round(bed.rect.x * 4)}:${Math.round(bed.rect.y * 4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (tried++ > 24) break;
    const w = wardrobe(room, walls, clear, o.ps);
    const total = o.score + (w ? 6 + w.score : 0);
    if (total > found) { found = total; pick = w ? { ps: w.ps, score: total } : o; }
  }
  return pick.ps;
}

/** A wardrobe 0.6 m deep on a solid wall: long and easy to stand at first, then shorter and tighter, then in place of a bedside table. */
function wardrobe(room: Room, walls: Wall[], clear: Rect[], bedGroup: Piece[]): { ps: Piece[]; score: number } | null {
  const bedOnly = bedGroup.slice(0, 1); const oneTable = bedGroup.slice(0, 2);
  for (const [stand, base] of [[0.9, 3], [0.7, 2], [0.55, 1]] as const) for (const [set, keep] of [[bedGroup, 0], [oneTable, -0.6], [bedOnly, -1.2]] as const) {
    let top: { ps: Piece[]; score: number } | null = null;
    for (const wall of walls) for (const stretch of solidStretches(room, wall, true).slice(0, 3)) {
      for (let len = Math.min(2.4, stretch[1] - stretch[0] - 0.02); len >= 0.9 - EPS; len -= 0.3) {
        let hit = false;
        for (const at of [stretch[0] + len / 2 + 0.01, stretch[1] - len / 2 - 0.01, ...positions(stretch, len).slice(0, 15)]) {
          const p = piece('wardrobe', against(room, wall.side, at, len, 0.58, 0.02), wall.side);
          const front = against(room, wall.side, at, len, stand, 0.62);
          if (!fits(room, clear, [...set, p]) || set.some((c) => overlaps(c.rect, front)) || !inside(front, room)) continue;
          const score = base + keep + Math.min(len, 2.1);
          if (!top || score > top.score) top = { ps: [...set, p], score };
          hit = true;
          break;
        }
        if (hit) break;
      }
    }
    if (top) return top;
  }
  return null;
}

function dining(room: Room, clear: Rect[], anywhere = false): Piece[] {
  const long = Math.max(room.w, room.d);
  // The footprint includes the chairs: the table plus 0.45 m each side, and space round it to pull them out.
  // The last is a round table for four, chairs at its ends too, for a dining room an open side has narrowed.
  const sizes: [number, number][] = [[2.2, 1.0], [1.8, 1.0], [1.4, 0.9], [1.0, 0.9], [0.9, 0.8], [0.8, 0.7]];
  for (const [tl, td] of sizes) for (const horiz of room.w >= room.d ? [true, false] : [false, true]) {
    const L = tl + 0.2; const D = td + 0.9;
    // The footprint already holds the chairs; a little more each side lets people pass behind them.
    const w = horiz ? L : D; const d = horiz ? D : L;
    const spare = td < 0.8 ? 0.1 : 0.4;
    if (w + (horiz ? spare * 2 : spare) > room.w + EPS || d + (horiz ? spare : spare * 2) > room.d + EPS) continue;
    const cx = room.x + room.w / 2; const cy = room.y + room.d / 2;
    // Centred first, then slid along the room, then across it (away from a doorway on one side).
    const shifts: [number, number][] = [];
    const step = anywhere ? 0.2 : 0.1; const far = anywhere ? Math.ceil(long / 2 / step) : 20;
    for (let j = 0; j <= (anywhere ? far : 10); j++) for (const dj of j ? [1, -1] : [1]) for (let k = 0; k <= far; k++) for (const dir of k ? [1, -1] : [1]) shifts.push([k * step * dir, j * step * dj]);
    for (const [along, across] of shifts) {
      const rect = { x: cx - w / 2 + (horiz ? along : across), y: cy - d / 2 + (horiz ? across : along), w, d };
      const p = piece('dining-table', rect, horiz ? 'n' : 'w');
      if (fits(room, clear, [p])) return [p];
    }
  }
  return [];
}

function kitchen(room: Room, walls: Wall[], clear: Rect[]): Piece[] {
  const runs = walls.flatMap((wall) => solidStretches(room, wall).map((st) => ({ wall, st, len: st[1] - st[0] }))).filter((x) => x.len >= 1.2).sort((a, b) => b.len - a.len);
  const run = (x: (typeof runs)[number], at: number, len: number) => piece('counter', against(room, x.wall.side, at, len, 0.62, 0.02), x.wall.side);
  const spots = (x: (typeof runs)[number], len: number) => [x.st[0] + len / 2 + 0.01, x.st[1] - len / 2 - 0.01, ...positions(x.st, len).slice(0, 21)];
  let top: { ps: Piece[]; score: number } | null = null;
  for (const first of runs) {
    for (let len = Math.min(4.2, first.len - 0.02); len >= 1.2 - EPS; len -= 0.3) {
      for (const at of spots(first, len)) {
        const one = run(first, at, len);
        if (!fits(room, clear, [one])) continue;
        const ps = [one];
        // The fridge: at an end of the run, else anywhere on another wall.
        const ends = [-1, 1].map((e) => ({ side: first.wall.side, at: at + e * (len / 2 + 0.37) }));
        const others = runs.filter((x) => x.wall.side !== first.wall.side).flatMap((x) => [x.st[0] + 0.37, x.st[1] - 0.37, (x.st[0] + x.st[1]) / 2].map((p) => ({ side: x.wall.side, at: p })));
        for (const e of [...ends, ...others]) {
          const fridge = piece('fridge', against(room, e.side, e.at, 0.7, 0.7, 0.02), e.side);
          const open = against(room, e.side, e.at, 0.7, 0.7, 0.72);
          if (fits(room, clear, [...ps, fridge]) && !ps.some((p) => overlaps(p.rect, open))) { ps.push(fridge); break; }
        }
        // A second run: facing with 1.05 m between (a galley), else a return (an L).
        const facing = runs.find((x) => x.wall.side === opposite[first.wall.side] && depthFrom(room, first.wall.side) >= 0.64 * 2 + 1.05);
        for (const second of [facing, ...runs.filter((x) => x.wall.side !== first.wall.side && x.wall.side !== opposite[first.wall.side])].filter((x) => !!x)) {
          const grown = ps.length;
          for (let l2 = Math.min(3.0, second.len - 0.02); l2 >= 0.9 - EPS && ps.length === grown; l2 -= 0.3) for (const a2 of spots(second, l2)) {
            const two = run(second, a2, l2);
            if (fits(room, clear, [...ps, two])) { ps.push(two); break; }
          }
          if (ps.length > grown) break;
        }
        const worktop = ps.filter((p) => p.kind === 'counter').reduce((t, p) => t + Math.max(p.rect.w, p.rect.d), 0);
        const score = Math.min(worktop, 6) + (ps.some((p) => p.kind === 'fridge') ? 3 : 0);
        if (!top || score > top.score + EPS) top = { ps, score };
        break; // the first place this length fits is as good as the next
      }
      if (top && top.score >= 8.5) return top.ps;
    }
  }
  return top?.ps ?? [];
}

/** Fittings a wet room must have, from generous to the smallest usable sizes and clear space in front: [w, d, front]. */
const FITTINGS: Record<'toilet' | 'basin' | 'shower', [number, number, number][]> = {
  toilet: [[0.4, 0.7, 0.6], [0.4, 0.68, 0.5], [0.38, 0.62, 0.42]],
  basin: [[0.55, 0.45, 0.6], [0.5, 0.4, 0.5], [0.4, 0.3, 0.4]],
  shower: [[0.9, 0.9, 0.5], [0.8, 0.9, 0.4], [0.8, 0.8, 0.3]],
};

/**
 * A wet room always gets its toilet and basin, and a bathroom its shower: every arrangement along the walls is tried at
 * each level of clearance until one holds, and the best is the one with the WC out of the door's view, the shower far
 * from the door, the basin near it and the fittings on as few walls as possible (one pipe wall).
 */
function bathroom(room: Room, walls: Wall[], clear: Rect[]): Piece[] {
  const door = walls.find((w) => w.doors.length); const doorSide = door?.side ?? 'n';
  const doorAt = door ? against(room, doorSide, (door.doors[0]![0] + door.doors[0]![1]) / 2, 0.1, 0.1, 0) : null;
  const kinds: ('toilet' | 'shower' | 'basin')[] = room.kind === 'wc' ? ['toilet', 'basin'] : ['shower', 'toilet', 'basin'];
  const leaf = walls.flatMap((w) => w.doors.map(([a, b]) => against(room, w.side, (a + b) / 2, b - a, 0.45, 0)));
  const far = (r: Rect) => (doorAt ? Math.hypot(r.x + r.w / 2 - doorAt.x, r.y + r.d / 2 - doorAt.y) : 0);
  // The door opens in, then outwards (only its doorway stays clear), as fittings get smaller.
  for (const [zone, level] of [[clear, 0], [clear, 1], [leaf, 1], [leaf, 2]] as const) {
    const places = (kind: (typeof kinds)[number]) => {
      const [w, d, front] = FITTINGS[kind][level]!; const out: { p: Piece; front: Rect; score: number }[] = [];
      const margin = kind === 'toilet' ? 0.16 : 0.02;
      for (const wall of walls) for (const st of solidStretches(room, wall)) {
        const lo = st[0] + w / 2 + margin; const hi = st[1] - w / 2 - margin;
        if (hi < lo - EPS) continue;
        const n = Math.max(1, Math.ceil((hi - lo) / 0.15));
        for (let k = 0; k <= n; k++) {
          const at = lo + ((hi - lo) * k) / n; const p = piece(kind, against(room, wall.side, at, w, d, 0.02), wall.side);
          const fr = against(room, wall.side, at, w, front, d + 0.02);
          if (!fits(room, zone, [p]) || !inside(fr, room)) continue;
          const seen = wall.side === opposite[doorSide] && !!door && door.doors.some(([a, b]) => a < at + w / 2 && b > at - w / 2);
          const win = wall.windows.some(([a, b]) => a < at + w / 2 && b > at - w / 2);
          out.push({ p, front: fr, score: kind === 'toilet' ? (seen ? -4 : 0) : kind === 'shower' ? far(p.rect) * 1.2 - (win ? 1 : 0) : -far(p.rect) * 0.6 });
        }
      }
      return out.sort((a, b) => b.score - a.score);
    };
    const options = kinds.map(places);
    let top: { ps: Piece[]; score: number } | null = null;
    const ok = (a: (typeof options)[0][0], b: (typeof options)[0][0]) => !overlaps(a.p.rect, b.p.rect) && !overlaps(a.p.rect, b.front) && !overlaps(b.p.rect, a.front);
    // The best still to come at each step: an arrangement that cannot beat the best so far is dropped early.
    const bestLeft = options.map((_, i) => options.slice(i).reduce((t, o) => t + (o[0]?.score ?? -Infinity), 0));
    const go = (i: number, got: (typeof options)[0], sum = 0) => {
      if (i === kinds.length) {
        const score = sum - new Set(got.map((x) => x.p.back)).size * 1.5;
        if (!top || score > top.score) top = { ps: got.map((x) => x.p), score };
        return;
      }
      for (const x of options[i]!) {
        const walls = Math.max(1, new Set(got.map((y) => y.p.back)).size);
        if (top && sum + x.score + (bestLeft[i + 1] ?? 0) - walls * 1.5 <= (top as { score: number }).score) break;
        if (got.every((y) => ok(x, y))) go(i + 1, [...got, x], sum + x.score);
      }
    };
    go(0, []);
    if (top) return (top as { ps: Piece[] }).ps;
  }
  return [];
}

function study(room: Room, walls: Wall[], clear: Rect[], kind: FurnishingKind): Piece[] {
  // At the window for daylight across the desk, else on the longest solid wall.
  const ordered = [...walls].sort((a, b) => b.windows.length - a.windows.length);
  for (const wall of ordered) {
    for (const stretch of solidStretches(room, wall)) {
      for (const at of positions(stretch, 1.4).slice(0, 7)) {
        const p = piece(kind, against(room, wall.side, at, 1.4, 1.2), wall.side);
        if (fits(room, clear, [p])) return [p];
      }
    }
  }
  return [];
}

function gym(room: Room, clear: Rect[]): Piece[] {
  const horiz = room.w >= room.d;
  const w = horiz ? 1.55 : 0.7; const d = horiz ? 0.7 : 1.55;
  const p = piece('training-bench', { x: room.x + room.w / 2 - w / 2, y: room.y + room.d / 2 - d / 2, w, d }, horiz ? 'n' : 'w');
  return fits(room, clear, [p]) ? [p] : [];
}

// ---------------------------------------------------------------- can a person get about in it?

const BODY = 0.21; // half a person's width, with a little to spare
/** Share of the room's bare floor a person can stand on and reach from every door (0 when a door is cut off). */
function reachable(room: Room, walls: Wall[], ps: Piece[]): number {
  const step = 0.1; const nx = Math.floor(room.w / step), ny = Math.floor(room.d / step);
  const ways: { x: number; y: number }[] = walls.flatMap((w) => [...w.doors, ...w.open].map(([a, b]) => { const z = against(room, w.side, (a + b) / 2, 0.2, 0.2, BODY + 0.1); return { x: z.x + z.w / 2, y: z.y + z.d / 2 }; }));
  if (!ways.length || nx < 3 || ny < 3) return 1;
  // Furniture is taken a little smaller than it is drawn, as the walk takes it.
  const solid = ps.filter((p) => p.kind !== 'shower').map((p) => { const m = Math.min(0.06, p.rect.w / 6, p.rect.d / 6); return inflate(p.rect, BODY - m); });
  const g = new Uint8Array(nx * ny); let all = 0;
  const X = (i: number) => room.x + (i + 0.5) * step, Y = (j: number) => room.y + (j + 0.5) * step;
  /** The cells whose middles may lie in a rectangle. */
  const each = (x0: number, y0: number, x1: number, y1: number, f: (k: number, x: number, y: number) => void) => {
    const i1 = Math.min(nx - 1, Math.ceil((x1 - room.x) / step)), j1 = Math.min(ny - 1, Math.ceil((y1 - room.y) / step)), i0 = Math.max(0, Math.floor((x0 - room.x) / step) - 1);
    for (let j = Math.max(0, Math.floor((y0 - room.y) / step) - 1); j <= j1; j++) for (let i = i0; i <= i1; i++) f(j * nx + i, X(i), Y(j));
  };
  each(room.x, room.y, room.x + room.w, room.y + room.d, (k, x, y) => { if (x - room.x >= BODY && room.x + room.w - x >= BODY && y - room.y >= BODY && room.y + room.d - y >= BODY) { g[k] = 1; all++; } });
  if (!all) return 1;
  for (const r of solid) each(r.x, r.y, r.x + r.w, r.y + r.d, (k, x, y) => { if (x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.d) g[k] = 0; });
  const cells = ways.map((w) => { let at = -1, bd = 0.45 ** 2; each(w.x - 0.45, w.y - 0.45, w.x + 0.45, w.y + 0.45, (k, x, y) => { const d = (x - w.x) ** 2 + (y - w.y) ** 2; if (g[k] && d < bd) { bd = d; at = k; } }); return at; });
  if (cells.some((c) => c < 0)) return 0;
  // Reached cells are marked 2.
  const q: number[] = []; const go = (k: number) => { if (g[k] === 1) { g[k] = 2; q.push(k); } };
  go(cells[0]!);
  for (let h = 0; h < q.length; h++) { const c = q[h]!, x = c % nx; if (x > 0) go(c - 1); if (x < nx - 1) go(c + 1); go(c - nx); go(c + nx); }
  return cells.every((c) => g[c] === 2) ? q.length / all : 0;
}
/** What goes first when a room is too full to walk about in, and what is only ever moved. */
const SPARE: FurnishingKind[] = ['armchair', 'side-table', 'coffee-table', 'training-bench', 'desk', 'gaming-desk', 'tv-unit', 'sofa'];
const ENOUGH = 0.16;
/** Moves things along their walls, then leaves the least needed out, until every door is joined up by clear floor. */
function keepWalkable(room: Room, walls: Wall[], psIn: Piece[]): Piece[] {
  if (!psIn.length || WETS.has(room.kind) && room.kind === 'wc' || reachable(room, walls, psIn) >= ENOUGH) return psIn;
  const doors = keepClear(room, walls, false, 0.55);
  let ps = psIn;
  for (;;) {
    let bestPs: Piece[] | null = null, bestN = 0;
    for (let i = 0; i < ps.length; i++) for (const d of [0.15, 0.3, 0.45, 0.6, 0.8, 1.0]) for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]] as const) {
      const p = ps[i]!; const moved = { ...p, rect: { ...p.rect, x: r2(p.rect.x + dx), y: r2(p.rect.y + dy) } };
      // Things that stand against a wall only slide along it.
      if (!['coffee-table', 'armchair', 'dining-table', 'sofa', 'side-table'].includes(p.kind) && (along(p.back) === 'x' ? dy !== 0 : dx !== 0)) continue;
      const next = ps.map((q, k) => (k === i ? moved : q));
      if (!inside(moved.rect, room) || next.some((q, k) => k !== i && overlaps(q.rect, moved.rect)) || doors.some((c) => overlaps(c, moved.rect) && !overlaps(c, p.rect))) continue;
      const n = reachable(room, walls, next); if (n >= ENOUGH && n > bestN) { bestN = n; bestPs = next; }
    }
    if (bestPs) return bestPs;
    const k = SPARE.find((x) => ps.some((p) => p.kind === x));
    // A living room keeps one sofa, a study its desk: past that it stays as it is.
    if (!k || (k === 'sofa' && ps.filter((p) => p.kind === 'sofa').length < 2) || ((k === 'desk' || k === 'gaming-desk') && ps.length === 1)) return ps;
    ps = ps.filter((p) => p !== [...ps].reverse().find((x) => x.kind === k));
    if (reachable(room, walls, ps) >= ENOUGH) return ps;
  }
}

const LIVING: ReadonlySet<RoomKind> = new Set(['living', 'lounge', 'living-kitchen']);
const BEDS: ReadonlySet<RoomKind> = new Set(['bedroom', 'master', 'guest-room']);
const WETS: ReadonlySet<RoomKind> = new Set(['bathroom', 'ensuite', 'wc']);

/** In a bent house each room is furnished at its true width, then its things are put back where they stand in the plan (at their own size). */
function fitOutBent(d: Design, storey: number): Furnishing[] {
  return d.rooms.filter((r) => r.storey === storey).flatMap((r) => {
    const k = stretchAt(d.shape, r.y + r.d / 2), c = r.x + r.w / 2; const X = (x: number) => c + (x - c) * k; const sc = <T extends { x: number; w: number }>(q: T): T => ({ ...q, x: X(q.x), w: q.w * k });
    // Only this room and those it touches: its own walls, doors and windows are all that matter.
    const near = d.rooms.filter((o) => o.storey === storey && o.x < r.x + r.w + 0.05 && o.x + o.w > r.x - 0.05 && o.y < r.y + r.d + 0.05 && o.y + o.d > r.y - 0.05);
    const virtual = { ...d, shape: undefined, rooms: near.map(sc), walls: d.walls.filter((w) => w.storey === storey).map((w) => (w.dir === 'h' ? { ...w, from: X(w.from), to: X(w.to) } : { ...w, at: X(w.at) })), openings: d.openings.filter((o) => o.storey === storey).map((o) => (o.dir === 'h' ? { ...o, from: X(o.from), to: X(o.to) } : { ...o, at: X(o.at) })) };
    return fitOut(virtual, storey).filter((i) => i.roomId === r.id).map((i) => { const m = c + (i.x + i.w / 2 - c) / k; return { ...i, x: m - i.w / 2 }; });
  });
}


/** Suggests the fit-out for one floor of a concept. Essentials (bed, wardrobe, worktop, fridge, toilet, basin, shower, table) give up clearance before they are left out. */
export function furnishFloor(design: Pick<Design, 'rooms' | 'openings'>, storey: number): Furnishing[] {
  // Worked out once per plan: the walk-through, the plan cards, the drawings and the 3D view all ask for it.
  let floors = memo.get(design.rooms);
  if (!floors || floors.openings !== design.openings) { floors = { openings: design.openings, items: new Map() }; memo.set(design.rooms, floors); }
  let items = floors.items.get(storey);
  if (!items) { items = bends((design as Partial<Design>).shape) ? fitOutBent(design as Design, storey) : fitOut(design, storey); floors.items.set(storey, items); }
  return items;
}
const memo = new WeakMap<Room[], { openings: Opening[]; items: Map<number, Furnishing[]> }>();

/** The room inside its walls' faces, and its walls' doors and windows measured along those faces. */
function clearRoom(full: Room, walls: Design['walls'] | undefined): { room: Room; shift: (ws: Wall[]) => Wall[] } {
  const half = (side: Side) => {
    const horiz = along(side) === 'x'; const line = side === 'n' ? full.y : side === 's' ? full.y + full.d : side === 'w' ? full.x : full.x + full.w; const a = horiz ? full.x : full.y, b = a + (horiz ? full.w : full.d);
    return (walls ?? []).reduce((m, w) => (w.storey === full.storey && w.dir === (horiz ? 'h' : 'v') && Math.abs(w.at - line) < 0.02 && w.from < b - 0.05 && w.to > a + 0.05 ? Math.max(m, w.thickness / 2) : m), 0);
  };
  const n = half('n'), s = half('s'), e = half('e'), w = half('w'); const room = { ...full, x: full.x + w, y: full.y + n, w: full.w - w - e, d: full.d - n - s };
  return { room, shift: (ws) => ws.map((k) => { const horiz = along(k.side) === 'x'; const off = horiz ? w : n; const len = horiz ? room.w : room.d; const f = (xs: [number, number][]) => xs.map(([a, b]): [number, number] => [Math.max(0, a - off), Math.min(len, b - off)]).filter(([a, b]) => b - a > 0.02); return { ...k, doors: f(k.doors), windows: f(k.windows), open: f(k.open) }; }) };
}

function fitOut(design: Pick<Design, 'rooms' | 'openings'>, storey: number): Furnishing[] {
  const items: Furnishing[] = [];
  const rooms = design.rooms.filter((r) => r.storey === storey);
  // Stores last: what their kitchen has no room for may stand in them.
  for (const full of [...rooms].sort((a, b) => Number(a.kind === 'store') - Number(b.kind === 'store'))) {
    // Rooms meet on the middle of their walls; things stand inside the plaster, so half of each wall comes off.
    const { room, shift } = clearRoom(full, (design as Partial<Design>).walls);
    const brief = (design as Partial<Design>).brief;
    // Where a room is open to the next there is no wall to stand things against.
    const openTo = brief ? rooms.filter((o) => o.id !== full.id && ENGINE.openLivingBoundary(full, o, brief, DEFAULT_DESIGN_CONFIG)) : [];
    const walls = shift(wallsOf(full, design.openings, openTo));
    // A guest WC is too small for an inward swing: its door opens out, so only the doorway itself stays clear.
    const clear = keepClear(room, walls, !(room.kind === 'dining' || room.kind === 'kitchen' || WETS.has(room.kind)), room.kind === 'wc' ? 0.6 : 1.0);
    // The side the room is entered from: the focal wall is never there.
    const entrance = walls.find((w) => w.doors.length)?.side ?? null;
    // A walk-in wardrobe counts for the bedroom that opens into it, not for a neighbour behind its wall.
    const hasWalkIn = rooms.some((o) => o.kind === 'store' && /wardrobe/i.test(o.name) && doorBetween(design.openings, full, o));
    let ps: Piece[] = [];
    if (LIVING.has(room.kind)) {
      ps = room.kind === 'living-kitchen' ? openPlan(room, walls, clear, entrance) : living(room, walls, clear, entrance);
    } else if (BEDS.has(room.kind)) {
      ps = bedroom(room, walls, clear, hasWalkIn);
      // A room crossed by doors on three sides may have no spot clear of every straight walk between them; people
      // step round a bed's foot, so keep only the doorways clear rather than leave the room without a bed.
      const full = (xs: Piece[]) => xs.some((p) => p.kind === 'bed') && (hasWalkIn || xs.some((p) => p.kind === 'wardrobe'));
      if (!full(ps)) { const t = bedroom(room, walls, keepClear(room, walls, false, 0.9), hasWalkIn); if (full(t) || !ps.length) ps = t; }
    }
    else if (room.kind === 'dining') { ps = dining(room, clear); if (!ps.length) ps = dining(room, keepClear(room, walls, false, 0.6), true); }
    else if (room.kind === 'kitchen') { ps = kitchen(room, walls, clear); if (!ps.some((p) => p.kind === 'fridge')) { const t = kitchen(room, walls, keepClear(room, walls, false, 0.7)); if (t.length >= ps.length) ps = t; } }
    else if (WETS.has(room.kind)) ps = bathroom(room, walls, clear);
    // The kitchen's store is one space with it: where the kitchen has no free wall left for the fridge, it stands there.
    else if (room.kind === 'store' && openTo.some((o) => o.kind === 'kitchen' && !items.some((i) => i.roomId === o.id && i.kind === 'fridge'))) {
      const runs = walls.flatMap((wall) => solidStretches(room, wall).map((st) => ({ wall, st }))).filter((x) => x.st[1] - x.st[0] >= 0.74).sort((a, b) => b.st[1] - b.st[0] - (a.st[1] - a.st[0]));
      const spot = runs.flatMap((x) => [x.st[0] + 0.37, x.st[1] - 0.37].map((at) => piece('fridge', against(room, x.wall.side, at, 0.7, 0.7, 0.02), x.wall.side))).find((f) => fits(room, clear, [f]));
      if (spot) ps = [spot];
    }
    else if (room.kind === 'study' || room.kind === 'office') ps = study(room, walls, clear, 'desk');
    else if (room.kind === 'gaming') ps = study(room, walls, clear, 'gaming-desk');
    else if (room.kind === 'meeting' && brief && isHouse(brief.type)) ps = dining(room, keepClear(room, walls, false, 0.6), true);
    else if (room.kind === 'gym') ps = gym(room, clear);
    ps = keepWalkable(room, walls, ps);
    ps.forEach((p, i) => items.push({ id: `${full.id}:${p.kind}:${i}`, roomId: full.id, kind: p.kind, ...p.rect, back: p.back, turn: p.back === 'e' || p.back === 'w' }));
  }
  return items;
}
