/**
 * Reading a floor-plan drawing into walls, doors and windows, with no AI: measured from the drawing itself.
 *
 * The drawing arrives as a grey picture (a photo, a scan, or a PDF page drawn at a known size). Walls are the thick
 * dark strokes of a plan (or the band between two close parallel lines, which is closed up first); text, dimension
 * lines, hatching and furniture are thin, and are left out. Each wall is a straight band, horizontal or vertical on the
 * sheet: its centreline and thickness are measured, the ends are carried to the walls they meet, and a gap between two
 * pieces of one wall becomes an opening: a window where the drawing shows glazing lines across it, else a door.
 * Everything is in sheet pixels; `scale` (metres per pixel) comes from the drawing's stated scale, from one length the
 * person marks, or failing both, from assuming the usual wall thickness.
 */

/** A grey picture, one byte a pixel, 0 black to 255 white. */
export interface PlanBitmap { width: number; height: number; data: Uint8Array }
export interface PlanPoint { x: number; y: number }
/** A straight wall: its centreline from `a` to `b` (along x or y) and its thickness, in sheet pixels. */
export interface PlanWall { id: string; a: PlanPoint; b: PlanPoint; t: number }
/** An opening in a wall, `from` and `to` measured along it from `a`, in sheet pixels. */
export interface PlanOpening { id: string; wall: string; from: number; to: number; kind: 'door' | 'window' }
export interface PlanReading {
  width: number; height: number;
  walls: PlanWall[]; openings: PlanOpening[];
  /** The thickness most walls have (pixels). */
  wallPx: number;
  /** Degrees the drawing was turned (about its centre) to make its walls level; draw the reading turned back by it. */
  angle: number;
  /** Metres per pixel, and where it came from. */
  scale: number; scaleFrom: 'drawing' | 'measured' | 'assumed';
  notes: string[];
}

/** What a plan's walls are usually like (m): used to judge sizes before the scale is known, and to guess it. */
export const PLAN_READ = { assumedWallM: 0.225, doorM: [0.6, 1.5] as const, windowM: [0.45, 3.2] as const, wallHeightM: 3.0, doorHeadM: 2.1, sillM: 0.9, maxSide: 2600 };

// ---------------------------------------------------------------- pixels

/** Otsu's threshold: the grey level that best splits ink from paper. */
export function otsu(g: Uint8Array): number {
  const h = new Float64Array(256); for (let i = 0; i < g.length; i++) h[g[i]!]! += 1;
  const n = g.length; let sum = 0; for (let i = 0; i < 256; i++) sum += i * h[i]!;
  let wB = 0, sumB = 0, best = 0, at = 128;
  for (let t = 0; t < 256; t++) {
    wB += h[t]!; if (!wB) continue; const wF = n - wB; if (!wF) break;
    sumB += t * h[t]!; const mB = sumB / wB, mF = (sum - sumB) / wF; const v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; at = t; }
  }
  return at;
}

/** Chamfer (3-4) distance, in pixels, from each `on` pixel to the nearest pixel that is not. */
export function distance(on: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e9; const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = on[i] ? INF : 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]!);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!d[i]) continue;
    d[i] = Math.min(d[i]!, at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; if (!d[i]) continue;
    d[i] = Math.min(d[i]!, at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
  }
  for (let i = 0; i < d.length; i++) d[i] = d[i]! / 3;
  return d;
}

/** Grows (or with `out` false, shrinks) a mask by `r` pixels. */
function grow(m: Uint8Array, w: number, h: number, r: number, out = true): Uint8Array {
  const inv = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) inv[i] = (m[i] ? 1 : 0) ^ (out ? 1 : 0);
  const d = distance(inv, w, h); const res = new Uint8Array(m.length);
  for (let i = 0; i < m.length; i++) res[i] = out ? (m[i] || d[i]! <= r ? 1 : 0) : (d[i]! > r ? 1 : 0);
  return res;
}

