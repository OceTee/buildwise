/**
 * The design editor: a person's changes kept as small operations replayed on the generated design (so they survive
 * reloads and undo), then the whole design rebuilt. Rooms keep tiling their blocks; a broken rule is refused with a reason.
 */
import {
  DEFAULT_DESIGN_CONFIG, rebuildDesign, sizedConfig, siteFrame,
  type Block, type Design, type DesignBrief, type DesignConfig, type Plot, type Room, type RoomKind,
} from './design';
import { bends, groundBox } from './shape';
import { r2, r3, sumOf } from './num';

export type EditSide = 'front' | 'rear' | 'left' | 'right';
export type EditableKind = Exclude<RoomKind, 'corridor' | 'stair' | 'lift'>;

export type DesignEdit =
  /** Positive `by` makes the room bigger; an outside wall moves the whole wing. */
  | { op: 'move'; room: string; side: EditSide; by: number }
  /** 'v' splits the width, 'h' the depth. */
  | { op: 'split'; room: string; dir: 'v' | 'h'; at?: number }
  /** The first room keeps its use. */
  | { op: 'merge'; room: string; with: string }
  | { op: 'rename'; room: string; name: string }
  | { op: 'use'; room: string; kind: EditableKind }
  /** Every room together, keeping the plan: `by` is the share of floor area. */
  | { op: 'grow'; by: number }
  /** The whole building on the land (brief 4.5), metres. */
  | { op: 'shift'; dx: number; dy: number }
  /** Mirrored left to right. */
  | { op: 'flip' };

export const ROOM_KIND_LABELS: Record<EditableKind, string> = {
  living: 'Living room', dining: 'Dining', kitchen: 'Kitchen', 'living-kitchen': 'Living, dining and kitchen', lounge: 'Family lounge',
  master: 'Master bedroom', bedroom: 'Bedroom', study: 'Study', bathroom: 'Bathroom', ensuite: 'Ensuite', wc: 'Toilet (WC)', store: 'Store',
  gym: 'Gym', gaming: 'Gaming room', cinema: 'Home cinema', laundry: 'Laundry', prayer: 'Prayer room',
  lobby: 'Lobby', toilets: 'Toilets', plant: 'Plant room', office: 'Office', 'open-office': 'Open-plan office', meeting: 'Meeting room',
  shop: 'Shop', flat: 'Flat', 'guest-room': 'Guest room', restaurant: 'Restaurant', hall: 'Hall', stage: 'Stage', classroom: 'Classroom',
  library: 'Library', lab: 'Laboratory', consult: 'Consulting room', ward: 'Ward', warehouse: 'Warehouse floor', loading: 'Loading bay',
};
/** Uses offered for a house. */
export const HOUSE_KINDS: EditableKind[] = [
  'living', 'dining', 'kitchen', 'living-kitchen', 'lounge', 'master', 'bedroom', 'study', 'bathroom', 'ensuite', 'wc', 'store',
  'gym', 'gaming', 'cinema', 'laundry', 'prayer',
];
export const EDITABLE_KINDS = Object.keys(ROOM_KIND_LABELS) as EditableKind[];

/** Which saved edits belong to which design (not the roof or style). */
export function designKey(plot: Plot, brief: DesignBrief, designId: string): string {
  const { roof: _r, roofFinish: _f, roofColour: _c, roofPitch: _p, style: _s, ...rooms } = brief;
  return JSON.stringify({ w: plot.widthM, d: plot.depthM, b: rooms, id: designId });
}

/** Applies the edits in order. `results[i]` is null when edit i applied, or the reason it was refused. */
export function applyEdits(base: Design, edits: DesignEdit[], cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): { design: Design; results: (string | null)[] } {
  let state: State = { blocks: base.blocks.map((b) => ({ ...b })), rooms: base.rooms.map((r) => ({ ...r })) };
  const results = edits.map((e) => {
    const out = applyOne(base, state, e, cfg);
    return typeof out === 'string' ? out : (state = out, null);
  });
  const applied = results.filter((r) => r === null).length;
  return { design: applied ? rebuildDesign(base, state.blocks, state.rooms, applied, cfg, state.grown, state.shape) : base, results };
}

