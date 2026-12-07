/** Roofs: each block's roof planes in 3D, joined into L- and T-shaped roofs where wings meet. */

import { lap } from '../geom';
import type { Block, Design, Rect, Roof } from './types';

type Ends = { x0: boolean; x1: boolean; y0: boolean; y1: boolean };
export type RoofPlane = [number, number, number][];

/** True for an upright face (a gable end or an infill wall under a roof), as opposed to a roof slope. */
export function isVerticalPlane(p: RoofPlane): boolean {
  const n = normal(p);
  return Math.abs(n[2]) < 1e-6 * Math.max(1, Math.hypot(n[0], n[1]));
}
function normal(p: RoofPlane): [number, number, number] {
  // Newell's method: robust for any planar polygon.
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1, z1] = p[i]!; const [x2, y2, z2] = p[(i + 1) % p.length]!;
    nx += (y1 - y2) * (z1 + z2); ny += (z1 - z2) * (x1 + x2); nz += (x1 - x2) * (y1 + y2);
  }
  return [nx, ny, nz];
}
/** Area of a planar polygon in 3D. */
export function planeArea(p: RoofPlane): number { const n = normal(p); return Math.hypot(n[0], n[1], n[2]) / 2; }

/** Effective pitch of a roof: shed and butterfly roofs stay shallow. */
export function roofPitchDeg(r: Pick<Roof, 'kind' | 'pitchDeg'>): number {
  return r.kind === 'shed' || r.kind === 'butterfly' ? Math.min(r.pitchDeg, 12) : r.pitchDeg;
}

/**
 * Roof planes per block, each a list of 3D points (x, y plan; z up). Where two wings meet, the one whose ridge runs into
 * the join carries on into the other roof as far as its ridge line (an L- or T-shaped roof, meeting in a valley).
 * Upright faces (gable ends, infill walls under shed and butterfly roofs) are included: see `isVerticalPlane`.
 */
export function roofParts(d: Design): { blockId: string; planes: RoofPlane[] }[] {
  if (d.roof.kind === 'flat') return [];
  const span = (b: Block) => (b.ridge === 'x' ? b.d : b.w);
  return d.blocks.map((b) => {
    const inner: Ends = { x0: false, x1: false, y0: false, y1: false };
    let r: Rect = { ...b };
    for (const o of d.blocks) {
      if (o === b || o.storeys < b.storeys) continue;
      const x0 = Math.abs(b.x - (o.x + o.w)) < 1e-6, x1 = Math.abs(b.x + b.w - o.x) < 1e-6;
      const y0 = Math.abs(b.y - (o.y + o.d)) < 1e-6, y1 = Math.abs(b.y + b.d - o.y) < 1e-6;
      const alongY = overlaps(b.y, b.d, o.y, o.d), alongX = overlaps(b.x, b.w, o.x, o.w);
      if (o.storeys > b.storeys) {
        // A lower wing against a taller one: its roof meets that wall, with no eave running into it.
        inner.x1 ||= x1 && alongY; inner.x0 ||= x0 && alongY; inner.y1 ||= y1 && alongX; inner.y0 ||= y0 && alongX;
        continue;
      }
      const yJoin = (y0 || y1) && alongX, xJoin = (x0 || x1) && alongY;
      if (!yJoin && !xJoin) continue;
      // The wing whose ridge runs into the join carries on into the other roof; if both or neither do, the narrower.
      const endOn = (k: Block) => (yJoin ? k.ridge === 'y' : k.ridge === 'x');
      const extends_ = endOn(b) !== endOn(o) ? endOn(b) : span(b) < span(o) - 1e-6 || (Math.abs(span(b) - span(o)) < 1e-6 && b.id > o.id);
      if (!extends_ || d.roof.kind === 'hidden') continue; // a concealed roof stays inside its own parapets
      const ext = span(o) / 2; // as far as the other roof's ridge line
      if (yJoin && y0) { inner.y0 = true; r = { ...r, y: r.y - ext, d: r.d + ext }; }
      if (yJoin && y1) { inner.y1 = true; r = { ...r, d: r.d + ext }; }
      if (xJoin && x0) { inner.x0 = true; r = { ...r, x: r.x - ext, w: r.w + ext }; }
      if (xJoin && x1) { inner.x1 = true; r = { ...r, w: r.w + ext }; }
    }
    return { blockId: b.id, planes: blockRoof(r, b, b.ridge, b.storeys * d.storeyHeightM, d.roof, inner) };
  });
}

/** Every roof plane, all blocks together. */
export function roofPlanes(d: Design): RoofPlane[] { return roofParts(d).flatMap((p) => p.planes); }

const overlaps = (a: number, la: number, b: number, lb: number) => lap(a, a + la, b, b + lb) > 0.3;

/**
 * One block's roof, built in a local frame (u along the ridge, v across it). `fp` is the roofed rectangle (it may run on
 * into a neighbouring wing), `wall` the block's own walls; ends marked inner sit inside another roof (no overhang).
 */
