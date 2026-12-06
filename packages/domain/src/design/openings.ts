/** Doors and windows: how each room is entered and lit, and the door graph that makes every plan walkable. */

import { isHouse } from '../building';
import { round } from '../num';
import { bends, stretchAt, type Shape } from '../shape';
import { stairOpenings } from '../stairs';
import { outsidePieces, shared, type Edge } from './geometry';
import { WET, type DesignBrief, type DesignConfig, type Opening, type PassageStyle, type Room, type RoomKind, type Wall } from './types';
import { openHalls, openLivingBoundary } from './walls';

export const LIVING_KINDS: ReadonlySet<RoomKind> = new Set(['living', 'living-kitchen', 'lounge', 'dining']);

/** Rooms other rooms may open off when no hallway reaches them, best first. */
const HUBS: RoomKind[] = ['living', 'living-kitchen', 'dining', 'lounge', 'lobby', 'hall', 'open-office', 'restaurant', 'warehouse'];
/** Rooms lit by small high windows only. */
export const HIGH_LIT: ReadonlySet<RoomKind> = new Set(['store', 'stair', 'plant', 'loading', 'laundry']);

export function openingsFor(rooms: Room[], cfg: DesignConfig, walls: Wall[], brief: DesignBrief): Opening[] {
  const house = isHouse(brief.type);
  const out: Opening[] = [];
  let n = 0;
  const add = (o: Omit<Opening, 'id'>) => out.push({ id: `o${++n}`, ...o });
  const centred = (from: number, to: number, w: number) => { const c = (from + to) / 2; return [round(c - w / 2, 3), round(c + w / 2, 3)] as const; };
  const door = (r: Room, e: Edge, w: number, external: boolean, label: string, at: 'centre' | 'end' = 'centre') => {
    const atM = round(e.at, 3);
    const span = e.to - e.from;
    const wideEnough = span >= 2 * cfg.minDoorM + 0.4;
    const neighbour = wideEnough && !external && house && r.storey === 0 && rooms.find((other) => {
      if (other === r || other.storey !== r.storey) return false;
      const edge = shared(r, other);
      return edge?.dir === e.dir && Math.abs(edge.at - e.at) < 1e-3 && edge.from <= e.from && edge.to >= e.to;
    });
    const style: PassageStyle | undefined = neighbour
      ? ((LIVING_KINDS.has(r.kind) && (LIVING_KINDS.has(neighbour.kind) || neighbour.kind === 'corridor'))
          || (LIVING_KINDS.has(neighbour.kind) && r.kind === 'corridor'))
        ? (brief.style === 'classic' || (brief.style === 'tropical' && (r.kind === 'lounge' || neighbour.kind === 'lounge'))) ? 'arch' : 'open'
        : r.kind === 'kitchen' && neighbour.kind === 'dining' ? 'arch' : undefined
      : undefined;
    const fitsWall = (a: number, b: number) => external || walls.some((wall) => wall.storey === r.storey && wall.dir === e.dir
      && wall.at === atM && wall.from <= a && wall.to >= b);
    const wide = style ? Math.min(span - 0.4, cfg.doorM.internal * (style === 'open' ? 2.5 : 2)) : 0;
    const [left, right] = centred(e.from, e.to, wide);
    const passage = style && fitsWall(left, right) ? style : undefined;
    const width = Math.min(w, span - 0.2);
    const [a, b] = passage ? [left, right]
      : at === 'centre' ? centred(e.from, e.to, width) : [round(e.to - 0.3 - width, 3), round(e.to - 0.3, 3)];
    if (!fitsWall(a, b) || (passage && out.some((opening) => opening.storey === r.storey && opening.dir === e.dir && opening.at === atM
      && Math.min(b, opening.to) - Math.max(a, opening.from) > 1e-6))) return;
    const rise = passage === 'arch' ? Math.max(0, Math.min(wide / 4, cfg.storeyHeightM - cfg.slabM - cfg.doorHeightM)) : 0;
    const suffix = passage === 'arch' ? 'archway' : 'open passage';
    add({ storey: r.storey, kind: 'door', dir: e.dir, at: atM, from: a, to: b, sillM: 0, headM: cfg.doorHeightM + rise,
      external, roomId: r.id, label: passage ? `${r.name} ${suffix}` : label,
      ...(passage ? { passage } : {}), ...(rise > 0 ? { archRiseM: rise } : {}) });

  };
  const longest = (es: Edge[]) => [...es].sort((p, q) => (q.to - q.from) - (p.to - p.from))[0];
  // Street-facing first: the lowest front edge, then the longest.
  const streetward = (es: Edge[]) => es.filter((e) => e.side === 'front').sort((p, q) => p.at - q.at || (q.to - q.from) - (p.to - p.from))[0];
  const outsideOf = new Map(rooms.map((r) => [r.id, outsidePieces(r, rooms)]));
  const courtyard = house && rooms.some((r) => r.kind === 'corridor' && r.glazing === 'full-height');

  for (const r of rooms) {
    if (r.kind === 'corridor') {
      // A hall or lobby longer than 3 m gets a window where it meets an outside wall (no dark passages).
      const e = longest(outsideOf.get(r.id)!);
      if (house && r.glazing === 'full-height') {
        // A gallery: glass between piers all along it, with wide doors to the court or garden on its longest side.
        const doorsOn = e && e.to - e.from >= 3 ? e : undefined;
        for (const g of outsideOf.get(r.id)!) {
          const L = g.to - g.from; if (L < 1.4) continue;
          const n = Math.max(1, Math.round(L / 2.5)); const bay = L / n;
          for (let k = 0; k < n; k++) {
            const [a, b] = centred(g.from + bay * k, g.from + bay * (k + 1), bay - 0.36); const way = g === doorsOn && k === Math.floor(n / 2) && !(r.name === 'Entrance hall' && g.side === 'front');
            if (way) door(r, { ...g, from: g.from + bay * k, to: g.from + bay * (k + 1) }, Math.min(1.8, bay - 0.4), true, 'Garden doors');
            else add({ storey: r.storey, kind: 'window', dir: g.dir, at: round(g.at, 3), from: a, to: b, sillM: 0.05, headM: Math.max(cfg.doorHeightM, Math.min(2.7, cfg.storeyHeightM - cfg.slabM - 0.3)), external: true, roomId: r.id, label: `${r.name} glazed wall` });
          }
        }
      } else if (!house) {
        // Daylight in the halls of larger buildings: a window every few metres where a hall meets the open air.
        for (const g of outsideOf.get(r.id)!) {
          const n = Math.floor((g.to - g.from) / 2.4) || (g.to - g.from >= 1 ? 1 : 0); const bay = (g.to - g.from) / n;
          for (let k = 0; k < n; k++) { const [a, b] = centred(g.from + bay * k, g.from + bay * (k + 1), Math.min(1.5, bay - 0.4)); add({ storey: r.storey, kind: 'window', dir: g.dir, at: round(g.at, 3), from: a, to: b, sillM: cfg.window.sillM, headM: cfg.window.sillM + cfg.window.heightM, external: true, roomId: r.id, label: `${r.name} window` }); }
        }
      } else if (house && Math.max(r.w, r.d) > 3 && e && e.to - e.from >= 0.9) {
        const w = Math.min(1.2, e.to - e.from - 0.3);
        const [a, b] = centred(e.from, e.to, w);
        add({ storey: r.storey, kind: 'window', dir: e.dir, at: round(e.at, 3), from: a, to: b, sillM: cfg.window.sillM, headM: cfg.window.sillM + cfg.window.heightM, external: true, roomId: r.id, label: `${r.name} window` });
      }
      continue;
    }
    const same = rooms.filter((o) => o.storey === r.storey && o.id !== r.id);
    const outside = outsideOf.get(r.id)!;
    // Door: from a hallway; else off a living space; a wet room in an outbuilding off its room; else from outside.
    if (r.kind === 'ensuite') {
      // An ensuite opens from its own bedroom: the one it is named for, else the master, else any bedroom beside it.
      const owner = same.find((m) => (m.kind === 'master' || m.kind === 'bedroom') && shared(r, m) && r.name.startsWith(m.name))
        ?? same.find((m) => m.kind === 'master' && shared(r, m)) ?? same.find((m) => m.kind === 'bedroom' && shared(r, m));
      if (owner) door(r, shared(r, owner)!, cfg.doorM.wet, false, 'Ensuite door');
    } else if (r.kind !== 'stair' && r.kind !== 'lift') {
      const width = WET.has(r.kind) ? cfg.doorM.wet : cfg.doorM.internal;
      // A hall counts when it shares enough wall for a door.
      const beside = (c: Room) => { const e = shared(r, c); return !!e && e.to - e.from >= 1; };
      const hall = r.kind === 'lobby' && !house && same.some((c) => c.kind === 'corridor' && shared(r, c)) ? undefined
        : same.find((c) => c.kind === 'corridor' && beside(c)) ?? (house ? undefined : same.find((c) => c.kind === 'lobby' && r.kind !== 'lobby' && beside(c)));
      const hub = HUBS.map((k) => same.find((h) => h.kind === k && h.block === r.block && shared(r, h))).find(Boolean);
      const host = WET.has(r.kind) ? same.find((h) => (h.kind === 'bedroom' || h.kind === 'master') && h.block === r.block && shared(r, h)) : undefined;
      const living = r.kind === 'living' || r.kind === 'living-kitchen';
      // Upper floors with no landing open off their stair (each house in a terrace).
      const landing = r.storey > 0 ? same.find((st) => st.kind === 'stair' && shared(r, st)) : undefined;
      // A store with no hallway (a pantry or wardrobe) opens from the kitchen or bedroom it serves, on the longest wall.
      const len = (o: Room) => { const e = shared(r, o); return e ? e.to - e.from : 0; };
      const annex = /^(Wardrobe|Walk-in wardrobe|Pantry)$/.test(r.name);
      const owner = r.kind === 'store' && (annex || !hall)
        ? same.filter((h) => (h.kind === 'kitchen' || h.kind === 'master' || h.kind === 'bedroom') && h.block === r.block && len(h) >= 1)
          .sort((p, q) => (q.kind === 'kitchen' ? 1 : 0) - (p.kind === 'kitchen' ? 1 : 0) || len(q) - len(p))[0]
        : undefined;
      // A kitchen opens from the dining room it serves before any hall (guests at the door never look into it).
      const servery = r.kind === 'kitchen' ? same.find((h) => h.kind === 'dining' && shared(r, h) && shared(r, h)!.to - shared(r, h)!.from >= 1.2) : undefined;
      const oneUnit = r.kind === 'store' && same.some((k) => k.kind === 'kitchen' && openLivingBoundary(r, k, brief, cfg));
      if (oneUnit) { /* part of the kitchen: no wall, no door */ }
      else if (owner && (annex || !hall)) door(r, shared(r, owner)!, width, false, `${r.name} door`);
      else if (servery) door(r, shared(r, servery)!, width, false, 'Kitchen to dining door');
      else if (hall) door(r, shared(r, hall)!, width, false, `${r.name} door`);
      else if (hub && !living) door(r, shared(r, hub)!, width, false, `${r.name} door`);
      else if (host) door(r, shared(r, host)!, width, false, `${r.name} door`);
      else if (landing) door(r, shared(r, landing)!, width, false, `${r.name} door`);
      else if (!living && r.storey === 0) {
        const e = streetward(outside) ?? longest(outside);
        if (e) door(r, e, cfg.doorM.external, true, `${r.name} entrance`);
      }
    }
    // Front door into the living space (on the street side when it reaches it), else into the hallway.
    if (r.storey === 0 && (r.kind === 'living' || r.kind === 'living-kitchen')) {
      // An entrance hall that reaches the street takes the front door (the visitor arrives in a hall, not the lounge).
      const entry = rooms.find((c) => c.kind === 'corridor' && c.storey === 0 && c.name === 'Entrance hall' && !!streetward(outsideOf.get(c.id)!));
      if (entry && !out.some((o) => o.label === 'Front door')) {
        // A side entrance where asked for and the hall has a side wall of its own long enough for a door.
        const side = cfg.entrySide ? outsideOf.get(entry.id)!.filter((x) => x.dir === 'v' && x.to - x.from >= cfg.doorM.entrance + 0.4).sort((p, q) => (q.to - q.from) - (p.to - p.from))[0] : undefined;
        const e = side ?? streetward(outsideOf.get(entry.id)!)!;
        door(entry, e, Math.min(cfg.doorM.entrance, e.to - e.from - 0.2), true, 'Front door');
      }
      const front = entry ? undefined : streetward(outside);
      // The living room's own hallway, else an entrance hall elsewhere that reaches the street (a pavilion plan).
      const hall = rooms.find((c) => c.kind === 'corridor' && c.storey === 0 && c.block === r.block)
        ?? rooms.find((c) => c.kind === 'corridor' && c.storey === 0 && !!streetward(outsideOf.get(c.id)!));
      const hallFront = hall ? streetward(outsideOf.get(hall.id)!) : undefined;
      if (entry) { /* the entrance hall has the front door */ }
      else if (front) door(r, front, cfg.doorM.entrance, true, 'Front door');
      else if (hall && hallFront) door(hall, hallFront, Math.min(cfg.doorM.entrance, hall.w - 0.2), true, 'Front door');
      else if (outside.length) door(r, longest(outside)!, cfg.doorM.entrance, true, 'Front door');
    }
    // A living room with no door yet opens wide off the dining room or lounge beside it.
    if (r.storey === 0 && (r.kind === 'living' || r.kind === 'living-kitchen') && !out.some((o) => o.roomId === r.id && o.kind === 'door')) {
      const hub = same.find((h) => (h.kind === 'dining' || h.kind === 'lounge') && shared(r, h));
      const e = hub ? shared(r, hub)! : undefined;
      if (e && e.to - e.from >= 1.4) door(r, e, Math.min(2.4, e.to - e.from - 0.4), false, `${r.name} opening`);
    }
    // The kitchen serves straight into the dining room when they share a wall.
    if (r.kind === 'kitchen') {
      const dining = same.find((h) => h.kind === 'dining' && shared(r, h));
      const e = dining ? shared(r, dining)! : undefined;
      if (e && e.to - e.from >= 1.2 && !out.some((o) => o.roomId === r.id && o.kind === 'door' && Math.abs(o.at - e.at) < 1e-6 && o.dir === e.dir)) door(r, e, cfg.doorM.internal, false, 'Kitchen to dining door');
    }
    // A living room on a court opens onto it.
    if (r.storey === 0 && (r.kind === 'living' || r.kind === 'living-kitchen') && courtyard) {
      const back = longest(outside.filter((e) => e.side === 'rear'));
      if (back && back.to - back.from >= 3) door(r, back, 1.8, true, 'Garden doors', 'end');
    }
    if (r.storey === 0 && r.kind === 'kitchen') {
      const side = longest(outside.filter((e) => e.side !== 'front'));
      if (side && side.to - side.from >= cfg.doorM.external + 2.1) door(r, side, cfg.doorM.external, true, 'Kitchen door', 'end');
    }
    // Shops open to the street; loading bays and halls get wide doors and fire exits to the outside.
    if (r.storey === 0 && r.kind === 'shop') {
      const front = streetward(outside);
      if (front && front.to - front.from >= 1.5) door(r, front, Math.min(2.4, front.to - front.from - 0.4), true, `${r.name} front`);
    }
    if (r.storey === 0 && r.kind === 'loading') {
      const e = streetward(outside) ?? longest(outside);
      if (e && e.to - e.from >= 3.4) door(r, e, 3.0, true, 'Loading door');
    }
    if (r.storey === 0 && (r.kind === 'hall' || r.kind === 'warehouse')) {
      const e = longest(outside.filter((x) => x.side !== 'front')) ?? longest(outside);
      if (e && e.to - e.from >= 2.2) door(r, e, 1.8, true, 'Fire exit', 'end');
    }
    if (r.kind === 'stair') {
      // The stair opens onto the hall at its foot and, above, at its head.
      for (const e of stairOpenings(rooms, r, cfg.storeyHeightM)) {
        const span = e.to - e.from; const w = Math.min(span - 0.1, 2.2); const [a, b] = centred(e.from, e.to, w); const at = round(e.at, 3);
        const wall = walls.some((k) => k.storey === e.storey && k.dir === e.dir && Math.abs(k.at - at) < 1e-6 && k.from <= a + 1e-6 && k.to >= b - 1e-6);
        if (wall && w >= 0.6 && !out.some((o) => o.storey === e.storey && o.dir === e.dir && Math.abs(o.at - at) < 1e-6 && Math.min(b, o.to) - Math.max(a, o.from) > 1e-6)) {
          add({ storey: e.storey, kind: 'door', dir: e.dir, at, from: a, to: b, sillM: 0, headM: cfg.doorHeightM, external: false, roomId: r.id, label: 'Stair opening', passage: 'open' });
        }
      }
    }
    if (r.kind === 'lift' || r.kind === 'cinema') continue;
    // Windows on outside walls: wet rooms get a small high window; habitable rooms enough glass for daylight.
    const sorted = [...outside].sort((p, q) => (q.to - q.from) - (p.to - p.from));
    if (!sorted.length) continue;
    if (WET.has(r.kind) || HIGH_LIT.has(r.kind) || r.kind === 'warehouse') {
      const e = sorted[0]!;
      const w = Math.min(cfg.window.wetWidthM, e.to - e.from - 0.3);
      if (w < 0.3) continue;
      const [a, b] = centred(e.from, e.to, w);
      add({ storey: r.storey, kind: 'window', dir: e.dir, at: round(e.at, 3), from: a, to: b, sillM: cfg.window.wetSillM, headM: cfg.window.wetSillM + cfg.window.wetHeightM, external: true, roomId: r.id, label: `${r.name} window` });
      continue;
    }
    let needM2 = (r.w * r.d * cfg.minWindowPctOfFloor) / 100;
    // A second, smaller window on another wall when there is one, so air can move through the room.
    let crossDone = false;
    for (const e of sorted) {
      if (needM2 <= 0 && crossDone) break;
      const doorOps = out.filter((o) => o.kind === 'door' && o.storey === r.storey && o.dir === e.dir && Math.abs(o.at - e.at) < 1e-6);
      // Free stretches of this wall after any door, keeping 0.3 m returns at the ends and beside the door.
      let free: [number, number][] = [[e.from + 0.3, e.to - 0.3]];
      for (const o of doorOps) free = free.flatMap(([p, q]) => [[p, Math.min(q, o.from - 0.3)], [Math.max(p, o.to + 0.3), q]] as [number, number][]).filter(([p, q]) => q - p >= 0.6);
      free.sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
      const span = free[0];
      // A stub of wall too short for a window (and its returns) has none.
      if (!span || span[1] - span[0] < 0.4) continue;
      const want = needM2 > 0 ? Math.max(0.9, Math.ceil((needM2 / cfg.window.heightM) * 10 * 1.2) / 10) : 0.9;
      // Generous glazing on the main wall of rooms that ask for it: large windows, or floor-to-ceiling glass.
      const first = !out.some((o) => o.roomId === r.id && o.kind === 'window');
      const g = first ? r.glazing ?? 'standard' : 'standard';
      const len = span[1] - span[0];
      const w = g === 'full-height' ? Math.min(len, Math.max(want, 2.4, round(len * 0.7, 1))) : g === 'large' ? Math.min(len, Math.max(want, 1.8, round(len * 0.55, 1))) : Math.min(len, want);
      const [sill, head] = g === 'full-height' ? [0.05, Math.max(cfg.doorHeightM, Math.min(2.7, cfg.storeyHeightM - cfg.slabM - 0.3))] : g === 'large' ? [0.6, 2.4] : [cfg.window.sillM, cfg.window.sillM + cfg.window.heightM];
      if (needM2 <= 0 && out.some((o) => o.roomId === r.id && o.kind === 'window' && o.dir === e.dir && Math.abs(o.at - e.at) < 1e-6)) continue;
      const [a, b] = centred(span[0], span[1], w);
      add({ storey: r.storey, kind: 'window', dir: e.dir, at: round(e.at, 3), from: a, to: b, sillM: sill, headM: head, external: true, roomId: r.id, label: g === 'full-height' ? `${r.name} glazed wall` : `${r.name} window` });
      if (needM2 <= 0) crossDone = true;
      needM2 -= w * (head - sill);
    }
  }
  connect(rooms, out, add, cfg, brief);
  if (house) ownDoors(rooms, out, add, cfg);
  // Larger buildings: a main entrance into the lobby, else into the ground-floor corridor.
  // Every separate building (two blocks round a court) gets its own main entrance.
  const groupOf = (b: string) => (/^[ab]b\d+$/.test(b) ? b[0]! : 'main');
  const groups = [...new Set(rooms.filter((r) => r.storey === 0).map((r) => groupOf(r.block)))];
  for (const g of house ? [] : groups) {
    const mine = (r: Room) => groupOf(r.block) === g;
    if (out.some((o) => (o.label === 'Front door' || o.label === 'Main entrance') && rooms.some((r) => r.id === o.roomId && mine(r)))) continue;
    const lobby = rooms.find((r) => r.storey === 0 && r.kind === 'lobby' && mine(r));
    const hall = rooms.find((r) => r.storey === 0 && r.kind === 'corridor' && mine(r));
    for (const r of [lobby, hall]) {
      if (!r) continue;
      const outside = outsideOf.get(r.id)!;
      // A side entrance where asked for (a variant knob, `variants.ts`) and the lobby or corridor reaches a side wall.
      const side = cfg.entrySide ? outside.filter((x) => x.dir === 'v' && x.to - x.from >= 1.4).sort((p, q) => (q.to - q.from) - (p.to - p.from))[0] : undefined;
      const e = side ?? streetward(outside) ?? longest(outside);
      if (e && e.to - e.from >= 1.2) { door(r, e, Math.min(1.8, e.to - e.from - 0.2), true, 'Main entrance'); break; }
    }
  }
  return clearOfDoors(out, rooms, outsideOf);
}

