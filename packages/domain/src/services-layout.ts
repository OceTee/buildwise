/**
 * Where the building services go: the same plans the engineering tab works out (units, pipes, stacks, boards), placed in
 * the building as equipment and runs, so they can be seen in 3D and checked against the rooms. A concept for engineers
 * to start from: runs follow ceilings, walls and the outside of the house; sizes are the plans' own.
 *
 * Plan metres, z up from the ground.
 */
import { WET, type Design, type Rect, type Room } from './design';
import { furnishFloor, type Furnishing } from './furnishing';
import type { EngineeringSet } from './engineering';
import type { Landscape } from './landscape';
import { roofForm } from './roof-form';
import { risingStairs } from './stairs';
import { boundsOf, houseBlocks } from './geom';

export const SERVICE_SYSTEMS = ['cooling', 'air', 'cold', 'hot', 'waste', 'rain', 'power', 'light', 'fire'] as const;
export type ServiceSystem = (typeof SERVICE_SYSTEMS)[number];
export const SERVICE_LABEL: Record<ServiceSystem, string> = { cooling: 'Cooling', air: 'Fresh and extract air', cold: 'Cold water', hot: 'Hot water', waste: 'Drainage', rain: 'Rainwater', power: 'Power', light: 'Lighting', fire: 'Fire safety' };
export interface P3 { x: number; y: number; z: number }
export interface ServiceItem { id: string; system: ServiceSystem; kind: string; label: string; detail: string; x: number; y: number; z: number; w: number; d: number; h: number; shape: 'box' | 'cylinder' | 'disc'; tilt?: number }
export interface ServiceRun { id: string; system: ServiceSystem; label: string; mm: number; /** Rectangular duct (mm across, mm deep). */ rect?: [number, number]; pts: P3[] }
export interface ServicesLayout { items: ServiceItem[]; runs: ServiceRun[]; notes: string[] }
export interface ServiceExtras { solarPanels?: number; inverterKw?: number; batteryKwh?: number; generatorKva?: number; borehole?: boolean }