interface State { blocks: Block[]; rooms: Room[]; /** How much longer a hall may be after the house grew. */ grown?: number; shape?: Design['shape'] }
const EPS = 1e-3;
const near = (a: number, b: number) => Math.abs(a - b) < EPS;
const sideAt = (r: { x: number; y: number; w: number; d: number }, side: EditSide) =>
  (side === 'front' ? r.y : side === 'rear' ? r.y + r.d : side === 'left' ? r.x : r.x + r.w);

const minDim = (kind: RoomKind, cfg: DesignConfig): number =>
  kind === 'corridor' ? cfg.minCorridorM : kind === 'stair' ? cfg.stair.minWidthM : kind === 'lift' ? 2.4 : Math.max(0.9, cfg.rooms[kind].minDimM);
const narrower = (x: Room, cfg: DesignConfig) => `${x.name} would be narrower than ${minDim(x.kind, cfg)} m.`;
/** A rectangle with one side moved to `to`. */
const withSide = <T extends { x: number; y: number; w: number; d: number }>(x: T, side: EditSide, to: number): T =>
  side === 'front' ? { ...x, y: to, d: r2(x.y + x.d - to) } : side === 'rear' ? { ...x, d: r2(to - x.y) }
    : side === 'left' ? { ...x, x: to, w: r2(x.x + x.w - to) } : { ...x, w: r2(to - x.x) };

function applyOne(base: Design, s: State, e: DesignEdit, cfg: DesignConfig): State | string {
  if (e.op === 'grow') return grow(base, s, e.by, cfg);
  if (e.op === 'shift' || e.op === 'flip') {
    if (base.shape && base.shape.kind !== 'split') {
      return 'A round or triangular house stays where it was drawn; choose another option to place it differently.';
    }
    // The whole building moves; the setbacks and the ground chosen still hold.
    const env = base.envelope; const all = s.blocks;
    const x0 = Math.min(...all.map((b) => b.x)), x1 = Math.max(...all.map((b) => b.x + b.w));
    const y0 = Math.min(...all.map((b) => b.y)), y1 = Math.max(...all.map((b) => b.y + b.d));
    if (e.op === 'shift') {
      const dx = r3(e.dx), dy = r3(e.dy);
      const fitX = Math.min(env.x + env.w - x1, Math.max(env.x - x0, dx)), fitY = Math.min(env.y + env.d - y1, Math.max(env.y - y0, dy));
      if (Math.abs(fitX - dx) > 0.01 || Math.abs(fitY - dy) > 0.01) {
        return `That moves it past the building line. The furthest it can go that way is ${
          Math.abs(dx) > 0.01 ? `${Math.abs(fitX).toFixed(1)} m ${dx < 0 ? 'left' : 'right'}`
            : `${Math.abs(fitY).toFixed(1)} m ${dy < 0 ? 'towards the street' : 'back'}`}.`;
      }
      const mv = <T extends { x: number; y: number }>(r: T): T => ({ ...r, x: r3(r.x + dx), y: r3(r.y + dy) });
      return { ...s, blocks: s.blocks.map(mv), rooms: s.rooms.map(mv) };
    }
    const fx = <T extends { x: number; w: number }>(r: T): T => ({ ...r, x: r3(x0 + x1 - r.x - r.w) });
    return { ...s, blocks: s.blocks.map(fx), rooms: s.rooms.map(fx) };
  }
  const room = s.rooms.find((r) => r.id === e.room);
  if (!room) return 'That room is not in this design any more.';
  switch (e.op) {
    case 'rename': {
      const name = e.name.trim().replace(/\s+/g, ' ');
      if (!name || name.length > 40) return 'Room names are 1 to 40 characters.';
      return { ...s, rooms: s.rooms.map((r) => (r.id === room.id ? { ...r, name } : r)) };
    }
    case 'use': {
      if (room.kind === 'corridor' || room.kind === 'stair') return 'Hallways and stairs keep their use.';
      if (!Object.hasOwn(ROOM_KIND_LABELS, e.kind)) return 'Choose a room use from the list.';
      const others = s.rooms.filter((r) => r.id !== room.id);
      return { ...s, rooms: s.rooms.map((r) => (r.id === room.id ? { ...r, kind: e.kind, name: defaultName(e.kind, others) } : r)) };
    }
    case 'split': return split(s, room, e.dir, e.at ?? 0.5);
    case 'merge': return merge(s, room, e.with);
    case 'move': return move(base, s, room, e.side, e.by, cfg);
  }
}