/** Doors and windows along a bent wall at their true width: where the plan is squeezed they are drawn wider in it, and the other way round. */
export function trueOpenings(ops: Opening[], shape: Shape | undefined, walls: Wall[]): Opening[] {
  if (!bends(shape)) return ops;
  return ops.map((o) => {
    if (o.dir !== 'h') return o;
    const k = stretchAt(shape, o.at); if (k >= 1) return o; // a wall stretched by the bend only has wider glass
    const w = walls.find((x) => x.storey === o.storey && x.dir === 'h' && Math.abs(x.at - o.at) < 1e-3 && x.from <= o.from + 1e-3 && x.to >= o.to - 1e-3);
    const others = ops.filter((p) => p !== o && p.storey === o.storey && p.dir === 'h' && Math.abs(p.at - o.at) < 1e-3);
    const lo = Math.max(w ? w.from + 0.12 : o.from, ...others.filter((p) => p.to <= o.from + 1e-6).map((p) => p.to + 0.15)), hi = Math.min(w ? w.to - 0.12 : o.to, ...others.filter((p) => p.from >= o.to - 1e-6).map((p) => p.from - 0.15));
    const c = (o.from + o.to) / 2, want = (o.to - o.from) / k; const from = Math.max(lo, Math.min(c - want / 2, hi - want)), to = Math.min(hi, Math.max(c + want / 2, lo + want));
    return to - from > 0.2 ? { ...o, from: round(from, 3), to: round(to, 3) } : o;
  });
}

