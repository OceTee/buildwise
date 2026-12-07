/**
 * What makes a building read as a prison: halls without a break, rows of identical rooms and doors, flat plain walls
 * (reports/Modern house design for BuildWise.md). Homes have stricter hall rules of their own in `checkDesign`.
 */
import { isHouse } from './building';
import { type ArchElement, type Design, type MaterialKey, type Room, type RoomKind } from './design';
import { r1, r2, unique } from './num';
import { houseBlocks, lap } from './geom';

/** The longest straight hall before a break (one with few doors may run on); the most equal rooms in a row; the longest plain outside wall (m). */
export const INSTITUTIONAL = { hallM: 16, doors: 6, row: 4, wallM: 14, breakM: 0.6 };
/** Rooms that come in rows (toilets, stores and shops facing the street do not make a prison). */
export const CELLS: ReadonlySet<RoomKind> = new Set(['guest-room', 'classroom', 'consult', 'ward', 'flat', 'office', 'open-office', 'bedroom']);
/** A long hall past many peopled rooms reads as a row of doors. */
export const prisonHall = (lenM: number, kinds: RoomKind[]) => lenM > INSTITUTIONAL.hallM && kinds.filter((k) => CELLS.has(k)).length >= INSTITUTIONAL.doors;

function hallRuns(rooms: Room[]): { name: string; storey: number; len: number; doors: RoomKind[] }[] {
  const halls = rooms.filter((r) => r.kind === 'corridor' && Math.max(r.w, r.d) > 1.5 * Math.min(r.w, r.d)); const out: ReturnType<typeof hallRuns> = []; const used = new Set<Room>();
  for (const h of halls) {
    if (used.has(h)) continue; used.add(h); const along = h.w >= h.d ? 'x' : 'y'; let a = along === 'x' ? h.x : h.y, b = a + Math.max(h.w, h.d); let more = true;
    while (more) { more = false; for (const o of halls) { if (used.has(o) || o.storey !== h.storey || (o.w >= o.d ? 'x' : 'y') !== along) continue; const [s, e, c, hc] = along === 'x' ? [o.x, o.x + o.w, o.y + o.d / 2, h.y + h.d / 2] : [o.y, o.y + o.d, o.x + o.w / 2, h.x + h.w / 2]; if (Math.abs(c - hc) < 0.5 && s <= b + 0.1 && e >= a - 0.1) { a = Math.min(a, s); b = Math.max(b, e); used.add(o); more = true; } } }
    const off = rooms.filter((r) => r.storey === h.storey && r.kind !== 'corridor' && r.kind !== 'lobby' && r.kind !== 'lift' && (along === 'x' ? (Math.abs(r.y - h.y - h.d) < 0.1 || Math.abs(r.y + r.d - h.y) < 0.1) && lap(r.x, r.x + r.w, a, b) > 0.9 : (Math.abs(r.x - h.x - h.w) < 0.1 || Math.abs(r.x + r.w - h.x) < 0.1) && lap(r.y, r.y + r.d, a, b) > 0.9));
    out.push({ name: h.name, storey: h.storey, len: b - a, doors: off.map((r) => r.kind) });
  }
  return out;
}

/** Spans joined where they meet or overlap, or are apart by at most `gap`, in order along the line. */
export function joinSpans(spans: [number, number][], gap: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of [...spans].sort((p, q) => p[0] - q[0])) { const run = out[out.length - 1]; if (run && a <= run[1] + gap) run[1] = Math.max(run[1], b); else out.push([a, b]); }
  return out;
}

/** Stretches of outside wall in one plane with nothing standing on them, longer than `min` (m). */
export function plainWalls(d: Pick<Design, 'blocks' | 'walls' | 'elements' | 'openings'>, min = INSTITUTIONAL.wallM): { dir: 'h' | 'v'; at: number; from: number; to: number; out: 1 | -1; storeys: number }[] {
  const res: ReturnType<typeof plainWalls> = [];
  const blocks = houseBlocks(d); const walls = new Map<string, { dir: 'h' | 'v'; at: number; spans: [number, number][] }>();
  for (const w of d.walls.filter((x) => x.external && x.storey === 0)) { const k = `${w.dir}${Math.round(w.at * 5)}`; const g = walls.get(k) ?? { dir: w.dir, at: w.at, spans: [] }; g.spans.push([w.from, w.to]); walls.set(k, g); }
  const els = (d.elements ?? []).filter((e) => ['porch', 'veranda', 'balcony', 'pergola', 'screen', 'feature-wall', 'canopy'].includes(e.kind));
  for (const g of walls.values()) {
    const low = blocks.find((b) => Math.abs((g.dir === 'h' ? b.y : b.x) - g.at) < 0.2), high = blocks.find((b) => Math.abs((g.dir === 'h' ? b.y + b.d : b.x + b.w) - g.at) < 0.2);
    const on = low ?? high; if (!on) continue;
    // Anything standing on the wall breaks it, and so do shopfronts and wide doors.
    const fronts = d.openings.filter((o) => o.external && o.kind === 'door' && o.storey === 0 && o.dir === g.dir && Math.abs(o.at - g.at) < 0.2 && o.to - o.from >= 2).map((o) => [o.from, o.to] as [number, number]);
    const marks = [...fronts, ...els.filter((e) => (g.dir === 'h' ? g.at >= e.y - 0.4 && g.at <= e.y + e.d + 0.4 : g.at >= e.x - 0.4 && g.at <= e.x + e.w + 0.4)).map((e) => (g.dir === 'h' ? [e.x, e.x + e.w] : [e.y, e.y + e.d]) as [number, number])].sort((p, q) => p[0] - q[0]);
    for (const [a, b] of joinSpans(g.spans, 0.3)) {
      let at = a; for (const [x, y] of [...marks.filter(([x, y]) => y > a && x < b), [b, b] as [number, number]]) { if (x - at > min) res.push({ dir: g.dir, at: g.at, from: at, to: x, out: low ? -1 : 1, storeys: on.storeys }); at = Math.max(at, y); }
    }
  }
  return res;
}

