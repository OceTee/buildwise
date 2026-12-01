/** How rooms connect: through a door, an arch, an opening, or no wall at all. */
import type { Design, Opening, Room } from './design';

export type LinkKind = 'door' | 'arch' | 'opening' | 'open' | 'stair';
export interface RoomLink { a: string; b: string; kind: LinkKind }

/** The wall line two rooms on a floor share, and the stretch of it. */
export function sharedEdge(a: Room, b: Room): { dir: 'h' | 'v'; at: number; from: number; to: number } | null {
  if (a.storey !== b.storey) return null;
  const x0 = Math.max(a.x, b.x), x1 = Math.min(a.x + a.w, b.x + b.w), y0 = Math.max(a.y, b.y), y1 = Math.min(a.y + a.d, b.y + b.d);
  if (Math.abs(x1 - x0) < 0.02 && y1 - y0 > 0.3) return { dir: 'v', at: (x0 + x1) / 2, from: y0, to: y1 };
  if (Math.abs(y1 - y0) < 0.02 && x1 - x0 > 0.3) return { dir: 'h', at: (y0 + y1) / 2, from: x0, to: x1 };
  return null;
}
/** How two rooms connect directly, or null when a wall stands between them. */
export function linkBetween(d: Pick<Design, 'openings' | 'walls'>, a: Room, b: Room): LinkKind | null {
  const e = sharedEdge(a, b); if (!e) return null;
  const on = (o: Opening) => o.kind === 'door' && o.storey === a.storey && o.dir === e.dir && Math.abs(o.at - e.at) < 0.02 && Math.min(o.to, e.to) - Math.max(o.from, e.from) > 0.35;
  const doors = d.openings.filter(on); if (doors.length) return doors.some((o) => o.passage === 'arch') ? 'arch' : doors.some((o) => o.passage === 'open') ? 'opening' : 'door';
  const wall = d.walls.filter((w) => w.storey === a.storey && w.dir === e.dir && Math.abs(w.at - e.at) < 0.02).reduce((s, w) => s + Math.max(0, Math.min(w.to, e.to) - Math.max(w.from, e.from)), 0);
  return e.to - e.from - wall >= 0.75 ? 'open' : null;
}
export function roomLinks(d: Design): RoomLink[] {
  const out: RoomLink[] = [];
  d.rooms.forEach((a, i) => d.rooms.slice(i + 1).forEach((b) => {
    if (a.kind === 'stair' && b.kind === 'stair' && Math.abs(a.storey - b.storey) === 1 && Math.abs(a.x - b.x) < 0.3 && Math.abs(a.y - b.y) < 0.3) { out.push({ a: a.id, b: b.id, kind: 'stair' }); return; }
    const k = linkBetween(d, a, b); if (k) out.push({ a: a.id, b: b.id, kind: k });
  }));
  return out;
}
const PUBLIC = new Set(['corridor', 'lobby', 'living', 'lounge', 'dining', 'living-kitchen', 'stair']);
/** What is wrong with how a home's rooms connect, in plain words (empty when nothing is). */
export function linkProblems(d: Design): string[] {
  const links = roomLinks(d); const of = (r: Room) => links.filter((l) => l.a === r.id || l.b === r.id).map((l) => ({ room: d.rooms.find((x) => x.id === (l.a === r.id ? l.b : l.a))!, kind: l.kind })); const out: string[] = [];
  const outside = (r: Room) => d.openings.some((o) => o.external && o.kind === 'door' && o.roomId === r.id);
  for (const r of d.rooms) {
    if (r.block === 'bq' || r.block === 'garden' || r.kind === 'lift') continue; const l = of(r);
    if (!l.length && !outside(r)) { out.push(`${r.name} has no door.`); continue; }
    if (r.kind === 'ensuite' && !l.some((x) => x.room.kind === 'master' || x.room.kind === 'bedroom')) out.push(`${r.name} has no door to its bedroom.`);
    if ((r.kind === 'bathroom' || r.kind === 'wc') && l.length && !l.some((x) => PUBLIC.has(x.room.kind) || x.room.kind === 'kitchen' || x.room.kind === 'laundry') && !outside(r) && !l.every((x) => x.room.kind === 'store')) { const n = d.rooms.filter((x) => x.kind === r.kind).length; if (n > 0) out.push(`${r.name} is reached only through ${l.map((x) => x.room.name).join(' and ')}.`); }
    if ((r.kind === 'bedroom' || r.kind === 'master') && !l.some((x) => PUBLIC.has(x.room.kind) || x.room.kind === 'store' || x.room.kind === 'study') && !outside(r)) out.push(`${r.name} is reached only through ${l.map((x) => x.room.name).join(' and ')}.`);
    if (r.kind === 'kitchen') { const din = d.rooms.find((x) => x.kind === 'dining' && x.storey === r.storey && sharedEdge(r, x) && sharedEdge(r, x)!.to - sharedEdge(r, x)!.from >= 1.2); const k = din ? linkBetween(d, r, din) : 'open'; if (!k) out.push(`${r.name} stands beside the dining room but does not open to it.`); }
  }
  return out;
}
