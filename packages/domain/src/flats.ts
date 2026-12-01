/**
 * Inside a flat. A block of flats is planned as whole flats along a corridor; this plans one of them: the living room,
 * bedrooms and studies along the outside wall (so every one has a window), a short hall behind them, and the kitchen,
 * bathrooms and stores on the corridor side. The same arithmetic says how long a flat's outside wall must be, so the
 * block is planned with flats its rooms really fit into.
 */
import type { Block, Design, DesignBrief, DesignConfig, Opening, Room, RoomKind } from './design';
import { DEFAULT_DESIGN_CONFIG, ENGINE, assembleFromRooms, normaliseBrief } from './design';
import { roomCount } from './home-rooms';
import { sharedEdge } from './links';
import { r2 } from './num';

type FlatBrief = Pick<DesignBrief, 'bedrooms' | 'study' | 'store' | 'features' | 'guestWc' | 'ensuite' | 'allEnsuite' | 'kitchen' | 'counts'>;
interface Piece { kind: RoomKind; name: string; w: number }

const HALL = 1.2, ENTRY = 1.4, PAST = 1.35;
/** A bedroom with its own bathroom keeps the outside wall; its ensuite (so deep) and a recess with its door (so wide) stand behind it, by the hall (m). */
const SUITE = { depth: 1.9, recess: 1.2, bed: 3.2, master: 3.9, study: 2.4 };

/** The rooms of a flat with the least width each needs along the wall. */
function piecesOf(b: FlatBrief) {
  const open = b.kitchen === 'open', own = !!b.allEnsuite; const beds = Math.max(1, b.bedrooms);
  const living: Piece = open ? { kind: 'living-kitchen', name: 'Living, dining and kitchen', w: 4.2 } : { kind: 'living', name: 'Living and dining', w: beds > 2 ? 4.3 : 3.9 };
  const lit: Piece[] = [
    ...Array.from({ length: roomCount(b, 'study') }, (_, i): Piece => ({ kind: 'study', name: i ? `Study ${i + 1}` : 'Study', w: own ? SUITE.study : 2.15 })),
    ...Array.from({ length: beds - 1 }, (_, i): Piece => ({ kind: 'bedroom', name: `Bedroom ${i + 2}`, w: own ? SUITE.bed : 2.75 })),
  ];
  const master: Piece = { kind: 'master', name: 'Master bedroom', w: own ? SUITE.master : 3.2 };
  // Three rooms or more besides the master: the living room stands in the middle with a short hall each side, not one long hall of doors.
  const left = lit.length >= 3 ? lit.splice(0, Math.ceil(lit.length / 2)) : [];
  const sharing = own ? 0 : beds - (b.ensuite ? 1 : 0); const baths = sharing > 0 ? Math.max(left.length ? 2 : 1, Math.ceil(sharing / 3)) : 0;
  const wet: Piece[] = [
    ...(b.guestWc || !baths ? [{ kind: 'wc' as const, name: 'Guest WC', w: 1.1 }] : []),
    ...Array.from({ length: baths - (left.length && baths ? 1 : 0) }, (_, i): Piece => ({ kind: 'bathroom', name: baths > 1 ? `Bathroom ${i + 1}` : 'Bathroom', w: 1.7 })),
    // Beside a separate kitchen the store is its pantry, behind the living room.
    ...(b.store && open ? [{ kind: 'store' as const, name: 'Store', w: 1.2 }] : []),
  ];
  return { living, left, lit, master, wet, open, baths, own, past: b.ensuite && !own ? PAST : 0 };
}
const widthOf = (xs: Piece[]) => xs.reduce((s, x) => s + x.w, 0);

/** The outside wall a flat like this needs (m). */
export function flatFrontM(b: FlatBrief): number {
  const p = piecesOf(b);
  return r2(widthOf(p.left) + Math.max(p.living.w + widthOf(p.lit) + p.master.w, p.living.w + ENTRY + widthOf(p.wet) + p.master.w - p.past));
}

