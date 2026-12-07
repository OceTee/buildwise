/** Weather on a design: where the sun reaches, how wind moves through the rooms, how rain runs off the roof. Plan metres. */
import { isVerticalPlane, type Design } from './design';
import type { CompassPoint } from './planning';
import { roofSurface } from './roof-form';
import type { Surface } from './physics';
import { r1, r2 } from './num';

const BEARING: Record<CompassPoint, number> = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };
const rad = Math.PI / 180;
export const bearingOf = (front: CompassPoint | null) => BEARING[front ?? 's'];

/** The sun's height and bearing (degrees clockwise from north) at local solar time. */
export function solarPosition(latitudeDeg: number, dayOfYear: number, hour: number): { elev: number; bearing: number } {
  const decl = 23.45 * rad * Math.sin(rad * (360 / 365) * (284 + dayOfYear)); const lat = latitudeDeg * rad; const ha = (hour - 12) * 15 * rad;
  const s = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha); const elev = Math.asin(Math.min(1, Math.max(-1, s)));
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)); // from south, west positive
  return { elev: elev / rad, bearing: (az / rad + 180 + 360) % 360 };
}
/** Seen from the plot: `az` 0 is straight in from the street, positive to the left facing in. */
export function sunOnPlot(latitudeDeg: number, dayOfYear: number, hour: number, front: CompassPoint | null): { elev: number; az: number } {
  const p = solarPosition(latitudeDeg, dayOfYear, hour); let az = p.bearing - bearingOf(front); az = ((az + 540) % 360) - 180; return { elev: p.elev, az };
}

export interface SunFloor { storey: number; step: number; nx: number; ny: number; /** Hours of sun on each cell (-1 outside the rooms). */ hours: Float32Array; rooms: { id: string; name: string; hours: number; share: number; morning: number; afternoon: number }[] }
/** Hours of sun through the windows onto a floor on one day, shaded by eaves and porch roofs. */
export function sunHours(d: Design, storey: number, latitudeDeg: number, dayOfYear: number, front: CompassPoint | null, step = 0.25): SunFloor {
  const nx = Math.ceil(d.plot.widthM / step), ny = Math.ceil(d.plot.depthM / step); const hours = new Float32Array(nx * ny).fill(-1); const am = new Float32Array(nx * ny);
  const H = d.storeyHeightM; const rooms = d.rooms.filter((r) => r.storey === storey);
  const wins = d.openings.filter((o) => o.storey === storey && o.external && (o.kind === 'window' || o.to - o.from >= 1.4));
  const times: { x: number; y: number; t: number; h: number }[] = []; const dt = 0.5;
  for (let h = 6; h <= 18; h += dt) { const s = sunOnPlot(latitudeDeg, dayOfYear, h, front); if (s.elev < 4) continue; const a = s.az * rad; times.push({ x: -Math.sin(a), y: -Math.cos(a), t: Math.tan(s.elev * rad), h }); } // unit direction towards the sun in plan, and rise per metre
  const o = d.roof.kind === 'hidden' || d.roof.kind === 'flat' ? 0.1 : d.roof.overhangM;
  const els = d.elements ?? [];
  const covers = els.filter((e) => e.storey === storey && (e.kind === 'porch' || e.kind === 'veranda')).concat(els.filter((e) => e.kind === 'balcony' && e.storey === storey + 1));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = (i + 0.5) * step, y = (j + 0.5) * step; const room = rooms.find((r) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.d); if (!room) continue;
    let n = 0, m = 0; const mine = wins.filter((w) => w.roomId === room.id);
    const topFloor = d.blocks.find((b) => b.id === room.block)?.storeys === storey + 1;
    for (const s of times) {
      const lit = mine.some((w) => {
        // L: plan distance to the glass along the sun's line.
        const hz = w.dir === 'h'; const along = hz ? s.y : s.x; const L = (w.at - (hz ? y : x)) / along;
        if (Math.abs(along) < 1e-3 || L <= 0) return false;
        const u = hz ? x + s.x * L : y + s.y * L; const z = L * s.t + 0.02; if (u < w.from || u > w.to || z < w.sillM || z > w.headM) return false;
        // Past the glass: an eave or a porch roof in the way?
        if (topFloor && z + (o / Math.abs(along)) * s.t > H - 0.15 && z < H) return false;
        const t2 = (H - 0.4 - z) / s.t; const qx = (hz ? u : w.at) + s.x * t2, qy = (hz ? w.at : u) + s.y * t2;
        return !(t2 > 0 && covers.some((c) => qx > c.x && qx < c.x + c.w && qy > c.y && qy < c.y + c.d));
      });
      if (lit) { n += dt; if (s.h < 12) m += dt; }
    }
    hours[j * nx + i] = n; am[j * nx + i] = m;
  }
  const out = rooms.filter((r) => r.kind !== 'stair' && r.kind !== 'corridor').map((r) => {
    let sum = 0, cells = 0, lit = 0, mo = 0, most = 0;
    for (let j = Math.floor(r.y / step); j < (r.y + r.d) / step; j++) for (let i = Math.floor(r.x / step); i < (r.x + r.w) / step; i++) {
      const k = j * nx + i; const v = hours[k]; most = Math.max(most, v ?? 0);
      if (v! < 0) continue; cells++; sum += v!; mo += am[k]!; if (v! > 0) lit++;
    }
    return { id: r.id, name: r.name, hours: r1(most), share: cells ? lit / cells : 0, morning: sum ? mo / sum : 0, afternoon: sum ? 1 - mo / sum : 0 };
  });
  return { storey, step, nx, ny, hours, rooms: out };
}

