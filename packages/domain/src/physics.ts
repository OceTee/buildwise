/**
 * A small physics engine for walking through a building and for things that fall, bounce and swing in it. Pure and
 * deterministic: plan metres (x along the frontage, y into the plot) with z up, SI units, fixed steps.
 *
 *  - solid boxes (walls, glass, furniture, steps, floors) found through a spatial hash;
 *  - a person: an upright capsule with weight, who stands on whatever is underfoot, steps up a riser, slides along
 *    walls, falls off edges and cannot walk through anything solid;
 *  - doors: leaves on hinges with inertia, a closer spring and damping, pushed by the person and stopped by their frame;
 *  - balls and drops: spheres with gravity, air drag, bounce, friction and rolling, against boxes, each other and
 *    sloping surfaces (roofs).
 */
import { furnishFloor } from './furnishing';
import { PORCH_DROP_M, solidsFor, type Design, type Opening } from './design';
import type { Landscape } from './landscape';
import { risingStairs, stairRail, stairRun, stairWell } from './stairs';
import { bends, gardenSteps, liftAt, liftOfElement, splitSteps, stretchAt } from './shape';

export const GRAVITY = 9.81;
export interface Solid3 { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number; /** What it is, for telling a person what they met. */ tag: string }
export interface Person { x: number; y: number; z: number; vx: number; vy: number; vz: number; radius: number; height: number; step: number; onGround: boolean }
export interface Door { id: string; hingeX: number; hingeY: number; /** Direction of the closed leaf from the hinge. */ dirX: number; dirY: number; width: number; z0: number; z1: number; angle: number; spin: number; /** Which way it may swing (radians from closed): both, for a person coming from either side. */ max: number; inertia: number }
export interface Ball { x: number; y: number; z: number; vx: number; vy: number; vz: number; r: number; mass: number; bounce: number; friction: number; drag: number; resting: boolean }
/** A sloping surface: height and upward normal at a point, or null off its edge. */
export type Surface = (x: number, y: number) => { z: number; nx: number; ny: number; nz: number } | null;