const defaultName = (kind: EditableKind, others: Room[]) =>
  (kind !== 'bedroom' ? ROOM_KIND_LABELS[kind] : `Bedroom ${others.filter((r) => r.kind === 'bedroom' || r.kind === 'master').length + 1}`);
const nextId = (rooms: Room[]) => `r${Math.max(0, ...rooms.map((r) => Number(r.id.slice(1)) || 0)) + 1}`;

function split(s: State, room: Room, dir: 'v' | 'h', at: number): State | string {
  if (room.kind === 'stair' || room.kind === 'corridor') return 'Hallways and stairs cannot be divided.';
  const f = Math.min(0.8, Math.max(0.2, at));
  const len = dir === 'v' ? room.w : room.d;
  const a = r2(len * f); const b = r2(len - a);
  if (a < 0.9 || b < 0.9) return 'Both parts would be under 0.9 m wide.';
  const kind: EditableKind = (dir === 'v' ? b * room.d : room.w * b) < 4 ? 'store' : room.kind === 'master' ? 'bedroom'
    : room.kind === 'living' || room.kind === 'living-kitchen' ? 'lounge' : room.kind as EditableKind;
  const first: Room = dir === 'v' ? { ...room, w: a } : { ...room, d: a };
  const second: Room = dir === 'v'
    // Exactly at the first part's edge (rooms need not sit on a round grid), so the two still tile and can be rejoined.
    ? { ...room, id: nextId(s.rooms), x: room.x + a, w: room.w - a, kind, name: defaultName(kind, s.rooms) }
    : { ...room, id: nextId(s.rooms), y: room.y + a, d: room.d - a, kind, name: defaultName(kind, s.rooms) };
  return { ...s, rooms: [...s.rooms.map((r) => (r.id === room.id ? first : r)), second] };
}

function merge(s: State, room: Room, withId: string): State | string {
  const other = s.rooms.find((r) => r.id === withId);
  if (!other) return 'That room is not in this design any more.';
  if (other.storey !== room.storey || other.block !== room.block) return 'Only rooms side by side on the same floor can be joined.';
  if (room.kind === 'stair' || other.kind === 'stair') return 'The stair cannot be joined to a room.';
  const merged = near(room.y, other.y) && near(room.d, other.d) && (near(room.x + room.w, other.x) || near(other.x + other.w, room.x))
    ? { ...room, x: Math.min(room.x, other.x), w: room.w + other.w }
    : near(room.x, other.x) && near(room.w, other.w) && (near(room.y + room.d, other.y) || near(other.y + other.d, room.y))
      ? { ...room, y: Math.min(room.y, other.y), d: room.d + other.d } : null;
  if (!merged) return 'These rooms do not line up along a whole wall, so joining them would not make one room.';
  return { ...s, rooms: s.rooms.filter((r) => r.id !== other.id).map((r) => (r.id === room.id ? merged! : r)) };
}

