/** Doors and windows, and the door graph that makes every plan walkable. */

import { isHouse } from '../building';
import { r3, round } from '../num';
import { bends, stretchAt, type Shape } from '../shape';
import { stairOpenings } from '../stairs';
import { longestFirst, outsidePieces, shared, sharedLength, type Edge } from './geometry';
import { WET, type DesignBrief, type DesignConfig, type Opening, type PassageStyle, type Room, type RoomKind, type Wall } from './types';
import { openHalls, openLivingBoundary } from './walls';

export const LIVING_KINDS: ReadonlySet<RoomKind> = new Set(['living', 'living-kitchen', 'lounge', 'dining']);

/** Rooms others may open off when no hallway reaches them, best first. */
const HUBS: RoomKind[] = ['living', 'living-kitchen', 'dining', 'lounge', 'lobby', 'hall', 'open-office', 'restaurant', 'warehouse'];
/** Never a lost room's way in. */
const PRIVATE: RoomKind[] = ['bathroom', 'ensuite', 'wc', 'store', 'master', 'bedroom'];
/** Rooms lit by small high windows only. */
export const HIGH_LIT: ReadonlySet<RoomKind> = new Set(['store', 'stair', 'plant', 'loading', 'laundry']);

type Span = [number, number];
type Add = (o: Omit<Opening, 'id'>) => void;
const centred = (from: number, to: number, w: number) => {
  const c = (from + to) / 2;
  return [r3(c - w / 2), r3(c + w / 2)] as const;
};
const doorOp = (storey: number, e: Pick<Edge, 'dir' | 'at'>, [from, to]: readonly [number, number], headM: number, external: boolean, roomId: string,
  label: string) => ({ storey, kind: 'door' as const, dir: e.dir, at: r3(e.at), from, to, sillM: 0, headM, external, roomId, label });
const clearOf = (from: number, to: number, ops: Opening[], gap: number, min: number) => ops.reduce<Span[]>((free, o) =>
  free.flatMap(([p, q]) => [[p, Math.min(q, o.from - gap)], [Math.max(p, o.to + gap), q]] as Span[]).filter(([p, q]) => q - p >= min), [[from, to]]);

