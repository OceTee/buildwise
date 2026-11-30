import * as THREE from 'three';

/** Many boxes merged into one geometry: a 10-storey block stays a few dozen draw calls. */
export class BoxBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private idx: number[] = [];
  get empty() { return this.idx.length === 0; }
  add(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) {
    if (!(sx > 1e-4 && sy > 1e-4 && sz > 1e-4)) return;
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    for (const [nx, ny, nz, corners] of BOX_FACES) {
      const v = this.pos.length / 3;
      for (const [a, b, c] of corners) { this.pos.push(cx + a * hx, cy + b * hy, cz + c * hz); this.nor.push(nx, ny, nz); }
      this.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
  }
  /** A square-section bar from a to b (scene metres), for tie rods and braces. */
  addSeg(ax: number, ay: number, az: number, bx: number, by: number, bz: number, t: number) {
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