/**
 * Windows never share a piece of wall with a door (rooms are visited in turn, so a hall can get its window before the
 * front door is put in): one that does moves to the longest clear stretch of its room's outside wall, narrower if it
 * must be, and is left out when no stretch has room for it.
 */
function clearOfDoors(out: Opening[], rooms: Room[], outsideOf: Map<string, Edge[]>): Opening[] {
  const gap = 0.15;
  const clash = (a: Opening, b: Opening) => a !== b && a.storey === b.storey && a.dir === b.dir && Math.abs(a.at - b.at) < 1e-6 && Math.min(a.to, b.to) - Math.max(a.from, b.from) > -gap + 1e-6;
  const kept = [...out];
  for (const w of out) {
    if (w.kind !== 'window' || !kept.some((o) => o.kind === 'door' && o.external && clash(w, o))) continue;
    const room = rooms.find((r) => r.id === w.roomId);
    const others = kept.filter((o) => o !== w && o.storey === w.storey);
    let best: { e: Edge; from: number; to: number } | null = null;
    for (const e of room ? outsideOf.get(room.id) ?? [] : []) {
      let free: [number, number][] = [[e.from + 0.2, e.to - 0.2]];
      for (const o of others) if (o.dir === e.dir && Math.abs(o.at - e.at) < 1e-3) free = free.flatMap(([p, q]) => ([[p, Math.min(q, o.from - gap)], [Math.max(p, o.to + gap), q]] as [number, number][]).filter(([a, b]) => b - a >= 0.45));
      for (const [p, q] of free) if (q - p >= 0.45 && (!best || q - p > best.to - best.from)) best = { e, from: p, to: q };
    }
    if (!best) { kept.splice(kept.indexOf(w), 1); continue; }
    const width = Math.min(w.to - w.from, best.to - best.from); const mid = (best.from + best.to) / 2;
    kept[kept.indexOf(w)] = { ...w, dir: best.e.dir, at: round(best.e.at, 3), from: round(mid - width / 2, 3), to: round(mid + width / 2, 3) };
  }
  return kept;
}