/** The half-thickness of the strokes that make up the most ink: walls, in a plan (pixels; 0 when all ink is thin). */
export function strokeHalf(d: Float32Array, w: number, h: number): number {
  // Ridge pixels (the middle of a stroke) weighed by how much ink their stroke holds.
  const hist = new Float64Array(64);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; const v = d[i]!; if (v < 2.5) continue;
    if (v >= d[i - 1]! && v >= d[i + 1]! && v >= d[i - w]! && v >= d[i + w]! && (v > d[i - 1]! || v > d[i + 1]! || v > d[i - w]! || v > d[i + w]!)) hist[Math.min(63, Math.round(v))]! += v;
  }
  // Thin lines (a blurred photo makes them two or three pixels wide) are not walls: walls are the commonest thicker stroke.
  let best = 0, at = 0; for (let k = 3; k < 64; k++) { const s = hist[k]! + 0.5 * (hist[k - 1]! + (hist[k + 1] ?? 0)); if (s > best) { best = s; at = k; } }
  return best > 0 ? at : 0;
}

/**
 * Ink: darker than the paper around it by a clear margin (the paper's brightness measured over a wide square, so
 * shadows and uneven light do not read as ink), and dark on the page as a whole. `faint` (1) also takes light lines,
 * such as a window's glazing drawn thin and grey.
 */
export function inkOf(bm: PlanBitmap, faint: 0 | 1): Uint8Array {
  const { width: w, height: h, data } = bm; const r = Math.max(20, Math.round(Math.max(w, h) / 50));
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += data[y * w + x]!; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1]! + row; } }
  const cut = Math.min(otsu(data), 200); const top = faint ? Math.min(235, cut + 40) : cut; const margin = faint ? 18 : 35;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const v = data[y * w + x]!; if (v > top) continue;
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const mean = (I[y1 * (w + 1) + x1]! - I[y0 * (w + 1) + x1]! - I[y1 * (w + 1) + x0]! + I[y0 * (w + 1) + x0]!) / ((y1 - y0) * (x1 - x0));
      // Inside a wide solid wall the neighbourhood is mostly ink too: dark enough on the page is enough there.
      if (v < mean - margin || v < cut - 60) out[y * w + x] = 1;
    }
  }
  return out;
}

/** The small turn (degrees, within ±4°) that lines the ink up best with the rows and columns: a crooked scan or photo. */
function tilt(ink: Uint8Array, w: number, h: number): number {
  // On a sample of ink pixels, how sharply their rows and columns bunch at each trial angle.
  const pts: [number, number][] = []; const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 400000)));
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) if (ink[y * w + x]) pts.push([x - w / 2, y - h / 2]);
  if (pts.length < 200) return 0;
  const score = (deg: number) => {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); const rows = new Map<number, number>(), cols = new Map<number, number>();
    for (const [x, y] of pts) { const ry = Math.round((x * s + y * c) / step), rx = Math.round((x * c - y * s) / step); rows.set(ry, (rows.get(ry) ?? 0) + 1); cols.set(rx, (cols.get(rx) ?? 0) + 1); }
    let v = 0; for (const k of rows.values()) v += k * k; for (const k of cols.values()) v += k * k; return v;
  };
  let best = 0, bestV = score(0);
  for (let d = -4; d <= 4.001; d += 0.25) { const v = score(d); if (v > bestV * 1.0001) { bestV = v; best = d; } }
  for (let d = best - 0.2; d <= best + 0.2001; d += 0.05) { const v = score(d); if (v > bestV * 1.0001) { bestV = v; best = d; } }
  return Math.abs(best) < 0.05 ? 0 : Math.round(best * 100) / 100;
}

/** The picture turned by `deg` about its centre (paper fills the corners). */
export function turn(bm: PlanBitmap, deg: number): PlanBitmap {
  const { width: w, height: h, data } = bm; const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); const out = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x - w / 2, dy = y - h / 2; const sx = Math.round(dx * c + dy * s + w / 2), sy = Math.round(-dx * s + dy * c + h / 2);
    if (sx >= 0 && sy >= 0 && sx < w && sy < h) out[y * w + x] = data[sy * w + sx]!;
  }
  return { width: w, height: h, data: out };
}

// ---------------------------------------------------------------- bands

interface Band { horiz: boolean; c: number; from: number; to: number; t: number }