const CELL = 1;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export class World {
  readonly solids: Solid3[] = [];
  readonly doors: Door[] = [];
  readonly balls: Ball[] = [];
  readonly surfaces: Surface[] = [];
  private grid = new Map<number, number[]>();
  /** Below this nothing falls (the ground). */
  groundZ = 0;
  /** The weather on it: wind (m/s in plan), what wetness leaves of every surface's grip, and bodies of water (their tops). */
  wind = { x: 0, y: 0 }; grip = 1; readonly waters: Solid3[] = [];

  add(s: Solid3) {
    if (!(s.x1 - s.x0 > 1e-4 && s.y1 - s.y0 > 1e-4 && s.z1 - s.z0 > 1e-4)) return;
    const i = this.solids.push(s) - 1;
    for (let cx = Math.floor(s.x0 / CELL); cx <= Math.floor(s.x1 / CELL); cx++) for (let cy = Math.floor(s.y0 / CELL); cy <= Math.floor(s.y1 / CELL); cy++) {
      const k = this.key(cx, cy); const l = this.grid.get(k); if (l) l.push(i); else this.grid.set(k, [i]);
    }
  }
  private key(cx: number, cy: number) { return (cx + 4096) * 8192 + (cy + 4096); }
  /** Boxes whose cells touch a circle's square. */
  near(x: number, y: number, r: number): Solid3[] {
    const out = new Set<number>();
    for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++) for (let cy = Math.floor((y - r) / CELL); cy <= Math.floor((y + r) / CELL); cy++) for (const i of this.grid.get(this.key(cx, cy)) ?? []) out.add(i);
    return [...out].map((i) => this.solids[i]!);
  }
  /** The highest thing a person's feet can rest on at a point, no higher than `top`. */
  floorAt(x: number, y: number, top: number, r = 0.12): number {
    let z = this.groundZ;
    for (const s of this.near(x, y, r)) if (s.z1 <= top + 1e-6 && s.z1 > z && x > s.x0 - r && x < s.x1 + r && y > s.y0 - r && y < s.y1 + r) z = s.z1;
    return z;
  }
  /** Nearest thing straight ahead of a ray in plan at height z (for looking and for the camera). */
  ray(x: number, y: number, z: number, dx: number, dy: number, max: number): number {
    const L = Math.hypot(dx, dy) || 1; const ux = dx / L, uy = dy / L;
    let best = max;
    const seen = new Set<Solid3>();
    for (let t = 0; t < max; t += CELL * 0.9) for (const s of this.near(x + ux * t, y + uy * t, CELL)) {
      if (seen.has(s) || z < s.z0 || z > s.z1) continue; seen.add(s);
      const [a, b] = slab(x, ux, s.x0, s.x1); const [c, d] = slab(y, uy, s.y0, s.y1);
      const t0 = Math.max(a, c), t1 = Math.min(b, d);
      if (t1 >= Math.max(0, t0) && t0 < best) best = Math.max(0, t0);
    }
    return best;
  }

  // ------------------------------------------------------------------ the person

  /** Moves a person for `dt` seconds at a wanted ground speed (m/s). */
  walk(p: Person, wantX: number, wantY: number, dt: number) {
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      // Legs: quick to answer on the ground, hardly any control in the air.
      const grip = p.onGround ? Math.min(1, h * 12) : Math.min(1, h * 1.2);
      p.vx += (wantX - p.vx) * grip; p.vy += (wantY - p.vy) * grip;
      p.x += p.vx * h; p.y += p.vy * h;
      this.pushOut(p);
      this.swingDoors(p, h);
      const floor = this.floorAt(p.x, p.y, p.z + p.step);
      p.vz -= GRAVITY * h;
      if (p.z + p.vz * h <= floor + 1e-4 || (p.onGround && p.z - floor <= p.step && p.vz <= 0)) {
        // Feet follow the steps smoothly rather than jumping from tread to tread.
        const d = floor - p.z;
        p.z = Math.abs(d) < 0.004 ? floor : p.z + d * Math.min(1, h * 14);
        if (p.z < floor - p.step) p.z = floor;
        p.vz = 0; p.onGround = true;
      } else {
        p.z += p.vz * h; p.onGround = false;
        // Heads stop at ceilings.
        for (const s of this.near(p.x, p.y, p.radius)) if (p.vz > 0 && s.z0 > p.z + p.height * 0.5 && s.z0 < p.z + p.height && p.x > s.x0 && p.x < s.x1 && p.y > s.y0 && p.y < s.y1) { p.z = s.z0 - p.height; p.vz = 0; }
      }
    }
  }
  /** Slides the person out of anything solid between their shins and the top of their head. */
  private pushOut(p: Person) {
    const lo = p.z + p.step + 0.01, hi = p.z + p.height;
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      for (const s of this.near(p.x, p.y, p.radius + 0.05)) {
        if (s.z1 <= lo || s.z0 >= hi) continue;
        const cx = clamp(p.x, s.x0, s.x1), cy = clamp(p.y, s.y0, s.y1);
        let dx = p.x - cx, dy = p.y - cy; const d2 = dx * dx + dy * dy;
        if (d2 >= p.radius * p.radius - 1e-12) continue;
        if (d2 < 1e-10) {
          // Inside the box: out by the nearest side.
          const o: [number, number, number][] = [[p.x - s.x0, -1, 0], [s.x1 - p.x, 1, 0], [p.y - s.y0, 0, -1], [s.y1 - p.y, 0, 1]];
          const [m, nx, ny] = o.sort((a, b) => a[0] - b[0])[0]!;
          p.x += nx * (m + p.radius); p.y += ny * (m + p.radius); dx = nx; dy = ny;
        } else {
          const d = Math.sqrt(d2); dx /= d; dy /= d;
          p.x += dx * (p.radius - d); p.y += dy * (p.radius - d);
        }
        const into = p.vx * dx + p.vy * dy;
        if (into < 0) { p.vx -= into * dx; p.vy -= into * dy; }
        moved = true;
      }
      if (!moved) break;
    }
  }

  // ------------------------------------------------------------------ doors

  /** Doors swing on their hinges: a person in the way turns the leaf, the closer brings it back. */
  swingDoors(p: Person | null, dt: number) {
    for (const d of this.doors) {
      let torque = -8 * d.angle - 1.8 * Math.sqrt(8 * d.inertia) * d.spin; // closer, with a damper that stops it swinging to and fro
      if (p && p.z < d.z1 && p.z + p.height > d.z0) {
        const rx = p.x - d.hingeX, ry = p.y - d.hingeY;
        const near = Math.hypot(rx, ry) < d.width + p.radius + 0.35;
        if (near) {
          // Coming up to a door, a person pushes the leaf away from themselves well before they touch it.
          const c = Math.cos(d.angle), s = Math.sin(d.angle);
          const lx = d.dirX * c - d.dirY * s, ly = d.dirX * s + d.dirY * c;
          const along = clamp(rx * lx + ry * ly, 0, d.width); const across = rx * -ly + ry * lx;
          const gap = Math.hypot(rx - lx * along, ry - ly * along) - p.radius;
          const reach = 0.5;
          if (along > 0.05 && gap < reach) {
            const side = across >= 0 ? -1 : 1; // the leaf turns away from the side the person is on
            torque += side * (reach - gap) * 150 * (0.35 + along / d.width);
          }
        }
      }
      d.spin += (torque / d.inertia) * dt;
      d.spin = clamp(d.spin, -5, 5);
      d.angle += d.spin * dt;
      if (Math.abs(d.angle) > d.max) { d.angle = Math.sign(d.angle) * d.max; d.spin *= -0.15; }
      if (Math.abs(d.angle) < 0.012 && Math.abs(d.spin) < 0.04) { d.angle = 0; d.spin = 0; }
    }
  }

  // ------------------------------------------------------------------ balls and drops

  stepBalls(dt: number, person?: Person) {
    const n = Math.max(1, Math.ceil(dt / (1 / 240))); const h = dt / n;
    for (let k = 0; k < n; k++) {
      for (const b of this.balls) {
        if (b.resting) continue;
        const sp = Math.hypot(b.vx, b.vy, b.vz); const drag = 1 / (1 + b.drag * sp * h);
        b.vx *= drag; b.vy *= drag; b.vz = (b.vz - GRAVITY * h) * drag;
        const area = Math.PI * b.r * b.r;
        if (this.wind.x || this.wind.y) { const rx = this.wind.x - b.vx, ry = this.wind.y - b.vy; const f = (0.5 * 1.16 * 0.47 * area * Math.hypot(rx, ry)) / b.mass; b.vx += rx * f * h; b.vy += ry * f * h; }
        for (const w of this.waters) {
          if (b.x < w.x0 || b.x > w.x1 || b.y < w.y0 || b.y > w.y1 || b.z - b.r > w.z1 || b.z + b.r < w.z0) continue;
          // Archimedes: it is pushed up by the weight of the water its sunken cap takes the place of, and slowed by it.
          const d = clamp(w.z1 - (b.z - b.r), 0, 2 * b.r);
          const v = (Math.PI * d * d * (3 * b.r - d)) / 3;
          b.vz += ((998 * v * GRAVITY) / b.mass) * h;
          const slow = 1 / (1 + (v * 998 * 4 * h) / b.mass);
          b.vx *= slow;
          b.vy *= slow;
          b.vz *= slow;
        }
        b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
        const inPool = this.waters.some((w) => b.x > w.x0 && b.x < w.x1 && b.y > w.y0 && b.y < w.y1);
        if (b.z - b.r < (inPool ? -1.4 : this.groundZ)) this.bounce(b, 0, 0, 1, (inPool ? -1.4 : this.groundZ) + b.r - b.z, h);
        for (const s of this.near(b.x, b.y, b.r)) {
          if (s.tag === 'pool') continue;
          const cx = clamp(b.x, s.x0, s.x1), cy = clamp(b.y, s.y0, s.y1), cz = clamp(b.z, s.z0, s.z1);
          const dx = b.x - cx, dy = b.y - cy, dz = b.z - cz; const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= b.r * b.r) continue;
          if (d2 > 1e-12) { const d = Math.sqrt(d2); this.bounce(b, dx / d, dy / d, dz / d, b.r - d, h); } else {
            const o: [number, number, number, number][] = [[b.x - s.x0, -1, 0, 0], [s.x1 - b.x, 1, 0, 0], [b.y - s.y0, 0, -1, 0], [s.y1 - b.y, 0, 1, 0], [s.z1 - b.z, 0, 0, 1], [b.z - s.z0, 0, 0, -1]];
            const [m, nx, ny, nz] = o.sort((p, q) => p[0] - q[0])[0]!; this.bounce(b, nx, ny, nz, m + b.r, h);
          }
        }
        for (const f of this.surfaces) { const g = f(b.x, b.y); if (g && b.z - b.r < g.z && b.z > g.z - 0.3) this.bounce(b, g.nx, g.ny, g.nz, (g.z - (b.z - b.r)) * g.nz, h); }
        if (person && b.z < person.z + person.height && b.z > person.z - b.r) {
          const dx = b.x - person.x, dy = b.y - person.y; const d = Math.hypot(dx, dy); const r = b.r + person.radius;
          if (d < r && d > 1e-6) { const nx = dx / d, ny = dy / d; b.x += nx * (r - d); b.y += ny * (r - d); const into = (b.vx - person.vx * 1.6) * nx + (b.vy - person.vy * 1.6) * ny; if (into < 0) { b.vx -= into * nx; b.vy -= into * ny; b.vz += Math.min(1.2, -into * 0.25); } }
        }
        if (sp < 0.03 && Math.abs(b.vz) < 0.05 && !person) { const g = this.floorAt(b.x, b.y, b.z + 0.02, 0); if (b.z - b.r - g < 0.01) b.resting = true; }
      }
      for (let i = 0; i < this.balls.length; i++) for (let j = i + 1; j < this.balls.length; j++) {
        const a = this.balls[i]!, b = this.balls[j]!;
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        const d = Math.hypot(dx, dy, dz);
        const r = a.r + b.r;
        if (d >= r || d < 1e-9) continue;
        const nx = dx / d, ny = dy / d, nz = dz / d; const m = a.mass + b.mass; const over = r - d;
        a.x -= nx * over * (b.mass / m);
        a.y -= ny * over * (b.mass / m);
        a.z -= nz * over * (b.mass / m);
        b.x += nx * over * (a.mass / m);
        b.y += ny * over * (a.mass / m);
        b.z += nz * over * (a.mass / m);
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny + (b.vz - a.vz) * nz; if (rel >= 0) continue;
        const imp = (-(1 + Math.min(a.bounce, b.bounce)) * rel) / (1 / a.mass + 1 / b.mass);
        a.vx -= (imp / a.mass) * nx;
        a.vy -= (imp / a.mass) * ny;
        a.vz -= (imp / a.mass) * nz;
        b.vx += (imp / b.mass) * nx;
        b.vy += (imp / b.mass) * ny;
        b.vz += (imp / b.mass) * nz;
        a.resting = false; b.resting = false;
      }
    }
  }
  private bounce(b: Ball, nx: number, ny: number, nz: number, over: number, h: number) {
    b.x += nx * over; b.y += ny * over; b.z += nz * over;
    const into = b.vx * nx + b.vy * ny + b.vz * nz;
    if (into >= 0) return;
    const e = -into > 0.35 ? b.bounce : 0;
    const tx = b.vx - into * nx, ty = b.vy - into * ny, tz = b.vz - into * nz; const t = Math.hypot(tx, ty, tz);
    // Coulomb friction at the impact, rolling resistance while in contact.
    const cut = t > 1e-9 ? Math.max(0, 1 - (b.friction * this.grip * (1 + e) * -into) / t - b.friction * 0.6 * h) : 0;
    b.vx = tx * cut - into * e * nx; b.vy = ty * cut - into * e * ny; b.vz = tz * cut - into * e * nz;
  }
}

