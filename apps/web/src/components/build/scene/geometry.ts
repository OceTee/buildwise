import { bends, toGround, type Design, type Plot } from '@bw/domain';
import * as THREE from 'three';

/** Where a scene point of the straight plan really stands (bent houses), or null when it stands where it is drawn. */
export type Warp = { at: (X: number, Z: number) => [number, number]; /** Curved along x: long pieces are cut into short ones. */ curved: boolean } | null;
export function warpOf(d: Pick<Design, 'shape'>, plot: Plot): Warp {
  const s = d.shape; if (!bends(s)) return null; const W = plot.widthM / 2, D = plot.depthM / 2;
  return { curved: s.kind === 'round', at: (X, Z) => { const [x, y] = toGround(s, X + W, D - Z); return [x - W, D - y]; } };
}
/** A finished geometry bent the same way: its triangles are cut small enough along the curve, then moved. */
export function bentGeometry(g: THREE.BufferGeometry | null, warp: Warp): THREE.BufferGeometry | null {
  if (!g || !warp) return g;
  const n = g.index ? g.toNonIndexed() : g; const P = n.getAttribute('position'), U = n.getAttribute('uv'); type V = [number, number, number, number, number];
  const out: number[] = [], uv: number[] = []; const v = (i: number): V => [P.getX(i), P.getY(i), P.getZ(i), U ? U.getX(i) : 0, U ? U.getY(i) : 0];
  const mid = (a: V, b: V): V => a.map((q, i) => (q + b[i]!) / 2) as V; const long = (a: V, b: V) => Math.abs(a[0] - b[0]);
  const tri = (a: V, b: V, c: V, depth: number) => {
    const L = [long(a, b), long(b, c), long(c, a)]; const m = Math.max(...L);
    if (warp.curved && m > 0.7 && depth < 18) { const k = L.indexOf(m); const [p, q, r] = k === 0 ? [a, b, c] : k === 1 ? [b, c, a] : [c, a, b]; const h = mid(p, q); tri(p, h, r, depth + 1); tri(h, q, r, depth + 1); return; }
    for (const x of [a, b, c]) { const [X, Z] = warp.at(x[0], x[2]); out.push(X, x[1], Z); uv.push(x[3], x[4]); }
  };
  for (let i = 0; i + 2 < P.count; i += 3) tri(v(i), v(i + 1), v(i + 2), 0);
  const r = new THREE.BufferGeometry(); r.setAttribute('position', new THREE.Float32BufferAttribute(out, 3)); if (U) r.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); r.computeVertexNormals(); r.computeBoundingSphere();
  g.dispose(); return r;
}

/** Many boxes merged into one geometry: a 10-storey block stays a few dozen draw calls. */
export class BoxBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private idx: number[] = [];
  constructor(private warp: Warp = null) {}
  get empty() { return this.idx.length === 0; }
  add(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) {
    if (!(sx > 1e-4 && sy > 1e-4 && sz > 1e-4)) return;
    if (this.warp) { this.bent(cx, cy, cz, sx, sy, sz, this.warp); return; }
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    for (const [nx, ny, nz, corners] of BOX_FACES) {
      const v = this.pos.length / 3;
      for (const [a, b, c] of corners) { this.pos.push(cx + a * hx, cy + b * hy, cz + c * hz); this.nor.push(nx, ny, nz); }
      this.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
  }
  private bent(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, w: NonNullable<Warp>) {
    const n = w.curved ? Math.max(1, Math.ceil(sx / 0.45)) : 1; const hy = sy / 2, hz = sz / 2; const a = new THREE.Vector3(), b = new THREE.Vector3(), nn = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const x0 = cx - sx / 2 + (sx * i) / n, x1 = cx - sx / 2 + (sx * (i + 1)) / n;
      for (const [nx, , , corners] of BOX_FACES) {
        if (nx > 0 && i < n - 1) continue; if (nx < 0 && i > 0) continue;
        const v = this.pos.length / 3; const pts = corners.map(([p, q, r]) => { const [X, Z] = w.at(p > 0 ? x1 : x0, cz + r * hz); return new THREE.Vector3(X, cy + q * hy, Z); });
        a.subVectors(pts[1]!, pts[0]!); b.subVectors(pts[2]!, pts[0]!); nn.crossVectors(a, b); if (nn.lengthSq() < 1e-14) { b.subVectors(pts[3]!, pts[0]!); nn.crossVectors(a, b); } nn.normalize();
        for (const p of pts) { this.pos.push(p.x, p.y, p.z); this.nor.push(nn.x, nn.y, nn.z); }
        this.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
      }
    }
  }
  /** A square-section bar from a to b (scene metres), for tie rods and braces. */
  addSeg(ax: number, ay: number, az: number, bx: number, by: number, bz: number, t: number) {
    if (this.warp) {
      const n = this.warp.curved ? Math.max(1, Math.ceil(Math.abs(bx - ax) / 0.5)) : 1; const w = this.warp; this.warp = null;
      for (let i = 0; i < n; i++) { const p = (k: number) => { const [X, Z] = w.at(ax + (bx - ax) * k, az + (bz - az) * k); return [X, ay + (by - ay) * k, Z] as const; }; const [p0, p1] = [p(i / n), p((i + 1) / n)]; this.addSeg(...p0, ...p1, t); }
      this.warp = w; return;
    }
    const e1 = new THREE.Vector3(bx - ax, by - ay, bz - az); const L = e1.length();
    if (L < 1e-4) return;
    e1.divideScalar(L);
    const e2 = new THREE.Vector3().crossVectors(e1, Math.abs(e1.y) < 0.9 ? UP : RIGHT).normalize();
    const e3 = new THREE.Vector3().crossVectors(e1, e2);
    const c = new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    const h = [L / 2, t / 2, t / 2] as const; const p = new THREE.Vector3(); const n = new THREE.Vector3();
    for (const [nx, ny, nz, corners] of BOX_FACES) {
      const v = this.pos.length / 3;
      n.set(0, 0, 0).addScaledVector(e1, nx).addScaledVector(e2, ny).addScaledVector(e3, nz);
      for (const [a, b, cc] of corners) {
        p.copy(c).addScaledVector(e1, a * h[0]).addScaledVector(e2, b * h[1]).addScaledVector(e3, cc * h[2]);
        this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z);
      }
      this.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
  }
  geometry(): THREE.BufferGeometry | null {
    if (this.empty) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}
const UP = new THREE.Vector3(0, 1, 0); const RIGHT = new THREE.Vector3(1, 0, 0);
type Face = [number, number, number, [number, number, number][]];
const BOX_FACES: Face[] = [
  [1, 0, 0, [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]],
  [-1, 0, 0, [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]],
  [0, 1, 0, [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]],
  [0, -1, 0, [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]],
  [0, 0, 1, [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]],
  [0, 0, -1, [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
];

// Deterministic value noise, for grass colour variation and for scattering context trees.
export function hash2(x: number, y: number) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
export function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
export const fbm = (x: number, y: number) => vnoise(x, y) * 0.6 + vnoise(x * 2.3 + 5.2, y * 2.3 + 1.3) * 0.3 + vnoise(x * 5.1 + 9.7, y * 5.1 + 3.1) * 0.1;