const CX = [0, 1, 0, -1, 0, 1, -1, -1, 1], CY = [0, 0, 1, 0, -1, 1, 1, -1, -1], WT = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36], OPP = [0, 3, 4, 1, 2, 7, 8, 5, 6];
/** Wind through a floor at window height: a lattice-Boltzmann fluid (D2Q9). Speeds relative to the open wind. */
export class AirFlow {
  readonly nx: number; readonly ny: number; private f: Float32Array[]; private g: Float32Array[]; readonly solid: Uint8Array; readonly ux: Float32Array; readonly uy: Float32Array; steps = 0;
  private wx = 0; private wy = 0; private o: number;
  constructor(private d: Design, readonly storey: number, readonly windowsOpen = true, readonly step = 0.16, margin = 3) {
    this.o = -margin; this.nx = Math.ceil((d.plot.widthM + 2 * margin) / step); this.ny = Math.ceil((d.plot.depthM + 2 * margin) / step); const n = this.nx * this.ny;
    this.solid = new Uint8Array(n); this.ux = new Float32Array(n); this.uy = new Float32Array(n);
    this.f = CX.map(() => new Float32Array(n)); this.g = CX.map(() => new Float32Array(n));
    for (const w of d.walls.filter((k) => k.storey === storey)) {
      const gaps = d.openings.filter((o) => o.storey === storey && o.dir === w.dir && Math.abs(o.at - w.at) < 1e-6 && o.from >= w.from - 1e-6 && o.to <= w.to + 1e-6 && (o.kind === 'door' ? !o.external || o.passage === 'open' : windowsOpen && o.sillM < 1.8 && o.headM > 1.2));
      const t = Math.max(w.thickness, step * 1.05) / 2;
      const put = (a: number, b: number) => (w.dir === 'h' ? this.fill(a - t, b + t, w.at - t, w.at + t) : this.fill(w.at - t, w.at + t, a - t, b + t));
      let cur = w.from; for (const o of gaps.sort((a, b) => a.from - b.from)) {
        // A sliding or louvre window opens about half its width; a casement nearly all. Taken as 60%.
        const open = o.kind === 'door' ? o.to - o.from : (o.to - o.from) * 0.6; const m = (o.from + o.to) / 2; if (m - open / 2 > cur) put(cur, m - open / 2 - t); cur = m + open / 2 + t;
      }
      if (w.to > cur) put(cur, w.to);
    }
  }
  private fill(x0: number, x1: number, y0: number, y1: number) {
    const { o, step } = this;
    for (let j = Math.max(0, Math.floor((y0 - o) / step + 0.5)); j < Math.min(this.ny, (y1 - o) / step + 0.5); j++) for (let i = Math.max(0, Math.floor((x0 - o) / step + 0.5)); i < Math.min(this.nx, (x1 - o) / step + 0.5); i++) this.solid[j * this.nx + i] = 1;
  }
  /** Blows from a compass bearing (degrees clockwise from north). */
  wind(fromBearing: number, front: CompassPoint | null) {
    const a = (fromBearing - bearingOf(front)) * rad; // 0 comes straight in from the street
    this.wx = Math.sin(a) * U; this.wy = Math.cos(a) * U;
    for (let k = 0; k < this.solid.length; k++) for (let q = 0; q < 9; q++) this.f[q]![k] = this.solid[k] ? eq(q, 1, 0, 0) : eq(q, 1, this.wx, this.wy);
    this.steps = 0;
  }
  run(n: number) { for (let i = 0; i < n; i++) this.tick(); }
  private tick() {
    const { nx, ny, solid, f, g } = this; const w = 1 / 0.58;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i; if (solid[k]) { this.ux[k] = 0; this.uy[k] = 0; continue; }
      let rho = 0, u = 0, v = 0; for (let q = 0; q < 9; q++) { const p = f[q]![k]!; rho += p; u += p * CX[q]!; v += p * CY[q]!; }
      u /= rho; v /= rho; const s = Math.hypot(u, v); if (s > 0.2) { u *= 0.2 / s; v *= 0.2 / s; }
      const rim = i === 0 || j === 0 || i === nx - 1 || j === ny - 1; if (rim) { u = this.wx; v = this.wy; rho = 1; }
      this.ux[k] = u; this.uy[k] = v;
      for (let q = 0; q < 9; q++) {
        const e = eq(q, rho, u, v); const out = rim ? e : f[q]![k]! + (e - f[q]![k]!) * w;
        const I = i + CX[q]!, J = j + CY[q]!; if (I < 0 || J < 0 || I >= nx || J >= ny) continue; const t = J * nx + I;
        if (solid[t]) g[OPP[q]!]![k] = out; else g[q]![t] = out;
      }
    }
    this.f = g; this.g = f; this.steps++;
  }
  private cell(x: number, y: number) {
    const i = Math.floor((x - this.o) / this.step), j = Math.floor((y - this.o) / this.step);
    return i < 0 || j < 0 || i >= this.nx || j >= this.ny ? -1 : j * this.nx + i;
  }
  at(x: number, y: number): { x: number; y: number } { const k = this.cell(x, y); return k < 0 ? { x: this.wx / U, y: this.wy / U } : { x: this.ux[k]! / U, y: this.uy[k]! / U }; }
  blocked(x: number, y: number) { const k = this.cell(x, y); return k < 0 || this.solid[k] === 1; }
  /** Each room's mean air speed as a share of the wind. */
  rooms(): { id: string; name: string; speed: number; verdict: 'airy' | 'gentle' | 'still' }[] {
    return this.d.rooms.filter((r) => r.storey === this.storey && r.kind !== 'stair').map((r) => {
      let s = 0, n = 0;
      for (let y = r.y + 0.2; y < r.y + r.d - 0.1; y += this.step) for (let x = r.x + 0.2; x < r.x + r.w - 0.1; x += this.step) if (!this.blocked(x, y)) { const v = this.at(x, y); s += Math.hypot(v.x, v.y); n++; }
      const speed = n ? s / n : 0;
      return { id: r.id, name: r.name, speed: r2(speed), verdict: speed > 0.22 ? 'airy' as const : speed > 0.07 ? 'gentle' as const : 'still' as const };
    });
  }
}
const U = 0.075;
function eq(q: number, rho: number, u: number, v: number) { const cu = CX[q]! * u + CY[q]! * v; return WT[q]! * rho * (1 + 3 * cu + 4.5 * cu * cu - 1.5 * (u * u + v * v)); }

