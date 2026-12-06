/** Walls: every room edge unioned per plan line, with the open boundaries between halls and living spaces left out. */

import { isHouse } from '../building';
import { round } from '../num';
import { PROBE, key, shared, sharedLength, within } from './geometry';
import type { DesignBrief, DesignConfig, Room, Wall } from './types';

/** Halls run into each other without a wall; in a building that is not a home, a lobby opens wide onto its corridor. */
export const openHalls = (a: Room, b: Room, brief: DesignBrief) =>
  (a.kind === 'corridor' && (b.kind === 'corridor' || (b.kind === 'lobby' && !isHouse(brief.type))))
  || (a.kind === 'lobby' && b.kind === 'corridor' && !isHouse(brief.type));

/** A store that serves the kitchen it stands beside (not a wardrobe or a linen store). */
const kitchenStore = (r: Room) => r.kind === 'store' && /^(pantry|store|kitchen store)\b/i.test(r.name);

/** Adjacent rooms remain named zones, with a continuous floor between the public spaces of the house. */
export function openLivingBoundary(a: Room, b: Room, brief: DesignBrief, cfg: DesignConfig): boolean {
  const outbuilding = (r: Room) => r.block === 'bq' || r.block === 'garden';
  if (!isHouse(brief.type) || a.storey !== b.storey || outbuilding(a) || outbuilding(b)) return false;
  const publicRoom = (r: Room) => r.kind === 'living' || r.kind === 'dining' || r.kind === 'living-kitchen';
  const entry = (r: Room) => r.kind === 'corridor' && (r.name === 'Entrance hall' || r.name === 'Garden hall');
  const kitchen = (r: Room) => brief.kitchen === 'open' && !brief.kitchenWalls && r.kind === 'kitchen';
  const familyLounge = (r: Room) => r.kind === 'lounge' && /^(?:upstairs |family )?lounge$/i.test(r.name.trim());
  const opensInto = (from: Room, to: Room) => {
    if (from.storey > 0) return familyLounge(from) && to.kind === 'corridor';
    if (kitchen(from)) return publicRoom(to);
    return (publicRoom(from) || familyLounge(from)) && (publicRoom(to) || familyLounge(to) || entry(to));
  };
  // A kitchen beside the living, dining or lounge is one space with it, and its store is part of the kitchen: no walls
  // between them, unless they asked for a kitchen behind its own walls.
  const food = a.kind === 'kitchen' ? [a, b] as const : b.kind === 'kitchen' ? [b, a] as const : null;
  if (food && !brief.kitchenWalls) {
    const len = sharedLength(a, b);
    if (publicRoom(food[1]) || (food[1].kind === 'lounge' && food[1].storey === 0)) return len >= 1.2;
    if (kitchenStore(food[1])) return len >= 0.9;
  }
  if (brief.style === 'classic' && (a.storey > 0 || brief.kitchen !== 'open')) return false;
  const edge = opensInto(a, b) || opensInto(b, a) ? shared(a, b) : null;
  return !!edge && edge.to - edge.from >= cfg.minDoorM;
}

/**
 * Unions every room edge per plan line, so a wall shared by two rooms is one wall. A stretch of wall is external
 * when one side of it is open air (no room of that storey), which works for any arrangement of wings.
 */
export function wallsFor(rooms: Room[], storeys: number, cfg: DesignConfig, brief: DesignBrief): Wall[] {
  const walls: Wall[] = [];
  let n = 0;
  for (let s = 0; s < storeys; s++) {
    const here = rooms.filter((x) => x.storey === s);
    const roomAt = (x: number, y: number) => here.find((r) => within(r, x, y));
    const lines = new Map<string, { dir: 'h' | 'v'; at: number; spans: [number, number][] }>();
    const add = (dir: 'h' | 'v', at: number, a: number, b: number) => {
      const k = `${dir}:${key(at)}`;
      const l = lines.get(k) ?? { dir, at, spans: [] };
      l.spans.push([Math.min(a, b), Math.max(a, b)]);
      lines.set(k, l);
    };
    for (const r of here) {
      add('h', r.y, r.x, r.x + r.w); add('h', r.y + r.d, r.x, r.x + r.w);
      add('v', r.x, r.y, r.y + r.d); add('v', r.x + r.w, r.y, r.y + r.d);
    }
    for (const l of lines.values()) {
      // Cut the line at every span end, keep the pieces some room touches, and classify each by its two sides.
      const cuts = [...new Set(l.spans.flatMap(([a, b]) => [key(a), key(b)]))].sort((p, q) => p - q).map((k) => k / 1000);
      const pieces: { a: number; b: number; external: boolean }[] = [];
      for (let i = 0; i + 1 < cuts.length; i++) {
        const a = cuts[i]!; const b = cuts[i + 1]!;
        const mid = (a + b) / 2;
        if (!l.spans.some(([p, q]) => p <= mid && q >= mid)) continue;
        const [x1, y1, x2, y2] = l.dir === 'h' ? [mid, l.at - PROBE, mid, l.at + PROBE] : [l.at - PROBE, mid, l.at + PROBE, mid];
        const room1 = roomAt(x1, y1);
        const room2 = roomAt(x2, y2);
        const external = !(room1 && room2);
        if (room1 && room2 && (openHalls(room1, room2, brief) || openLivingBoundary(room1, room2, brief, cfg))) continue;
        const last = pieces[pieces.length - 1];
        if (last && Math.abs(last.b - a) < 1e-6 && last.external === external) last.b = b;
        else pieces.push({ a, b, external });
      }
      for (const p of pieces) {
        if (p.b - p.a < 0.05) continue;
        walls.push({
          id: `w${++n}`, storey: s, dir: l.dir, at: round(l.at, 3), from: round(p.a, 3), to: round(p.b, 3),
          thickness: p.external ? cfg.wallM.external : cfg.wallM.internal, external: p.external,
        });
      }
    }
  }
  return walls;
}