/**
 * The door graph: walks from the entrances through doors, open halls (halls that meet are open to each other) and
 * stairs, and gives any room or hall it cannot reach a door to a reachable neighbour (a hall first, then a living
 * space). Generated plans fail most often by leaving rooms unreachable; this makes every plan walkable.
 */
/** Every bathroom that belongs to a bedroom has its door to that bedroom, and every room its own way in. */
function ownDoors(rooms: Room[], out: Opening[], add: (o: Omit<Opening, 'id'>) => void, cfg: DesignConfig) {
  for (const r of rooms.filter((x) => x.kind === 'ensuite')) {
    const beds = rooms.filter((b) => b.storey === r.storey && (b.kind === 'master' || b.kind === 'bedroom') && (shared(r, b)?.to ?? 0) - (shared(r, b)?.from ?? 0) >= cfg.minDoorM + 0.2);
    const own = beds.find((b) => r.name.startsWith(b.name)) ?? beds.find((b) => b.kind === 'master') ?? beds[0]; if (!own) continue;
    const e = shared(r, own)!; if (out.some((o) => o.kind === 'door' && o.storey === r.storey && o.dir === e.dir && Math.abs(o.at - e.at) < 1e-3 && Math.min(o.to, e.to) - Math.max(o.from, e.from) > 0.35)) continue;
    const w = Math.min(cfg.doorM.wet, e.to - e.from - 0.2); const c = (e.from + e.to) / 2;
    add({ storey: r.storey, kind: 'door', dir: e.dir, at: round(e.at, 3), from: round(c - w / 2, 3), to: round(c + w / 2, 3), sillM: 0, headM: cfg.doorHeightM, external: false, roomId: r.id, label: 'Ensuite door' });
  }
}