/** The roof's height and slope at a plan point (null off it), baked on a fine grid. */
export function roofHeights(d: Design, step = 0.1): { surface: Surface; x0: number; y0: number; x1: number; y1: number; top: number } {
  const planes = roofSurface(d).filter((p) => !isVerticalPlane(p)); const flats = planes.length ? [] : d.blocks.map((b) => ({ x0: b.x, x1: b.x + b.w, y0: b.y, y1: b.y + b.d, z: b.storeys * d.storeyHeightM + d.slabM }));
  const xs = [...planes.flat().map((v) => v[0]), ...flats.flatMap((f) => [f.x0, f.x1])], ys = [...planes.flat().map((v) => v[1]), ...flats.flatMap((f) => [f.y0, f.y1])];
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); const nx = Math.ceil((x1 - x0) / step), ny = Math.ceil((y1 - y0) / step); const z = new Float32Array(nx * ny).fill(-1); const gx = new Float32Array(nx * ny), gy = new Float32Array(nx * ny); let top = 0;
  const eq3 = planes.map((p) => {
    const [a, b] = [p[0]!, p[1]!]; const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
    // u × v from the first corner that does not make it vertical.
    const n = p.slice(2).map((c): [number, number, number] => {
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
      return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    }).find((m) => Math.abs(m[2]) > 1e-9) ?? null;
    return { p, a, n };
  });
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + (i + 0.5) * step, y = y0 + (j + 0.5) * step; const k = j * nx + i;
    for (const { p, a, n } of eq3) { if (!n || !inPoly(x, y, p)) continue; const h = a[2] - (n[0] * (x - a[0]) + n[1] * (y - a[1])) / n[2]; if (h > z[k]!) { z[k] = h; gx[k] = -n[0] / n[2]; gy[k] = -n[1] / n[2]; } }
    for (const f of flats) if (x > f.x0 && x < f.x1 && y > f.y0 && y < f.y1 && f.z > z[k]!) { z[k] = f.z; gx[k] = 0; gy[k] = 0; }
    top = Math.max(top, z[k]!);
  }
  return { x0, y0, x1, y1, top, surface: (x, y) => { const i = Math.floor((x - x0) / step), j = Math.floor((y - y0) / step); if (i < 0 || j < 0 || i >= nx || j >= ny) return null; const k = j * nx + i; if (z[k]! < 0) return null; const L = Math.hypot(gx[k]!, gy[k]!, 1); return { z: z[k]!, nx: -gx[k]! / L, ny: -gy[k]! / L, nz: 1 / L }; } };
}
function inPoly(x: number, y: number, p: [number, number, number][]) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i]!, b = p[j]!; if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; }

