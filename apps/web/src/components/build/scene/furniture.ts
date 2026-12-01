import { liftAt, toGround, turnAt, WET, furnishFloor, type Design, type Furnishing, type Room } from '@bw/domain';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BoxBuilder, hash2, warpOf } from './geometry';
import { glassMaterial, patterned } from './materials';

/**
 * Furniture modelled in metres from soft-edged boxes, cylinders and turned shapes, then merged into one mesh per
 * material for each floor. Sizes come from the furnishing plan, so a 3-seat sofa has three cushions and a 2.4 m wardrobe
 * has four doors.
 */
export type Stuff = 'oak' | 'walnut' | 'linen' | 'linenDark' | 'cushion' | 'white' | 'duvet' | 'throw' | 'olive' | 'stone' | 'cabinet' | 'steel' | 'black' | 'ceramic' | 'mirror' | 'glass' | 'shade' | 'screen' | 'leaf' | 'pot' | 'rug' | 'fan' | 'lamp' | 'floorTile' | 'floorWood' | 'floorWet' | 'floorPlain' | 'book';

export class FurnitureKit {
  private buckets = new Map<Stuff, THREE.BufferGeometry[]>();
  private m = new THREE.Matrix4();
  frame(m: THREE.Matrix4) { this.m.copy(m); return this; }
  add(s: Stuff, g: THREE.BufferGeometry) {
    const k = g.index ? g.toNonIndexed() : g; for (const n of Object.keys(k.attributes)) if (n !== 'position' && n !== 'normal') k.deleteAttribute(n);
    k.applyMatrix4(this.m); const l = this.buckets.get(s); if (l) l.push(k); else this.buckets.set(s, [k]);
  }
  /** A box by its centre across (u), from the back (v), and its bottom (z). */
  box(s: Stuff, u: number, v: number, z: number, w: number, d: number, h: number, r = 0, tilt = 0) {
    const R = Math.min(r, w / 2.1, d / 2.1, h / 2.1);
    const g = R > 0.004 ? new RoundedBoxGeometry(w, h, d, 2, R) : new THREE.BoxGeometry(w, h, d);
    if (tilt) g.rotateX(tilt);
    g.translate(u, z + h / 2, -v); this.add(s, g);
  }
  cyl(s: Stuff, u: number, v: number, z: number, r: number, h: number, r2 = r, n = 18, sx = 1, sz = 1) { const g = new THREE.CylinderGeometry(r2, r, h, n); g.scale(sx, 1, sz); g.translate(u, z + h / 2, -v); this.add(s, g); }
  lathe(s: Stuff, u: number, v: number, z: number, pts: [number, number][], sx = 1, sz = 1) { const g = new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 20); g.scale(sx, 1, sz); g.computeVertexNormals(); g.translate(u, z, -v); this.add(s, g); }
  blob(s: Stuff, u: number, v: number, z: number, r: number, sy = 1) { const g = new THREE.IcosahedronGeometry(r, 2); g.scale(1, sy, 1); g.translate(u, z, -v); this.add(s, g); }
  merged() { return [...this.buckets].map(([stuff, gs]) => ({ stuff, geo: mergeGeometries(gs)! })).filter((x) => x.geo); }
}