type Side = 'front' | 'rear' | 'left' | 'right';
interface Spot { x: number; y: number; /** Into the room. */ nx: number; ny: number; external: boolean; side: Side; room: Room }
const SIDES: Side[] = ['front', 'rear', 'left', 'right'];
const len = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export function servicesLayout(d: Design, e: EngineeringSet, extras: ServiceExtras = {}, land?: Landscape | null): ServicesLayout {
  const items: ServiceItem[] = []; const runs: ServiceRun[] = []; const notes: string[] = []; let n = 0;
  const H = d.storeyHeightM; const W = d.plot.widthM, D = d.plot.depthM;
  const item = (o: Omit<ServiceItem, 'id'>) => { items.push({ id: `i${++n}`, ...o }); };
  const run = (system: ServiceSystem, label: string, mm: number, pts: P3[], rect?: [number, number]) => {
    const out: P3[] = []; for (const p of pts) { const l = out[out.length - 1]; if (!l || len(l, p) > 0.01) out.push({ x: p.x, y: p.y, z: p.z }); }
    if (out.length > 1) runs.push({ id: `r${++n}`, system, label, mm, ...(rect ? { rect } : {}), pts: out });
  };
  const floorZ = (s: number) => s * H + (s === 0 ? d.slabM : 0);
  /** Just under a ceiling, in the zone a false ceiling or a boxed-in corner would hide. */
  const ceilZ = (s: number, drop = 0.14) => (s + 1) * H - (s + 1 < d.storeys ? d.slabM : 0) - drop;
  const house = houseBlocks(d); const core = house.length ? house : d.blocks;
  const inBlock = (x: number, y: number, s: number) => d.blocks.some((b) => s < b.storeys && x > b.x + 0.01 && x < b.x + b.w - 0.01 && y > b.y + 0.01 && y < b.y + b.d - 0.01);
  const roomAt = (x: number, y: number, s: number) => d.rooms.find((r) => r.storey === s && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.d);
  const furn = Array.from({ length: d.storeys }, (_, s) => furnishFloor(d, s));

  /** Clear places on a room's walls at a height, the widest stretch of each wall first. */
  const wallSpots = (r: Room, width: number, zLo: number, zHi: number): Spot[] => {
    const out: (Spot & { room: Room; span: number })[] = [];
    for (const side of SIDES) {
      const horiz = side === 'front' || side === 'rear'; const at = side === 'front' ? r.y : side === 'rear' ? r.y + r.d : side === 'left' ? r.x : r.x + r.w;
      const a0 = horiz ? r.x : r.y, a1 = horiz ? r.x + r.w : r.y + r.d;
      if (!d.walls.some((w) => w.storey === r.storey && w.dir === (horiz ? 'h' : 'v') && Math.abs(w.at - at) < 0.02 && w.from < (a0 + a1) / 2 && w.to > (a0 + a1) / 2)) continue;
      let free: [number, number][] = [[a0 + 0.12, a1 - 0.12]];
      const cut = (lo: number, hi: number) => { free = free.flatMap(([p, q]) => [[p, Math.min(q, lo)], [Math.max(p, hi), q]] as [number, number][]).filter(([p, q]) => q - p > 0.05); };
      for (const o of d.openings) if (o.storey === r.storey && o.dir === (horiz ? 'h' : 'v') && Math.abs(o.at - at) < 0.02 && o.sillM < zHi && o.headM > zLo) cut(o.from - 0.05, o.to + 0.05);
      if (zLo < 2.3) for (const f of furn[r.storey] ?? []) if (f.roomId === r.id && (f.kind === 'wardrobe' || f.kind === 'fridge') && (horiz ? Math.abs((side === 'front' ? f.y : f.y + f.d) - at) < 0.2 : Math.abs((side === 'left' ? f.x : f.x + f.w) - at) < 0.2)) cut(horiz ? f.x : f.y, horiz ? f.x + f.w : f.y + f.d);
      for (const [p, q] of free) {
        if (q - p < width) continue; const m = (p + q) / 2; const [x, y] = horiz ? [m, at] : [at, m]; const [nx, ny] = side === 'front' ? [0, 1] : side === 'rear' ? [0, -1] : side === 'left' ? [1, 0] : [-1, 0];
        out.push({ x, y, nx, ny, side, room: r, span: q - p, external: !inBlock(x - nx * 0.3, y - ny * 0.3, r.storey) });
      }
    }
    return out.sort((a, b) => b.span - a.span);
  };
  /** Right-angled, along x then y, at one height. */
  const bend = (a: P3, b: P3, xFirst = true): P3[] => [a, xFirst ? { x: b.x, y: a.y, z: a.z } : { x: a.x, y: b.y, z: a.z }, { x: b.x, y: b.y, z: a.z }, b];
  /** Free ground for something standing outside, preferring the rear, clear of the house, the drive and the garden's things. */
  const taken: Rect[] = [...d.blocks.map((b) => grow(b, 0.8)), ...d.parking, ...(d.elements ?? []).filter((x) => x.storey === 0).map((x) => grow(x, 0.3)), ...(land?.items ?? []).filter((i) => ['tree', 'palm', 'pool', 'gazebo', 'gate'].includes(i.kind)).map((i) => ({ x: i.x + i.w / 2 - 0.8, y: i.y + i.d / 2 - 0.8, w: i.kind === 'pool' || i.kind === 'gazebo' ? i.w + 1 : 1.6, d: i.kind === 'pool' || i.kind === 'gazebo' ? i.d + 1 : 1.6 }))];
  const ground = (w: number, dd: number, score: (x: number, y: number) => number): { x: number; y: number } | null => {
    let best: { x: number; y: number; s: number } | null = null;
    for (let y = 0.5 + dd / 2; y <= D - 0.5 - dd / 2; y += 0.25) for (let x = 0.5 + w / 2; x <= W - 0.5 - w / 2; x += 0.25) {
      const r = { x: x - w / 2, y: y - dd / 2, w, d: dd }; if (taken.some((t) => hit(t, r))) continue;
      const s = score(x, y); if (!best || s > best.s) best = { x, y, s };
    }
    if (best) taken.push({ x: best.x - w / 2 - 0.2, y: best.y - dd / 2 - 0.2, w: w + 0.4, d: dd + 0.4 });
    return best;
  };
  const { x0: hx0, x1: hx1, y0: hy0, y1: hy1 } = boundsOf(core);
  const top = Math.max(...core.map((b) => b.storeys));
  const voidZ = (x: number, y: number) => { const b = d.blocks.find((k) => x >= k.x - 0.1 && x <= k.x + k.w + 0.1 && y >= k.y - 0.1 && y <= k.y + k.d + 0.1); return (b?.storeys ?? top) * H + 0.14; };

  // ------------------------------------------------------------------ foul drainage
  const dr = e.drainage.result; const outlets: { f: Furnishing; r: Room; x: number; y: number; z: number; mm: number; hot: boolean; what: string }[] = [];
  for (const r of d.rooms) for (const f of furn[r.storey]!.filter((k) => k.roomId === r.id)) {
    const back = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }[f.back]!;
    const bx = f.x + f.w / 2 + (back[0]! * f.w) / 2, by = f.y + f.d / 2 + (back[1]! * f.d) / 2;
    if (f.kind === 'toilet') outlets.push({ f, r, x: bx, y: by, z: floorZ(r.storey) + 0.25, mm: 100, hot: false, what: 'WC' });
    else if (f.kind === 'basin') outlets.push({ f, r, x: bx, y: by, z: floorZ(r.storey) + 0.6, mm: 40, hot: true, what: 'Basin' });
    else if (f.kind === 'shower') outlets.push({ f, r, x: bx, y: by, z: floorZ(r.storey) + 1.1, mm: 50, hot: true, what: 'Shower' });
    else if (f.kind === 'counter' && Math.max(f.w, f.d) > 1.5) { const L = f.turn ? f.d : f.w; const u = L * 0.22; const s = f.back === 'n' ? [u, 0] : f.back === 's' ? [-u, 0] : f.back === 'e' ? [0, -u] : [0, u]; outlets.push({ f, r, x: bx + s[0]!, y: by + s[1]!, z: floorZ(r.storey) + 0.65, mm: 50, hot: true, what: 'Kitchen sink' }); }
  }
  const tankAt = ground(2.4, 1.6, (x, y) => -Math.abs(y - (D - 2)) * 0.6 - Math.abs(x - (hx1 + 1.5)) * 0.15 - (y < hy1 ? 20 : 0));
  const sepW = 1.6, sepL = Math.min(4.2, Math.max(2.2, dr.septic.volumeL / 1000 / 1.6 / 1.5));
  const septic = ground(sepL, sepW, (x, y) => (tankAt ? Math.min(15, Math.hypot(x - tankAt.x, y - tankAt.y)) : 0) - Math.min(Math.abs(y - hy1), Math.abs(y - hy0)) * 0.3);
  const soak = septic ? ground(1.8, 1.8, (x, y) => (tankAt ? Math.min(18, Math.hypot(x - tankAt.x, y - tankAt.y)) : 0) - Math.abs(Math.hypot(x - septic.x, y - septic.y) - 4) * 1.2) : null;
  if (septic) item({ system: 'waste', kind: 'septic', label: 'Septic tank', detail: `${Math.round(dr.septic.volumeL).toLocaleString('en-NG')} litres for ${dr.septic.persons} people`, x: septic.x, y: septic.y, z: -0.95, w: sepL, d: sepW, h: 1.5, shape: 'box' });
  else notes.push('No clear ground was found for the septic tank on this plot: it needs a place agreed with the engineer.');
  if (soak) item({ system: 'waste', kind: 'soakaway', label: 'Soakaway', detail: `${Math.round(dr.septic.soakawayM2)} m² of soakaway wall, at least 15 m from a borehole`, x: soak.x, y: soak.y, z: -1.1, w: 1.7, d: 1.7, h: 1.9, shape: 'cylinder' });
  const chambers: P3[] = [];
  const stacks = dr.stacks.length ? dr.stacks : [];
  // A room on a stack's list drains to it; ground-floor rooms with none go straight out to a chamber.
  const serves = (r: Room) => stacks.find((s) => s.storeys.includes(r.storey) && s.rooms.includes(r.name) && Math.hypot(s.x - r.x - r.w / 2, s.y - r.y - r.d / 2) < 8)
    ?? (r.storey > 0 ? [...stacks].sort((p, q) => Math.hypot(p.x - r.x - r.w / 2, p.y - r.y - r.d / 2) - Math.hypot(q.x - r.x - r.w / 2, q.y - r.y - r.d / 2))[0] : undefined);
  /** The nearest point just outside the house. */
  const outside = (x: number, y: number): { x: number; y: number } => {
    const c = [{ x: hx0 - 0.6, y }, { x: hx1 + 0.6, y }, { x, y: hy0 - 0.6 }, { x, y: hy1 + 0.6 }];
    for (let k = 0.3; k < 25; k += 0.3) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) { const px = x + dx * k, py = y + dy * k; if (!d.blocks.some((b) => px > b.x - 0.5 && px < b.x + b.w + 0.5 && py > b.y - 0.5 && py < b.y + b.d + 0.5) && px > 0.3 && px < W - 0.3 && py > 0.3 && py < D - 0.3) return { x: px, y: py }; }
    return c[0]!;
  };
  for (const s of stacks) {
    const z0 = -0.35; const zt = s.ventMm || s.storeys.length > 1 || Math.max(...s.storeys) > 0 ? voidZ(s.x, s.y) + 1.1 : floorZ(0) + 0.1;
    run('waste', `Soil stack, ${s.mm} mm, serving ${s.rooms.join(', ')}`, s.mm, [{ x: s.x, y: s.y, z: zt }, { x: s.x, y: s.y, z: z0 }]);
    const c = outside(s.x, s.y); const cz = z0 - 0.02 * Math.hypot(c.x - s.x, c.y - s.y);
    run('waste', 'Drain to the first chamber', 100, [{ x: s.x, y: s.y, z: z0 }, { x: c.x, y: c.y, z: cz }]);
    if (!chambers.some((k) => Math.hypot(k.x - c.x, k.y - c.y) < 1)) chambers.push({ ...c, z: cz });
  }
  const direct = new Map<string, { x: number; y: number; z: number }>();
  for (const o of outlets) {
    const s = serves(o.r);
    const z = floorZ(o.r.storey) - 0.1;
    const from: P3[] = [{ x: o.x, y: o.y, z: o.what === 'Shower' ? z + 0.1 : o.z }, { x: o.x, y: o.y, z }];
    const label = `${o.what} branch, ${o.mm} mm, ${o.r.name}`;
    if (s) { run('waste', label, o.mm, [...from, { x: s.x, y: o.y, z: z - 0.01 }, { x: s.x, y: s.y, z: z - 0.03 }]); continue; }
    let c = direct.get(o.r.id);
    if (!c) {
      const q = outside(o.x, o.y);
      const near = chambers.find((k) => Math.hypot(k.x - q.x, k.y - q.y) < 1.2);
      c = near ?? { ...q, z: -0.32 - 0.015 * Math.hypot(q.x - o.x, q.y - o.y) };
      if (!near) chambers.push(c); direct.set(o.r.id, c);
    }
    run('waste', label, o.mm, [...from, { x: o.x, y: o.y, z: -0.3 }, { x: c.x, y: o.y, z: -0.31 }, { x: c.x, y: c.y, z: Math.min(c.z, -0.32) }]);
  }
  if (septic) {
    // Chamber to chamber round the outside of the house, falling to the septic tank.
    const ordered = [...chambers].sort((a, b) => Math.hypot(b.x - septic.x, b.y - septic.y) - Math.hypot(a.x - septic.x, a.y - septic.y)); let z = -0.45;
    for (const [k, c] of ordered.entries()) {
      item({ system: 'waste', kind: 'chamber', label: 'Inspection chamber', detail: 'For rodding; at every junction and change of direction', x: c.x, y: c.y, z: -0.3, w: 0.6, d: 0.6, h: 0.7, shape: 'box' });
      const to = ordered[k + 1] ?? { x: septic.x, y: septic.y, z: 0 }; const path = round(d, c, to); const pts: P3[] = []; let last = { x: c.x, y: c.y };
      for (const p of path) { z -= Math.hypot(p.x - last.x, p.y - last.y) * 0.0125; pts.push({ ...p, z }); last = p; }
      run('waste', `Drain, ${dr.drain.mm} mm at 1 in ${dr.drain.fall}`, dr.drain.mm, [{ x: c.x, y: c.y, z: pts[0] ? pts[0].z + 0.01 : z }, ...pts]);
    }
    if (soak) run('waste', 'Effluent to the soakaway', 100, [{ x: septic.x, y: septic.y, z: -0.55 }, { x: soak.x, y: soak.y, z: -0.65 }]);
  }

  // ------------------------------------------------------------------ water
  const pl = e.plumbing.result;
  const mainMm = pl.pipes[0]?.mm ?? 32;
  const branchMm = pl.pipes.find((p) => p.what.startsWith('Branch'))?.mm ?? 25;
  const riserMm = pl.pipes.find((p) => p.what.includes('riser'))?.mm ?? mainMm;
  const tankV = Math.max(500, pl.tank.highTankL) / 1000;
  const tankR = Math.cbrt(tankV / (2 * Math.PI));
  const tankH = tankR * 2;
  const standH = pl.tank.where === 'stand' ? Math.max(2.5, pl.tank.heightM) : top * H + 1.2;
  if (tankAt) {
    item({ system: 'cold', kind: 'tank', label: 'Overhead tank', detail: `${Math.round(pl.tank.highTankL).toLocaleString('en-NG')} litres at ${standH.toFixed(1)} m`, x: tankAt.x, y: tankAt.y, z: standH + tankH / 2, w: tankR * 2, d: tankR * 2, h: tankH, shape: 'cylinder' });
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) item({ system: 'cold', kind: 'stand', label: 'Tank stand', detail: 'Steel stand on a concrete base', x: tankAt.x + a * 0.6, y: tankAt.y + b * 0.6, z: standH / 2, w: 0.1, d: 0.1, h: standH, shape: 'box' });
    item({ system: 'cold', kind: 'stand', label: 'Tank platform', detail: '', x: tankAt.x, y: tankAt.y, z: standH - 0.05, w: 1.5, d: 1.5, h: 0.1, shape: 'box' });
    if (pl.tank.groundTankL > 0) item({ system: 'cold', kind: 'ground-tank', label: 'Ground storage', detail: `${Math.round(pl.tank.groundTankL).toLocaleString('en-NG')} litres`, x: tankAt.x - 0.9, y: tankAt.y, z: 0.6, w: 1, d: 1, h: 1.2, shape: 'cylinder' });
    if (extras.borehole !== false) {
      const bore = ground(0.6, 0.6, (x, y) => (septic ? Math.min(16, Math.hypot(x - septic.x, y - septic.y)) : 0) + (soak ? Math.min(16, Math.hypot(x - soak.x, y - soak.y)) : 0) - Math.hypot(x - tankAt.x, y - tankAt.y) * 0.2);
      if (bore) {
        item({ system: 'cold', kind: 'borehole', label: 'Borehole', detail: 'Submersible pump; keep 15 m from the soakaway', x: bore.x, y: bore.y, z: 0.15, w: 0.4, d: 0.4, h: 0.5, shape: 'cylinder' });
        run('cold', 'Rising main from the borehole', 32, [{ x: bore.x, y: bore.y, z: -3 }, { x: bore.x, y: bore.y, z: -0.4 }, { x: tankAt.x + 0.4, y: bore.y, z: -0.4 }, { x: tankAt.x + 0.4, y: tankAt.y, z: -0.4 }, { x: tankAt.x + 0.4, y: tankAt.y, z: standH + tankH * 0.9 }]);
        const gap = soak ? Math.hypot(bore.x - soak.x, bore.y - soak.y) : 99;
        if (gap < 15) notes.push(`On this plot the borehole can stand only about ${Math.round(gap)} m from the soakaway; 15 m is wanted. Use the public main, a treatment plant, or agree a lined borehole with the engineer.`);
      }
    }
  }
  const wetOut = outlets.filter((o) => !!o);
  const byRoom = new Map<string, typeof outlets>();
  for (const o of wetOut) byRoom.set(o.r.id, [...(byRoom.get(o.r.id) ?? []), o]);
  const heads = [...byRoom.values()].map((os) => ({ os, r: os[0]!.r, x: os.reduce((s, o) => s + o.x, 0) / os.length, y: os.reduce((s, o) => s + o.y, 0) / os.length }));
  const entry = tankAt ? { x: Math.min(hx1 - 0.2, Math.max(hx0 + 0.2, tankAt.x)), y: hy1 } : { x: hx1, y: hy1 };
  if (heads.length) {
    const src: P3 = tankAt ? { x: tankAt.x - 0.4, y: tankAt.y, z: standH + 0.1 } : { x: entry.x, y: entry.y + 2, z: 1 };
    const vz = voidZ(entry.x, entry.y - 0.3);
    run('cold', `Main from the tank, ${mainMm} mm`, mainMm, [src, { ...src, z: -0.35 }, { x: src.x, y: hy1 + 0.12, z: -0.35 }, { x: entry.x, y: hy1 + 0.12, z: -0.35 }, { x: entry.x, y: hy1 + 0.12, z: vz }, { x: entry.x, y: hy1 - 0.2, z: vz }]);
    // A trunk along the middle of the house in the roof space, and a drop over each wet room (shared by rooms above each other).
    const groups: { x: number; y: number; hs: typeof heads }[] = [];
    for (const h of [...heads].sort((a, b) => b.r.storey - a.r.storey)) { const g = groups.find((k) => Math.abs(k.x - h.x) < 1.6 && Math.abs(k.y - h.y) < 1.6); if (g) g.hs.push(h); else groups.push({ x: h.x, y: h.y, hs: [h] }); }
    const trunkX = groups.map((g) => g.x).sort((a, b) => a - b)[Math.floor(groups.length / 2)]!;
    const ys = groups.map((g) => g.y);
    run('cold', `Roof-space main, ${mainMm} mm`, mainMm, [{ x: entry.x, y: hy1 - 0.2, z: vz }, { x: trunkX, y: hy1 - 0.2, z: vz }, { x: trunkX, y: Math.min(...ys), z: vz }]);
    for (const g of groups) {
      const lo = Math.min(...g.hs.map((h) => h.r.storey)); const gz = voidZ(g.x, g.y);
      run('cold', `Riser, ${riserMm} mm`, riserMm, [{ x: trunkX, y: g.y, z: vz }, { x: g.x, y: g.y, z: Math.max(vz, gz) }, { x: g.x, y: g.y, z: ceilZ(lo) }]);
      for (const h of g.hs) {
        const cz = ceilZ(h.r.storey);
        // A hot-water heater over the door side of each bathroom and the kitchen.
        const hot = pl.hotWater.kind !== 'none' && h.os.some((o) => o.hot && o.what !== 'Basin') ? wallSpots(h.r, 0.45, 1.7, 2.4)[0] : undefined;
        let hp: P3 | null = null;
        if (hot) { hp = { x: hot.x + hot.nx * 0.2, y: hot.y + hot.ny * 0.2, z: floorZ(h.r.storey) + 2.1 }; item({ system: 'hot', kind: 'heater', label: 'Water heater', detail: `${Math.round(pl.hotWater.storageL / Math.max(1, pl.hotWater.units)) || 50} litres, ${h.r.name}`, ...hp, w: 0.38, d: 0.38, h: 0.5, shape: 'cylinder' }); run('cold', 'Cold feed to the heater', 20, [{ x: g.x, y: g.y, z: cz }, { x: hp.x, y: g.y, z: cz }, { x: hp.x, y: hp.y, z: cz }, { ...hp, z: hp.z + 0.2 }]); }
        for (const o of h.os) {
          run('cold', `${o.what}, ${o.r.name}, ${o.what === 'Kitchen sink' ? 20 : 20} mm off a ${branchMm} mm branch`, 20, [{ x: g.x, y: g.y, z: cz }, ...bend({ x: g.x, y: g.y, z: cz }, { x: o.x, y: o.y, z: cz }).slice(1), { x: o.x, y: o.y, z: o.z }]);
          if (hp && o.hot) run('hot', `Hot to the ${o.what.toLowerCase()}, ${o.r.name}`, 20, [{ ...hp, z: hp.z + 0.1 }, { x: hp.x, y: hp.y, z: cz - 0.06 }, ...bend({ x: hp.x, y: hp.y, z: cz - 0.06 }, { x: o.x + 0.05, y: o.y + 0.05, z: cz - 0.06 }).slice(1), { x: o.x + 0.05, y: o.y + 0.05, z: o.z }]);
        }
      }
    }
  }

  // ------------------------------------------------------------------ cooling and air
  const hv = e.hvac.result; const roomOf = new Map(d.rooms.map((r) => [r.id, r])); const used: { x: number; y: number; z: number }[] = [];
  const central = ['vrf', 'ducted', 'chilled-water'].includes(hv.system.kind);
  if (!central) for (const hr of hv.rooms) {
    const r = roomOf.get(hr.roomId); if (!r) continue;
    for (const u of hr.ac) for (let k = 0; k < u.units; k++) {
      const spots = wallSpots(r, 1.0, 2.15, 2.75);
      const spot = (spots.filter((s) => s.external)[k] ?? spots.filter((s) => s.external)[0] ?? spots[k] ?? spots[0]);
      if (!spot) { notes.push(`${r.name}: no clear wall at high level for a split unit.`); continue; }
      const z = floorZ(r.storey) + 2.4;
      const off = k * 1.1 * (spots.length > 1 ? 0 : 1);
      const horiz = spot.ny !== 0;
      const ix = spot.x + spot.nx * 0.2 + (horiz ? off : 0), iy = spot.y + spot.ny * 0.2 + (horiz ? 0 : off);
      item({ system: 'cooling', kind: 'indoor', label: `${Math.round(u.btu / 1000)}k BTU split, ${r.name}`, detail: `${Math.round(hr.totalW)} W heat gain (${Math.round(hr.wPerM2)} W/m²)`, x: ix, y: iy, z, w: horiz ? 0.9 : 0.22, d: horiz ? 0.22 : 0.9, h: 0.3, shape: 'box' });
      // The outdoor unit: through the wall when it is an outside one, else along the ceiling to the nearest outside wall.
      let ox = spot.x - spot.nx * 0.5, oy = spot.y - spot.ny * 0.5; const path: P3[] = [{ x: ix, y: iy, z }];
      if (!spot.external) { const c = outside(r.x + r.w / 2, r.y + r.d / 2); const cz = ceilZ(r.storey, 0.1); path.push({ x: ix, y: iy, z: cz }, ...bend({ x: ix, y: iy, z: cz }, { x: c.x, y: c.y, z: cz }).slice(1)); ox = c.x; oy = c.y; }
      let oz = r.storey === 0 ? 0.42 : floorZ(r.storey) - 0.55;
      for (let t = 0; t < 8 && used.some((q) => Math.hypot(q.x - ox, q.y - oy) < 1 && Math.abs(q.z - oz) < 0.75); t++) { if (horiz || !spot.external) ox += 1.0; else oy += 1.0; }
      used.push({ x: ox, y: oy, z: oz }); const flat = spot.external ? horiz : true;
      path.push({ x: ox, y: oy, z: path[path.length - 1]!.z }, { x: ox, y: oy, z: oz + 0.2 });
      run('cooling', `Refrigerant pipes, ${r.name}`, u.btu > 18000 ? 45 : 38, path);
      item({ system: 'cooling', kind: 'outdoor', label: `Outdoor unit, ${r.name}`, detail: r.storey === 0 ? 'On a concrete pad' : 'On a wall bracket, reachable for service', x: ox, y: oy, z: oz, w: flat ? 0.8 : 0.32, d: flat ? 0.32 : 0.8, h: 0.58, shape: 'box' });
      run('cooling', 'Condensate drain', 20, [{ x: ix, y: iy, z: z - 0.14 }, { x: spot.external ? spot.x - spot.nx * 0.18 : ox, y: spot.external ? spot.y - spot.ny * 0.18 : oy, z: z - 0.18 }, { x: spot.external ? spot.x - spot.nx * 0.18 : ox, y: spot.external ? spot.y - spot.ny * 0.18 : oy, z: 0.1 }]);
    }
  } else {
    // A supply duct down each corridor with a branch and a diffuser to every cooled room, from a plant on the roof.
    const duct = hv.ducts[0];
    for (let s = 0; s < d.storeys; s++) {
      const cooled = hv.rooms.filter((r) => r.storey === s && r.conditioned);
      if (!cooled.length) continue;
      const spine = d.rooms.filter((r) => r.storey === s && r.kind === 'corridor').sort((a, b) => b.w * b.d - a.w * a.d)[0];
      if (!spine) continue;
      const alongX = spine.w >= spine.d;
      const z = ceilZ(s, 0.24);
      const a: P3 = { x: alongX ? spine.x + 0.4 : spine.x + spine.w / 2, y: alongX ? spine.y + spine.d / 2 : spine.y + 0.4, z };
      const b: P3 = { x: alongX ? spine.x + spine.w - 0.4 : a.x, y: alongX ? a.y : spine.y + spine.d - 0.4, z };
      run('air', `Supply duct, ${duct ? `${duct.rectMm[0]} × ${duct.rectMm[1]} mm` : 'main'}`, 300, [a, b], duct?.rectMm ?? [400, 250]);
      item({ system: 'cooling', kind: 'ahu', label: `Air handler, floor ${s}`, detail: hv.system.label, x: a.x, y: a.y, z: z, w: alongX ? 1.2 : 0.7, d: alongX ? 0.7 : 1.2, h: 0.42, shape: 'box' });
      run('cooling', 'Refrigerant or chilled water riser', 60, [{ ...a }, { x: a.x, y: a.y, z: top * H + 0.5 }]);
      for (const hr of cooled) { const r = roomOf.get(hr.roomId)!; const cx = r.x + r.w / 2, cy = r.y + r.d / 2; const t = alongX ? { x: Math.min(b.x, Math.max(a.x, cx)), y: a.y } : { x: a.x, y: Math.min(b.y, Math.max(a.y, cy)) }; run('air', `Branch to ${r.name}, ${Math.round(hr.supplyLps)} l/s`, 200, [{ ...t, z }, { x: cx, y: alongX ? cy : t.y, z }, { x: cx, y: cy, z }, { x: cx, y: cy, z: ceilZ(s, 0.05) }], [250, 200]); item({ system: 'air', kind: 'diffuser', label: `Diffuser, ${r.name}`, detail: `${Math.round(hr.supplyLps)} l/s supply, ${Math.round(hr.freshLps)} l/s fresh`, x: cx, y: cy, z: ceilZ(s, 0.04), w: 0.6, d: 0.6, h: 0.04, shape: 'box' }); }
    }
    for (let k = 0; k < Math.min(6, hv.outdoor.count); k++) item({ system: 'cooling', kind: 'outdoor', label: 'Outdoor unit', detail: hv.system.label, x: hx0 + 2 + k * 1.6, y: (hy0 + hy1) / 2, z: top * H + 0.9, w: 1.2, d: 0.8, h: 1.2, shape: 'box' });
  }
  for (const r of d.rooms.filter((x) => WET.has(x.kind) || x.kind === 'kitchen')) {
    const spots = wallSpots(r, 0.3, 2.3, 2.6);
    const s = spots.find((q) => q.external);
    const line = hv.extract.find((x) => x.rooms.includes(r.name));
    const z = floorZ(r.storey) + 2.45;
    const detail = line ? `${Math.round(line.lps)} l/s through a ${line.ductMm} mm duct` : 'Runs with the light';
    if (s) { item({ system: 'air', kind: 'fan', label: `Extract fan, ${r.name}`, detail, x: s.x + s.nx * 0.12, y: s.y + s.ny * 0.12, z, w: 0.28, d: 0.28, h: 0.28, shape: 'box' }); run('air', `Extract duct, ${r.name}`, line?.ductMm ?? 100, [{ x: s.x + s.nx * 0.12, y: s.y + s.ny * 0.12, z }, { x: s.x - s.nx * 0.35, y: s.y - s.ny * 0.35, z }]); } else if (spots[0] || r.w > 0) { const cx = r.x + r.w / 2, cy = r.y + r.d / 2; const cz = ceilZ(r.storey, 0.06); const o = outside(cx, cy); item({ system: 'air', kind: 'fan', label: `Extract fan, ${r.name}`, detail, x: cx, y: cy, z: cz, w: 0.28, d: 0.28, h: 0.06, shape: 'disc' }); run('air', `Extract duct, ${r.name}`, line?.ductMm ?? 100, [{ x: cx, y: cy, z: cz }, ...bend({ x: cx, y: cy, z: cz + 0.04 }, { x: o.x, y: o.y, z: cz + 0.04 }).slice(1)]); }
  }

  // ------------------------------------------------------------------ power and light
  const el = e.electrical.result;
  const hallish = d.rooms.filter((r) => r.storey === 0 && (r.kind === 'corridor' || r.kind === 'store' || r.kind === 'lobby'));
  const front = d.openings.find((o) => o.label === 'Front door' || o.label === 'Main entrance');
  const fx = front ? (front.dir === 'h' ? (front.from + front.to) / 2 : front.at) : W / 2, fy = front ? (front.dir === 'h' ? front.at : (front.from + front.to) / 2) : hy0;
  const dbRoom = d.rooms.find((r) => r.storey === (el.boards[0]?.storey ?? 0) && r.storey === 0 && !!el.boards[0]?.position.startsWith(r.name) && wallSpots(r, 0.6, 1.2, 2).length > 0) ?? [...hallish].sort((a, b) => Math.hypot(a.x + a.w / 2 - fx, a.y + a.d / 2 - fy) - Math.hypot(b.x + b.w / 2 - fx, b.y + b.d / 2 - fy)).find((r) => wallSpots(r, 0.6, 1.2, 2).length) ?? d.rooms.find((r) => r.storey === 0 && !WET.has(r.kind))!;
  const dbs: { storey: number; at: P3 }[] = [];
  if (dbRoom) {
    const s = wallSpots(dbRoom, 0.5, 1.2, 2).sort((a, b) => (a.external ? 1 : 0) - (b.external ? 1 : 0))[0];
    const at: P3 = s ? { x: s.x + s.nx * 0.14, y: s.y + s.ny * 0.14, z: floorZ(0) + 1.5 } : { x: dbRoom.x + 0.3, y: dbRoom.y + 0.3, z: 1.6 };
    const b = el.boards[0];
    item({ system: 'power', kind: 'board', label: b?.name ?? 'Distribution board', detail: `${b ? `${b.ways} ways, ${b.mainA} A main switch` : ''}${b ? `, ${b.demandKw} kW demand` : ''}`, ...at, w: 0.45, d: 0.14, h: 0.6, shape: 'box' });
    dbs.push({ storey: 0, at });
    const mx = Math.min(W - 1, Math.max(1, fx + 2.2));
    item({ system: 'power', kind: 'meter', label: 'Supply and meter', detail: `${el.supply.phases}-phase, ${el.supply.breakerA} A, ${el.supply.cableMm2} mm² cable`, x: mx, y: 0.35, z: 1.3, w: 0.4, d: 0.2, h: 0.5, shape: 'box' });
    run('power', `Main cable, ${el.supply.cableMm2} mm²`, 40, [{ x: mx, y: 0.35, z: 1 }, { x: mx, y: 0.35, z: -0.5 }, { x: mx, y: hy0 - 0.6, z: -0.5 }, { x: at.x, y: hy0 - 0.6, z: -0.5 }, { x: at.x, y: at.y, z: -0.5 }, at]);
    const riser = risingStairs(d.rooms)[0];
    for (let st = 1; st < d.storeys; st++) { const p: P3 = { x: at.x, y: at.y, z: floorZ(st) + 1.5 }; const r = roomAt(p.x, p.y, st) ?? riser; if (!r) continue; run('power', `Riser to floor ${st}`, 32, [at, { ...at, z: floorZ(st) + 0.2 }]); dbs.push({ storey: st, at: { ...at, z: floorZ(st) + 0.2 } }); }
    if (extras.inverterKw) {
      const store = d.rooms.filter((r) => r.storey === 0 && (r.kind === 'store' || r.kind === 'laundry' || r.kind === 'plant')).find((r) => wallSpots(r, 0.7, 0.8, 1.8).length);
      const q = store ? wallSpots(store, 0.7, 0.8, 1.8)[0]! : undefined;
      const ip: P3 = q ? { x: q.x + q.nx * 0.2, y: q.y + q.ny * 0.2, z: 1.5 } : { x: at.x + 0.8, y: at.y, z: 1.5 };
      item({ system: 'power', kind: 'inverter', label: 'Inverter', detail: `${extras.inverterKw} kW`, ...ip, w: 0.5, d: 0.25, h: 0.7, shape: 'box' });
      item({ system: 'power', kind: 'battery', label: 'Batteries', detail: `${extras.batteryKwh ?? ''} kWh lithium`, x: ip.x, y: ip.y, z: 0.55, w: 0.6, d: 0.3, h: 0.8, shape: 'box' });
      run('power', 'Inverter to the board', 32, [ip, { ...ip, z: ceilZ(0) }, ...bend({ ...ip, z: ceilZ(0) }, { x: at.x, y: at.y, z: ceilZ(0) }).slice(1), at]);
      if (extras.solarPanels) solar(d, extras.solarPanels, item, (p) => run('power', 'Solar cable', 25, [p, { ...p, z: top * H + 0.2 }, { x: ip.x, y: p.y, z: top * H + 0.2 }, { x: ip.x, y: ip.y, z: top * H + 0.2 }, ip]));
    }
    if (extras.generatorKva) { const g = ground(1.6, 0.9, (x, y) => Math.min(8, ...d.openings.filter((o) => o.external && o.storey === 0).map((o) => Math.hypot((o.dir === 'h' ? (o.from + o.to) / 2 : o.at) - x, (o.dir === 'h' ? o.at : (o.from + o.to) / 2) - y))) * 2 - Math.abs(y - D) * 0.1); if (g) { item({ system: 'power', kind: 'generator', label: 'Generator', detail: `${extras.generatorKva} kVA, in the open, exhaust away from windows`, x: g.x, y: g.y, z: 0.55, w: 1.5, d: 0.8, h: 0.9, shape: 'box' }); run('power', 'Generator cable to the changeover', 40, [{ x: g.x, y: g.y, z: 0.3 }, { x: g.x, y: g.y, z: -0.4 }, ...round(d, g, { x: at.x, y: hy0 - 0.6 }).map((p) => ({ ...p, z: -0.4 })), { x: at.x, y: at.y, z: -0.4 }, at]); } }
  }
  for (const er of el.rooms) {
    const r = roomOf.get(er.roomId);
    if (!r) continue;
    const db = dbs.find((b) => b.storey === r.storey) ?? dbs[0];
    if (!db) continue;
    const cz = ceilZ(r.storey, 0.05);
    const cx = r.x + r.w / 2, cy = r.y + r.d / 2;
    const up: P3 = { x: db.at.x, y: db.at.y, z: cz };
    if (er.fittings > 0) {
      run('light', `Lighting circuit to ${r.name}`, 20, [db.at, up, ...bend(up, { x: cx, y: cy, z: cz }).slice(1)]);
      const nx = Math.max(1, Math.round(Math.sqrt((er.fittings * r.w) / r.d))), ny = Math.ceil(er.fittings / nx); let left = er.fittings;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx && left > 0; i++, left--) { const p: P3 = { x: r.x + (r.w * (i + 0.5)) / nx, y: r.y + (r.d * (j + 0.5)) / ny, z: cz }; item({ system: 'light', kind: 'light', label: `Light, ${r.name}`, detail: `${er.fitting}, ${er.lux} lux wanted`, ...p, z: cz - 0.02, w: 0.2, d: 0.2, h: 0.04, shape: 'disc' }); run('light', `Light drop, ${r.name}`, 16, [{ x: cx, y: cy, z: cz }, { x: p.x, y: cy, z: cz }, p]); }
    }
    if (er.sockets > 0) {
      const spots = wallSpots(r, 0.25, 0.2, 0.5); if (!spots.length) continue; const zz = floorZ(r.storey) + 0.35; const placed: P3[] = [];
      for (let k = 0; k < Math.min(er.sockets, 8); k++) { const s = spots[k % spots.length]!; const extra = Math.floor(k / spots.length); const horiz = s.ny !== 0; const o = extra * 0.7; placed.push({ x: s.x + s.nx * 0.1 + (horiz ? o : 0), y: s.y + s.ny * 0.1 + (horiz ? 0 : o), z: zz }); }
      run('power', `Socket ring to ${r.name}`, 20, [db.at, { ...up, z: cz - 0.04 }, ...bend({ ...up, z: cz - 0.04 }, { x: placed[0]!.x, y: placed[0]!.y, z: cz - 0.04 }).slice(1), placed[0]!]);
      placed.forEach((p, k) => { item({ system: 'power', kind: 'socket', label: `Socket, ${r.name}`, detail: 'Double 13 A', ...p, w: 0.15, d: 0.15, h: 0.09, shape: 'box' }); if (k) { const a = placed[k - 1]!; run('power', `Ring, ${r.name}`, 16, [a, { ...a, z: floorZ(r.storey) + 0.03 }, ...bend({ ...a, z: floorZ(r.storey) + 0.03 }, { x: p.x, y: p.y, z: floorZ(r.storey) + 0.03 }).slice(1), p]); } });
    }
  }

  // ------------------------------------------------------------------ rain
  const form = roofForm(d);
  const edges = form?.eaves ?? d.blocks.flatMap((b) => [{ x0: b.x, x1: b.x + b.w, y0: b.y, y1: b.y, z: b.storeys * H, nx: 0, ny: -1 }, { x0: b.x, x1: b.x + b.w, y0: b.y + b.d, y1: b.y + b.d, z: b.storeys * H, nx: 0, ny: 1 }]);
  const wantDown = Math.max(2, dr.storm.downpipes); const corners: { x: number; y: number; z: number; nx: number; ny: number; s: number }[] = [];
  for (const g of [...edges].sort((a, b) => Math.hypot(b.x1 - b.x0, b.y1 - b.y0) - Math.hypot(a.x1 - a.x0, a.y1 - a.y0))) {
    run('rain', `Gutter, ${dr.storm.gutterMm} mm`, dr.storm.gutterMm, [{ x: g.x0 + g.nx * 0.08, y: g.y0 + g.ny * 0.08, z: g.z - 0.02 }, { x: g.x1 + g.nx * 0.08, y: g.y1 + g.ny * 0.08, z: g.z - 0.05 }]);
    corners.push({ x: g.x1 + g.nx * 0.08, y: g.y1 + g.ny * 0.08, z: g.z, nx: g.nx, ny: g.ny, s: 0 }, { x: g.x0 + g.nx * 0.08, y: g.y0 + g.ny * 0.08, z: g.z, nx: g.nx, ny: g.ny, s: 1 });
  }
  const chosen: typeof corners = [];
  while (chosen.length < Math.min(wantDown, corners.length)) { const next = corners.filter((c) => !chosen.includes(c)).sort((a, b) => Math.min(...chosen.map((k) => Math.hypot(k.x - b.x, k.y - b.y)), 99) - Math.min(...chosen.map((k) => Math.hypot(k.x - a.x, k.y - a.y)), 99))[0]; if (!next) break; chosen.push(next); }
  for (const c of chosen) { const back = outwardWall(d, c.x, c.y); run('rain', `Downpipe, ${dr.storm.downpipeMm} mm`, dr.storm.downpipeMm, [{ x: c.x, y: c.y, z: c.z - 0.06 }, { x: c.x, y: c.y, z: c.z - 0.25 }, { x: back.x, y: back.y, z: c.z - 0.55 }, { x: back.x, y: back.y, z: 0.1 }]); }
  if (chosen.length) notes.push(`Roof water: ${dr.storm.roofLps.toFixed(1)} l/s in a storm through ${chosen.length} downpipes; keep it out of the foul drains.`);

  // ------------------------------------------------------------------ fire
  for (const r of d.rooms) {
    const k = r.kind;
    if (!['corridor', 'lobby', 'living', 'lounge', 'living-kitchen', 'kitchen', 'bedroom', 'master', 'guest-room', 'office', 'stair'].includes(k) || k === 'stair') continue;
    item({ system: 'fire', kind: 'detector', label: `${k === 'kitchen' ? 'Heat' : 'Smoke'} detector, ${r.name}`, detail: k === 'kitchen' ? 'Heat, so cooking does not set it off' : 'Interlinked', x: r.x + r.w / 2 + 0.3, y: r.y + r.d / 2 + 0.3, z: ceilZ(r.storey, 0.03), w: 0.12, d: 0.12, h: 0.05, shape: 'disc' });
    if (k === 'kitchen' || k === 'living-kitchen') { const s = wallSpots(r, 0.3, 0.8, 1.4)[0]; if (s) item({ system: 'fire', kind: 'extinguisher', label: 'Extinguisher and fire blanket', detail: r.name, x: s.x + s.nx * 0.14, y: s.y + s.ny * 0.14, z: floorZ(r.storey) + 1.1, w: 0.16, d: 0.16, h: 0.45, shape: 'cylinder' }); }
  }
  return { items, runs, notes };
}

