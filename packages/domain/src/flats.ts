/**
 * Inside a flat. A block of flats is planned as whole flats along a corridor; this plans one of them: the living room,
 * bedrooms and studies along the outside wall (so every one has a window), a short hall behind them, and the kitchen,
 * bathrooms and stores on the corridor side. The same arithmetic says how long a flat's outside wall must be, so the
 * block is planned with flats its rooms really fit into.
 */
import type { Block, Design, DesignBrief, DesignConfig, Opening, Room, RoomKind } from './design';
import { DEFAULT_DESIGN_CONFIG, ENGINE, assembleFromRooms, normaliseBrief } from './design';
import { roomCount } from './home-rooms';
import { r2 } from './num';

type FlatBrief = Pick<DesignBrief, 'bedrooms' | 'study' | 'store' | 'features' | 'guestWc' | 'ensuite' | 'kitchen' | 'counts'>;
interface Piece { kind: RoomKind; name: string; w: number }

const HALL = 1.2, ENTRY = 1.4, PAST = 1.35;

/** The rooms of a flat with the least width each needs along the wall. */
function piecesOf(b: FlatBrief) {
  const open = b.kitchen === 'open'; const beds = Math.max(1, b.bedrooms);
  const living: Piece = open ? { kind: 'living-kitchen', name: 'Living, dining and kitchen', w: 4.2 } : { kind: 'living', name: 'Living and dining', w: beds > 2 ? 4.3 : 3.9 };
  const lit: Piece[] = [
    ...Array.from({ length: roomCount(b, 'study') }, (_, i): Piece => ({ kind: 'study', name: i ? `Study ${i + 1}` : 'Study', w: 2.15 })),
    ...Array.from({ length: beds - 1 }, (_, i): Piece => ({ kind: 'bedroom', name: `Bedroom ${i + 2}`, w: 2.75 })),
  ];
  const master: Piece = { kind: 'master', name: 'Master bedroom', w: 3.2 };
  const sharing = beds - (b.ensuite ? 1 : 0); const baths = sharing > 0 ? Math.max(1, Math.ceil(sharing / 3)) : 0;
  const wet: Piece[] = [
    ...(b.guestWc || !baths ? [{ kind: 'wc' as const, name: 'Guest WC', w: 1.1 }] : []),
    ...Array.from({ length: baths }, (_, i): Piece => ({ kind: 'bathroom', name: baths > 1 ? `Bathroom ${i + 1}` : 'Bathroom', w: 1.7 })),
    // Beside a separate kitchen the store is its pantry, behind the living room.
    ...(b.store && open ? [{ kind: 'store' as const, name: 'Store', w: 1.2 }] : []),
  ];
  return { living, lit, master, wet, open };
}
const widthOf = (xs: Piece[]) => xs.reduce((s, x) => s + x.w, 0);

/** The outside wall a flat like this needs (m). */
export function flatFrontM(b: FlatBrief): number {
  const p = piecesOf(b); const own = b.ensuite ? PAST : 0;
  return r2(Math.max(p.living.w + widthOf(p.lit) + p.master.w, p.living.w + ENTRY + widthOf(p.wet) + p.master.w - own));
}