const legs = (k: FurnitureKit, s: Stuff, W: number, D: number, h: number, t = 0.045, inset = 0.06) => { for (const u of [-1, 1]) for (const v of [inset, D - inset]) k.cyl(s, u * (W / 2 - inset), v, 0, t / 2 * 0.75, h, t / 2, 10); };
const chair = (k: FurnitureKit, u: number, v: number, face: 1 | -1, side = 0) => {
  // A small upholstered chair facing the table (face: +1 towards larger v).
  const s = 0.44; const bv = v - face * (s / 2 - 0.03);
  for (const a of [-1, 1]) for (const b of [-1, 1]) k.cyl('walnut', u + a * 0.18, v + b * 0.18, 0, 0.014, 0.44, 0.018, 8);
  if (side) { k.box('linenDark', u, v, 0.43, s, s, 0.07, 0.03); k.box('linenDark', u - side * (s / 2 - 0.03), v, 0.55, 0.05, s * 0.9, 0.32, 0.02); } else { k.box('linenDark', u, v, 0.43, s, s, 0.07, 0.03); k.box('linenDark', u, bv, 0.55, s * 0.9, 0.05, 0.32, 0.02); }
};
function seat(k: FurnitureKit, W: number, D: number, stuff: Stuff, cush: Stuff, seed: number) {
  const arm = Math.min(0.2, W * 0.12); const n = Math.max(1, Math.round((W - 2 * arm) / 0.72)); const cw = (W - 2 * arm) / n;
  for (const u of [-1, 1]) for (const v of [0.1, D - 0.1]) k.cyl('walnut', u * (W / 2 - 0.1), v, 0, 0.018, 0.12, 0.024, 8);
  k.box(stuff, 0, D / 2, 0.11, W, D, 0.2, 0.04);
  k.box(stuff, 0, 0.1, 0.25, W, 0.2, 0.5, 0.06);
  for (const u of [-1, 1]) k.box(stuff, u * (W / 2 - arm / 2), D / 2, 0.2, arm, D, 0.42, 0.06);
  for (let i = 0; i < n; i++) { const u = -W / 2 + arm + cw * (i + 0.5); k.box(stuff, u, 0.2 + (D - 0.2) / 2 + 0.02, 0.3, cw - 0.015, D - 0.22, 0.16, 0.06); k.box(stuff, u, 0.27, 0.45, cw - 0.03, 0.18, 0.4, 0.08, 0.2); }
  if (n > 1) { k.box(cush, -W / 2 + arm + 0.24, 0.42, 0.46, 0.42, 0.13, 0.4, 0.06, 0.35); k.box(seed % 2 ? 'olive' : 'throw', W / 2 - arm - 0.22, 0.43, 0.46, 0.38, 0.12, 0.36, 0.06, 0.35); }
}