export function openingsFor(rooms: Room[], cfg: DesignConfig, walls: Wall[], brief: DesignBrief): Opening[] {
  const house = isHouse(brief.type);
  const out: Opening[] = [];
  const add: Add = (o) => out.push({ id: `o${out.length + 1}`, ...o });
  const sill = cfg.window.sillM; const head = cfg.window.sillM + cfg.window.heightM;
  const glassHead = Math.max(cfg.doorHeightM, Math.min(2.7, cfg.storeyHeightM - cfg.slabM - 0.3));
  const addWindow = (r: Room, e: Edge, [from, to]: readonly [number, number], sillM: number, headM: number, label: string) =>
    add({ storey: r.storey, kind: 'window', dir: e.dir, at: r3(e.at), from, to, sillM, headM, external: true, roomId: r.id, label });
  const door = (r: Room, e: Edge, w: number, external: boolean, label: string, at: 'centre' | 'end' = 'centre') => {
    const atM = r3(e.at);
    const span = e.to - e.from;
    const neighbour = span >= 2 * cfg.minDoorM + 0.4 && !external && house && r.storey === 0 && rooms.find((other) => {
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
    const [a, b] = passage ? [left, right] : at === 'centre' ? centred(e.from, e.to, width) : [r3(e.to - 0.3 - width), r3(e.to - 0.3)];
    if (!fitsWall(a, b) || (passage && out.some((opening) => opening.storey === r.storey && opening.dir === e.dir && opening.at === atM
      && Math.min(b, opening.to) - Math.max(a, opening.from) > 1e-6))) return;
    const rise = passage === 'arch' ? Math.max(0, Math.min(wide / 4, cfg.storeyHeightM - cfg.slabM - cfg.doorHeightM)) : 0;
    add({
      ...doorOp(r.storey, e, [a, b], cfg.doorHeightM + rise, external, r.id, passage ? `${r.name} ${passage === 'arch' ? 'archway' : 'open passage'}` : label),
      ...(passage ? { passage } : {}), ...(rise > 0 ? { archRiseM: rise } : {}),
    });
  };
  const longest = (es: Edge[]) => [...es].sort(longestFirst)[0];
  const streetward = (es: Edge[]) => es.filter((e) => e.side === 'front').sort((p, q) => p.at - q.at || longestFirst(p, q))[0];
  const outsideOf = new Map(rooms.map((r) => [r.id, outsidePieces(r, rooms)]));
  const courtyard = house && rooms.some((r) => r.kind === 'corridor' && r.glazing === 'full-height');

  for (const r of rooms) {
    const outside = outsideOf.get(r.id)!;
    if (r.kind === 'corridor') {
      const e = longest(outside);
      if (house && r.glazing === 'full-height') {
        // A gallery: glass between piers, wide doors to the court or garden on its longest side.
        const doorsOn = e && e.to - e.from >= 3 ? e : undefined;
        for (const g of outside) {
          const L = g.to - g.from; if (L < 1.4) continue;
          const n = Math.max(1, Math.round(L / 2.5)); const bay = L / n;
          for (let k = 0; k < n; k++) {
            const way = g === doorsOn && k === Math.floor(n / 2) && !(r.name === 'Entrance hall' && g.side === 'front');
            if (way) door(r, { ...g, from: g.from + bay * k, to: g.from + bay * (k + 1) }, Math.min(1.8, bay - 0.4), true, 'Garden doors');
            else addWindow(r, g, centred(g.from + bay * k, g.from + bay * (k + 1), bay - 0.36), 0.05, glassHead, `${r.name} glazed wall`);
          }
        }
      } else if (!house) {
        // Larger buildings: a window every few metres.
        for (const g of outside) {
          const n = Math.floor((g.to - g.from) / 2.4) || (g.to - g.from >= 1 ? 1 : 0); const bay = (g.to - g.from) / n;
          for (let k = 0; k < n; k++) {
            addWindow(r, g, centred(g.from + bay * k, g.from + bay * (k + 1), Math.min(1.5, bay - 0.4)), sill, head, `${r.name} window`);
          }
        }
      } else if (Math.max(r.w, r.d) > 3 && e && e.to - e.from >= 0.9) {
        // No dark passages: a hall over 3 m long gets a window.
        addWindow(r, e, centred(e.from, e.to, Math.min(1.2, e.to - e.from - 0.3)), sill, head, `${r.name} window`);
      }
      continue;
    }
    const same = rooms.filter((o) => o.storey === r.storey && o.id !== r.id);
    const living = r.kind === 'living' || r.kind === 'living-kitchen';
    if (r.kind === 'ensuite') {
      // From the bedroom it is named for, else the master, else any bedroom beside it.
      const owner = same.find((m) => (m.kind === 'master' || m.kind === 'bedroom') && shared(r, m) && r.name.startsWith(m.name))
        ?? same.find((m) => m.kind === 'master' && shared(r, m)) ?? same.find((m) => m.kind === 'bedroom' && shared(r, m));
      if (owner) door(r, shared(r, owner)!, cfg.doorM.wet, false, 'Ensuite door');
    } else if (r.kind !== 'stair' && r.kind !== 'lift') {
      const len = (o: Room) => sharedLength(r, o);
      const hall = r.kind === 'lobby' && !house && same.some((c) => c.kind === 'corridor' && shared(r, c)) ? undefined
        : same.find((c) => c.kind === 'corridor' && len(c) >= 1)
          ?? (house ? undefined : same.find((c) => c.kind === 'lobby' && r.kind !== 'lobby' && len(c) >= 1));
      // A pantry or wardrobe (or a store off no hall) opens from the kitchen or bedroom it serves.
      const annex = /^(Wardrobe|Walk-in wardrobe|Pantry)$/.test(r.name);
      const owner = r.kind === 'store' && (annex || !hall)
        ? same.filter((h) => (h.kind === 'kitchen' || h.kind === 'master' || h.kind === 'bedroom') && h.block === r.block && len(h) >= 1)
          .sort((p, q) => (q.kind === 'kitchen' ? 1 : 0) - (p.kind === 'kitchen' ? 1 : 0) || len(q) - len(p))[0]
        : undefined;
      // A kitchen opens from the dining room before any hall (guests at the door never look into it).
      const servery = r.kind === 'kitchen' ? same.find((h) => h.kind === 'dining' && len(h) >= 1.2) : undefined;
      // Else a hall, a living space, a wet room's bedroom, or its stair (a terrace house upstairs).
      const via = owner && (annex || !hall) ? owner : servery ?? hall
        ?? (living ? undefined : HUBS.map((k) => same.find((h) => h.kind === k && h.block === r.block && shared(r, h))).find(Boolean))
        ?? (WET.has(r.kind) ? same.find((h) => (h.kind === 'bedroom' || h.kind === 'master') && h.block === r.block && shared(r, h)) : undefined)
        ?? (r.storey > 0 ? same.find((st) => st.kind === 'stair' && shared(r, st)) : undefined);
      if (r.kind === 'store' && same.some((k) => k.kind === 'kitchen' && openLivingBoundary(r, k, brief, cfg))) { /* none */ }
      else if (via) {
        door(r, shared(r, via)!, WET.has(r.kind) ? cfg.doorM.wet : cfg.doorM.internal, false, via === servery ? 'Kitchen to dining door' : `${r.name} door`);
      } else if (!living && r.storey === 0) {
        const e = streetward(outside) ?? longest(outside);
        if (e) door(r, e, cfg.doorM.external, true, `${r.name} entrance`);
      }
    }
    if (r.storey === 0 && living) {
      // An entrance hall on the street takes the front door: the visitor arrives in a hall, not the lounge.
      const entry = rooms.find((c) => c.kind === 'corridor' && c.storey === 0 && c.name === 'Entrance hall' && !!streetward(outsideOf.get(c.id)!));
      if (entry && !out.some((o) => o.label === 'Front door')) {
        const side = cfg.entrySide
          ? outsideOf.get(entry.id)!.filter((x) => x.dir === 'v' && x.to - x.from >= cfg.doorM.entrance + 0.4).sort(longestFirst)[0] : undefined;
        const e = side ?? streetward(outsideOf.get(entry.id)!)!;
        door(entry, e, Math.min(cfg.doorM.entrance, e.to - e.from - 0.2), true, 'Front door');
      }
      // Else the living room's street side, its hall, a street hall elsewhere (a pavilion plan), any outside wall.
      const front = entry ? undefined : streetward(outside);
      const hall = rooms.find((c) => c.kind === 'corridor' && c.storey === 0 && c.block === r.block)
        ?? rooms.find((c) => c.kind === 'corridor' && c.storey === 0 && !!streetward(outsideOf.get(c.id)!));
      const hallFront = hall && streetward(outsideOf.get(hall.id)!);
      if (entry) { /* the entrance hall has the front door */ }
      else if (front) door(r, front, cfg.doorM.entrance, true, 'Front door');
      else if (hall && hallFront) door(hall, hallFront, Math.min(cfg.doorM.entrance, hall.w - 0.2), true, 'Front door');
      else if (outside.length) door(r, longest(outside)!, cfg.doorM.entrance, true, 'Front door');
      // Still no door: wide off the dining room or lounge.
      const hub = !out.some((o) => o.roomId === r.id && o.kind === 'door') && same.find((h) => (h.kind === 'dining' || h.kind === 'lounge') && shared(r, h));
      const e = hub && shared(r, hub)!;
      if (e && e.to - e.from >= 1.4) door(r, e, Math.min(2.4, e.to - e.from - 0.4), false, `${r.name} opening`);
    }
    if (r.kind === 'kitchen') {
      const dining = same.find((h) => h.kind === 'dining' && shared(r, h));
      const e = dining && shared(r, dining)!;
      if (e && e.to - e.from >= 1.2 && !out.some((o) => o.roomId === r.id && o.kind === 'door' && Math.abs(o.at - e.at) < 1e-6 && o.dir === e.dir)) {
        door(r, e, cfg.doorM.internal, false, 'Kitchen to dining door');
      }
    }
    if (r.storey === 0 && living && courtyard) {
      const back = longest(outside.filter((e) => e.side === 'rear'));
      if (back && back.to - back.from >= 3) door(r, back, 1.8, true, 'Garden doors', 'end');
    }
    if (r.storey === 0 && r.kind === 'kitchen') {
      const side = longest(outside.filter((e) => e.side !== 'front'));
      if (side && side.to - side.from >= cfg.doorM.external + 2.1) door(r, side, cfg.doorM.external, true, 'Kitchen door', 'end');
    }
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
      for (const e of stairOpenings(rooms, r, cfg.storeyHeightM)) {
        const w = Math.min(e.to - e.from - 0.1, 2.2); const [a, b] = centred(e.from, e.to, w); const at = r3(e.at);
        const onLine = (k: Wall | Opening) => k.storey === e.storey && k.dir === e.dir && Math.abs(k.at - at) < 1e-6;
        const wall = walls.some((k) => onLine(k) && k.from <= a + 1e-6 && k.to >= b - 1e-6);
        if (wall && w >= 0.6 && !out.some((o) => onLine(o) && Math.min(b, o.to) - Math.max(a, o.from) > 1e-6)) {
          add({ ...doorOp(e.storey, e, [a, b], cfg.doorHeightM, false, r.id, 'Stair opening'), passage: 'open' });
        }
      }
    }
    if (r.kind === 'lift' || r.kind === 'cinema') continue;
    // Wet rooms get a small high window; habitable rooms enough glass for daylight.
    const sorted = [...outside].sort(longestFirst);
    if (!sorted.length) continue;
    if (WET.has(r.kind) || HIGH_LIT.has(r.kind) || r.kind === 'warehouse') {
      const e = sorted[0]!;
      const w = Math.min(cfg.window.wetWidthM, e.to - e.from - 0.3);
      if (w >= 0.3) addWindow(r, e, centred(e.from, e.to, w), cfg.window.wetSillM, cfg.window.wetSillM + cfg.window.wetHeightM, `${r.name} window`);
      continue;
    }
    let needM2 = (r.w * r.d * cfg.minWindowPctOfFloor) / 100;
    // Then a smaller window on another wall, for cross-ventilation.
    let crossDone = false;
    for (const e of sorted) {
      if (needM2 <= 0 && crossDone) break;
      const onWall = (o: Opening) => o.storey === r.storey && o.dir === e.dir && Math.abs(o.at - e.at) < 1e-6;
      // The longest stretch clear of doors, with 0.3 m returns.
      const span = clearOf(e.from + 0.3, e.to - 0.3, out.filter((o) => o.kind === 'door' && onWall(o)), 0.3, 0.6)
        .sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]))[0];
      if (!span || span[1] - span[0] < 0.4) continue;
      const want = needM2 > 0 ? Math.max(0.9, Math.ceil((needM2 / cfg.window.heightM) * 10 * 1.2) / 10) : 0.9;
      const g = out.some((o) => o.roomId === r.id && o.kind === 'window') ? 'standard' : r.glazing ?? 'standard';
      const len = span[1] - span[0];
      const w = g === 'full-height' ? Math.min(len, Math.max(want, 2.4, round(len * 0.7, 1)))
        : g === 'large' ? Math.min(len, Math.max(want, 1.8, round(len * 0.55, 1))) : Math.min(len, want);
      const [sillM, headM] = g === 'full-height' ? [0.05, glassHead] : g === 'large' ? [0.6, 2.4] : [sill, head];
      if (needM2 <= 0 && out.some((o) => o.roomId === r.id && o.kind === 'window' && onWall(o))) continue;
      addWindow(r, e, centred(span[0], span[1], w), sillM, headM, g === 'full-height' ? `${r.name} glazed wall` : `${r.name} window`);
      if (needM2 <= 0) crossDone = true;
      needM2 -= w * (headM - sillM);
    }
  }
  connect(rooms, out, add, cfg, brief);
  if (house) ownDoors(rooms, out, add, cfg);
  // Larger buildings: a main entrance into the lobby, else the corridor, of every separate building.
  const groupOf = (b: string) => (/^[ab]b\d+$/.test(b) ? b[0]! : 'main');
  for (const g of house ? [] : new Set(rooms.filter((r) => r.storey === 0).map((r) => groupOf(r.block)))) {
    const mine = (r: Room) => groupOf(r.block) === g;
    if (out.some((o) => (o.label === 'Front door' || o.label === 'Main entrance') && rooms.some((r) => r.id === o.roomId && mine(r)))) continue;
    for (const kind of ['lobby', 'corridor']) {
      const r = rooms.find((x) => x.storey === 0 && x.kind === kind && mine(x));
      if (!r) continue;
      const outside = outsideOf.get(r.id)!;
      const side = cfg.entrySide ? outside.filter((x) => x.dir === 'v' && x.to - x.from >= 1.4).sort(longestFirst)[0] : undefined;
      const e = side ?? streetward(outside) ?? longest(outside);
      if (e && e.to - e.from >= 1.2) { door(r, e, Math.min(1.8, e.to - e.from - 0.2), true, 'Main entrance'); break; }
    }
  }
  return clearOfDoors(out, rooms, outsideOf);
}