/** One flat, `L` m along its outside wall (the bottom of the plan) and `D` m deep, as a small design to draw and furnish; null when the rooms do not fit. */
export function flatPlan(briefIn: DesignBrief, L: number, D: number, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Design | null {
  const p = piecesOf(briefIn); const Do = r2(Math.min(4.4, Math.max(3.4, D * 0.44))); const Di = r2(D - Do - HALL);
  if (Di < 1.8 || L < flatFrontM(briefIn) - 0.01) return null;
  // Spare length goes to the living room first, then the bedrooms.
  const spare = L - (p.living.w + widthOf(p.lit) + p.master.w); const toLiving = Math.min(1.6, spare * 0.5); const each = (spare - toLiving) / (p.lit.length + 1);
  let wl = r2(p.living.w + toLiving), wm = r2(p.master.w + Math.min(1.2, each));
  // The corridor side needs its length too: the spare goes back to it, the master's first.
  let over = wl + ENTRY + widthOf(p.wet) + wm - (briefIn.ensuite ? PAST : 0) - L;
  if (over > 0) { const m = Math.min(over, wm - p.master.w); wm = r2(wm - m); over -= m; }
  if (over > 0) wl = r2(wl - Math.min(over, wl - p.living.w));
  const rooms: Omit<Room, 'id' | 'block' | 'storey'>[] = []; const put = (kind: RoomKind, name: string, x: number, y: number, w: number, d: number) => rooms.push({ kind, name, x: r2(x), y: r2(y), w: r2(w), d: r2(d) });
  if (p.open) put('living-kitchen', p.living.name, 0, 0, wl, D);
  else {
    put('living', p.living.name, 0, 0, wl, Do + HALL);
    const kw = r2(Math.min(wl, Math.max(2.4, Math.min(3.6, 9.5 / Di)), briefIn.store ? wl - 1.2 : wl)); const rest = r2(wl - kw);
    put('kitchen', 'Kitchen', 0, Do + HALL, rest >= 1.1 ? kw : wl, Di); if (rest >= 1.1) put('store', 'Pantry', kw, Do + HALL, rest, Di);
  }
  const litW = L - wl - wm; let x = wl; const k = p.lit.length ? litW / widthOf(p.lit) : 1;
  // Without a room between the living room and the master, the hall's own length of outside wall is the master's.
  p.lit.forEach((q, i) => { const w = i === p.lit.length - 1 ? r2(L - wm - x) : r2(q.w * k); put(q.kind, q.name, x, 0, w, Do); x = r2(x + w); });
  const mx = p.lit.length ? r2(L - wm) : wl; put('master', 'Master bedroom', mx, 0, L - mx, Do);
  const end = briefIn.ensuite ? r2(L - wm + PAST) : L;
  put('corridor', 'Hall', wl, Do, end - wl, HALL);
  if (briefIn.ensuite) put('ensuite', 'Ensuite', end, Do, L - end, HALL + Di);
  put('corridor', 'Entrance', wl, Do + HALL, ENTRY, Di);
  let ix = r2(wl + ENTRY); const room = end - ix; if (room < widthOf(p.wet) - 0.02) return null;
  const f = p.wet.length ? Math.min(1.45, room / widthOf(p.wet)) : 1; const left = room - widthOf(p.wet) * f;
  p.wet.forEach((q, i) => { const w = r2(q.w * f); put(q.kind, q.name, ix, Do + HALL, i === p.wet.length - 1 && left < 1.8 ? end - ix : w, Di); ix = r2(ix + w); });
  if (left >= 1.8) {
    const lw = left > 4.4 ? 2.4 : end - ix; put('laundry', 'Laundry', ix, Do + HALL, lw, Di);
    if (left > 4.4) put('store', 'Box room', r2(ix + lw), Do + HALL, end - ix - lw, Di);
  }
  const M = 3; const block: Block = { id: 'flat', name: 'Flat', kind: 'house', storeys: 1, x: M, y: M, w: L, d: D, ridge: 'x' };
  const placed: Room[] = rooms.map((q, i) => ({ ...q, id: `f${i + 1}`, block: 'flat', storey: 0, x: r2(q.x + M), y: r2(q.y + M) }));
  const brief = normaliseBrief({ ...briefIn, type: 'bungalow', storeys: 1, parking: 0, bq: false, site: undefined });
  const d = assembleFromRooms({ widthM: L + 2 * M, depthM: D + 2 * M }, brief, [block], placed, { id: 'flat', name: 'Flat', blurb: '', elements: [], finishes: [] }, cfg);
  // Its neighbours are behind the other walls: windows on the outside wall only, and one door, from the corridor.
  const entrance = placed.find((q) => q.name === 'Entrance')!; const onFront = (o: Opening) => o.dir === 'h' && Math.abs(o.at - M) < 1e-3;
  const openings = d.openings.filter((o) => !o.external || (o.kind === 'window' && onFront(o)));
  openings.push({ id: 'flat-door', storey: 0, kind: 'door', dir: 'h', at: M + D, from: r2(entrance.x + entrance.w / 2 - 0.45), to: r2(entrance.x + entrance.w / 2 + 0.45), sillM: 0, headM: 2.1, external: true, roomId: entrance.id, label: 'Front door' });
  return { ...d, openings };
}

/** The different flats in a block: one plan for each size, with how many there are. */
export function flatsOf(d: Design, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): { name: string; count: number; plan: Design; areaM2: number }[] {
  const out: { key: string; name: string; count: number; plan: Design; areaM2: number }[] = [];
  for (const r of d.rooms.filter((q) => q.kind === 'flat')) {
    // It opens off the corridor; its outside wall is the one across from it.
    const halls = d.rooms.filter((q) => q.kind === 'corridor' && q.storey === r.storey); const edge = halls.map((q) => ENGINE.shared(r, q)).find(Boolean); const h = !edge || edge.dir === 'h';
    const [L, D] = h ? [r.w, r.d] : [r.d, r.w]; const key = `${L.toFixed(1)}x${D.toFixed(1)}`;
    const known = out.find((x) => x.key === key); if (known) { known.count++; continue; }
    const plan = flatPlan(d.brief, r2(L), r2(D), cfg); if (plan) out.push({ key, name: r.name, count: 1, plan, areaM2: Math.round(L * D) });
  }
  return out.map(({ key: _, ...x }) => x);
}