function move(base: Design, s: State, room: Room, side: EditSide, by: number, cfg: DesignConfig): State | string {
  if (!Number.isFinite(by) || Math.abs(by) < 0.01) return 'Move a wall by at least 1 cm.';
  if (room.kind === 'stair') return 'The stair stays where it is so it lines up between floors.';
  const block = s.blocks.find((b) => b.id === room.block)!;
  const h = side === 'front' || side === 'rear';
  const at = sideAt(room, side);
  const to = r2(at + (side === 'rear' || side === 'right' ? 1 : -1) * by);
  const blockEdge = h ? near(at, block.y) || near(at, block.y + block.d) : near(at, block.x) || near(at, block.x + block.w);
  return blockEdge ? extend(base, s, block, side, to, cfg) : partition(s, room, h, at, to, cfg);
}

/** Moves an inside wall: every room along it on that floor and wing changes, the line stays straight. */
function partition(s: State, seed: Room, h: boolean, at: number, to: number, cfg: DesignConfig): State | string {
  const same = s.rooms.filter((x) => x.storey === seed.storey && x.block === seed.block);
  const lowEdge = (x: Room) => (h ? x.y + x.d : x.x + x.w);
  const highEdge = (x: Room) => (h ? x.y : x.x);
  const span = (x: Room): [number, number] => (h ? [x.x, x.x + x.w] : [x.y, x.y + x.d]);
  let [a0, a1] = span(seed);
  const low = new Set<Room>(); const high = new Set<Room>();
  // Grow the stretch of wall until both sides are covered by whole rooms.
  for (let changed = true; changed;) {
    changed = false;
    for (const x of same) {
      const isLow = near(lowEdge(x), at); const isHigh = near(highEdge(x), at);
      if (!isLow && !isHigh) continue;
      const [p, q] = span(x);
      if (q <= a0 + EPS || p >= a1 - EPS) continue;
      (isLow ? low : high).add(x);
      if (p < a0 - EPS) { a0 = p; changed = true; }
      if (q > a1 + EPS) { a1 = q; changed = true; }
    }
  }
  const covered = (set: Set<Room>) => [...set].reduce((sum, x) => sum + span(x)[1] - span(x)[0], 0);
  if (!low.size || !high.size || Math.abs(covered(low) - (a1 - a0)) > 0.01 || Math.abs(covered(high) - (a1 - a0)) > 0.01) {
    return 'This wall cannot move on its own here.';
  }
  const all = [...low, ...high];
  if (all.some((x) => x.kind === 'stair')) return 'This wall is beside the stair, which has to line up between floors.';
  const tight = all.find((x) => (low.has(x) ? to - highEdge(x) : lowEdge(x) - to) < minDim(x.kind, cfg) - EPS);
  if (tight) return narrower(tight, cfg);
  return { ...s, rooms: s.rooms.map((x) => (low.has(x) ? withSide(x, h ? 'rear' : 'right', to) : high.has(x) ? withSide(x, h ? 'front' : 'left', to) : x)) };
}