/** One flat, `L` m along its outside wall (the bottom of the plan) and `D` m deep, as a small design to draw and furnish; null when the rooms do not fit. */
export function flatPlan(briefIn: DesignBrief, L: number, D: number, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Design | null {
  const p = piecesOf(briefIn); const Do = r2(p.own ? SUITE.depth + Math.min(3.6, Math.max(3.0, D - 5.7)) : Math.min(4.4, Math.max(3.4, D * 0.44))); const Di = r2(D - Do - HALL);
  if (Di < 1.8 || L < flatFrontM(briefIn) - 0.01) return null;
  // The rooms left of the living room take their share of any spare length.
  const x0 = r2(widthOf(p.left) * Math.min(1.12, Math.max(1, L / flatFrontM(briefIn)))), L0 = L - x0;
  // Spare length goes to the living room first, then the bedrooms.
  const spare = L0 - (p.living.w + widthOf(p.lit) + p.master.w); const toLiving = Math.min(1.6, spare * 0.5); const each = (spare - toLiving) / (p.lit.length + 1);
  let wl = r2(p.living.w + toLiving), wm = r2(p.master.w + Math.min(1.2, each));
  // The corridor side needs its length too: the spare goes back to it, the master's first.
  let over = wl + ENTRY + widthOf(p.wet) + wm - p.past - L0;
  if (over > 0) { const m = Math.min(over, wm - p.master.w); wm = r2(wm - m); over -= m; }
  if (over > 0) wl = r2(wl - Math.min(over, wl - p.living.w));
  const rooms: Omit<Room, 'id' | 'block' | 'storey'>[] = []; const put = (kind: RoomKind, name: string, x: number, y: number, w: number, d: number) => rooms.push({ kind, name, x: r2(x), y: r2(y), w: r2(w), d: r2(d) });
  /** A room on the outside wall; a bedroom with its own bathroom behind it when every one has. */
  const lit = (q: Piece, x: number, w: number) => {
    if (!p.own || q.kind === 'study') { put(q.kind, q.name, x, 0, w, Do); return; }
    const recess = Math.max(SUITE.recess, w - 2.4), y = Do - SUITE.depth;
    put(q.kind, q.name, x, 0, w, y); put('ensuite', q.kind === 'master' ? 'Ensuite' : `${q.name} ensuite`, q.kind === 'master' ? x + recess : x, y, w - recess, SUITE.depth); const flip = q.kind === 'master'; /* its doorway is the near end */
    put('corridor', `${q.name} lobby`, flip ? x : x + w - recess, y, recess, SUITE.depth);
  };
  if (p.left.length) {
    const k = x0 / widthOf(p.left); let at = 0; p.left.forEach((q, i) => { const w = i === p.left.length - 1 ? r2(x0 - at) : r2(q.w * k); lit(q, at, w); at = r2(at + w); });
    put('corridor', 'Bedroom hall', 0, Do, x0, HALL);
    // Its bathroom, and a laundry and store where there is length for them.
    const bath = p.own ? 0 : x0 < 3.5 ? x0 : Math.min(2.2, x0 - 1.8); if (bath) put('bathroom', `Bathroom ${p.baths}`, r2(x0 - bath), Do + HALL, bath, Di);
    const rest = r2(x0 - bath); if (rest > 4.2) { put('store', 'Box room', 0, Do + HALL, r2(rest - 2.4), Di); put('laundry', 'Laundry', r2(rest - 2.4), Do + HALL, 2.4, Di); } else if (rest > 0.1) put('laundry', 'Laundry', 0, Do + HALL, rest, Di);
  }
  if (p.open) put('living-kitchen', p.living.name, x0, 0, wl, D);
  else {
    const Dk = Math.max(Di, 2.2); put('living', p.living.name, x0, 0, wl, D - Dk);
    const kw = r2(Math.min(wl, Math.max(6.7 / Dk, Math.min(Math.max(2.4, Math.min(3.6, 9.5 / Dk)), briefIn.store ? wl - 1.2 : wl)))); const rest = r2(wl - kw);
    put('kitchen', 'Kitchen', x0, D - Dk, rest >= 1.1 ? kw : wl, Dk); if (rest >= 1.1) put('store', 'Pantry', x0 + kw, D - Dk, rest, Dk);
  }
  const xh = r2(x0 + wl), litW = L - xh - wm; let x = xh; const k = p.lit.length ? litW / widthOf(p.lit) : 1;
  // Without a room between the living room and the master, the hall's own length of outside wall is the master's.
  p.lit.forEach((q, i) => { const w = i === p.lit.length - 1 ? r2(L - wm - x) : r2(q.w * k); lit(q, x, w); x = r2(x + w); });
  const mx = p.lit.length ? r2(L - wm) : xh; lit(p.master, mx, r2(L - mx));
  // A long hall stops at the master's doorway; a box room closes its end.
  const cut = p.own && L - xh > 9; const end = p.past ? r2(L - wm + PAST) : cut ? r2(mx + Math.max(SUITE.recess, L - mx - 2.4)) : L;
  if (cut) put('store', 'Box room', end, Do, L - end, HALL + Di);
  put('corridor', 'Hall', xh, Do, end - xh, HALL);
  if (p.past) put('ensuite', 'Ensuite', end, Do, L - end, HALL + Di);
  put('corridor', 'Entrance', xh, Do + HALL, ENTRY, Di);
  let ix = r2(xh + ENTRY); const room = end - ix; if (room < widthOf(p.wet) - 0.02) return null;
  const f = p.wet.length ? Math.min(1.45, room / widthOf(p.wet)) : 1; const left = room - widthOf(p.wet) * f;
  p.wet.forEach((q, i) => { const w = r2(q.w * f); put(q.kind, q.name, ix, Do + HALL, i === p.wet.length - 1 && left < 1.8 ? end - ix : w, Di); ix = r2(ix + w); });
  if (left >= 1.8) {
    const lw = left > 4.4 ? 2.4 : end - ix; put(p.left.length ? 'store' : 'laundry', p.left.length ? 'Linen store' : 'Laundry', ix, Do + HALL, lw, Di);
    if (left > 4.4) put('store', 'Box room', r2(ix + lw), Do + HALL, end - ix - lw, Di);
  }
  const M = 3; const block: Block = { id: 'flat', name: 'Flat', kind: 'house', storeys: 1, x: M, y: M, w: L, d: D, ridge: 'x' };
  const placed: Room[] = rooms.map((q, i) => ({ ...q, id: `f${i + 1}`, block: 'flat', storey: 0, x: r2(q.x + M), y: r2(q.y + M) }));
  const brief = normaliseBrief({ ...briefIn, type: 'bungalow', storeys: 1, parking: 0, bq: false, site: undefined });
  const d = assembleFromRooms({ widthM: L + 2 * M, depthM: D + 2 * M }, brief, [block], placed, { id: 'flat', name: 'Flat', blurb: '', elements: [], finishes: [] }, cfg);
  // Its neighbours are behind the other walls: windows on the outside wall only, and one door, from the corridor.
  const entrance = placed.find((q) => q.name === 'Entrance')!; const onFront = (o: Opening) => o.dir === 'h' && Math.abs(o.at - M) < 1e-3;
  // The living room opens to the halls beside it, never to a bedroom.
  const living = placed.find((q) => q.kind === 'living' || q.kind === 'living-kitchen')!; const onto = (o: Opening, q: Room) => { const e = sharedEdge(living, q); return !!e && o.kind === 'door' && o.dir === e.dir && Math.abs(o.at - e.at) < 0.02 && Math.min(o.to, e.to) - Math.max(o.from, e.from) > 0.35; };
  const openings = d.openings.filter((o) => (!o.external || (o.kind === 'window' && onFront(o))) && !placed.some((q) => (q.kind === 'bedroom' || q.kind === 'master') && onto(o, q)));
  for (const q of placed.filter((r) => r.kind === 'corridor')) {
    const e = sharedEdge(living, q); if (!e || e.to - e.from < 0.9 || q.name === 'Entrance' || openings.some((o) => onto(o, q))) continue;
    const w = Math.min(1.1, e.to - e.from - 0.1), c = (e.from + e.to) / 2; openings.push({ id: `living-${q.id}`, storey: 0, kind: 'door', dir: e.dir, at: e.at, from: r2(c - w / 2), to: r2(c + w / 2), sillM: 0, headM: 2.1, external: false, roomId: living.id, label: 'Living room opening', passage: 'open' });
  }
  openings.push({ id: 'flat-door', storey: 0, kind: 'door', dir: 'h', at: M + D, from: r2(entrance.x + entrance.w / 2 - 0.45), to: r2(entrance.x + entrance.w / 2 + 0.45), sillM: 0, headM: 2.1, external: true, roomId: entrance.id, label: 'Front door' });
  return { ...d, openings };
}

/** The different flats in a block: one plan for each size, with how many there are. */
export function flatsOf(d: Design, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): { name: string; count: number; plan: Design; areaM2: number }[] {
  const out: { key: string; name: string; count: number; plan: Design; areaM2: number }[] = [];
  for (const r of d.rooms.filter((q) => q.kind === 'flat')) {
    // It opens off the corridor; its outside wall is the one across from it.
    const edgeTo = (kind: RoomKind) => d.rooms.filter((q) => q.kind === kind && q.storey === r.storey).map((q) => ENGINE.shared(r, q)).find(Boolean); const edge = edgeTo('corridor') ?? edgeTo('lobby'); const h = !edge || edge.dir === 'h';
    const [L, D] = h ? [r.w, r.d] : [r.d, r.w]; const key = `${L.toFixed(1)}x${D.toFixed(1)}`;
    const known = out.find((x) => x.key === key); if (known) { known.count++; continue; }
    const plan = flatPlan(d.brief, r2(L), r2(D), cfg); if (plan) out.push({ key, name: r.name, count: 1, plan, areaM2: Math.round(L * D) });
  }
  return out.map(({ key: _, ...x }) => x);
}

/** Flats whose rooms do not fit into them, or that are far bigger than their rooms need, in plain words. */
export function flatProblems(d: Design): string[] {
  const front = flatFrontM(d.brief); const fits = (L: number, D: number) => D >= 7.9 && D <= 13 && L <= front + 7 && !!flatPlan(d.brief, r2(L), r2(D));
  return d.rooms.filter((r) => r.kind === 'flat' && !fits(r.w, r.d) && !fits(r.d, r.w)).map((r) => `${r.name} (floor ${r.storey}) is ${r.w.toFixed(1)} × ${r.d.toFixed(1)} m: its ${d.brief.bedrooms}-bedroom rooms need ${front} to ${r2(front + 5)} m of outside wall and 8 to 11 m of depth, so make it about ${r2(front + 1)} × 9 m.`);
}