function slab(p: number, d: number, a: number, b: number): [number, number] {
  if (Math.abs(d) < 1e-9) return p >= a && p <= b ? [-Infinity, Infinity] : [Infinity, -Infinity];
  const t0 = (a - p) / d, t1 = (b - p) / d; return t0 < t1 ? [t0, t1] : [t1, t0];
}

export const person = (x: number, y: number, z: number): Person => ({ x, y, z, vx: 0, vy: 0, vz: 0, radius: 0.2, height: 1.72, step: 0.24, onGround: false });

/** A door leaf for a single or double door (two leaves). */
export function leavesOf(o: Opening, z: number): Door[] {
  if (o.kind !== 'door' || o.passage === 'open' || o.passage === 'arch') return [];
  const len = o.to - o.from; const double = o.passage === 'double' || (len >= 1.4 && o.external);
  const w = double ? len / 2 : len; const z0 = z, z1 = z + o.headM;
  const mk = (id: string, u: number, dir: 1 | -1): Door => ({ id, hingeX: o.dir === 'h' ? u : o.at, hingeY: o.dir === 'h' ? o.at : u, dirX: o.dir === 'h' ? dir : 0, dirY: o.dir === 'h' ? 0 : dir, width: w - 0.02, z0, z1, angle: 0, spin: 0, max: 1.75, inertia: Math.max(1.5, (22 * w * w) / 3) });
  return double ? [mk(`${o.id}a`, o.from, 1), mk(`${o.id}b`, o.to, -1)] : [mk(o.id, o.from, 1)];
}