/** Moves an outside wall of a wing: the wing and every room along that side, on every floor, change. */
function extend(base: Design, s: State, block: Block, side: EditSide, to: number, cfg: DesignConfig): State | string {
  const env = base.envelope;
  const ov = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 0.05;
  const at = sideAt(block, side);
  const attached = s.blocks.some((o) => o.id !== block.id && (side === 'front' || side === 'rear'
    ? near(side === 'front' ? o.y + o.d : o.y, at) && ov(o.x, o.x + o.w, block.x, block.x + block.w)
    : near(side === 'left' ? o.x + o.w : o.x, at) && ov(o.y, o.y + o.d, block.y, block.y + block.d)));
  if (attached) return 'This wall joins two wings, so it cannot move.';
  const nb = withSide(block, side, to);
  // The building line, and the parking in front of the house.
  const frontMin = block.kind === 'house' && base.brief.parking ? Math.max(env.y, cfg.parking.depthM + 0.5) : env.y;
  if (nb.x < env.x - EPS || nb.x + nb.w > env.x + env.w + EPS || nb.y < frontMin - EPS || nb.y + nb.d > env.y + env.d + EPS) {
    const room = side === 'front' ? block.y - frontMin : side === 'rear' ? env.y + env.d - (block.y + block.d)
      : side === 'left' ? block.x - env.x : env.x + env.w - (block.x + block.w);
    return `That crosses the building line${side === 'front' && base.brief.parking ? ' or the parking in front' : ''}; `
      + `this wall can move out at most ${Math.max(0, r2(room))} m.`;
  }
  const hit = s.blocks.find((o) => o.id !== block.id && ov(o.x, o.x + o.w, nb.x, nb.x + nb.w) && ov(o.y, o.y + o.d, nb.y, nb.y + nb.d));
  if (hit) return `That would run into the ${hit.name.toLowerCase()}.`;
  const touching = s.rooms.filter((x) => x.block === block.id && near(sideAt(x, side), at));
  const rooms = s.rooms.map((x) => (touching.includes(x) ? withSide(x, side, to) : x));
  for (const x of rooms.filter((r) => touching.some((t) => t.id === r.id))) {
    if ((side === 'front' || side === 'rear' ? x.d : x.w) < minDim(x.kind, cfg) - EPS) return narrower(x, cfg);
    if (x.kind === 'stair' && Math.max(x.w, x.d) < cfg.stair.minRunM - EPS) return 'The stair would be too short.';
  }
  return { blocks: s.blocks.map((b) => (b.id === block.id ? nb : b)), rooms };
}

/**
 * The whole house larger or smaller with its plan kept: the grid lines move apart, so walls still line up on every floor;
 * stairs, lifts and hall widths keep their size. It stays on the building lines (or the chosen ground), clear of the
 * boys' quarters and within the coverage limit.
 */