/** Cladding panels and louvres that break a long plain wall into bays, between the windows where there is room. */
export function reliefFor(d: Pick<Design, 'blocks' | 'walls' | 'elements' | 'openings' | 'storeyHeightM' | 'finishes'>, material: MaterialKey): Omit<ArchElement, 'id'>[] {
  const out: Omit<ArchElement, 'id'>[] = [];
  for (const w of plainWalls(d)) {
    const n = Math.ceil((w.to - w.from) / (INSTITUTIONAL.wallM - 3)) - 1;
    const W = 2.4; const ops = d.openings.filter((o) => o.external && o.dir === w.dir && Math.abs(o.at - w.at) < 0.2);
    const clear = (c: number, xs: typeof ops) => xs.every((o) => o.to < c - W / 2 + 0.05 || o.from > c + W / 2 - 0.05);
    for (let k = 1; k <= n; k++) {
      // Nearest place to the bay line that covers no door, then no window.
      const want = w.from + ((w.to - w.from) * k) / (n + 1);
      const spots = Array.from({ length: 41 }, (_, i) => want + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.2).filter((c) => c - W / 2 > w.from + 0.4 && c + W / 2 < w.to - 0.4);
      const c = spots.find((x) => clear(x, ops)); const s = c ?? spots.find((x) => clear(x, ops.filter((o) => o.kind === 'door'))); if (s === undefined) continue;
      const screen = c === undefined, t = screen ? 0.16 : 0.12, at = w.out < 0 ? w.at - t - 0.02 : w.at + 0.02;
      out.push({ kind: screen ? 'screen' : 'feature-wall', storey: 0, ...(w.dir === 'h' ? { x: r2(s - W / 2), y: r2(at), w: W, d: t } : { x: r2(at), y: r2(s - W / 2), w: t, d: W }), heightM: r2(w.storeys * d.storeyHeightM), material, label: 'Bay' });
    }
  }
  return out;
}

/** What would make this building read as a prison, in plain words. */
export function institutionalProblems(d: Design): string[] {
  const out: string[] = []; const rooms = d.rooms.filter((r) => r.block !== 'bq' && r.block !== 'garden');
  if (!isHouse(d.brief.type)) for (const h of hallRuns(rooms)) if (prisonHall(h.len, h.doors)) out.push(`${h.name} (floor ${h.storey}) runs ${r1(h.len)} m in a straight line past ${h.doors.length} doors: break it at ${INSTITUTIONAL.hallM} m or less with a lobby, a lounge, a court to look into or a turn into another wing.`);
  for (const s of new Set(rooms.map((r) => r.storey))) for (const along of ['x', 'y'] as const) {
    const cells = rooms.filter((r) => r.storey === s && CELLS.has(r.kind)); const seen = new Set<string>();
    for (const c of cells) {
      const line = (r: Room) => (along === 'x' ? Math.abs(r.y - c.y) < 0.4 && Math.abs(r.d - c.d) < 0.4 : Math.abs(r.x - c.x) < 0.4 && Math.abs(r.w - c.w) < 0.4) && r.kind === c.kind && Math.abs(r.w * r.d - c.w * c.d) < 0.12 * c.w * c.d;
      const row = cells.filter(line).sort((p, q) => (along === 'x' ? p.x - q.x : p.y - q.y)); const runs: Room[][] = [];
      for (const r of row) { const run = runs[runs.length - 1], last = run?.[run.length - 1]; if (last && Math.abs(along === 'x' ? last.x + last.w - r.x : last.y + last.d - r.y) < 0.3) run!.push(r); else runs.push([r]); }
      for (const run of runs) if (run.length > INSTITUTIONAL.row && !seen.has(run[0]!.id)) { seen.add(run[0]!.id); out.push(`${run.length} equal ${c.kind.replace('-', ' ')}s stand in one unbroken row from ${run[0]!.name} (floor ${s}): after every ${INSTITUTIONAL.row} put something else (a lounge, a lobby, a stair, a court), step the row by ${INSTITUTIONAL.breakM} m or more, or turn it into another wing.`); }
    }
  }
  for (const w of plainWalls(d)) out.push(`An outside wall ${r1(w.to - w.from)} m long is one flat plane with nothing on it: step it by ${INSTITUTIONAL.breakM} m, or give it a veranda, balconies, a screen or a feature wall.`);
  return unique(out);
}