function connect(rooms: Room[], out: Opening[], add: (o: Omit<Opening, 'id'>) => void, cfg: DesignConfig, brief: DesignBrief) {
  const byId = new Map(rooms.map((r) => [r.id, r]));
  // The room on the other side of each door, worked out once per door (doors are only ever added between passes).
  const acrossCache = new Map<Opening, Room | undefined>();
  const across = (o: Opening): Room | undefined => {
    if (acrossCache.has(o)) return acrossCache.get(o);
    const r = byId.get(o.roomId);
    const x = r ? rooms.find((y) => y.id !== r.id && y.storey === o.storey && (() => {
      const e = shared(r, y);
      return !!e && e.dir === o.dir && Math.abs(e.at - o.at) < 1e-3 && Math.min(e.to, o.to) - Math.max(e.from, o.from) > 0.1;
    })()) : undefined;
    acrossCache.set(o, x);
    return x;
  };
  // Links that need no door: halls open into each other, stairs join the floors and open onto the hall beside them.
  const fixedLinks = new Map<string, Room[]>(rooms.map((r) => [r.id, []]));
  for (const r of rooms) {
    for (const x of rooms) {
      if (x.id === r.id) continue;
      const halls = x.storey === r.storey && openHalls(r, x, brief);
      const stairs = r.kind === 'stair' && x.kind === 'stair' && Math.abs(x.x - r.x) < 1e-3 && Math.abs(x.y - r.y) < 1e-3;
      const stairHall = (r.kind === 'stair' && x.kind === 'corridor' || r.kind === 'corridor' && x.kind === 'stair') && x.storey === r.storey;
      if (stairs || ((halls || stairHall) && shared(r, x)) || openLivingBoundary(r, x, brief, cfg)) fixedLinks.get(r.id)!.push(x);
    }
  }
  for (let pass = 0; pass < 12; pass++) {
    // Doors as links both ways.
    const links = new Map<string, Room[]>();
    const link = (a: Room, b: Room) => { links.set(a.id, [...(links.get(a.id) ?? []), b]); links.set(b.id, [...(links.get(b.id) ?? []), a]); };
    for (const o of out) {
      if (o.kind !== 'door' || o.external) continue;
      const a = byId.get(o.roomId); const b = across(o);
      if (a && b) link(a, b);
    }
    const reach = new Set<string>();
    const queue: Room[] = [];
    const visit = (r?: Room) => { if (r && !reach.has(r.id)) { reach.add(r.id); queue.push(r); } };
    for (const o of out) if (o.kind === 'door' && o.external) visit(byId.get(o.roomId));
    if (!queue.length) return;
    while (queue.length) {
      const r = queue.shift()!;
      for (const x of links.get(r.id) ?? []) visit(x);
      for (const x of fixedLinks.get(r.id) ?? []) visit(x);
    }
    const lost = rooms.filter((r) => !reach.has(r.id) && r.kind !== 'lift');
    if (!lost.length) return;
    let fixed = false;
    for (const r of lost) {
      const len = (x: Room) => { const e = shared(r, x); return e ? e.to - e.from : 0; };
      const rank = (x: Room) => (x.kind === 'corridor' ? 0 : HUBS.includes(x.kind) && x.kind !== 'living' ? 1 : x.kind === 'living' || x.kind === 'stair' ? 2 : 3);
      const host = rooms.filter((x) => x.storey === r.storey && reach.has(x.id) && len(x) >= 1.0 && !['bathroom', 'ensuite', 'wc', 'store', 'master', 'bedroom'].includes(x.kind))
        .sort((p, q) => rank(p) - rank(q) || len(q) - len(p))[0];
      if (!host) continue;
      const e = shared(r, host)!;
      const wide = r.kind === 'corridor' || host.kind === 'corridor' ? Math.min(1.6, e.to - e.from - 0.2) : Math.min(cfg.doorM.internal, e.to - e.from - 0.2);
      const [a, b] = [round((e.from + e.to) / 2 - wide / 2, 3), round((e.from + e.to) / 2 + wide / 2, 3)];
      const owner = r.kind === 'corridor' ? host : r;
      add({ storey: r.storey, kind: 'door', dir: e.dir, at: round(e.at, 3), from: a, to: b, sillM: 0, headM: cfg.doorHeightM, external: false, roomId: owner.id, label: `${r.kind === 'corridor' ? r.name : r.name} opening` });
      fixed = true;
      break;
    }
    if (!fixed) return;
  }
}