type Ctx = { under: boolean };
const MODEL: Record<Furnishing['kind'], (k: FurnitureKit, W: number, D: number, c: Ctx, seed: number) => void> = {
  bed(k, W, D, _c, seed) {
    k.box('linenDark', 0, D / 2 + 0.03, 0.06, W, D - 0.06, 0.26, 0.04);
    for (let i = 0; i < Math.round(W / 0.3); i++) { const w = W / Math.round(W / 0.3); k.box('linenDark', -W / 2 + w * (i + 0.5), 0.05, 0.2, w - 0.006, 0.1, 0.95, 0.035); }
    k.box('white', 0, D / 2 + 0.04, 0.32, W - 0.05, D - 0.14, 0.24, 0.07);
    k.box('duvet', 0, D * 0.63, 0.46, W + 0.03, D * 0.66, 0.15, 0.06);
    k.box('white', 0, D * 0.335, 0.5, W + 0.01, 0.34, 0.13, 0.05);
    k.box(seed % 2 ? 'throw' : 'olive', 0, D * 0.84, 0.49, W + 0.05, 0.5, 0.14, 0.05);
    const n = W > 1.3 ? 2 : 1; for (let i = 0; i < n; i++) { const u = n === 1 ? 0 : (i - 0.5) * W * 0.48; k.box('white', u, 0.27, 0.54, Math.min(0.66, W / n - 0.1), 0.42, 0.17, 0.08, 0.22); k.box(seed % 2 ? 'cushion' : 'linen', u, 0.42, 0.58, Math.min(0.46, W / n - 0.22), 0.16, 0.34, 0.07, 0.5); }
  },
  sofa(k, W, D, _c, seed) { seat(k, W, D, 'linen', 'cushion', seed); },
  armchair(k, W, D, _c, seed) { seat(k, W, D, 'olive', 'cushion', seed); },
  'coffee-table'(k, W, D) {
    k.box('oak', 0, D / 2, 0.36, W, D, 0.045, 0.02); k.box('oak', 0, D / 2, 0.12, W * 0.84, D * 0.8, 0.02, 0.008); legs(k, 'black', W, D, 0.36);
    k.box('book', -W * 0.2, D * 0.45, 0.405, 0.26, 0.2, 0.03); k.box('white', -W * 0.2, D * 0.46, 0.435, 0.22, 0.17, 0.025); k.lathe('pot', W * 0.22, D * 0.5, 0.405, [[0.04, 0], [0.075, 0.06], [0.06, 0.15], [0.03, 0.19]]); for (let i = 0; i < 4; i++) k.blob('leaf', W * 0.22 + Math.cos(i * 1.6) * 0.05, D * 0.5 + Math.sin(i * 1.6) * 0.05, 0.66, 0.06, 1.3);
  },
  'tv-unit'(k, W, D) {
    k.box('walnut', 0, D / 2, 0.1, W, D, 0.38, 0.012); const n = Math.max(2, Math.round(W / 0.5)); for (let i = 0; i < n; i++) k.box('oak', -W / 2 + (W / n) * (i + 0.5), D + 0.004, 0.13, W / n - 0.02, 0.016, 0.32, 0.004);
    legs(k, 'black', W, D, 0.1); const tw = Math.min(W * 0.86, 1.45); k.box('black', 0, 0.05, 0.78, tw, 0.045, tw * 0.565, 0.008); k.box('screen', 0, 0.075, 0.8, tw - 0.04, 0.006, tw * 0.565 - 0.04);
    k.lathe('pot', W * 0.4, D * 0.5, 0.48, [[0.05, 0], [0.07, 0.1], [0.04, 0.2], [0.05, 0.24]]); k.box('book', -W * 0.38, D * 0.5, 0.48, 0.2, 0.16, 0.05);
  },
  'side-table'(k, W, D) { k.box('walnut', 0, D / 2, 0.14, W, D, 0.36, 0.012); k.box('oak', 0, D + 0.003, 0.32, W - 0.03, 0.014, 0.15); legs(k, 'black', W, D, 0.14); k.cyl('black', 0, D * 0.4, 0.5, 0.06, 0.015); k.cyl('steel', 0, D * 0.4, 0.51, 0.011, 0.22); k.cyl('shade', 0, D * 0.4, 0.72, 0.13, 0.2, 0.1, 20); },
  wardrobe(k, W, D) { k.box('cabinet', 0, D / 2, 0.06, W, D, 2.3, 0.006); k.box('black', 0, D / 2 - 0.02, 0, W - 0.04, D - 0.06, 0.06); const n = Math.max(1, Math.round(W / 0.52)); for (let i = 0; i < n; i++) { const w = W / n; const u = -W / 2 + w * (i + 0.5); k.box(i % 3 === 1 && n > 2 ? 'mirror' : 'cabinet', u, D + 0.009, 0.08, w - 0.008, 0.018, 2.26, 0.003); k.box('steel', u + (i % 2 ? -1 : 1) * (w / 2 - 0.05), D + 0.03, 0.95, 0.012, 0.022, 0.36); } },
  'dining-table'(k, W, D) {
    const tw = W * 0.78, td = D * 0.46; const v0 = (D - td) / 2; k.box('oak', 0, D / 2, 0.71, tw, td, 0.04, 0.018);
    for (const u of [-1, 1]) for (const v of [v0 + 0.1, D - v0 - 0.1]) k.cyl('oak', u * (tw / 2 - 0.12), v, 0, 0.024, 0.71, 0.04, 10);
    const n = Math.max(2, Math.floor(tw / 0.62)); for (let i = 0; i < n; i++) { const u = -tw / 2 + (tw / n) * (i + 0.5); chair(k, u, v0 - 0.12, 1); chair(k, u, D - v0 + 0.12, -1); }
    k.lathe('pot', 0, D / 2, 0.75, [[0.06, 0], [0.11, 0.05], [0.13, 0.09], [0.12, 0.095], [0.05, 0.02]]); for (let i = 0; i < 4; i++) k.blob(i % 2 ? 'olive' : 'throw', Math.cos(i * 1.57) * 0.05, D / 2 + Math.sin(i * 1.57) * 0.05, 0.83, 0.04);
    for (let i = 0; i < n; i++) for (const v of [v0 + 0.16, D - v0 - 0.16]) k.cyl('white', -tw / 2 + (tw / n) * (i + 0.5), v, 0.75, 0.13, 0.012, 0.12, 24);
  },
  counter(k, W, D, c) {
    k.box('black', 0, D / 2 - 0.04, 0, W, D - 0.1, 0.1); k.box('cabinet', 0, D / 2 - 0.01, 0.1, W, D - 0.04, 0.77); k.box('stone', 0, D / 2, 0.87, W + 0.01, D + 0.02, 0.035, 0.006);
    const n = Math.max(1, Math.round(W / 0.55)); for (let i = 0; i < n; i++) { const w = W / n; const u = -W / 2 + w * (i + 0.5); k.box('cabinet', u, D - 0.02, 0.12, w - 0.008, 0.018, 0.73, 0.003); k.box('steel', u, D + 0.002, 0.8, w * 0.55, 0.02, 0.012); }
    if (W > 1.5) {
      const su = W * 0.22, hu = -W * 0.24; k.box('black', hu, D * 0.5, 0.905, 0.58, 0.5, 0.008, 0.002); for (const a of [-0.14, 0.14]) for (const b of [-0.12, 0.12]) k.cyl('steel', hu + a, D * 0.5 + b, 0.913, 0.075, 0.004, 0.075, 20);
      k.box('steel', su, D * 0.52, 0.9, 0.62, 0.42, 0.012, 0.004); k.box('black', su, D * 0.52, 0.911, 0.54, 0.34, 0.003); k.cyl('steel', su, D * 0.2, 0.905, 0.014, 0.28); k.box('steel', su, D * 0.3, 1.17, 0.022, 0.2, 0.022, 0.008);
      if (!c.under) { k.box('steel', hu, 0.2, 1.62, 0.6, 0.38, 0.1, 0.01); k.box('steel', hu, 0.13, 1.72, 0.26, 0.22, 0.6); }
    }
    if (!c.under) { const gap = W > 1.5 ? 0.66 : 0; const a0 = -W / 2, a1 = -W * 0.24 - gap / 2, b0 = -W * 0.24 + gap / 2, b1 = W / 2; for (const [p, q] of gap ? [[a0, a1], [b0, b1]] as const : [[a0, b1]] as const) { if (q! - p! < 0.2) continue; const m = Math.max(1, Math.round((q! - p!) / 0.5)); for (let i = 0; i < m; i++) { const w = (q! - p!) / m; k.box('cabinet', p! + w * (i + 0.5), 0.17, 1.45, w - 0.006, 0.34, 0.72, 0.004); } } k.box('stone', 0, 0.012, 0.905, W, 0.02, 0.54); }
  },
  fridge(k, W, D) { k.box('steel', 0, D / 2, 0.03, W, D, 1.8, 0.025); k.box('black', 0, D + 0.001, 1.18, W - 0.01, 0.006, 0.012); for (const [z, h] of [[0.55, 0.5], [1.26, 0.35]] as const) k.box('black', W / 2 - 0.07, D + 0.03, z, 0.02, 0.03, h, 0.008); },
  toilet(k, W, D) { const w = Math.min(0.38, W * 0.9); k.box('ceramic', 0, 0.1, 0.36, w, 0.18, 0.42, 0.05); k.lathe('ceramic', 0, D * 0.58, 0, [[0.1, 0], [0.12, 0.05], [0.11, 0.2], [0.17, 0.34], [0.185, 0.4], [0.17, 0.41]], w / 0.38, 1.28); k.cyl('white', 0, D * 0.58, 0.405, 0.19, 0.035, 0.185, 26, w / 0.38, 1.3); k.cyl('steel', 0, 0.1, 0.78, 0.03, 0.008); },
  shower(k, W, D) { k.box('ceramic', 0, D / 2, 0, W, D, 0.04, 0.01); k.box('glass', 0, D - 0.02, 0.05, W * 0.62, 0.01, 1.95); k.box('steel', 0, D - 0.02, 2, W * 0.66, 0.03, 0.02); k.box('steel', W * 0.3, 0.03, 0.9, 0.03, 0.03, 1.2, 0.01); k.cyl('steel', W * 0.3, 0.28, 2.06, 0.12, 0.012, 0.12, 24); k.box('steel', W * 0.3, 0.16, 2.08, 0.02, 0.26, 0.02); k.box('steel', W * 0.3, 0.05, 1.05, 0.16, 0.05, 0.05, 0.02); k.cyl('steel', 0, D * 0.5, 0.041, 0.05, 0.004); },
  basin(k, W, D, c) { k.box('walnut', 0, D / 2 - 0.01, 0.28, W, D - 0.04, 0.5, 0.008); k.box('oak', 0, D - 0.025, 0.3, W - 0.02, 0.016, 0.22); k.box('oak', 0, D - 0.025, 0.54, W - 0.02, 0.016, 0.22); k.box('stone', 0, D / 2, 0.78, W, D, 0.03, 0.006); const r = Math.min(W, D) * 0.36; k.lathe('ceramic', 0, D * 0.52, 0.81, [[r * 0.6, 0], [r * 0.95, 0.06], [r, 0.12], [r * 0.95, 0.12], [r * 0.6, 0.03], [0.01, 0.02]]); k.cyl('steel', 0, 0.09, 0.81, 0.014, 0.2); k.box('steel', 0, 0.15, 0.98, 0.02, 0.14, 0.02, 0.006); if (!c.under) { k.box('black', 0, 0.018, 1.12, W * 0.92, 0.016, 0.82, 0.006); k.box('mirror', 0, 0.03, 1.135, W * 0.92 - 0.03, 0.006, 0.79); k.box('lamp', 0, 0.05, 2.0, W * 0.6, 0.05, 0.04, 0.01); } },
  desk(k, W, D) { const dd = Math.min(0.65, D * 0.55); k.box('oak', 0, dd / 2, 0.71, W, dd, 0.035, 0.008); for (const u of [-1, 1]) { k.box('black', u * (W / 2 - 0.06), dd / 2, 0, 0.04, dd - 0.08, 0.71); } k.box('black', 0, dd * 0.45, 0.745, 0.34, 0.23, 0.012, 0.004); k.box('screen', 0, dd * 0.28, 0.75, 0.34, 0.012, 0.22, 0.003, 0.25); k.cyl('steel', W * 0.36, dd * 0.4, 0.745, 0.05, 0.02); k.cyl('steel', W * 0.36, dd * 0.4, 0.76, 0.01, 0.32); k.cyl('shade', W * 0.36, dd * 0.4, 1.05, 0.08, 0.1, 0.05, 16); chair(k, 0, Math.min(D - 0.24, dd + 0.2), -1); },
  'gaming-desk'(k, W, D, c, s) { MODEL.desk(k, W, D, c, s); k.box('black', 0, 0.09, 1.02, Math.min(1.1, W * 0.7), 0.03, 0.42, 0.008); k.box('screen', 0, 0.11, 1.04, Math.min(1.06, W * 0.68), 0.006, 0.38); },
  'training-bench'(k, W, D) { k.box('black', 0, D / 2, 0.4, W * 0.9, D * 0.5, 0.09, 0.03); legs(k, 'steel', W * 0.8, D, 0.4, 0.05, D * 0.3); k.cyl('steel', 0, D * 0.2, 1.1, 0.014, 0.01); for (const u of [-1, 1]) k.box('steel', u * W * 0.3, D * 0.2, 0, 0.05, 0.05, 1.1); },
};