function grow(base: Design, s: State, by: number, cfgIn: DesignConfig): State | string {
  if (!Number.isFinite(by) || by < -0.5 || by > 2 || Math.abs(by) < 0.005) return 'Say how much larger or smaller the house should be.';
  const cfg = sizedConfig(base.plot, base.brief, cfgIn);
  const house = s.blocks.filter((b) => b.kind === 'house'); const ids = new Set(house.map((b) => b.id));
  const shape = s.shape ?? base.shape;
  if (bends(shape)) return growBent(base, s, shape, by, cfg);
  const rooms = s.rooms.filter((r) => ids.has(r.block));
  const X0 = Math.min(...house.map((b) => b.x)), X1 = Math.max(...house.map((b) => b.x + b.w)), Y0 = Math.min(...house.map((b) => b.y));
  const ends = (r: Room | Block, x: boolean): [number, number] => (x ? [r.x, r.x + r.w] : [r.y, r.y + r.d]);
  const fixedOf = (x: boolean) => rooms.filter((r) => r.kind === 'stair' || r.kind === 'lift'
    || (r.kind === 'corridor' && (x ? r.w : r.d) <= (x ? r.d : r.w) && (x ? r.w : r.d) < 2.4 && Math.max(r.w, r.d) >= 3)).map((r) => ends(r, x));
  const axis = (x: boolean) => {
    const v = [...house, ...rooms].flatMap((r) => ends(r, x)).sort((a, b) => a - b);
    const lines = v.filter((n, i) => i === 0 || n - v[i - 1]! > 0.004), fixed = fixedOf(x);
    const spans = lines.slice(1).map((b, i) => ({ len: b - lines[i]!, still: fixed.some(([p, q]) => p < (b + lines[i]!) / 2 && q > (b + lines[i]!) / 2) }));
    return { lines, spans, free: sumOf(spans, (q) => (q.still ? 0 : q.len)), kept: sumOf(spans, (q) => (q.still ? q.len : 0)) };
  };
  const ax = axis(true), ay = axis(false); const env = siteFrame(base.plot, base.brief, cfg).envelope;
  const backs = s.blocks.filter((b) => b.kind !== 'house' && b.y > Y0 && b.x < X1 + 0.5 && b.x + b.w > X0 - 0.5).map((b) => b.y - cfg.outbuilding.gapM);
  const front = Math.max(Y0, env.y); const maxD = Math.min(env.y + env.d, ...backs) - front;
  const limX = ax.free > 0 ? (env.w - ax.kept) / ax.free : 1, limY = ay.free > 0 ? (maxD - ay.kept) / ay.free : 1;
  if (by > 0 && limX < 1.004 && limY < 1.004) {
    return base.brief.site ? 'The house already fills the ground you chose for it. Choose a larger place for the building to make it bigger.'
      : 'The house already fills the part of your land that may be built on.';
  }
  // Each grid line's new place when stretched by k from `from`; any value maps through its nearest line.
  const mapOf = (a: typeof ax, k: number, from: number) => {
    const out = new Map<number, number>(); let at = from; out.set(a.lines[0]!, at);
    a.spans.forEach((q, i) => { at += q.len * (q.still ? 1 : k); out.set(a.lines[i + 1]!, r2(at)); });
    return (n: number) => out.get(a.lines.reduce((best, l) => (Math.abs(l - n) < Math.abs(best - n) ? l : best)))!;
  };
  // Floor area (or ground covered, outbuildings too) after stretching, from the blocks (wings share lines, so grow together).
  const areaAt = (kx: number, ky: number, ground = false) => {
    const fx = mapOf(ax, kx, 0), fy = mapOf(ay, ky, 0);
    return sumOf(house, (b) => (fx(b.x + b.w) - fx(b.x)) * (fy(b.y + b.d) - fy(b.y)) * (ground ? 1 : b.storeys))
      + (ground ? sumOf(s.blocks.filter((b) => b.kind !== 'house'), (b) => b.w * b.d) : 0);
  };
  const now = areaAt(1, 1), want = now * (1 + by), cap = (cfg.maxCoveragePct / 100) * base.plot.widthM * base.plot.depthM - 0.05;
  // Both ways equally where the land allows; where one way is full, the other makes up for it (never past 1.4 times as much).
  const pair = (k: number): [number, number] => {
    let kx = Math.min(k, limX), ky = Math.min(k, limY);
    if (k > 1 && kx < k - 1e-6) ky = Math.min(limY, kx * 1.4, (k * k) / kx);
    else if (k > 1 && ky < k - 1e-6) kx = Math.min(limX, ky * 1.4, (k * k) / ky);
    return [Math.max(0.6, kx), Math.max(0.6, ky)];
  };
  let lo = by > 0 ? 1 : 0.6, hi = by > 0 ? 1.8 : 1;
  for (let i = 0; i < 40; i++) {
    const k = (lo + hi) / 2; const [kx, ky] = pair(k);
    if (areaAt(kx, ky) > want || (by > 0 && areaAt(kx, ky, true) > cap)) hi = k; else lo = k;
  }
  const [kx, ky] = pair(lo); const got = areaAt(kx, ky) / now - 1;
  if (Math.abs(got) < Math.min(0.01, Math.abs(by) * 0.4)) {
    if (by < 0) return 'The rooms are as small as they may be.';
    const why = areaAt(kx * 1.02, ky * 1.02, true) > cap ? `it would cover more than ${cfg.maxCoveragePct}% of the plot` : 'it would cross the building line';
    return `The house cannot grow more here: ${why}.`;
  }
  const W = ax.free * kx + ax.kept;
  const fx = mapOf(ax, kx, r2(Math.min(env.x + env.w - W, Math.max(env.x, (X0 + X1) / 2 - W / 2)))), fy = mapOf(ay, ky, front);
  const move = <T extends { x: number; y: number; w: number; d: number }>(r: T): T => {
    const x = fx(r.x), y = fy(r.y);
    return { ...r, x, y, w: r2(fx(r.x + r.w) - x), d: r2(fy(r.y + r.d) - y) };
  };
  const out = s.rooms.map((r) => (ids.has(r.block) ? move(r) : r));
  const tight = by < 0 && out.find((r) => ids.has(r.block) && r.kind !== 'corridor' && r.kind !== 'stair' && r.kind !== 'lift'
    && (Math.min(r.w, r.d) < minDim(r.kind, cfg) - 0.02 || r.w * r.d < cfg.rooms[r.kind].minM2 - 0.05));
  if (tight) return `${tight.name} would be smaller than it may be.`;
  return {
    blocks: s.blocks.map((b) => (ids.has(b.id) ? move(b) : b)), rooms: out, grown: Math.max(s.grown ?? 1, kx, ky),
    ...(shape?.kind === 'split' ? { shape: { ...shape, steps: { ...shape.steps, ...move(shape.steps) } } } : {}),
  };
}