function blockRoof(fp: Rect, wall: Rect, ridge: 'x' | 'y', z: number, roof: Roof, inner: Ends): RoofPlane[] {
  const kind = roof.kind;
  const o = kind === 'hidden' ? 0 : roof.overhangM;
  const X = ridge === 'x';
  const [fu, fv, fU, fV, iu0, iu1, iv0, iv1] = X
    ? [fp.x, fp.y, fp.w, fp.d, inner.x0, inner.x1, inner.y0, inner.y1] as const : [fp.y, fp.x, fp.d, fp.w, inner.y0, inner.y1, inner.x0, inner.x1] as const;
  const u0 = fu - (iu0 ? 0 : o), u1 = fu + fU + (iu1 ? 0 : o), v0 = fv - (iv0 ? 0 : o), v1 = fv + fV + (iv1 ? 0 : o);
  const [wu0, wv0, wu1, wv1] = X ? [wall.x, wall.y, wall.x + wall.w, wall.y + wall.d] : [wall.y, wall.x, wall.y + wall.d, wall.x + wall.w];
  const P = (u: number, v: number, h: number): [number, number, number] => (X ? [u, v, h] : [v, u, h]);
  const half = (v1 - v0) / 2; const vm = (v0 + v1) / 2;
  let t = Math.tan((roofPitchDeg(roof) * Math.PI) / 180);
  if (kind === 'hidden') t = Math.min(t, Math.max(0.05, (roof.parapetM - 0.15) / Math.max(half, 0.5)));

  // A hip roof; with `inset` 0 its ends are upright gables.
  const hip = (a0: number, a1: number, b0: number, b1: number, zz: number, tt: number, inset?: number): RoofPlane[] => {
    const h2 = (b1 - b0) / 2; const bm = (b0 + b1) / 2; const am = (a0 + a1) / 2; const zr = zz + h2 * tt;
    const ra = Math.min(a0 + (inset ?? h2), am); const rb = Math.max(a1 - (inset ?? h2), am);
    return [
      ...[b0, b1].map((b): RoofPlane => [P(a0, b, zz), P(a1, b, zz), P(rb, bm, zr), P(ra, bm, zr)]),
      ...([[a0, ra], [a1, rb]] as const).map(([a, r]): RoofPlane => [P(a, b0, zz), P(a, b1, zz), P(r, bm, zr)]),
    ];
  };
  const zr = z + half * t;
  // An upright wall at v along the block's own walls, up to the roof slope `at`.
  const side = (v: number, at: (v: number) => number): RoofPlane => [P(wu0, v, z), P(wu1, v, z), P(wu1, v, at(v)), P(wu0, v, at(v))];
  // The two eaves and the two ends, each with the inward step `s` from it.
  const eaves = (d: number) => [[v0, d], [v1, -d]] as const, ends = (d: number) => [[u0, d], [u1, -d]] as const;
  switch (kind) {
    case 'flat': return [];
    case 'gable': return hip(u0, u1, v0, v1, z, t, 0);
    case 'hip': case 'hidden':
      return hip(u0, u1, v0, v1, z, t);
    case 'dutch': {
      // A hip cut halfway up, with a small upright gable (gablet) above the cut at each end.
      const fh = half * 0.5; const zf = z + fh * t;
      if (u1 - u0 < 2 * fh + 0.6) return hip(u0, u1, v0, v1, z, t);
      return [
        ...eaves(fh).map(([v, s]): RoofPlane => [P(u0, v, z), P(u1, v, z), P(u1 - fh, v + s, zf), P(u1 - fh, vm, zr), P(u0 + fh, vm, zr), P(u0 + fh, v + s, zf)]),
        ...ends(fh).map(([u, s]): RoofPlane => [P(u, v0, z), P(u, v1, z), P(u + s, v1 - fh, zf), P(u + s, v0 + fh, zf)]),
        ...ends(fh).map(([u, s]): RoofPlane => [P(u + s, v0 + fh, zf), P(u + s, v1 - fh, zf), P(u + s, vm, zr)]),
      ];
    }
    case 'mansard': {
      // Steep lower slopes (70°) to a curb, then a gentle hip on top.
      const hm = Math.min(1.3, half * 0.9); const a = hm / Math.tan((70 * Math.PI) / 180); const zc = z + hm;
      if (u1 - u0 < 2 * a + 0.6 || v1 - v0 < 2 * a + 0.6) return hip(u0, u1, v0, v1, z, t);
      return [
        ...eaves(a).map(([v, s]): RoofPlane => [P(u0, v, z), P(u1, v, z), P(u1 - a, v + s, zc), P(u0 + a, v + s, zc)]),
        ...ends(a).map(([u, s]): RoofPlane => [P(u, v0, z), P(u, v1, z), P(u + s, v1 - a, zc), P(u + s, v0 + a, zc)]),
        ...hip(u0 + a, u1 - a, v0 + a, v1 - a, zc, Math.tan((18 * Math.PI) / 180)),
      ];
    }
    case 'shed': {
      // One slope rising across the span; the walls under it are built up to meet it.
      const at = (v: number) => z + (v - v0) * t;
      return [
        [P(u0, v0, z), P(u1, v0, z), P(u1, v1, at(v1)), P(u0, v1, at(v1))],
        ...[wu0, wu1].map((u): RoofPlane => [P(u, wv0, z), P(u, wv1, z), P(u, wv1, at(wv1)), P(u, wv0, at(wv0))]),
        side(wv1, at), side(wv0, at),
      ];
    }
    case 'butterfly': {
      // Two slopes falling to a central valley gutter; the walls rise to meet the high outer edges.
      const at = (v: number) => z + Math.abs(v - vm) * t; const zh = z + half * t;
      return [
        ...[v0, v1].map((v): RoofPlane => [P(u0, v, zh), P(u1, v, zh), P(u1, vm, z), P(u0, vm, z)]),
        ...[wu0, wu1].flatMap((u) => [[P(u, wv0, z), P(u, wv0, at(wv0)), P(u, vm, z)], [P(u, wv1, z), P(u, wv1, at(wv1)), P(u, vm, z)]] as RoofPlane[]),
        side(wv0, at), side(wv1, at),
      ];
    }
  }
}