const FLOOR = (r: Room): Stuff => (WET.has(r.kind) ? 'floorWet' : r.kind === 'bedroom' || r.kind === 'master' || r.kind === 'study' || r.kind === 'guest-room' ? 'floorWood' : r.kind === 'gym' || r.kind === 'store' || r.kind === 'plant' ? 'floorPlain' : 'floorTile');
const LIVING = new Set(['living', 'lounge', 'living-kitchen']);

/** Everything in the rooms of one floor: floor finishes, furniture, rugs, lamps, fans and plants. Heights from the floor. */
export function furnitureOf(d: Design, floor: number, ceiling = true): { stuff: Stuff; geo: THREE.BufferGeometry }[] {
  const k = new FurnitureKit(); const W2 = d.plot.widthM / 2, D2 = d.plot.depthM / 2;
  // Where a plan point stands and which way the plan faces there: things keep their shape and turn with a bent house.
  const at = (x: number, y: number, rot = 0) => { const [gx, gy] = toGround(d.shape, x, y); return new THREE.Matrix4().makeRotationY(rot + turnAt(d.shape, x)).setPosition(gx - W2, liftAt(d, x, y), D2 - gy); };
  const warp = warpOf(d, d.plot);
  const items = furnishFloor(d, floor); const clearH = d.storeyHeightM - d.slabM - (floor === 0 ? 0 : 0);
  for (const r of d.rooms.filter((x) => x.storey === floor)) {
    k.frame(at(r.x + r.w / 2, r.y + r.d / 2));
    // The gallery up to a raised wing has steps instead of a floor.
    const steps = d.shape?.kind === 'split' && floor === 0 && r.kind === 'corridor' && r.block === d.shape.steps.block;
    if (warp) { if (r.kind !== 'stair' || floor === 0) { const b = new BoxBuilder(warp); b.add(r.x + r.w / 2 - W2, -0.004, D2 - r.y - r.d / 2, r.w - 0.02, 0.016, r.d - 0.02); const g = b.geometry(); if (g) { k.frame(new THREE.Matrix4()); k.add(FLOOR(r), g); } } }
    else if (!steps && (r.kind !== 'stair' || floor === 0)) k.box(FLOOR(r), 0, 0, -0.012, r.w - 0.02, r.d - 0.02, 0.016);
    const mine = items.filter((i) => i.roomId === r.id);
    const sofa = mine.find((i) => i.kind === 'sofa'), bed = mine.find((i) => i.kind === 'bed'), table = mine.find((i) => i.kind === 'dining-table'), coffee = mine.find((i) => i.kind === 'coffee-table');
    if (sofa && coffee) {
      const x0 = Math.max(r.x + 0.15, Math.min(sofa.x, coffee.x) - 0.15), x1 = Math.min(r.x + r.w - 0.15, Math.max(sofa.x + sofa.w, coffee.x + coffee.w) + 0.15), y0 = Math.max(r.y + 0.15, Math.min(sofa.y, coffee.y) - 0.1), y1 = Math.min(r.y + r.d - 0.15, Math.max(sofa.y + sofa.d, coffee.y + coffee.d) + 0.35);
      k.frame(at((x0 + x1) / 2, (y0 + y1) / 2)); k.box('rug', 0, 0, 0.004, x1 - x0, y1 - y0, 0.012, 0.004);
    }
    if (bed) { const gx = bed.turn ? 0.1 : 0.45, gy = bed.turn ? 0.45 : 0.1; const x0 = Math.max(r.x + 0.1, bed.x - gx), x1 = Math.min(r.x + r.w - 0.1, bed.x + bed.w + gx), y0 = Math.max(r.y + 0.1, bed.y - gy), y1 = Math.min(r.y + r.d - 0.1, bed.y + bed.d + gy); k.frame(at((x0 + x1) / 2, (y0 + y1) / 2)); k.box('rug', 0, 0, 0.004, x1 - x0, y1 - y0, 0.012, 0.004); }
    if (ceiling) {
      k.frame(at(r.x + r.w / 2, r.y + r.d / 2));
      const cz = clearH + (floor === 0 ? 0 : 0) - 0.04;
      if (r.kind === 'bedroom' || r.kind === 'master' || LIVING.has(r.kind)) {
        // A ceiling fan with a light under it.
        k.cyl('fan', 0, 0, cz - 0.3, 0.012, 0.3); k.cyl('fan', 0, 0, cz - 0.38, 0.09, 0.09, 0.07); k.cyl('lamp', 0, 0, cz - 0.41, 0.085, 0.03, 0.09, 20);
        for (let b = 0; b < 3; b++) { const g = new THREE.BoxGeometry(0.58, 0.008, 0.12); g.rotateX(0.16); g.translate(0.36, cz - 0.33, 0); g.rotateY((b / 3) * Math.PI * 2 + 0.3); k.add('fan', g); }
      } else if (r.kind !== 'stair') k.cyl('lamp', 0, 0, cz - 0.02, Math.min(0.16, r.w * 0.12, r.d * 0.12), 0.03, Math.min(0.16, r.w * 0.12, r.d * 0.12), 22);
      if (table) { k.frame(at(table.x + table.w / 2, table.y + table.d / 2)); const n = Math.max(1, Math.round(Math.max(table.w, table.d) / 0.9)); for (let i = 0; i < n; i++) { const o = (i - (n - 1) / 2) * 0.55; const [u, v] = table.w >= table.d ? [o, 0] : [0, o]; k.cyl('black', u, v, 1.75, 0.006, cz - 1.75); k.cyl('black', u, v, 1.6, 0.15, 0.16, 0.05, 20); k.blob('lamp', u, v, 1.6, 0.05); } }
    }
    // A plant in a free corner of the living spaces.
    if (LIVING.has(r.kind)) {
      const spots: [number, number][] = [[r.x + 0.38, r.y + 0.38], [r.x + r.w - 0.38, r.y + 0.38], [r.x + 0.38, r.y + r.d - 0.38], [r.x + r.w - 0.38, r.y + r.d - 0.38]];
      const ops = d.openings.filter((o) => o.storey === floor && o.kind === 'door');
      const ok = spots.find(([x, y]) => !mine.some((i) => x > i.x - 0.32 && x < i.x + i.w + 0.32 && y > i.y - 0.32 && y < i.y + i.d + 0.32) && !ops.some((o) => { const [ox, oy] = o.dir === 'h' ? [Math.min(o.to, Math.max(o.from, x)), o.at] : [o.at, Math.min(o.to, Math.max(o.from, y))]; return Math.hypot(ox - x, oy - y) < 1; }));
      if (ok) { k.frame(at(ok[0], ok[1])); k.lathe('pot', 0, 0, 0, [[0.11, 0], [0.16, 0.2], [0.17, 0.32], [0.15, 0.33]]); for (let i = 0; i < 9; i++) { const a = i * 2.4; const h = 0.6 + hash2(i, 3) * 0.55; const g = new THREE.SphereGeometry(1, 8, 6); g.scale(0.05, 0.26, 0.012); g.rotateX(0.5 + hash2(i, 5) * 0.3); g.rotateY(a); g.translate(Math.cos(-a + 1.57) * 0.12, h, Math.sin(-a + 1.57) * 0.12); k.add('leaf', g); } }
    }
  }
  items.forEach((it, n) => {
    const W = it.turn ? it.d : it.w, D = it.turn ? it.w : it.d;
    // Turn the model so its back is to the item's wall; local u runs across it, v from its back to its front.
    const rot = it.back === 'n' ? 0 : it.back === 's' ? Math.PI : it.back === 'e' ? Math.PI / 2 : -Math.PI / 2;
    const m = at(it.x + it.w / 2, it.y + it.d / 2, rot);
    m.multiply(new THREE.Matrix4().makeTranslation(0, 0, D / 2));
    k.frame(m);
    const line = it.back === 'n' ? it.y : it.back === 's' ? it.y + it.d : it.back === 'w' ? it.x : it.x + it.w; const horiz = it.back === 'n' || it.back === 's';
    const under = d.openings.some((o) => o.storey === floor && o.kind === 'window' && o.dir === (horiz ? 'h' : 'v') && Math.abs(o.at - line) < 0.2 && Math.min(o.to, horiz ? it.x + it.w : it.y + it.d) - Math.max(o.from, horiz ? it.x : it.y) > 0.05);
    MODEL[it.kind](k, W, D, { under }, n);
  });
  return k.merged();
}