/** Openings on a bent wall at their true width (drawn wider where the plan is squeezed). */
export function trueOpenings(ops: Opening[], shape: Shape | undefined, walls: Wall[]): Opening[] {
  if (!bends(shape)) return ops;
  return ops.map((o) => {
    if (o.dir !== 'h') return o;
    const k = stretchAt(shape, o.at); if (k >= 1) return o; // a wall stretched by the bend only has wider glass
    const w = walls.find((x) => x.storey === o.storey && x.dir === 'h' && Math.abs(x.at - o.at) < 1e-3 && x.from <= o.from + 1e-3 && x.to >= o.to - 1e-3);
    const others = ops.filter((p) => p !== o && p.storey === o.storey && p.dir === 'h' && Math.abs(p.at - o.at) < 1e-3);
    const lo = Math.max(w ? w.from + 0.12 : o.from, ...others.filter((p) => p.to <= o.from + 1e-6).map((p) => p.to + 0.15));
    const hi = Math.min(w ? w.to - 0.12 : o.to, ...others.filter((p) => p.from >= o.to - 1e-6).map((p) => p.from - 0.15));
    const c = (o.from + o.to) / 2, want = (o.to - o.from) / k;
    const from = Math.max(lo, Math.min(c - want / 2, hi - want)), to = Math.min(hi, Math.max(c + want / 2, lo + want));
    return to - from > 0.2 ? { ...o, from: r3(from), to: r3(to) } : o;
  });
}

