/**
 * Where the building services go: the engineering tab's plans (units, pipes, stacks, boards) placed in the building as
 * equipment and runs, to be seen in 3D and checked against the rooms. A concept for engineers to start from: runs follow
 * ceilings, walls and the outside of the house. Plan metres, z up from the ground.
 */
import { WET, type Design, type Rect, type Room } from './design';
import { furnishFloor } from './furnishing';
import type { EngineeringSet } from './engineering';
import type { Landscape } from './landscape';
import { roofForm } from './roof-form';
import { risingStairs } from './stairs';
import { boundsOf, houseBlocks } from './geom';
import { inflate, sumOf } from './num';

export const SERVICE_SYSTEMS = ['cooling', 'air', 'cold', 'hot', 'waste', 'rain', 'power', 'light', 'fire'] as const;
export type ServiceSystem = (typeof SERVICE_SYSTEMS)[number];
export const SERVICE_LABEL: Record<ServiceSystem, string> = { cooling: 'Cooling', air: 'Fresh and extract air', cold: 'Cold water', hot: 'Hot water',
  waste: 'Drainage', rain: 'Rainwater', power: 'Power', light: 'Lighting', fire: 'Fire safety' };
export interface P3 { x: number; y: number; z: number }
export interface ServiceItem { id: string; system: ServiceSystem; kind: string; label: string; detail: string; x: number; y: number; z: number; w: number;
  d: number; h: number; shape: 'box' | 'cylinder' | 'disc'; tilt?: number }
export interface ServiceRun { id: string; system: ServiceSystem; label: string; mm: number; /** Duct mm across, deep. */ rect?: [number, number]; pts: P3[] }
export interface ServicesLayout { items: ServiceItem[]; runs: ServiceRun[]; notes: string[] }
export interface ServiceExtras { solarPanels?: number; inverterKw?: number; batteryKwh?: number; generatorKva?: number; borehole?: boolean }

type Side = 'front' | 'rear' | 'left' | 'right';
type XY = { x: number; y: number };
interface Spot { x: number; y: number; /** Into the room. */ nx: number; ny: number; external: boolean; side: Side; room: Room }
type Put = (system: ServiceSystem, kind: string, label: string, detail: string, x: number, y: number, z: number, w: number, d: number, h: number,
  shape: ServiceItem['shape'], tilt?: number) => void;
const SIDES: Side[] = ['front', 'rear', 'left', 'right'];
const NORMAL: Record<Side, [number, number]> = { front: [0, 1], rear: [0, -1], left: [1, 0], right: [-1, 0] };
const BACK = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] } as const;
/** Drained fittings: outlet height, pipe mm, hot water, name. */
const FIXTURE: Record<string, [number, number, boolean, string] | undefined> = { toilet: [0.25, 100, false, 'WC'], basin: [0.6, 40, true, 'Basin'],
  shower: [1.1, 50, true, 'Shower'] };
const len = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const mid = (r: Rect): XY => ({ x: r.x + r.w / 2, y: r.y + r.d / 2 });
const into = (s: Spot, k: number): XY => ({ x: s.x + s.nx * k, y: s.y + s.ny * k });
const lift = (p: XY, z: number): P3 => ({ x: p.x, y: p.y, z });