/** Straight bands of the mask, horizontal or vertical, at least `min` long and `tMin`–`tMax` thick. */
function bands(m: Uint8Array, w: number, h: number, horiz: boolean, min: number, tMin: number, tMax: number): Band[] {
  const L = horiz ? h : w, A = horiz ? w : h; const get = (line: number, k: number) => m[horiz ? line * w + k : k * w + line]!;
  const out: Band[] = []; let open: { from: number; to: number; first: number; last: number; froms: number[]; tos: number[] }[] = [];
  const close = (b: (typeof open)[number]) => {
    const t = b.last - b.first + 1; if (t < tMin || t > tMax) return;
    const med = (xs: number[]) => [...xs].sort((p, q) => p - q)[Math.floor(xs.length / 2)]!;
    const from = med(b.froms), to = med(b.tos); if (to - from < min) return;
    out.push({ horiz, c: (b.first + b.last + 1) / 2, from, to, t });
  };
  for (let line = 0; line <= L; line++) {
    const runs: [number, number][] = [];
    if (line < L) { let s = -1; for (let k = 0; k <= A; k++) { const on = k < A && get(line, k); if (on && s < 0) s = k; else if (!on && s >= 0) { if (k - s >= min) runs.push([s, k]); s = -1; } } }
    const next: typeof open = [];
    for (const [s, e] of runs) {
      const o = open.find((b) => !next.includes(b) && Math.min(e, b.to) - Math.max(s, b.from) >= 0.7 * Math.min(e - s, b.to - b.from) && Math.abs(e - s - (b.to - b.from)) < Math.max(tMax, 0.25 * (b.to - b.from)));
      if (o) { o.last = line; o.froms.push(s); o.tos.push(e); o.from = s; o.to = e; next.push(o); } else next.push({ from: s, to: e, first: line, last: line, froms: [s], tos: [e] });
    }
    for (const b of open) if (!next.includes(b)) close(b);
    open = next;
  }
  return out;
}

// ---------------------------------------------------------------- the reading

/** Reads a plan picture. `scale` (metres per pixel) when the drawing states it or the person measured a length. */
export function readPlan(bm: PlanBitmap, given?: { scale: number; from: 'drawing' | 'measured' }): PlanReading {
  const { width: w, height: h } = bm; const notes: string[] = [];
  // Ink against the paper around it (a photo's light falls unevenly), then the sheet turned so its walls are level.
  const angle = tilt(inkOf(bm, 0), w, h); const data = angle ? turn(bm, angle).data : bm.data;
  if (Math.abs(angle) >= 0.05) notes.push(`The drawing was turned ${Math.abs(angle).toFixed(1)}° to make its walls level.`);
  const ink = inkOf({ width: w, height: h, data }, 0), faint = inkOf({ width: w, height: h, data }, 1);
  // Thick strokes: walls drawn solid. Where walls are drawn as two thin lines, close the band between them first.
  let mask: Uint8Array = ink; let half = strokeHalf(distance(ink, w, h), w, h);
  if (half < 2.5) {
    let best: { score: number; mask: Uint8Array; half: number } = { score: 0, mask: ink, half: 0 };
    for (const r of [2, 3, 4, 6, 8, 11]) {
      const closed = grow(grow(ink, w, h, r), w, h, r, false); const hh = strokeHalf(distance(closed, w, h), w, h); if (hh < 2.5) continue;
      const probe = wallMask(closed, w, h, hh); const len = [...bands(probe, w, h, true, 6 * hh, hh, 5 * hh), ...bands(probe, w, h, false, 6 * hh, hh, 5 * hh)].reduce((s, b) => s + b.to - b.from, 0);
      if (len > best.score) best = { score: len, mask: closed, half: hh };
    }
    if (best.score) { mask = best.mask; half = best.half; notes.push('Walls are drawn as pairs of lines; the band between them is read as the wall.'); }
  }
  if (half < 2.5) return { width: w, height: h, walls: [], openings: [], wallPx: 0, angle, scale: given?.scale ?? 0, scaleFrom: given?.from ?? 'assumed', notes: [...notes, 'No walls found: the drawing needs walls drawn as thick lines or as pairs of lines.'] };
  const T = 2 * half; const wm = wallMask(mask, w, h, half);
  // Bands at least three wall-thicknesses long, not much thicker than a wall (a filled room or a title block is not one).
  const raw = [...bands(wm, w, h, true, 3 * T, 0.5 * T, 2.4 * T), ...bands(wm, w, h, false, 3 * T, 0.5 * T, 2.4 * T)];
  // The sheet's frame is not a wall.
  const frame = (b: Band) => (b.to - b.from) > 0.85 * (b.horiz ? w : h) && (b.c < 0.06 * (b.horiz ? h : w) || b.c > 0.94 * (b.horiz ? h : w));
  const parts = raw.filter((b) => !frame(b)).flatMap((b) => faced(ink, w, b));
  const wallPx = median(parts.map((b) => b.t)) || T;
  const scale = given?.scale ?? PLAN_READ.assumedWallM / wallPx; const scaleFrom = given?.from ?? 'assumed';
  if (!given) notes.push(`Sizes assume the walls are ${PLAN_READ.assumedWallM * 1000} mm thick: mark one length you know for exact sizes.`);
  return { width: w, height: h, ...assemble(parts, faint, w, scale), wallPx, angle, scale, scaleFrom, notes };
}