/** Litres a second off each roof edge for a rain rate in mm an hour. */
export function roofRunoff(d: Design, mmPerHour = 150): { totalLps: number; edges: { x: number; y: number; lps: number }[] } {
  const r = roofHeights(d, 0.2); const out = new Map<string, { x: number; y: number; n: number }>(); let cells = 0; const st = 0.4;
  for (let y = r.y0 + 0.2; y < r.y1; y += st) for (let x = r.x0 + 0.2; x < r.x1; x += st) {
    if (!r.surface(x, y)) continue; cells++; let px = x, py = y; let last = { x, y };
    for (let k = 0; k < 400; k++) { const s = r.surface(px, py); if (!s) break; last = { x: px, y: py }; const g = Math.hypot(s.nx, s.ny); if (g < 1e-4) break; px += (s.nx / g) * 0.15; py += (s.ny / g) * 0.15; }
    const key = `${Math.round(last.x / 1.5)},${Math.round(last.y / 1.5)}`; const e = out.get(key) ?? { x: last.x, y: last.y, n: 0 }; e.n++; out.set(key, e);
  }
  const perCell = (st * st * mmPerHour) / 3600; return { totalLps: r2(cells * perCell), edges: [...out.values()].map((e) => ({ x: e.x, y: e.y, lps: r2(e.n * perCell) })).sort((a, b) => b.lps - a.lps) };
}