/** A window by an external door (a hall may get its window before the front door) moves to the longest clear stretch, or goes. */
function clearOfDoors(out: Opening[], rooms: Room[], outsideOf: Map<string, Edge[]>): Opening[] {
  const gap = 0.15;
  const clash = (a: Opening, b: Opening) => a !== b && a.storey === b.storey && a.dir === b.dir && Math.abs(a.at - b.at) < 1e-6
    && Math.min(a.to, b.to) - Math.max(a.from, b.from) > -gap + 1e-6;
  const kept = [...out];
  for (const w of out) {
    if (w.kind !== 'window' || !kept.some((o) => o.kind === 'door' && o.external && clash(w, o))) continue;
    const room = rooms.find((r) => r.id === w.roomId);
    const others = kept.filter((o) => o !== w && o.storey === w.storey);
    let best: { e: Edge; from: number; to: number } | null = null;
    for (const e of room ? outsideOf.get(room.id) ?? [] : []) {
      const free = clearOf(e.from + 0.2, e.to - 0.2, others.filter((o) => o.dir === e.dir && Math.abs(o.at - e.at) < 1e-3), gap, 0.45);
      for (const [p, q] of free) if (q - p >= 0.45 && (!best || q - p > best.to - best.from)) best = { e, from: p, to: q };
    }
    if (!best) { kept.splice(kept.indexOf(w), 1); continue; }
    const [from, to] = centred(best.from, best.to, Math.min(w.to - w.from, best.to - best.from));
    kept[kept.indexOf(w)] = { ...w, dir: best.e.dir, at: r3(best.e.at), from, to };
  }
  return kept;
}