/** A round or triangular house larger or smaller: the whole figure, so it keeps its shape. */
function growBent(base: Design, s: State, shape: Extract<Design['shape'], { kind: 'round' | 'triangle' }>, by: number, cfg: DesignConfig): State | string {
  const env = siteFrame(base.plot, base.brief, cfg).envelope;
  const ids = new Set(s.blocks.filter((b) => b.kind === 'house').map((b) => b.id));
  const x0 = shape.kind === 'round' ? shape.xm : shape.xc;
  const y0 = shape.y0;
  const at = (t: number): State => {
    const f = <T extends { x: number; y: number; w: number; d: number }>(r: T): T => {
      const x = r2(x0 + (r.x - x0) * t), y = r2(y0 + (r.y - y0) * t);
      return { ...r, x, y, w: r2(x0 + (r.x + r.w - x0) * t - x), d: r2(y0 + (r.y + r.d - y0) * t - y) };
    };
    const blocks = s.blocks.map((b) => (ids.has(b.id) ? f(b) : b)), rooms = s.rooms.map((r) => (ids.has(r.block) ? f(r) : r));
    const next = shape.kind === 'round' ? { ...shape, ro: shape.ro * t, rm: shape.rm * t, cy: y0 + shape.ro * t } : { ...shape, y1: y0 + (shape.y1 - y0) * t };
    // Kept within the building lines from side to side.
    const box = groundBox(next, blocks.filter((b) => ids.has(b.id))); const dx = Math.max(env.x - box.x, Math.min(0, env.x + env.w - box.x - box.w));
    if (!(Math.abs(dx) > 1e-6)) return { blocks, rooms, shape: next, grown: Math.max(s.grown ?? 1, t) };
    return {
      blocks: blocks.map((b) => (ids.has(b.id) ? { ...b, x: r2(b.x + dx) } : b)), rooms: rooms.map((r) => (ids.has(r.block) ? { ...r, x: r2(r.x + dx) } : r)),
      shape: next.kind === 'round' ? { ...next, cx: next.cx + dx, xm: next.xm + dx } : { ...next, xc: next.xc + dx }, grown: Math.max(s.grown ?? 1, t),
    };
  };
  const fits = (t: number) => {
    const q = at(t); const box = groundBox(q.shape, q.blocks.filter((b) => ids.has(b.id)));
    return box.x >= env.x - 0.02 && box.x + box.w <= env.x + env.w + 0.02 && box.y + box.d <= env.y + env.d + 0.02;
  };
  const t = Math.sqrt(1 + by); if (by < 0) return at(Math.max(0.75, t));
  if (fits(t)) return at(t);
  let lo = 1, hi = t;
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (fits(m)) lo = m; else hi = m; }
  return lo > 1.01 ? at(lo) : 'The house already reaches the building lines on the land it has.';
}