export function servicesLayout(d: Design, e: EngineeringSet, extras: ServiceExtras = {}, land?: Landscape | null): ServicesLayout {
  const items: ServiceItem[] = []; const runs: ServiceRun[] = []; const notes: string[] = []; let n = 0;
  const H = d.storeyHeightM; const W = d.plot.widthM, D = d.plot.depthM;
  const item: Put = (system, kind, label, detail, x, y, z, w, dd, h, shape, tilt) => {
    items.push({ id: `i${++n}`, system, kind, label, detail, x, y, z, w, d: dd, h, shape, ...(tilt === undefined ? {} : { tilt }) });
  };
  const run = (system: ServiceSystem, label: string, mm: number, pts: P3[], rect?: [number, number]) => {
    const out: P3[] = []; for (const p of pts) { const l = out[out.length - 1]; if (!l || len(l, p) > 0.01) out.push(lift(p, p.z)); }
    if (out.length > 1) runs.push({ id: `r${++n}`, system, label, mm, ...(rect ? { rect } : {}), pts: out });
  };
  const floorZ = (s: number) => s * H + (s === 0 ? d.slabM : 0);
  /** Just under a ceiling, in the zone a false ceiling or a boxed-in corner would hide. */
  const ceilZ = (s: number, drop = 0.14) => (s + 1) * H - (s + 1 < d.storeys ? d.slabM : 0) - drop;
  const house = houseBlocks(d); const core = house.length ? house : d.blocks;
  const inBlock = (x: number, y: number, s: number) => d.blocks.some((b) => s < b.storeys && x > b.x + 0.01 && x < b.x + b.w - 0.01 && y > b.y + 0.01
    && y < b.y + b.d - 0.01);
  const roomAt = (x: number, y: number, s: number) => d.rooms.find((r) => r.storey === s && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.d);
  const furn = Array.from({ length: d.storeys }, (_, s) => furnishFloor(d, s));

  /** Clear places on a room's walls at a height, the widest stretch of each wall first. */
  const wallSpots = (r: Room, width: number, zLo: number, zHi: number): Spot[] => {
    const out: (Spot & { span: number })[] = [];
    for (const side of SIDES) {
      const horiz = side === 'front' || side === 'rear'; const at = side === 'front' ? r.y : side === 'rear' ? r.y + r.d : side === 'left' ? r.x : r.x + r.w;
      const a0 = horiz ? r.x : r.y, a1 = horiz ? r.x + r.w : r.y + r.d;
      const onLine = (o: { storey: number; dir: string; at: number }) => o.storey === r.storey && o.dir === (horiz ? 'h' : 'v') && Math.abs(o.at - at) < 0.02;
      if (!d.walls.some((w) => onLine(w) && w.from < (a0 + a1) / 2 && w.to > (a0 + a1) / 2)) continue;
      let free: [number, number][] = [[a0 + 0.12, a1 - 0.12]];
      const cut = (lo: number, hi: number) => { free = free.flatMap(([p, q]): [number, number][] => [[p, Math.min(q, lo)], [Math.max(p, hi), q]])
        .filter(([p, q]) => q - p > 0.05); };
      for (const o of d.openings) if (onLine(o) && o.sillM < zHi && o.headM > zLo) cut(o.from - 0.05, o.to + 0.05);
      if (zLo < 2.3) for (const f of furn[r.storey] ?? []) {
        const face = horiz ? (side === 'front' ? f.y : f.y + f.d) : side === 'left' ? f.x : f.x + f.w;
        if (f.roomId === r.id && (f.kind === 'wardrobe' || f.kind === 'fridge') && Math.abs(face - at) < 0.2) cut(horiz ? f.x : f.y,
          horiz ? f.x + f.w : f.y + f.d);
      }
      const [nx, ny] = NORMAL[side];
      for (const [p, q] of free) {
        if (q - p < width) continue;
        const m = (p + q) / 2; const [x, y] = horiz ? [m, at] : [at, m];
        out.push({ x, y, nx, ny, side, room: r, span: q - p, external: !inBlock(x - nx * 0.3, y - ny * 0.3, r.storey) });
      }
    }
    return out.sort((a, b) => b.span - a.span);
  };
  /** Right-angled from `a` to `b` (along x first, at a's height), without `a`. */
  const bend = (a: P3, b: P3): P3[] => [{ x: b.x, y: a.y, z: a.z }, lift(b, a.z), b];
  /** Free ground for something standing outside, preferring the rear, clear of the house, the drive and the garden's things. */
  const big = (k: string) => k === 'pool' || k === 'gazebo';
  const taken: Rect[] = [...d.blocks.map((b) => inflate(b, 0.8)), ...d.parking, ...(d.elements ?? []).filter((x) => x.storey === 0).map((x) => inflate(x, 0.3)),
    ...(land?.items ?? []).filter((i) => ['tree', 'palm', 'pool', 'gazebo', 'gate'].includes(i.kind))
      .map((i) => ({ x: i.x + i.w / 2 - 0.8, y: i.y + i.d / 2 - 0.8, w: big(i.kind) ? i.w + 1 : 1.6, d: big(i.kind) ? i.d + 1 : 1.6 }))];
  const ground = (w: number, dd: number, score: (x: number, y: number) => number): XY | null => {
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
  const voidZ = (x: number, y: number) => {
    const b = d.blocks.find((k) => x >= k.x - 0.1 && x <= k.x + k.w + 0.1 && y >= k.y - 0.1 && y <= k.y + k.d + 0.1);
    return (b?.storeys ?? top) * H + 0.14;
  };

  // Foul drainage
  const dr = e.drainage.result; const outlets: { r: Room; x: number; y: number; z: number; mm: number; hot: boolean; what: string }[] = [];
  for (const r of d.rooms) for (const f of furn[r.storey]!.filter((k) => k.roomId === r.id)) {
    const [ex, ey] = BACK[f.back]; const fx = FIXTURE[f.kind];
    const bx = f.x + f.w / 2 + (ex * f.w) / 2, by = f.y + f.d / 2 + (ey * f.d) / 2;
    if (fx) outlets.push({ r, x: bx, y: by, z: floorZ(r.storey) + fx[0], mm: fx[1], hot: fx[2], what: fx[3] });
    else if (f.kind === 'counter' && Math.max(f.w, f.d) > 1.5) {
      const u = (f.turn ? f.d : f.w) * 0.22; const s = f.back === 'n' ? [u, 0] : f.back === 's' ? [-u, 0] : f.back === 'e' ? [0, -u] : [0, u];
      outlets.push({ r, x: bx + s[0]!, y: by + s[1]!, z: floorZ(r.storey) + 0.65, mm: 50, hot: true, what: 'Kitchen sink' });
    }
  }
  const tankAt = ground(2.4, 1.6, (x, y) => -Math.abs(y - (D - 2)) * 0.6 - Math.abs(x - (hx1 + 1.5)) * 0.15 - (y < hy1 ? 20 : 0));
  const sepW = 1.6, sepL = Math.min(4.2, Math.max(2.2, dr.septic.volumeL / 1000 / 1.6 / 1.5));
  const fromTank = (x: number, y: number, cap: number) => (tankAt ? Math.min(cap, Math.hypot(x - tankAt.x, y - tankAt.y)) : 0);
  const septic = ground(sepL, sepW, (x, y) => fromTank(x, y, 15) - Math.min(Math.abs(y - hy1), Math.abs(y - hy0)) * 0.3);
  const soak = septic ? ground(1.8, 1.8, (x, y) => fromTank(x, y, 18) - Math.abs(Math.hypot(x - septic.x, y - septic.y) - 4) * 1.2) : null;
  if (septic) {
    const detail = `${Math.round(dr.septic.volumeL).toLocaleString('en-NG')} litres for ${dr.septic.persons} people`;
    item('waste', 'septic', 'Septic tank', detail, septic.x, septic.y, -0.95, sepL, sepW, 1.5, 'box');
  } else notes.push('No clear ground was found for the septic tank on this plot: it needs a place agreed with the engineer.');
  if (soak) item('waste', 'soakaway', 'Soakaway', `${Math.round(dr.septic.soakawayM2)} m² of soakaway wall, at least 15 m from a borehole`, soak.x, soak.y,
    -1.1, 1.7, 1.7, 1.9, 'cylinder');
  const chambers: P3[] = []; const stacks = dr.stacks;
  const toRoom = (s: XY, r: Room) => Math.hypot(s.x - r.x - r.w / 2, s.y - r.y - r.d / 2);
  // A room on a stack's list drains to it; upstairs rooms with none to the nearest stack, ground-floor ones out to a chamber.
  const serves = (r: Room) => stacks.find((s) => s.storeys.includes(r.storey) && s.rooms.includes(r.name) && toRoom(s, r) < 8)
    ?? (r.storey > 0 ? [...stacks].sort((p, q) => toRoom(p, r) - toRoom(q, r))[0] : undefined);
  /** The nearest point just outside the house. */
  const outside = (x: number, y: number): XY => {
    for (let k = 0.3; k < 25; k += 0.3) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const px = x + dx * k, py = y + dy * k;
      const clear = !d.blocks.some((b) => px > b.x - 0.5 && px < b.x + b.w + 0.5 && py > b.y - 0.5 && py < b.y + b.d + 0.5);
      if (clear && px > 0.3 && px < W - 0.3 && py > 0.3 && py < D - 0.3) return { x: px, y: py };
    }
    return { x: hx0 - 0.6, y };
  };
  for (const s of stacks) {
    const z0 = -0.35; const zt = s.ventMm || s.storeys.length > 1 || Math.max(...s.storeys) > 0 ? voidZ(s.x, s.y) + 1.1 : floorZ(0) + 0.1;
    run('waste', `Soil stack, ${s.mm} mm, serving ${s.rooms.join(', ')}`, s.mm, [lift(s, zt), lift(s, z0)]);
    const c = outside(s.x, s.y); const cz = z0 - 0.02 * Math.hypot(c.x - s.x, c.y - s.y);
    run('waste', 'Drain to the first chamber', 100, [lift(s, z0), lift(c, cz)]);
    if (!chambers.some((k) => Math.hypot(k.x - c.x, k.y - c.y) < 1)) chambers.push({ ...c, z: cz });
  }
  const direct = new Map<string, P3>();
  for (const o of outlets) {
    const s = serves(o.r);
    const z = floorZ(o.r.storey) - 0.1;
    const from: P3[] = [lift(o, o.what === 'Shower' ? z + 0.1 : o.z), { x: o.x, y: o.y, z }];
    const label = `${o.what} branch, ${o.mm} mm, ${o.r.name}`;
    if (s) { run('waste', label, o.mm, [...from, { x: s.x, y: o.y, z: z - 0.01 }, lift(s, z - 0.03)]); continue; }
    let c = direct.get(o.r.id);
    if (!c) {
      const q = outside(o.x, o.y);
      const near = chambers.find((k) => Math.hypot(k.x - q.x, k.y - q.y) < 1.2);
      c = near ?? { ...q, z: -0.32 - 0.015 * Math.hypot(q.x - o.x, q.y - o.y) };
      if (!near) chambers.push(c);
      direct.set(o.r.id, c);
    }
    run('waste', label, o.mm, [...from, lift(o, -0.3), { x: c.x, y: o.y, z: -0.31 }, lift(c, Math.min(c.z, -0.32))]);
  }
  if (septic) {
    // Chamber to chamber round the outside of the house, falling to the septic tank.
    const ordered = [...chambers].sort((a, b) => Math.hypot(b.x - septic.x, b.y - septic.y) - Math.hypot(a.x - septic.x, a.y - septic.y)); let z = -0.45;
    for (const [k, c] of ordered.entries()) {
      item('waste', 'chamber', 'Inspection chamber', 'For rodding; at every junction and change of direction', c.x, c.y, -0.3, 0.6, 0.6, 0.7, 'box');
      const pts: P3[] = []; let last: XY = c;
      for (const p of round(d, c, ordered[k + 1] ?? septic)) { z -= Math.hypot(p.x - last.x, p.y - last.y) * 0.0125; pts.push({ ...p, z }); last = p; }
      run('waste', `Drain, ${dr.drain.mm} mm at 1 in ${dr.drain.fall}`, dr.drain.mm, [lift(c, pts[0] ? pts[0].z + 0.01 : z), ...pts]);
    }
    if (soak) run('waste', 'Effluent to the soakaway', 100, [lift(septic, -0.55), lift(soak, -0.65)]);
  }

  // Water
  const pl = e.plumbing.result;
  const mainMm = pl.pipes[0]?.mm ?? 32;
  const branchMm = pl.pipes.find((p) => p.what.startsWith('Branch'))?.mm ?? 25;
  const riserMm = pl.pipes.find((p) => p.what.includes('riser'))?.mm ?? mainMm;
  const tankR = Math.cbrt(Math.max(500, pl.tank.highTankL) / 1000 / (2 * Math.PI));
  const tankH = tankR * 2;
  const standH = pl.tank.where === 'stand' ? Math.max(2.5, pl.tank.heightM) : top * H + 1.2;
  if (tankAt) {
    const { x: tx, y: ty } = tankAt;
    item('cold', 'tank', 'Overhead tank', `${Math.round(pl.tank.highTankL).toLocaleString('en-NG')} litres at ${standH.toFixed(1)} m`, tx, ty,
      standH + tankH / 2, tankR * 2, tankR * 2, tankH, 'cylinder');
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) item('cold', 'stand', 'Tank stand', 'Steel stand on a concrete base', tx + a * 0.6,
      ty + b * 0.6, standH / 2, 0.1, 0.1, standH, 'box');
    item('cold', 'stand', 'Tank platform', '', tx, ty, standH - 0.05, 1.5, 1.5, 0.1, 'box');
    if (pl.tank.groundTankL > 0) item('cold', 'ground-tank', 'Ground storage',
      `${Math.round(pl.tank.groundTankL).toLocaleString('en-NG')} litres`, tx - 0.9, ty, 0.6, 1, 1, 1.2, 'cylinder');
    const away = (x: number, y: number, p: XY | null) => (p ? Math.min(16, Math.hypot(x - p.x, y - p.y)) : 0);
    const bore = extras.borehole === false ? null : ground(0.6, 0.6, (x, y) => away(x, y, septic) + away(x, y, soak) - Math.hypot(x - tx, y - ty) * 0.2);
    if (bore) {
      item('cold', 'borehole', 'Borehole', 'Submersible pump; keep 15 m from the soakaway', bore.x, bore.y, 0.15, 0.4, 0.4, 0.5, 'cylinder');
      run('cold', 'Rising main from the borehole', 32, [lift(bore, -3), lift(bore, -0.4), { x: tx + 0.4, y: bore.y, z: -0.4 },
        { x: tx + 0.4, y: ty, z: -0.4 }, { x: tx + 0.4, y: ty, z: standH + tankH * 0.9 }]);
      const gap = soak ? Math.hypot(bore.x - soak.x, bore.y - soak.y) : 99;
      if (gap < 15) notes.push(`On this plot the borehole can stand only about ${Math.round(gap)} m from the soakaway; 15 m is wanted. Use the public main, a treatment plant, or agree a lined borehole with the engineer.`);
    }
  }
  const byRoom = new Map<string, typeof outlets>();
  for (const o of outlets) byRoom.set(o.r.id, [...(byRoom.get(o.r.id) ?? []), o]);
  const heads = [...byRoom.values()].map((os) => ({ os, r: os[0]!.r, x: sumOf(os, (o) => o.x) / os.length, y: sumOf(os, (o) => o.y) / os.length }));
  const entry = tankAt ? { x: Math.min(hx1 - 0.2, Math.max(hx0 + 0.2, tankAt.x)), y: hy1 } : { x: hx1, y: hy1 };
  if (heads.length) {
    const src: P3 = tankAt ? { x: tankAt.x - 0.4, y: tankAt.y, z: standH + 0.1 } : { x: entry.x, y: entry.y + 2, z: 1 };
    const vz = voidZ(entry.x, entry.y - 0.3);
    run('cold', `Main from the tank, ${mainMm} mm`, mainMm, [src, { ...src, z: -0.35 }, { x: src.x, y: hy1 + 0.12, z: -0.35 },
      { x: entry.x, y: hy1 + 0.12, z: -0.35 },
      { x: entry.x, y: hy1 + 0.12, z: vz }, { x: entry.x, y: hy1 - 0.2, z: vz }]);
    // A trunk along the middle of the house in the roof space, and a drop over each wet room (shared by rooms above each other).
    const groups: { x: number; y: number; hs: typeof heads }[] = [];
    for (const h of [...heads].sort((a, b) => b.r.storey - a.r.storey)) {
      const g = groups.find((k) => Math.abs(k.x - h.x) < 1.6 && Math.abs(k.y - h.y) < 1.6);
      if (g) g.hs.push(h); else groups.push({ x: h.x, y: h.y, hs: [h] });
    }
    const trunkX = groups.map((g) => g.x).sort((a, b) => a - b)[Math.floor(groups.length / 2)]!;
    run('cold', `Roof-space main, ${mainMm} mm`, mainMm, [{ x: entry.x, y: hy1 - 0.2, z: vz }, { x: trunkX, y: hy1 - 0.2, z: vz },
      { x: trunkX, y: Math.min(...groups.map((g) => g.y)), z: vz }]);
    for (const g of groups) {
      const lo = Math.min(...g.hs.map((h) => h.r.storey));
      run('cold', `Riser, ${riserMm} mm`, riserMm, [{ x: trunkX, y: g.y, z: vz }, lift(g, Math.max(vz, voidZ(g.x, g.y))), lift(g, ceilZ(lo))]);
      for (const h of g.hs) {
        const cz = ceilZ(h.r.storey); const gp = lift(g, cz);
        // A hot-water heater over the door side of each bathroom and the kitchen.
        const hot = pl.hotWater.kind !== 'none' && h.os.some((o) => o.hot && o.what !== 'Basin') ? wallSpots(h.r, 0.45, 1.7, 2.4)[0] : undefined;
        const hp: P3 | null = hot ? { ...into(hot, 0.2), z: floorZ(h.r.storey) + 2.1 } : null;
        if (hp) {
          const litres = Math.round(pl.hotWater.storageL / Math.max(1, pl.hotWater.units)) || 50;
          item('hot', 'heater', 'Water heater', `${litres} litres, ${h.r.name}`, hp.x, hp.y, hp.z, 0.38, 0.38, 0.5, 'cylinder');
          run('cold', 'Cold feed to the heater', 20, [gp, { x: hp.x, y: g.y, z: cz }, lift(hp, cz), { ...hp, z: hp.z + 0.2 }]);
        }
        for (const o of h.os) {
          run('cold', `${o.what}, ${o.r.name}, 20 mm off a ${branchMm} mm branch`, 20, [gp, ...bend(gp, lift(o, cz)), lift(o, o.z)]);
          if (!hp || !o.hot) continue;
          const hz = lift(hp, cz - 0.06);
          run('hot', `Hot to the ${o.what.toLowerCase()}, ${o.r.name}`, 20,
            [{ ...hp, z: hp.z + 0.1 }, hz, ...bend(hz, { x: o.x + 0.05, y: o.y + 0.05, z: hz.z }), { x: o.x + 0.05, y: o.y + 0.05, z: o.z }]);
        }
      }
    }
  }

  // Cooling and air
  const hv = e.hvac.result; const roomOf = new Map(d.rooms.map((r) => [r.id, r])); const used: P3[] = [];
  if (!['vrf', 'ducted', 'chilled-water'].includes(hv.system.kind)) for (const hr of hv.rooms) {
    const r = roomOf.get(hr.roomId); if (!r) continue;
    for (const u of hr.ac) for (let k = 0; k < u.units; k++) {
      const spots = wallSpots(r, 1.0, 2.15, 2.75); const ext = spots.filter((s) => s.external);
      const spot = ext[k] ?? ext[0] ?? spots[k] ?? spots[0];
      if (!spot) { notes.push(`${r.name}: no clear wall at high level for a split unit.`); continue; }
      const z = floorZ(r.storey) + 2.4;
      const off = k * 1.1 * (spots.length > 1 ? 0 : 1);
      const horiz = spot.ny !== 0;
      const ix = spot.x + spot.nx * 0.2 + (horiz ? off : 0), iy = spot.y + spot.ny * 0.2 + (horiz ? 0 : off);
      item('cooling', 'indoor', `${Math.round(u.btu / 1000)}k BTU split, ${r.name}`,
        `${Math.round(hr.totalW)} W heat gain (${Math.round(hr.wPerM2)} W/m²)`, ix, iy, z,
        horiz ? 0.9 : 0.22, horiz ? 0.22 : 0.9, 0.3, 'box');
      // The outdoor unit: through the wall when it is an outside one, else along the ceiling to the nearest outside wall.
      let ox = spot.x - spot.nx * 0.5, oy = spot.y - spot.ny * 0.5; const path: P3[] = [{ x: ix, y: iy, z }];
      if (!spot.external) {
        const c = outside(r.x + r.w / 2, r.y + r.d / 2); const cz = ceilZ(r.storey, 0.1);
        path.push({ x: ix, y: iy, z: cz }, ...bend({ x: ix, y: iy, z: cz }, lift(c, cz)));
        ox = c.x; oy = c.y;
      }
      const oz = r.storey === 0 ? 0.42 : floorZ(r.storey) - 0.55;
      const busy = () => used.some((q) => Math.hypot(q.x - ox, q.y - oy) < 1 && Math.abs(q.z - oz) < 0.75);
      for (let t = 0; t < 8 && busy(); t++) { if (horiz || !spot.external) ox += 1.0; else oy += 1.0; }
      used.push({ x: ox, y: oy, z: oz }); const flat = spot.external ? horiz : true;
      path.push({ x: ox, y: oy, z: path[path.length - 1]!.z }, { x: ox, y: oy, z: oz + 0.2 });
      run('cooling', `Refrigerant pipes, ${r.name}`, u.btu > 18000 ? 45 : 38, path);
      item('cooling', 'outdoor', `Outdoor unit, ${r.name}`, r.storey === 0 ? 'On a concrete pad' : 'On a wall bracket, reachable for service', ox, oy, oz,
        flat ? 0.8 : 0.32, flat ? 0.32 : 0.8, 0.58, 'box');
      const cd = spot.external ? { x: spot.x - spot.nx * 0.18, y: spot.y - spot.ny * 0.18 } : { x: ox, y: oy };
      run('cooling', 'Condensate drain', 20, [{ x: ix, y: iy, z: z - 0.14 }, { ...cd, z: z - 0.18 }, { ...cd, z: 0.1 }]);
    }
  } else {
    // A supply duct down each corridor with a branch and a diffuser to every cooled room, from a plant on the roof.
    const duct = hv.ducts[0];
    for (let s = 0; s < d.storeys; s++) {
      const cooled = hv.rooms.filter((r) => r.storey === s && r.conditioned);
      const spine = d.rooms.filter((r) => r.storey === s && r.kind === 'corridor').sort((a, b) => b.w * b.d - a.w * a.d)[0];
      if (!cooled.length || !spine) continue;
      const alongX = spine.w >= spine.d;
      const z = ceilZ(s, 0.24);
      const a: P3 = { x: alongX ? spine.x + 0.4 : spine.x + spine.w / 2, y: alongX ? spine.y + spine.d / 2 : spine.y + 0.4, z };
      const b: P3 = { x: alongX ? spine.x + spine.w - 0.4 : a.x, y: alongX ? a.y : spine.y + spine.d - 0.4, z };
      run('air', `Supply duct, ${duct ? `${duct.rectMm[0]} × ${duct.rectMm[1]} mm` : 'main'}`, 300, [a, b], duct?.rectMm ?? [400, 250]);
      item('cooling', 'ahu', `Air handler, floor ${s}`, hv.system.label, a.x, a.y, z, alongX ? 1.2 : 0.7, alongX ? 0.7 : 1.2, 0.42, 'box');
      run('cooling', 'Refrigerant or chilled water riser', 60, [{ ...a }, lift(a, top * H + 0.5)]);
      for (const hr of cooled) {
        const r = roomOf.get(hr.roomId)!; const { x: cx, y: cy } = mid(r);
        const t = alongX ? { x: Math.min(b.x, Math.max(a.x, cx)), y: a.y } : { x: a.x, y: Math.min(b.y, Math.max(a.y, cy)) };
        run('air', `Branch to ${r.name}, ${Math.round(hr.supplyLps)} l/s`, 200,
          [{ ...t, z }, { x: cx, y: alongX ? cy : t.y, z }, { x: cx, y: cy, z }, { x: cx, y: cy, z: ceilZ(s, 0.05) }], [250, 200]);
        item('air', 'diffuser', `Diffuser, ${r.name}`, `${Math.round(hr.supplyLps)} l/s supply, ${Math.round(hr.freshLps)} l/s fresh`, cx, cy,
          ceilZ(s, 0.04), 0.6, 0.6, 0.04, 'box');
      }
    }
    for (let k = 0; k < Math.min(6, hv.outdoor.count); k++) item('cooling', 'outdoor', 'Outdoor unit', hv.system.label, hx0 + 2 + k * 1.6, (hy0 + hy1) / 2,
      top * H + 0.9, 1.2, 0.8, 1.2, 'box');
  }
  for (const r of d.rooms.filter((x) => WET.has(x.kind) || x.kind === 'kitchen')) {
    const spots = wallSpots(r, 0.3, 2.3, 2.6);
    const s = spots.find((q) => q.external);
    const line = hv.extract.find((x) => x.rooms.includes(r.name));
    const z = floorZ(r.storey) + 2.45;
    const detail = line ? `${Math.round(line.lps)} l/s through a ${line.ductMm} mm duct` : 'Runs with the light';
    if (s) {
      const f = into(s, 0.12);
      item('air', 'fan', `Extract fan, ${r.name}`, detail, f.x, f.y, z, 0.28, 0.28, 0.28, 'box');
      run('air', `Extract duct, ${r.name}`, line?.ductMm ?? 100, [{ ...f, z }, { x: s.x - s.nx * 0.35, y: s.y - s.ny * 0.35, z }]);
    } else if (spots[0] || r.w > 0) {
      const { x: cx, y: cy } = mid(r); const cz = ceilZ(r.storey, 0.06); const o = outside(cx, cy);
      item('air', 'fan', `Extract fan, ${r.name}`, detail, cx, cy, cz, 0.28, 0.28, 0.06, 'disc');
      run('air', `Extract duct, ${r.name}`, line?.ductMm ?? 100, [{ x: cx, y: cy, z: cz }, ...bend({ x: cx, y: cy, z: cz + 0.04 }, lift(o, cz + 0.04))]);
    }
  }

  // Power and light
  const el = e.electrical.result;
  const hallish = d.rooms.filter((r) => r.storey === 0 && (r.kind === 'corridor' || r.kind === 'store' || r.kind === 'lobby'));
  const front = d.openings.find((o) => o.label === 'Front door' || o.label === 'Main entrance');
  const fx = front ? (front.dir === 'h' ? (front.from + front.to) / 2 : front.at) : W / 2,
    fy = front ? (front.dir === 'h' ? front.at : (front.from + front.to) / 2) : hy0;
  const fromFront = (r: Room) => Math.hypot(r.x + r.w / 2 - fx, r.y + r.d / 2 - fy);
  const dbRoom = d.rooms.find((r) => r.storey === (el.boards[0]?.storey ?? 0) && r.storey === 0 && !!el.boards[0]?.position.startsWith(r.name)
    && wallSpots(r, 0.6, 1.2, 2).length > 0)
    ?? [...hallish].sort((a, b) => fromFront(a) - fromFront(b))
      .find((r) => wallSpots(r, 0.6, 1.2, 2).length) ?? d.rooms.find((r) => r.storey === 0 && !WET.has(r.kind))!;
  const dbs: { storey: number; at: P3 }[] = [];
  if (dbRoom) {
    const s = wallSpots(dbRoom, 0.5, 1.2, 2).sort((a, b) => (a.external ? 1 : 0) - (b.external ? 1 : 0))[0];
    const at: P3 = s ? { ...into(s, 0.14), z: floorZ(0) + 1.5 } : { x: dbRoom.x + 0.3, y: dbRoom.y + 0.3, z: 1.6 };
    const b = el.boards[0];
    const detail = `${b ? `${b.ways} ways, ${b.mainA} A main switch` : ''}${b ? `, ${b.demandKw} kW demand` : ''}`;
    item('power', 'board', b?.name ?? 'Distribution board', detail, at.x, at.y, at.z, 0.45, 0.14, 0.6, 'box');
    dbs.push({ storey: 0, at });
    const mx = Math.min(W - 1, Math.max(1, fx + 2.2));
    item('power', 'meter', 'Supply and meter', `${el.supply.phases}-phase, ${el.supply.breakerA} A, ${el.supply.cableMm2} mm² cable`, mx, 0.35, 1.3, 0.4,
      0.2, 0.5, 'box');
    run('power', `Main cable, ${el.supply.cableMm2} mm²`, 40,
      [{ x: mx, y: 0.35, z: 1 }, { x: mx, y: 0.35, z: -0.5 }, { x: mx, y: hy0 - 0.6, z: -0.5 }, { x: at.x, y: hy0 - 0.6, z: -0.5 },
      lift(at, -0.5), at]);
    const riser = risingStairs(d.rooms)[0];
    for (let st = 1; st < d.storeys; st++) {
      if (!(roomAt(at.x, at.y, st) ?? riser)) continue;
      const up = { ...at, z: floorZ(st) + 0.2 };
      run('power', `Riser to floor ${st}`, 32, [at, up]);
      dbs.push({ storey: st, at: { ...at, z: floorZ(st) + 0.2 } });
    }
    if (extras.inverterKw) {
      const store = d.rooms.filter((r) => r.storey === 0 && (r.kind === 'store' || r.kind === 'laundry' || r.kind === 'plant'))
        .find((r) => wallSpots(r, 0.7, 0.8, 1.8).length);
      const q = store ? wallSpots(store, 0.7, 0.8, 1.8)[0]! : undefined;
      const ip: P3 = q ? { ...into(q, 0.2), z: 1.5 } : { x: at.x + 0.8, y: at.y, z: 1.5 };
      item('power', 'inverter', 'Inverter', `${extras.inverterKw} kW`, ip.x, ip.y, ip.z, 0.5, 0.25, 0.7, 'box');
      item('power', 'battery', 'Batteries', `${extras.batteryKwh ?? ''} kWh lithium`, ip.x, ip.y, 0.55, 0.6, 0.3, 0.8, 'box');
      run('power', 'Inverter to the board', 32, [ip, { ...ip, z: ceilZ(0) }, ...bend({ ...ip, z: ceilZ(0) }, lift(at, ceilZ(0))), at]);
      const rz = top * H + 0.2;
      if (extras.solarPanels) solar(d, extras.solarPanels, item,
        (p) => run('power', 'Solar cable', 25, [p, { ...p, z: rz }, { x: ip.x, y: p.y, z: rz }, lift(ip, rz), ip]));
    }
    if (extras.generatorKva) {
      const doors = d.openings.filter((o) => o.external && o.storey === 0)
        .map((o) => (o.dir === 'h' ? [(o.from + o.to) / 2, o.at] : [o.at, (o.from + o.to) / 2]));
      const g = ground(1.6, 0.9, (x, y) => Math.min(8, ...doors.map(([ox, oy]) => Math.hypot(ox! - x, oy! - y))) * 2 - Math.abs(y - D) * 0.1);
      if (g) {
        item('power', 'generator', 'Generator', `${extras.generatorKva} kVA, in the open, exhaust away from windows`, g.x, g.y, 0.55, 1.5, 0.8, 0.9, 'box');
        run('power', 'Generator cable to the changeover', 40,
          [lift(g, 0.3), lift(g, -0.4), ...round(d, g, { x: at.x, y: hy0 - 0.6 }).map((p) => ({ ...p, z: -0.4 })),
          lift(at, -0.4), at]);
      }
    }
  }
  for (const er of el.rooms) {
    const r = roomOf.get(er.roomId);
    const db = dbs.find((b) => b.storey === r?.storey) ?? dbs[0];
    if (!r || !db) continue;
    const cz = ceilZ(r.storey, 0.05);
    const { x: cx, y: cy } = mid(r);
    const up: P3 = lift(db.at, cz);
    if (er.fittings > 0) {
      run('light', `Lighting circuit to ${r.name}`, 20, [db.at, up, ...bend(up, { x: cx, y: cy, z: cz })]);
      const nx = Math.max(1, Math.round(Math.sqrt((er.fittings * r.w) / r.d))), ny = Math.ceil(er.fittings / nx); let left = er.fittings;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx && left > 0; i++, left--) {
        const p: P3 = { x: r.x + (r.w * (i + 0.5)) / nx, y: r.y + (r.d * (j + 0.5)) / ny, z: cz };
        item('light', 'light', `Light, ${r.name}`, `${er.fitting}, ${er.lux} lux wanted`, p.x, p.y, cz - 0.02, 0.2, 0.2, 0.04, 'disc');
        run('light', `Light drop, ${r.name}`, 16, [{ x: cx, y: cy, z: cz }, { x: p.x, y: cy, z: cz }, p]);
      }
    }
    if (er.sockets > 0) {
      const spots = wallSpots(r, 0.25, 0.2, 0.5); if (!spots.length) continue;
      const zz = floorZ(r.storey) + 0.35; const fz = floorZ(r.storey) + 0.03;
      const placed: P3[] = Array.from({ length: Math.min(er.sockets, 8) }, (_, k) => {
        const s = spots[k % spots.length]!; const o = Math.floor(k / spots.length) * 0.7; const horiz = s.ny !== 0;
        return { x: s.x + s.nx * 0.1 + (horiz ? o : 0), y: s.y + s.ny * 0.1 + (horiz ? 0 : o), z: zz };
      });
      const ring = { ...up, z: cz - 0.04 };
      run('power', `Socket ring to ${r.name}`, 20, [db.at, ring, ...bend(ring, { x: placed[0]!.x, y: placed[0]!.y, z: ring.z }), placed[0]!]);
      placed.forEach((p, k) => {
        item('power', 'socket', `Socket, ${r.name}`, 'Double 13 A', p.x, p.y, p.z, 0.15, 0.15, 0.09, 'box');
        const a = placed[k - 1];
        if (a) run('power', `Ring, ${r.name}`, 16, [a, { ...a, z: fz }, ...bend({ ...a, z: fz }, lift(p, fz)), p]);
      });
    }
  }

  // Rain
  const edges = roofForm(d)?.eaves ?? d.blocks.flatMap((b) => [{ x0: b.x, x1: b.x + b.w, y0: b.y, y1: b.y, z: b.storeys * H, nx: 0, ny: -1 },
    { x0: b.x, x1: b.x + b.w, y0: b.y + b.d, y1: b.y + b.d, z: b.storeys * H, nx: 0, ny: 1 }]);
  const corners: P3[] = [];
  for (const g of [...edges].sort((a, b) => Math.hypot(b.x1 - b.x0, b.y1 - b.y0) - Math.hypot(a.x1 - a.x0, a.y1 - a.y0))) {
    const p0 = { x: g.x0 + g.nx * 0.08, y: g.y0 + g.ny * 0.08 }, p1 = { x: g.x1 + g.nx * 0.08, y: g.y1 + g.ny * 0.08 };
    run('rain', `Gutter, ${dr.storm.gutterMm} mm`, dr.storm.gutterMm, [{ ...p0, z: g.z - 0.02 }, { ...p1, z: g.z - 0.05 }]);
    corners.push({ ...p1, z: g.z }, { ...p0, z: g.z });
  }
  const chosen: P3[] = []; const gap = (c: P3) => Math.min(...chosen.map((k) => Math.hypot(k.x - c.x, k.y - c.y)), 99);
  while (chosen.length < Math.min(Math.max(2, dr.storm.downpipes), corners.length)) {
    const next = corners.filter((c) => !chosen.includes(c)).sort((a, b) => gap(b) - gap(a))[0];
    if (!next) break;
    chosen.push(next);
  }
  for (const c of chosen) {
    const back = outwardWall(d, c.x, c.y);
    run('rain', `Downpipe, ${dr.storm.downpipeMm} mm`, dr.storm.downpipeMm,
      [lift(c, c.z - 0.06), lift(c, c.z - 0.25), { ...back, z: c.z - 0.55 }, { ...back, z: 0.1 }]);
  }
  if (chosen.length) notes.push(`Roof water: ${dr.storm.roofLps.toFixed(1)} l/s in a storm through ${chosen.length} downpipes; keep it out of the foul drains.`);

  // Fire
  for (const r of d.rooms) {
    const k = r.kind;
    if (!['corridor', 'lobby', 'living', 'lounge', 'living-kitchen', 'kitchen', 'bedroom', 'master', 'guest-room', 'office'].includes(k)) continue;
    item('fire', 'detector', `${k === 'kitchen' ? 'Heat' : 'Smoke'} detector, ${r.name}`,
      k === 'kitchen' ? 'Heat, so cooking does not set it off' : 'Interlinked',
      r.x + r.w / 2 + 0.3, r.y + r.d / 2 + 0.3, ceilZ(r.storey, 0.03), 0.12, 0.12, 0.05, 'disc');
    const s = k === 'kitchen' || k === 'living-kitchen' ? wallSpots(r, 0.3, 0.8, 1.4)[0] : undefined;
    if (s) item('fire', 'extinguisher', 'Extinguisher and fire blanket', r.name, s.x + s.nx * 0.14, s.y + s.ny * 0.14, floorZ(r.storey) + 1.1, 0.16, 0.16,
      0.45, 'cylinder');
  }
  return { items, runs, notes };
}

