/** How rooms connect: through a door, an arch, an opening, or no wall at all. */
import type { Design, Opening, Room, RoomKind } from './design';
import { lap } from './geom';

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
/** The house's own bedrooms: the boys' quarters and a garden building are not counted. */
export const mainBedrooms = (d: Pick<Design, 'rooms'>): Room[] => d.rooms.filter((r) => (r.kind === 'bedroom' || r.kind === 'master') && r.block !== 'bq' && r.block !== 'garden');
/** "4 bedrooms + BQ, all with their own bathroom": the house's bedrooms, with the boys' quarters named apart. */
export function bedroomLine(d: Pick<Design, 'rooms' | 'openings' | 'blocks'>): string {
  const beds = mainBedrooms(d); if (!beds.length) return '';
  const own = beds.filter((r) => d.rooms.some((e) => e.kind === 'ensuite' && doorBetween(d.openings, e, r))).length;
  const bq = d.blocks.some((b) => b.id === 'bq') ? ' + BQ' : '';
  return `${beds.length} bedroom${beds.length === 1 ? '' : 's'}${bq}, ${own >= beds.length ? (beds.length === 1 ? 'with its own bathroom' : 'all with their own bathroom') : `${own} with their own bathroom`}`;
}
/** A door (or opening) on a floor standing in a shared wall `e`, at least 0.35 m of it within the shared stretch. */
const doorOn = (o: Opening, storey: number, e: NonNullable<ReturnType<typeof sharedEdge>>) =>
  o.kind === 'door' && o.storey === storey && o.dir === e.dir && Math.abs(o.at - e.at) < 0.02 && Math.min(o.to, e.to) - Math.max(o.from, e.from) > 0.35;
/** Whether a door (or opening) stands in the wall two rooms share. */
export function doorBetween(openings: Opening[], a: Room, b: Room): boolean {
  const e = sharedEdge(a, b);
  return !!e && openings.some((o) => doorOn(o, a.storey, e));
}
/** How two rooms connect directly, or null when a wall stands between them. */
export function linkBetween(d: Pick<Design, 'openings' | 'walls'>, a: Room, b: Room): LinkKind | null {
  const e = sharedEdge(a, b); if (!e) return null;
  const doors = d.openings.filter((o) => doorOn(o, a.storey, e));
  if (doors.length) return doors.some((o) => o.passage === 'arch') ? 'arch' : doors.some((o) => o.passage === 'open') ? 'opening' : 'door';
  const wall = d.walls.filter((w) => w.storey === a.storey && w.dir === e.dir && Math.abs(w.at - e.at) < 0.02).reduce((s, w) => s + lap(w.from, w.to, e.from, e.to), 0);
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
  const links = roomLinks(d);
  const of = (r: Room) => links.filter((l) => l.a === r.id || l.b === r.id).map((l) => ({ room: d.rooms.find((x) => x.id === (l.a === r.id ? l.b : l.a))!, kind: l.kind }));
  const out: string[] = [];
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

/** Rooms people may walk through to reach another in a public building. */
const THROUGH: ReadonlySet<RoomKind> = new Set(['corridor', 'stair', 'lift', 'lobby', 'hall', 'restaurant', 'warehouse', 'living-kitchen', 'living', 'lounge', 'library']);
/** Upstairs, and for these at any level, a door to the open air is not the way in. */
const INSIDE_ONLY: ReadonlySet<RoomKind> = new Set(['consult', 'ward', 'lab', 'meeting']);
/**
 * In a building that is not a home: every room is reached from the entrance by halls, lobbies, stairs and the like, never
 * through a room that belongs to someone else (a classroom through a classroom, a guest room through an office).
 */
export function accessProblems(d: Design): string[] {
  if (d.brief.type === 'terrace') return []; // each house in a row has its own door
  const rooms = d.rooms.filter((r) => r.kind !== 'lift'); const links = new Map(rooms.map((r) => [r.id, [] as Room[]]));
  for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) if (rooms[i]!.storey === rooms[j]!.storey && linkBetween(d, rooms[i]!, rooms[j]!)) { links.get(rooms[i]!.id)!.push(rooms[j]!); links.get(rooms[j]!.id)!.push(rooms[i]!); }
  // A stair joins the floors.
  const stairs = rooms.filter((r) => r.kind === 'stair');
  for (const a of stairs) for (const b of stairs) if (b.storey === a.storey + 1 && Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) > 0.5) { links.get(a.id)!.push(b); links.get(b.id)!.push(a); }
  const outside = new Set(d.openings.filter((o) => o.external && o.kind === 'door' && o.storey === 0).map((o) => o.roomId));
  const seen = new Set<string>(); const q: Room[] = [];
  for (const r of rooms) if (outside.has(r.id) && (THROUGH.has(r.kind) || /reception|entrance|lobby/i.test(r.name))) { seen.add(r.id); q.push(r); }
  for (let i = 0; i < q.length; i++) if (THROUGH.has(q[i]!.kind) || /reception|entrance|lobby|waiting/i.test(q[i]!.name)) for (const n of links.get(q[i]!.id)!) if (!seen.has(n.id)) { seen.add(n.id); q.push(n); }
  return rooms.filter((r) => !seen.has(r.id) && !(outside.has(r.id) && r.storey === 0 && !INSIDE_ONLY.has(r.kind)) && r.kind !== 'store' && r.kind !== 'ensuite').map((r) => {
    const via = links.get(r.id)!.find((n) => !THROUGH.has(n.kind));
    return via ? `${r.name} (floor ${r.storey}) is reached only through ${via.name}: give it its own door onto a corridor, lobby or hall.` : `Nobody can get to ${r.name} (floor ${r.storey}): put it against a corridor, lobby or hall that leads to the entrance or the stair.`;
  });
}