/** The wall pixels: ink within reach of a stroke at least `half` thick. */
function wallMask(ink: Uint8Array, w: number, h: number, half: number): Uint8Array {
  const d = distance(ink, w, h); const seed = new Uint8Array(ink.length); for (let i = 0; i < ink.length; i++) seed[i] = d[i]! >= Math.max(1.9, 0.55 * half) ? 1 : 0;
  const near = grow(seed, w, h, half + 1.5); const m = new Uint8Array(ink.length); for (let i = 0; i < ink.length; i++) m[i] = ink[i] && near[i] ? 1 : 0;
  return m;
}

/**
 * The stretches of a band whose two faces are drawn (solid, or as lines): a wall is drawn face to face along its length,
 * so a stretch without them is an opening (a window's glazing closed into the band is not wall), and lettering or
 * hatching closed into a band leaves only short scraps, which are dropped.
 */
function faced(ink: Uint8Array, w: number, b: Band): Band[] {
  const at = (k: number, a: number) => { for (const dk of [-1, 0, 1]) { const kk = Math.round(k + dk); if (ink[b.horiz ? kk * w + a : a * w + kk]) return true; } return false; };
  const lo = b.c - b.t / 2 + 0.5, hi = b.c + b.t / 2 - 0.5; const out: Band[] = []; let start = -1, miss = 0;
  const end = (to: number) => { if (start >= 0 && to - start >= 1.5 * b.t) out.push({ ...b, from: start, to }); start = -1; };
  for (let a = Math.ceil(b.from); a <= Math.floor(b.to); a++) {
    const ok = a < Math.floor(b.to) && at(lo, a) && at(hi, a);
    if (ok) { if (start < 0) start = a; miss = 0; } else if (start >= 0 && ++miss > 2) end(a - miss + 1);
  }
  end(Math.floor(b.to) - miss);
  return out;
}

const median = (xs: number[]) => (xs.length ? [...xs].sort((p, q) => p - q)[Math.floor(xs.length / 2)]! : 0);

