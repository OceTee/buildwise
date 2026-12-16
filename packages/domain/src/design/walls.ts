/** Walls: every room edge unioned per plan line, with the open boundaries between halls and living spaces left out. */

import { isHouse } from '../building';
import { r3 } from '../num';
import { PROBE, key, shared, sharedLength, within } from './geometry';
import type { DesignBrief, DesignConfig, Room, Wall } from './types';

/** Halls run into each other without a wall; outside homes a lobby opens wide onto its corridor. */
export const openHalls = (a: Room, b: Room, brief: DesignBrief) => (a.kind === 'corridor' && b.kind === 'corridor')
  || (((a.kind === 'corridor' && b.kind === 'lobby') || (a.kind === 'lobby' && b.kind === 'corridor')) && !isHouse(brief.type));

/** Adjacent rooms remain named zones, with a continuous floor between the public spaces of the house. */
export function openLivingBoundary(a: Room, b: Room, brief: DesignBrief, cfg: DesignConfig): boolean {
  const outbuilding = (r: Room) => r.block === 'bq' || r.block === 'garden';
  if (!isHouse(brief.type) || a.storey !== b.storey || outbuilding(a) || outbuilding(b)) return false;
  const publicRoom = (r: Room) => r.kind === 'living' || r.kind === 'dining' || r.kind === 'living-kitchen';
  const familyLounge = (r: Room) => r.kind === 'lounge' && /^(?:upstairs |family )?lounge$/i.test(r.name.trim());
  const opensInto = (from: Room, to: Room) => {
    if (from.storey > 0) return familyLounge(from) && to.kind === 'corridor';
    if (brief.kitchen === 'open' && !brief.kitchenWalls && from.kind === 'kitchen') return publicRoom(to);
    return (publicRoom(from) || familyLounge(from))
      && (publicRoom(to) || familyLounge(to) || (to.kind === 'corridor' && (to.name === 'Entrance hall' || to.name === 'Garden hall')));
  };
  // A kitchen is one space with the living rooms beside it and with its store (not a wardrobe), unless walled by request.
  const other = a.kind === 'kitchen' ? b : b.kind === 'kitchen' ? a : null;
  if (other && !brief.kitchenWalls) {
    if (publicRoom(other) || (other.kind === 'lounge' && other.storey === 0)) return sharedLength(a, b) >= 1.2;
    if (other.kind === 'store' && /^(pantry|store|kitchen store)\b/i.test(other.name)) return sharedLength(a, b) >= 0.9;
  }
  if (brief.style === 'classic' && (a.storey > 0 || brief.kitchen !== 'open')) return false;
  const edge = opensInto(a, b) || opensInto(b, a) ? shared(a, b) : null;
  return !!edge && edge.to - edge.from >= cfg.minDoorM;
}

/** One wall per stretch of plan line; a stretch is external when one side has no room of that storey. */
export function wallsFor(rooms: Room[], storeys: number, cfg: DesignConfig, brief: DesignBrief): Wall[] {
  const walls: Wall[] = [];
  for (let s = 0; s < storeys; s++) {
    const here = rooms.filter((x) => x.storey === s);
    const roomAt = (x: number, y: number) => here.find((r) => within(r, x, y));
    const lines = new Map<string, { dir: 'h' | 'v'; at: number; spans: [number, number][] }>();
    const add = (dir: 'h' | 'v', at: number, a: number, b: number) => {
      const k = `${dir}:${key(at)}`;
      (lines.get(k) ?? lines.set(k, { dir, at, spans: [] }).get(k)!).spans.push([Math.min(a, b), Math.max(a, b)]);
    };
    for (const r of here) {
      add('h', r.y, r.x, r.x + r.w); add('h', r.y + r.d, r.x, r.x + r.w);
      add('v', r.x, r.y, r.y + r.d); add('v', r.x + r.w, r.y, r.y + r.d);
    }
    for (const l of lines.values()) {
      // Cut at every span end, keep the pieces some room touches, and classify each by its two sides.
      const cuts = [...new Set(l.spans.flatMap(([a, b]) => [key(a), key(b)]))].sort((p, q) => p - q).map((k) => k / 1000);
      const pieces: { a: number; b: number; external: boolean }[] = [];
      for (let i = 0; i + 1 < cuts.length; i++) {
        const a = cuts[i]!; const b = cuts[i + 1]!; const mid = (a + b) / 2;
        if (!l.spans.some(([p, q]) => p <= mid && q >= mid)) continue;
        const [x1, y1, x2, y2] = l.dir === 'h' ? [mid, l.at - PROBE, mid, l.at + PROBE] : [l.at - PROBE, mid, l.at + PROBE, mid];
        const r1 = roomAt(x1, y1); const r2 = roomAt(x2, y2);
        if (r1 && r2 && (openHalls(r1, r2, brief) || openLivingBoundary(r1, r2, brief, cfg))) continue;
        const external = !(r1 && r2); const last = pieces.at(-1);
        if (last && Math.abs(last.b - a) < 1e-6 && last.external === external) last.b = b;
        else pieces.push({ a, b, external });
      }
      for (const { a, b, external } of pieces) {
        if (b - a >= 0.05) {
          walls.push({ id: `w${walls.length + 1}`, storey: s, dir: l.dir, at: r3(l.at), from: r3(a), to: r3(b),
            thickness: external ? cfg.wallM.external : cfg.wallM.internal, external });
        }
      }
    }
  }
  return walls;
}