/** The building as a physical world: walls with their openings, glass, floors, stairs, rails, furniture, the garden. */
export function worldFor(d: Design, land?: Landscape | null): World {
  const w = new World();
  const H = d.storeyHeightM;
  const wells = risingStairs(d.rooms);
  const up = (x: number, y: number) => liftAt(d, x, y); const flight = d.shape?.kind === 'split' ? d.shape.steps : null;
  for (const s of solidsFor(d)) {
    // The gallery that climbs to a raised wing has steps, not a floor.
    if (flight && s.kind === 'slab' && s.storey === 0) { const g = d.blocks.find((q) => q.id === flight.block)!; if (Math.abs(s.cx - g.x - g.w / 2) < 0.02 && Math.abs(s.cy - g.y - g.d / 2) < 0.02) continue; }
    const l = up(s.cx, s.cy); s.cz += l;
    const b = { x0: s.cx - s.sx / 2, x1: s.cx + s.sx / 2, y0: s.cy - s.sy / 2, y1: s.cy + s.sy / 2, z0: s.cz - s.sz / 2, z1: s.cz + s.sz / 2 };
    if (s.kind !== 'slab') { w.add({ ...b, tag: 'wall' }); continue; }
    let pieces = [b];
    if (s.storey > 0 && !s.external) for (const h of wells.filter((k) => k.storey === s.storey - 1)) pieces = pieces.flatMap((q) => cut(q, stairWell(d.rooms, h, H)));
    for (const q of pieces) w.add({ ...q, tag: 'floor' });
  }
  if (flight) {
    const g = d.blocks.find((q) => q.id === flight.block)!; const L = (d.shape as { lift: number }).lift;
    w.add({ x0: g.x, x1: g.x + g.w, y0: g.y - 0.15, y1: flight.y + 0.02, z0: -0.1, z1: d.slabM, tag: 'floor' });
    for (const s of splitSteps(d)) w.add({ x0: s.x, x1: s.x + s.w, y0: s.y, y1: s.y + s.d, z0: 0, z1: d.slabM + s.top, tag: 'stair' });
    w.add({ x0: g.x, x1: g.x + g.w, y0: flight.y + flight.d - 0.02, y1: g.y + g.d + 0.15, z0: 0, z1: d.slabM + L, tag: 'floor' });
    for (const x of [g.x, g.x + g.w]) w.add({ x0: x - 0.11, x1: x + 0.11, y0: g.y, y1: g.y + g.d, z0: 0, z1: L, tag: 'wall' });
  }
  for (const s of gardenSteps(d)) w.add({ x0: s.x, x1: s.x + s.w, y0: s.y, y1: s.y + s.d, z0: 0, z1: s.top, tag: 'stair' });
  for (const r of wells) {
    const run = stairRun(d.rooms, r, H);
    const l = up(r.x + r.w / 2, r.y + r.d / 2);
    const z0 = r.storey * H + (r.storey === 0 ? d.slabM : 0) + l;
    const rise = (r.storey + 1) * H + l - z0;
    for (const s of [...run.steps, ...(run.landing ? [run.landing] : [])]) w.add({ x0: s.x, x1: s.x + s.w, y0: s.y, y1: s.y + s.d, z0: Math.max(z0, z0 + s.up * rise - 0.3), z1: z0 + s.up * rise, tag: 'stair' });
    const rail = stairRail(d.rooms, r, H);
    if (rail) { const z = (r.storey + 1) * H + l; w.add({ x0: Math.min(rail.x0, rail.x1) - 0.03, x1: Math.max(rail.x0, rail.x1) + 0.03, y0: Math.min(rail.y0, rail.y1) - 0.03, y1: Math.max(rail.y0, rail.y1) + 0.03, z0: z, z1: z + 1, tag: 'rail' }); }
  }
  for (const o of d.openings) {
    const [ox, oy] = o.dir === 'h' ? [(o.from + o.to) / 2, o.at] : [o.at, (o.from + o.to) / 2]; const z = o.storey * H + up(ox, oy);
    const t = 0.05;
    if (o.kind === 'window') w.add(o.dir === 'h' ? { x0: o.from, x1: o.to, y0: o.at - t, y1: o.at + t, z0: z + o.sillM, z1: z + o.headM, tag: 'glass' } : { x0: o.at - t, x1: o.at + t, y0: o.from, y1: o.to, z0: z + o.sillM, z1: z + o.headM, tag: 'glass' });
    else w.doors.push(...leavesOf(o, z));
  }
  for (const e of d.elements ?? []) {
    const z = Math.max(0, e.storey) * H + liftOfElement(d, e); const b = { x0: e.x, x1: e.x + e.w, y0: e.y, y1: e.y + e.d };
    if (e.kind === 'porch' || e.kind === 'veranda') {
      w.add({ ...b, z0: z, z1: z + 0.12, tag: 'floor' }); w.add({ ...b, z0: z + H - PORCH_DROP_M - 0.18, z1: z + H - PORCH_DROP_M, tag: 'roof' });
    } else if (e.kind === 'balcony') {
      w.add({ ...b, z0: z - 0.23, z1: z - 0.015, tag: 'floor' });
      const inside = (x: number, y: number) => d.blocks.some((k) => e.storey < k.storeys && x > k.x && x < k.x + k.w && y > k.y && y < k.y + k.d);
      const mx = e.x + e.w / 2, my = e.y + e.d / 2; const t = 0.06;
      if (!inside(mx, e.y - 0.12)) w.add({ ...b, y1: e.y + t, z0: z, z1: z + 1.1, tag: 'rail' });
      if (!inside(mx, e.y + e.d + 0.12)) w.add({ ...b, y0: e.y + e.d - t, z0: z, z1: z + 1.1, tag: 'rail' });
      if (!inside(e.x - 0.12, my)) w.add({ ...b, x1: e.x + t, z0: z, z1: z + 1.1, tag: 'rail' });
      if (!inside(e.x + e.w + 0.12, my)) w.add({ ...b, x0: e.x + e.w - t, z0: z, z1: z + 1.1, tag: 'rail' });
    } else if (e.kind === 'planter' || e.kind === 'screen' || e.kind === 'feature-wall') w.add({ ...b, z0: z, z1: z + (e.heightM ?? (e.kind === 'planter' ? 0.6 : H)), tag: e.kind });
  }
  for (let s = 0; s < d.storeys; s++) for (const f of furnishFloor(d, s)) {
    if (f.kind === 'shower') continue;
    const z = s * H + (s === 0 ? d.slabM : 0) + up(f.x + f.w / 2, f.y + f.d / 2);
    const q = stretchAt(d.shape, f.y + f.d / 2);
    const cx = f.x + f.w / 2, hw = f.w / 2 / q;
    const t = f.kind === 'wardrobe' || f.kind === 'fridge' ? 2 : f.kind === 'counter' || f.kind === 'basin' ? 0.9 : 0.7;
    const m = Math.min(0.06, f.w / 6, f.d / 6);
    w.add({ x0: cx - hw + m, x1: cx + hw - m, y0: f.y + m, y1: f.y + f.d - m, z0: z, z1: z + t, tag: f.kind });
  }
  // The garden is laid out on the ground, not in a bent house's plan: there only the house is solid.
  for (const i of bends(d.shape) ? [] : land?.items ?? []) {
    const b = { x0: i.x, x1: i.x + i.w, y0: i.y, y1: i.y + i.d };
    if (i.kind === 'fence') w.add({ ...b, z0: 0, z1: (i.heightM ?? 2.1) + (i.railM ?? 0), tag: 'fence' });
    else if (i.kind === 'gate') w.add({ ...b, z0: 0, z1: i.heightM ?? 2.1, tag: 'gate' });
    else if (i.kind === 'hedge' || i.kind === 'bed') w.add({ ...b, z0: 0, z1: i.heightM ?? 0.4, tag: i.kind });
    else if (i.kind === 'tree' || i.kind === 'palm') { const x = i.x + i.w / 2, y = i.y + i.d / 2; w.add({ x0: x - 0.18, x1: x + 0.18, y0: y - 0.18, y1: y + 0.18, z0: 0, z1: 3, tag: 'tree' }); } else if (i.kind === 'pool') { w.add({ ...b, z0: 0, z1: 0.5, tag: 'pool' }); w.waters.push({ ...b, z0: -1.4, z1: 0.04, tag: 'water' }); }
  }
  return w;
}