/** Every bathroom that belongs to a bedroom has its door to that bedroom. */
function ownDoors(rooms: Room[], out: Opening[], add: Add, cfg: DesignConfig) {
  for (const r of rooms.filter((x) => x.kind === 'ensuite')) {
    const beds = rooms.filter((b) => b.storey === r.storey && (b.kind === 'master' || b.kind === 'bedroom') && sharedLength(r, b) >= cfg.minDoorM + 0.2);
    const own = beds.find((b) => r.name.startsWith(b.name)) ?? beds.find((b) => b.kind === 'master') ?? beds[0]; if (!own) continue;
    const e = shared(r, own)!;
    if (out.some((o) => o.kind === 'door' && o.storey === r.storey && o.dir === e.dir && Math.abs(o.at - e.at) < 1e-3
      && Math.min(o.to, e.to) - Math.max(o.from, e.from) > 0.35)) continue;
    add(doorOp(r.storey, e, centred(e.from, e.to, Math.min(cfg.doorM.wet, e.to - e.from - 0.2)), cfg.doorHeightM, false, r.id, 'Ensuite door'));
  }
}

/** The door graph: walks from the entrances through doors, open halls and stairs, and gives any room it cannot reach a door to a reachable neighbour. */
function connect(rooms: Room[], out: Opening[], add: Add, cfg: DesignConfig, brief: DesignBrief) {
  const byId = new Map(rooms.map((r) => [r.id, r]));
  // Cached: doors are only ever added between passes.
  const acrossCache = new Map<Opening, Room | undefined>();
  const across = (o: Opening): Room | undefined => {
    if (acrossCache.has(o)) return acrossCache.get(o);
    const r = byId.get(o.roomId);
    const x = r && rooms.find((y) => {
      const e = y.id !== r.id && y.storey === o.storey && shared(r, y);
      return !!e && e.dir === o.dir && Math.abs(e.at - o.at) < 1e-3 && Math.min(e.to, o.to) - Math.max(e.from, o.from) > 0.1;
    });
    acrossCache.set(o, x);
    return x;
  };
  // Links that need no door: open halls, stairs between floors and onto their hall.
  const fixedLinks = new Map<string, Room[]>(rooms.map((r) => [r.id, rooms.filter((x) => {
    if (x.id === r.id) return false;
    const halls = x.storey === r.storey && openHalls(r, x, brief);
    const stairs = r.kind === 'stair' && x.kind === 'stair' && Math.abs(x.x - r.x) < 1e-3 && Math.abs(x.y - r.y) < 1e-3;
    const stairHall = ((r.kind === 'stair' && x.kind === 'corridor') || (r.kind === 'corridor' && x.kind === 'stair')) && x.storey === r.storey;
    return stairs || ((halls || stairHall) && !!shared(r, x)) || openLivingBoundary(r, x, brief, cfg);
  })]));
  for (let pass = 0; pass < 12; pass++) {
    const links = new Map<string, Room[]>();
    const linkTo = (a: Room, b: Room) => (links.get(a.id) ?? links.set(a.id, []).get(a.id)!).push(b);
    for (const o of out) {
      const a = o.kind === 'door' && !o.external && byId.get(o.roomId); const b = a && across(o);
      if (a && b) { linkTo(a, b); linkTo(b, a); }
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
    const fixed = lost.some((r) => {
      const len = (x: Room) => sharedLength(r, x);
      const rank = (x: Room) => (x.kind === 'corridor' ? 0
        : HUBS.includes(x.kind) && x.kind !== 'living' ? 1 : x.kind === 'living' || x.kind === 'stair' ? 2 : 3);
      const host = rooms.filter((x) => x.storey === r.storey && reach.has(x.id) && len(x) >= 1.0 && !PRIVATE.includes(x.kind))
        .sort((p, q) => rank(p) - rank(q) || len(q) - len(p))[0];
      if (!host) return false;
      const e = shared(r, host)!;
      const wide = Math.min(r.kind === 'corridor' || host.kind === 'corridor' ? 1.6 : cfg.doorM.internal, e.to - e.from - 0.2);
      add(doorOp(r.storey, e, centred(e.from, e.to, wide), cfg.doorHeightM, false, (r.kind === 'corridor' ? host : r).id, `${r.name} opening`));
      return true;
    });
    if (!fixed) return;
  }
}