function grow(r: Rect, by: number): Rect { return { x: r.x - by, y: r.y - by, w: r.w + 2 * by, d: r.d + 2 * by }; }
const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.d && a.y + a.d > b.y;
/** Points on the way between two places outside the house, going round it rather than under. */
function round(d: Design, a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number }[] {
  const m = 0.6;
  const x0 = Math.min(...d.blocks.map((k) => k.x)) - m, x1 = Math.max(...d.blocks.map((k) => k.x + k.w)) + m, y0 = Math.min(...d.blocks.map((k) => k.y)) - m, y1 = Math.max(...d.blocks.map((k) => k.y + k.d)) + m;
  const crosses = (p: { x: number; y: number }, q: { x: number; y: number }) => { for (let t = 0.05; t < 1; t += 0.05) { const x = p.x + (q.x - p.x) * t, y = p.y + (q.y - p.y) * t; if (d.blocks.some((k) => x > k.x - 0.2 && x < k.x + k.w + 0.2 && y > k.y - 0.2 && y < k.y + k.d + 0.2)) return true; } return false; };
  const nodes = [a, ...[[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x: Math.min(d.plot.widthM - 0.3, Math.max(0.3, x!)), y: Math.min(d.plot.depthM - 0.3, Math.max(0.3, y!)) })), b];
  const dist = nodes.map(() => Infinity), from = nodes.map(() => -1), done = nodes.map(() => false); dist[0] = 0;
  for (;;) { let k = -1; nodes.forEach((_, i) => { if (!done[i] && dist[i]! < (k < 0 ? Infinity : dist[k]!)) k = i; }); if (k < 0) break; done[k] = true; nodes.forEach((q, i) => { if (done[i] || crosses(nodes[k]!, q)) return; const nd = dist[k]! + Math.hypot(q.x - nodes[k]!.x, q.y - nodes[k]!.y); if (nd < dist[i]!) { dist[i] = nd; from[i] = k; } }); }
  if (!Number.isFinite(dist[nodes.length - 1]!)) return [b];
  const out: { x: number; y: number }[] = []; for (let i = nodes.length - 1; i > 0; i = from[i]!) out.unshift(nodes[i]!); return out;
}
/** The wall nearest an eave corner, for a downpipe to run down. */
function outwardWall(d: Design, x: number, y: number): { x: number; y: number } {
  let best = { x, y }, bd = Infinity;
  for (const b of d.blocks) { const px = Math.min(b.x + b.w + 0.18, Math.max(b.x - 0.18, x)), py = Math.min(b.y + b.d + 0.18, Math.max(b.y - 0.18, y)); const k = Math.hypot(px - x, py - y); if (k < bd) { bd = k; best = { x: px, y: py }; } } return best;
}
/** Panels laid on the largest roof slope (or in rows on a flat roof). */
function solar(d: Design, count: number, item: (o: Omit<ServiceItem, 'id'>) => void, cable: (p: P3) => void) {
  const H = d.storeyHeightM;
  const b = [...d.blocks].sort((p, q) => q.storeys - p.storeys || q.w * q.d - p.w * p.d)[0]!;
  const form = roofForm(d);
  const t = form ? Math.tan((d.roof.pitchDeg * Math.PI) / 180) : 0;
  const pw = 1.13, ph = 1.76;
  const o = form ? d.roof.overhangM : 0;
  const half = Math.min(b.w, b.d) / 2 + o;
  const cols = Math.max(1, Math.floor((b.w - (form ? half * 0.9 : 1)) / (pw + 0.04)));
  const rows = Math.max(1, Math.floor((half - 0.7) / (ph * 0.95)));
  let n = 0;
  let first: P3 | null = null;
  for (let j = 0; j < (form ? rows : 12) && n < count; j++) for (let i = 0; i < cols && n < count; i++, n++) {
    const x = b.x + b.w / 2 + (i - (cols - 1) / 2) * (pw + 0.04);
    const run = 0.75 + (j + 0.5) * ph * 0.93;
    const y = form ? b.y + b.d + o - run : b.y + 0.9 + j * 2;
    const z = form ? b.storeys * H + run * t + 0.12 : b.storeys * H + d.slabM + 0.35;
    item({ system: 'power', kind: 'panel', label: 'Solar panel', detail: `${count} panels`, x, y, z, w: pw, d: ph, h: 0.05, shape: 'box', tilt: form ? (d.roof.pitchDeg * Math.PI) / 180 : 0.17 });
    first ??= { x, y, z };
  }
  if (first) cable(first);
}