const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.d && a.y + a.d > b.y;
/** Points on the way between two places outside the house, going round it rather than under. */
function round(d: Design, a: XY, b: XY): XY[] {
  const m = 0.6; const bb = boundsOf(d.blocks);
  const crosses = (p: XY, q: XY) => {
    for (let t = 0.05; t < 1; t += 0.05) {
      const x = p.x + (q.x - p.x) * t, y = p.y + (q.y - p.y) * t;
      if (d.blocks.some((k) => x > k.x - 0.2 && x < k.x + k.w + 0.2 && y > k.y - 0.2 && y < k.y + k.d + 0.2)) return true;
    }
    return false;
  };
  const corners = [[bb.x0 - m, bb.y0 - m], [bb.x1 + m, bb.y0 - m], [bb.x1 + m, bb.y1 + m], [bb.x0 - m, bb.y1 + m]];
  const nodes = [a, ...corners.map(([x, y]) => ({ x: Math.min(d.plot.widthM - 0.3, Math.max(0.3, x!)),
    y: Math.min(d.plot.depthM - 0.3, Math.max(0.3, y!)) })), b];
  const dist = nodes.map(() => Infinity), from = nodes.map(() => -1), done = nodes.map(() => false); dist[0] = 0;
  for (;;) {
    let k = -1; nodes.forEach((_, i) => { if (!done[i] && dist[i]! < (k < 0 ? Infinity : dist[k]!)) k = i; });
    if (k < 0) break;
    done[k] = true;
    nodes.forEach((q, i) => {
      if (done[i] || crosses(nodes[k]!, q)) return;
      const nd = dist[k]! + Math.hypot(q.x - nodes[k]!.x, q.y - nodes[k]!.y); if (nd < dist[i]!) { dist[i] = nd; from[i] = k; }
    });
  }
  if (!Number.isFinite(dist[nodes.length - 1]!)) return [b];
  const out: XY[] = []; for (let i = nodes.length - 1; i > 0; i = from[i]!) out.unshift(nodes[i]!); return out;
}
/** The wall nearest an eave corner, for a downpipe to run down. */
function outwardWall(d: Design, x: number, y: number): XY {
  let best = { x, y }, bd = Infinity;
  for (const b of d.blocks) {
    const px = Math.min(b.x + b.w + 0.18, Math.max(b.x - 0.18, x)), py = Math.min(b.y + b.d + 0.18, Math.max(b.y - 0.18, y));
      const k = Math.hypot(px - x, py - y);
    if (k < bd) { bd = k; best = { x: px, y: py }; }
  }
  return best;
}
/** Panels laid on the largest roof slope (or in rows on a flat roof). */
function solar(d: Design, count: number, item: Put, cable: (p: P3) => void) {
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
    item('power', 'panel', 'Solar panel', `${count} panels`, x, y, z, pw, ph, 0.05, 'box', form ? (d.roof.pitchDeg * Math.PI) / 180 : 0.17);
    first ??= { x, y, z };
  }
  if (first) cable(first);
}