/** Pieces of wall into walls: one wall's pieces joined across its openings, ends carried to the walls they meet. */
function assemble(parts: Band[], ink: Uint8Array, w: number, scale: number): { walls: PlanWall[]; openings: PlanOpening[] } {
  const px = (m: number) => m / scale;
  // Pieces on one line, in order along it.
  const lines: { horiz: boolean; c: number; t: number; pieces: Band[] }[] = [];
  for (const b of [...parts].sort((p, q) => q.to - q.from - (p.to - p.from))) {
    const l = lines.find((x) => x.horiz === b.horiz && Math.abs(x.c - b.c) <= 0.45 * Math.max(x.t, b.t) && Math.abs(x.t - b.t) <= 0.6 * Math.max(x.t, b.t));
    if (l) l.pieces.push(b); else lines.push({ horiz: b.horiz, c: b.c, t: b.t, pieces: [b] });
  }
  type Draft = { horiz: boolean; c: number; t: number; from: number; to: number; gaps: { from: number; to: number; kind: 'door' | 'window' }[] };
  const drafts: Draft[] = [];
  for (const l of lines) {
    // Overlapping pieces (a wall read twice) are one.
    const ps = l.pieces.sort((p, q) => p.from - q.from); const merged: Band[] = [];
    for (const p of ps) { const last = merged[merged.length - 1]; if (last && p.from <= last.to + 0.5 * l.t) last.to = Math.max(last.to, p.to); else merged.push({ ...p }); }
    let cur: Draft | null = null;
    for (const p of merged) {
      if (cur) {
        const gap = p.from - cur.to; const m = gap * scale;
        const kind = glazed(ink, w, l.horiz, l.c, l.t, cur.to, p.from) ? 'window' : 'door';
        const fits = kind === 'window' ? m >= PLAN_READ.windowM[0] * 0.8 && m <= PLAN_READ.windowM[1] : m >= PLAN_READ.doorM[0] * 0.8 && m <= PLAN_READ.doorM[1];
        if (fits) { cur.gaps.push({ from: cur.to, to: p.from, kind }); cur.to = p.to; continue; }
        drafts.push(cur);
      }
      cur = { horiz: l.horiz, c: l.c, t: l.t, from: p.from, to: p.to, gaps: [] };
    }
    if (cur) drafts.push(cur);
  }
  // Ends meet: carried to the centreline of a crossing wall within reach, so corners and T-junctions close.
  for (const d of drafts) for (const end of ['from', 'to'] as const) {
    const at = d[end]; let best: number | null = null;
    for (const o of drafts) {
      if (o.horiz === d.horiz || o === d) continue;
      if (d.c < o.from - o.t || d.c > o.to + o.t) continue; // the line of d passes the other wall
      const gap = Math.abs(o.c - at); const reach = Math.max(o.t, d.t) * 1.2 + px(0.05);
      if (gap <= reach && (best === null || gap < Math.abs(best - at))) best = o.c;
    }
    if (best !== null) d[end] = best;
  }
  const walls: PlanWall[] = []; const openings: PlanOpening[] = [];
  drafts.filter((d) => d.to - d.from >= 1.5 * d.t).forEach((d, i) => {
    const id = `w${i + 1}`; const p = (k: number): PlanPoint => (d.horiz ? { x: k, y: d.c } : { x: d.c, y: k });
    walls.push({ id, a: p(d.from), b: p(d.to), t: d.t });
    d.gaps.forEach((g, k) => openings.push({ id: `${id}o${k + 1}`, wall: id, from: g.from - d.from, to: g.to - d.from, kind: g.kind }));
  });
  return { walls, openings };
}

/** Whether a gap in a wall shows glazing: thin lines along the wall running most of the way across the gap. */
function glazed(ink: Uint8Array, w: number, horiz: boolean, c: number, t: number, from: number, to: number): boolean {
  // Inside the wall's thickness only: a door swing may touch the wall's face, glazing runs within it.
  const lo = Math.round(c - t / 2 + 1), hi = Math.round(c + t / 2 - 1); let lines = 0;
  for (let k = lo; k <= hi; k++) {
    let on = 0; for (let a = Math.ceil(from); a < Math.floor(to); a++) if (ink[horiz ? k * w + a : a * w + k]) on++;
    if (on >= 0.7 * (to - from)) lines++;
  }
  return lines >= 1;
}

// ---------------------------------------------------------------- measures

/** The scale a printed ratio gives: "1:100" on a sheet `sheetMm` wide drawn `px` pixels wide (metres per pixel). */
export function statedScale(text: string, sheetMm: number, px: number): number | null {
  const m = /\b1\s*:\s*(\d{2,4})\b/.exec(text); if (!m) return null;
  const k = Number(m[1]); if (![20, 25, 50, 75, 100, 125, 150, 200, 250, 500].includes(k)) return null;
  return ((sheetMm / px) * k) / 1000;
}

/** Metres along a wall, its doors and windows counted, and the walls' total length, for the 3D view and the estimate. */
export function planSummary(r: PlanReading): { wallM: number; doors: number; windows: number; footprint: { w: number; d: number }; openingM: number } {
  const len = (wl: PlanWall) => Math.hypot(wl.b.x - wl.a.x, wl.b.y - wl.a.y) * r.scale;
  const xs = r.walls.flatMap((wl) => [wl.a.x, wl.b.x]), ys = r.walls.flatMap((wl) => [wl.a.y, wl.b.y]);
  return {
    wallM: Math.round(r.walls.reduce((s, wl) => s + len(wl), 0) * 10) / 10,
    doors: r.openings.filter((o) => o.kind === 'door').length, windows: r.openings.filter((o) => o.kind === 'window').length,
    openingM: Math.round(r.openings.reduce((s, o) => s + (o.to - o.from) * r.scale, 0) * 10) / 10,
    footprint: xs.length ? { w: Math.round((Math.max(...xs) - Math.min(...xs)) * r.scale * 100) / 100, d: Math.round((Math.max(...ys) - Math.min(...ys)) * r.scale * 100) / 100 } : { w: 0, d: 0 },
  };
}