export function furnitureMaterials(lit: boolean): Record<Stuff, THREE.Material> {
  const std = (color: string, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const glow = (color: string, e: string, i: number) => new THREE.MeshStandardMaterial({ color, emissive: e, emissiveIntensity: i, roughness: 0.6 });
  const m: Record<Stuff, THREE.Material> = {
    oak: patterned('#b58a5c', 0.55, 0, 'grain'), walnut: patterned('#6f4a30', 0.5, 0, 'grain'), linen: patterned('#cfc4b2', 0.95, 0, 'cloth'), linenDark: patterned('#8d8577', 0.95, 0, 'cloth'), cushion: patterned('#c98a5a', 0.95, 0, 'cloth'),
    white: patterned('#f4f1ea', 0.9, 0, 'cloth'), duvet: patterned('#e3dccf', 0.95, 0, 'cloth'), throw: patterned('#9a5f3c', 0.95, 0, 'cloth'), olive: patterned('#7b8266', 0.95, 0, 'cloth'), stone: std('#d9d4ca', 0.3), cabinet: std('#e9e5dc', 0.5), steel: std('#b9bcc0', 0.28, 0.9), black: std('#202326', 0.45, 0.2),
    ceramic: std('#f7f7f5', 0.12), mirror: std('#dfe6ea', 0.03, 1), glass: glassMaterial('#cfe0e0', 1, 0.1), shade: glow('#f7ead2', '#ffc27a', lit ? 1.6 : 0.12), screen: std('#0b0d10', 0.08, 0.3), leaf: std('#5b8040', 0.8), pot: std('#c9b79d', 0.7), rug: patterned('#b9a88f', 1, 0, 'cloth'), fan: std('#f2efe8', 0.5), lamp: glow('#fff6e4', '#ffd29a', lit ? 2.4 : 0.3),
    floorTile: patterned('#d8d0c2', 0.28, 0, 'floor-tile'), floorWood: patterned('#a8794e', 0.42, 0, 'floor-wood'), floorWet: patterned('#c3cbc8', 0.3, 0, 'wet-tile'), floorPlain: std('#b9b3a8', 0.8), book: std('#7d8a94', 0.8),
  };
  if (lit) for (const k of ['floorTile', 'floorWood', 'floorPlain', 'linen', 'white', 'duvet', 'cabinet', 'oak', 'rug', 'linenDark'] as const) { const x = m[k] as THREE.MeshStandardMaterial; x.emissive.copy(x.color).lerp(new THREE.Color('#ff9a4a'), 0.35); x.emissiveIntensity = 0.2; }
  return m;
}