type Flat = { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
function cut(q: Flat, h: { x0: number; x1: number; y0: number; y1: number }): Flat[] {
  const a0 = Math.max(q.x0, h.x0), a1 = Math.min(q.x1, h.x1), c0 = Math.max(q.y0, h.y0), c1 = Math.min(q.y1, h.y1);
  if (a1 <= a0 || c1 <= c0) return [q];
  return [{ ...q, x1: a0 }, { ...q, x0: a1 }, { ...q, x0: a0, x1: a1, y1: c0 }, { ...q, x0: a0, x1: a1, y0: c1 }].filter((k) => k.x1 - k.x0 > 1e-3 && k.y1 - k.y0 > 1e-3);
}

// ------------------------------------------------------------------ finding a way

export interface Waypoint { x: number; y: number; z: number; storey: number }
const STEP = 0.1;

/**
 * Where a person can stand on each floor, and the way between any two places: a grid of 10 cm cells checked against
 * the same solid boxes the walk collides with (doors are passable), joined between floors along the stairs.
 */
export class Navigator {
  private free: Uint8Array[] = [];
  private nx: number; private ny: number;
  /** The grid's corner: the plot's, or further out where a bent house's plan runs past it. */
  private ox = 0; private oy = 0; private links: { storey: number; path: Waypoint[] }[] = [];
  constructor(private d: Design, w: World) {
    let x1 = d.plot.widthM, y1 = d.plot.depthM;
    if (bends(d.shape)) { this.ox = Math.floor(Math.min(0, ...d.blocks.map((b) => b.x - 3))); this.oy = Math.floor(Math.min(0, ...d.blocks.map((b) => b.y - 3))); x1 = Math.max(x1, ...d.blocks.map((b) => b.x + b.w + 3)); y1 = Math.max(y1, ...d.blocks.map((b) => b.y + b.d + 3)); }
    this.nx = Math.ceil((x1 - this.ox) / STEP); this.ny = Math.ceil((y1 - this.oy) / STEP);
    const H = d.storeyHeightM;
    for (let s = 0; s < d.storeys; s++) {
      const base = s * H + (s === 0 ? d.slabM : 0); const g = new Uint8Array(this.nx * this.ny);
      // Blocked cells: anything solid between the shins and the head, grown by the person's radius.
      const inside = new Uint8Array(this.nx * this.ny);
      for (const r of d.rooms) if (r.storey === s) this.fill(inside, r.x, r.x + r.w, r.y, r.y + r.d, 1);
      for (const e of d.elements ?? []) if (e.storey === s && ['porch', 'veranda', 'balcony'].includes(e.kind)) this.fill(inside, e.x, e.x + e.w, e.y, e.y + e.d, 1);
      if (s === 0) inside.fill(1);
      for (let i = 0; i < g.length; i++) g[i] = inside[i]!;
      for (const b of w.solids) { const l = liftAt(d, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2); if (b.z1 > base + l + 0.3 && b.z0 < base + l + 1.6 && b.tag !== 'stair') this.fill(g, b.x0 - 0.21, b.x1 + 0.21, b.y0 - 0.21, b.y1 + 0.21, 0); }
      for (const r of d.rooms) if (r.kind === 'stair' && r.storey === s) {
        const run = stairRun(d.rooms, r, H);
        const below = d.rooms.find((x) => x.kind === 'stair' && x.storey === s - 1 && Math.abs(x.x - r.x) < 0.3 && Math.abs(x.y - r.y) < 0.3);
        const up = d.rooms.some((x) => x.kind === 'stair' && x.storey === s + 1 && Math.abs(x.x - r.x) < 0.3 && Math.abs(x.y - r.y) < 0.3);
        // On the stair itself people follow its line, not the grid: only the foot and the head are floor.
        const keep = new Uint8Array(g.length); if (up) this.fill(keep, run.foot.x, run.foot.x + run.foot.w, run.foot.y, run.foot.y + run.foot.d, 1);
        if (below) { const h = stairRun(d.rooms, below, H).head; this.fill(keep, h.x, h.x + h.w, h.y, h.y + h.d, 1); }
        this.each(r.x + 0.02, r.x + r.w - 0.02, r.y + 0.02, r.y + r.d - 0.02, (i) => { if (!keep[i]) g[i] = 0; });
        if (up) this.links.push({ storey: s, path: this.stairPath(r) });
      }
      this.free.push(g);
    }
  }
  private each(x0: number, x1: number, y0: number, y1: number, f: (i: number) => void) {
    for (let j = Math.max(0, Math.ceil((y0 - this.oy) / STEP - 0.5)); j < Math.min(this.ny, (y1 - this.oy) / STEP - 0.5 + 1e-9); j++) for (let i = Math.max(0, Math.ceil((x0 - this.ox) / STEP - 0.5)); i < Math.min(this.nx, (x1 - this.ox) / STEP - 0.5 + 1e-9); i++) f(j * this.nx + i);
  }
  private fill(g: Uint8Array, x0: number, x1: number, y0: number, y1: number, v: 0 | 1) { this.each(x0, x1, y0, y1, (i) => { g[i] = v; }); }
  /** The height a person stands at on a floor (the ground floor's slab above the ground). */
  private floorZ(storey: number) { return storey * this.d.storeyHeightM + (storey === 0 ? this.d.slabM : 0); }
  /** The middle of grid cell `c` on a floor, at height `z`. */
  private point(c: number, storey: number, z = this.floorZ(storey)): Waypoint {
    return { x: this.ox + ((c % this.nx) + 0.5) * STEP, y: this.oy + (Math.floor(c / this.nx) + 0.5) * STEP, z, storey };
  }
  private stairPath(r: Design['rooms'][number]): Waypoint[] {
    const run = stairRun(this.d.rooms, r, this.d.storeyHeightM);
    const H = this.d.storeyHeightM;
    const z0 = this.floorZ(r.storey);
    const rise = (r.storey + 1) * H - z0;
    const mid = (s: { x: number; y: number; w: number; d: number }, up: number): Waypoint => ({ x: s.x + s.w / 2, y: s.y + s.d / 2, z: z0 + up * rise, storey: r.storey });
    const n = run.steps.length; const n1 = run.kind === 'folded' ? run.steps.findIndex((s, i) => i > 0 && run.landing && s.up > run.landing.up) : n;
    const first = run.steps.slice(0, n1), second = run.steps.slice(n1);
    const pts: Waypoint[] = [];
    const toward = (a: { x: number; y: number; w: number; d: number }, f: { x: number; y: number; w: number; d: number }, up: number): Waypoint => (run.axis === 'x' ? { x: f.x + f.w / 2, y: a.y + a.d / 2, z: z0 + up * rise, storey: r.storey + (up === 1 ? 1 : 0) } : { x: a.x + a.w / 2, y: f.y + f.d / 2, z: z0 + up * rise, storey: r.storey + (up === 1 ? 1 : 0) });
    pts.push(toward(first[0]!, run.foot, 0), ...first.map((s) => mid(s, s.up)));
    if (run.landing) { pts.push(toward(first[0]!, run.landing, run.landing.up), toward(second[0] ?? first[0]!, run.landing, run.landing.up)); pts.push(...second.map((s) => mid(s, s.up))); }
    pts.push(toward(second.length ? second[second.length - 1]! : first[first.length - 1]!, run.head, 1));
    return pts;
  }
  /** The nearest place on a floor where a person can stand. */
  spot(x: number, y: number, storey: number, within?: { x: number; y: number; w: number; d: number }): Waypoint | null {
    const g = this.free[storey]; if (!g) return null;
    let best = -1, bd = Infinity;
    for (let j = 0; j < this.ny; j++) for (let i = 0; i < this.nx; i++) {
      if (!g[j * this.nx + i]) continue; const px = this.ox + (i + 0.5) * STEP, py = this.oy + (j + 0.5) * STEP;
      if (within && (px < within.x || px > within.x + within.w || py < within.y || py > within.y + within.d)) continue;
      const d = (px - x) ** 2 + (py - y) ** 2; if (d < bd) { bd = d; best = j * this.nx + i; }
    }
    return best < 0 ? null : this.point(best, storey);
  }
  /** Distances on one floor from a cell (metres; Infinity where it cannot be reached), with where each cell was reached from. */
  private flood(storey: number, start: number): { dist: Float32Array; from: Int32Array } {
    const g = this.free[storey]!; const dist = new Float32Array(g.length).fill(Infinity); const from = new Int32Array(g.length).fill(-1);
    // Dial's buckets: steps cost 10 or 14 tenths, so a circular bucket queue keeps it linear.
    const buckets: number[][] = []; const put = (i: number, d: number) => { (buckets[Math.round(d)] ??= []).push(i); };
    dist[start] = 0; put(start, 0);
    for (let k = 0; k < buckets.length; k++) for (const i of buckets[k] ?? []) {
      if (dist[i]! < k - 0.5) continue;
      const x = i % this.nx, y = Math.floor(i / this.nx);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue; const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= this.nx || Y >= this.ny) continue;
        const j = Y * this.nx + X; if (!g[j]) continue; if (dx && dy && (!g[y * this.nx + X] || !g[Y * this.nx + x])) continue;
        const nd = dist[i]! + (dx && dy ? 14 : 10); if (nd < dist[j]!) { dist[j] = nd; from[j] = i; put(j, nd); }
      }
    }
    return { dist, from };
  }
  private cell(p: Waypoint) { return Math.floor((p.y - this.oy) / STEP) * this.nx + Math.floor((p.x - this.ox) / STEP); }
  /** The way on foot from one place to another, by the stairs if need be; null when there is none. */
  route(a: Waypoint, b: Waypoint): Waypoint[] | null {
    const goUp = b.storey > a.storey; let cur = a; const out: Waypoint[] = [];
    const leg = (from: Waypoint, to: Waypoint): Waypoint[] | null => {
      const s = this.spot(from.x, from.y, from.storey), e = this.spot(to.x, to.y, to.storey); if (!s || !e) return null;
      const f = this.flood(from.storey, this.cell(s)); let i = this.cell(e); if (!Number.isFinite(f.dist[i]!)) return null;
      const cells: number[] = []; while (i >= 0) { cells.push(i); i = f.from[i]!; }
      const z = this.floorZ(from.storey);
      return this.smooth(cells.reverse().map((c) => this.point(c, from.storey, z)));
    };
    for (let guard = 0; cur.storey !== b.storey && guard < 12; guard++) {
      const s = goUp ? cur.storey : cur.storey - 1; let best: { p: Waypoint[]; way: Waypoint[] } | null = null;
      for (const l of this.links.filter((k) => k.storey === s)) { const path = goUp ? l.path : [...l.path].reverse(); const p = leg(cur, { ...path[0]!, storey: cur.storey }); if (p && (!best || p.length < best.p.length)) best = { p, way: path }; }
      if (!best) return null;
      out.push(...best.p, ...best.way); const last = best.way[best.way.length - 1]!; cur = { ...last, storey: cur.storey + (goUp ? 1 : -1) };
    }
    const end = leg(cur, b); if (!end) return null;
    out.push(...end); return out;
  }
  /** Where a walk from `a` comes out on another floor (the head or foot of the stair), or `a` itself. */
  private arrive(a: Waypoint, storey: number): Waypoint | null {
    let cur = a;
    for (let guard = 0; cur.storey !== storey && guard < 12; guard++) {
      const up = storey > cur.storey; const s = up ? cur.storey : cur.storey - 1; const l = this.links.find((k) => k.storey === s); if (!l) return null;
      const end = up ? l.path[l.path.length - 1]! : l.path[0]!; cur = { ...end, storey: s + (up ? 1 : 0) };
    }
    return cur;
  }
  /** The place in a room nearest its middle (or, with `lookAt`, furthest from that point) that a person starting at `a` can get to;
  null when they cannot get in. */
  into(a: Waypoint, room: { x: number; y: number; w: number; d: number; storey: number }, lookAt?: { x: number; y: number }): Waypoint | null {
    const at = this.arrive(a, room.storey); const s = at && this.spot(at.x, at.y, room.storey); if (!s) return null;
    const f = this.flood(room.storey, this.cell(s)); let best = -1, bd = Infinity;
    this.each(room.x + 0.15, room.x + room.w - 0.15, room.y + 0.15, room.y + room.d - 0.15, (i) => {
      if (!Number.isFinite(f.dist[i]!)) return;
      const x = this.ox + (i % this.nx + 0.5) * STEP, y = this.oy + (Math.floor(i / this.nx) + 0.5) * STEP;
      // To look round, stand well back from what is being looked at.
      const d = lookAt ? -Math.hypot(x - lookAt.x, y - lookAt.y) : (x - room.x - room.w / 2) ** 2 + (y - room.y - room.d / 2) ** 2;
      if (d < bd) { bd = d; best = i; }
    });
    return best < 0 ? null : this.point(best, room.storey);
  }
  /** Straightens a grid path where a person can walk straight. */
  private smooth(p: Waypoint[]): Waypoint[] {
    if (p.length < 3) return p; const g = this.free[p[0]!.storey]!; const out = [p[0]!]; let i = 0;
    const clear = (a: Waypoint, b: Waypoint) => { const L = Math.hypot(b.x - a.x, b.y - a.y); for (let t = 0; t <= L; t += STEP / 2) { const x = a.x + ((b.x - a.x) * t) / (L || 1), y = a.y + ((b.y - a.y) * t) / (L || 1); if (!g[Math.floor((y - this.oy) / STEP) * this.nx + Math.floor((x - this.ox) / STEP)]) return false; } return true; };
    while (i < p.length - 1) { let j = Math.min(p.length - 1, i + 60); while (j > i + 1 && !clear(p[i]!, p[j]!)) j--; out.push(p[j]!); i = j; }
    return out;
  }
}
