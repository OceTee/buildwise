'use client';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { flowerTexture, frondTexture, leafTexture, random } from './textures';

/**
 * Trees, palms, shrubs, hedges and flowers built from leaf cards: each crown is many small pictures of leaves turned
 * every way, lit as if the crown were one soft volume. Every kind is one instanced mesh, however many are planted.
 */
export interface Plant { x: number; z: number; y?: number; size: number; seed: number; kind: 'tree' | 'tall' | 'palm' | 'shrub' }

type V3 = [number, number, number];
/** Cards over an ellipsoid (centre c, radii r): quads whose shading normals point out of the crown. */
function cards(out: { pos: number[]; nor: number[]; uv: number[]; col: number[] }, c: V3, r: V3, n: number, size: number, rnd: () => number, centre: V3) {
  const p = new THREE.Vector3(); const nrm = new THREE.Vector3(); const a = new THREE.Vector3(); const b = new THREE.Vector3(); const q = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const y = 1 - 2 * ((i + 0.5) / n); const s = Math.sqrt(1 - y * y); const t = i * 2.399963 + rnd() * 0.4;
    const k = 0.55 + 0.45 * Math.cbrt(rnd());
    p.set(c[0] + Math.cos(t) * s * r[0] * k, c[1] + y * r[1] * k, c[2] + Math.sin(t) * s * r[2] * k);
    nrm.set(p.x - centre[0], (p.y - centre[1]) * 1.1 + 0.25, p.z - centre[2]).normalize();
    // The card leans outward but is turned at random, so it is never seen edge-on all round.
    q.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(1.5).add(nrm).normalize();
    a.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).cross(q).normalize(); b.crossVectors(q, a);
    const h = size * (0.75 + rnd() * 0.5);
    const inner = 0.6 + 0.4 * k * k; // deeper leaves are darker
    const tone = inner * (0.86 + rnd() * 0.28) * (0.82 + 0.18 * Math.max(0, nrm.y));
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
      out.pos.push(p.x + (a.x * u + b.x * v) * h, p.y + (a.y * u + b.y * v) * h, p.z + (a.z * u + b.z * v) * h);
      out.nor.push(nrm.x, nrm.y, nrm.z); out.uv.push((u + 1) / 2, (v + 1) / 2); out.col.push(tone, tone, tone);
    }
  }
}
function leafGeometry(build: (out: { pos: number[]; nor: number[]; uv: number[]; col: number[] }, rnd: () => number) => void, seed: number) {
  const out = { pos: [] as number[], nor: [] as number[], uv: [] as number[], col: [] as number[] };
  build(out, random(seed));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(out.col, 3));
  return g;
}
function limb(a: V3, b: V3, r0: number, r1: number) {
  const A = new THREE.Vector3(...a); const B = new THREE.Vector3(...b); const d = B.clone().sub(A); const L = d.length();
  const g = new THREE.CylinderGeometry(r1, r0, L, 7, 1, true);
  g.translate(0, L / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); g.translate(...a);
  return g;
}

/** The wind on every plant: the time, and how far and which way crowns lean. Set from the environment. */
export const BREEZE = { time: { value: 0 }, lean: { value: new THREE.Vector2(0, 0) } };
/** Crowns lean with the wind and spring back, higher parts more than lower; leaves flutter on their own. */
const SWAY = /* glsl */ `
#include <begin_vertex>
{ vec3 org = vec3(0.0);
#ifdef USE_INSTANCING
  org = instanceMatrix[3].xyz;
#endif
  float h = max(transformed.y, 0.0); float ph = org.x * 0.7 + org.z * 0.9; float gust = 0.62 + 0.28 * sin(uT * 1.1 + ph) + 0.1 * sin(uT * 2.7 + ph * 1.7);
  vec2 l = uLean * gust * h * h * 0.16;
  float fl = length(uLean) * 0.05 * sin(uT * 7.0 + transformed.x * 9.0 + transformed.z * 11.0 + ph); transformed.xz += l; transformed.y -= dot(l, l) * 0.25; transformed += normal * fl * FLUTTER; }`;
function breezy(sh: THREE.WebGLProgramParametersWithUniforms, flutter: number) { sh.uniforms.uT = BREEZE.time; sh.uniforms.uLean = BREEZE.lean; sh.vertexShader = `#define FLUTTER ${flutter.toFixed(2)}\n` + sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT; uniform vec2 uLean;').replace('#include <begin_vertex>', SWAY); }

/** Shading that treats both faces of a card alike (the normals already say which way the crown faces). */
function leafMaterial(map: THREE.Texture, color: string) {
  const m = new THREE.MeshStandardMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.85, vertexColors: true, color });
  m.customProgramCacheKey = () => 'bw-leaf';
  m.onBeforeCompile = (sh) => {
    breezy(sh, 1);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'))
      // Leaves let a little light through from behind.
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(0.13, 0.15, 0.04);');
  };
  return m;
}

const woody = (color: string) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 1 }); m.customProgramCacheKey = () => 'bw-wood'; m.onBeforeCompile = (sh) => breezy(sh, 0); return m; };

interface Species { wood: THREE.BufferGeometry; leaves: THREE.BufferGeometry; leafMat: THREE.Material }
let species: { tree: Species[]; tall: Species[]; palm: Species[]; shrub: Species[]; bark: THREE.Material; palmBark: THREE.Material } | null = null;

/** All unit-sized: a tree has a 2 m wide crown (radius 1) and is scaled by half its size. */
function kinds() {
  if (species) return species;
  const leaf = leafTexture(); const frond = frondTexture();
  const greens = ['#a9cf68', '#97c25f', '#b4cf6a'];
  const broad = (seed: number, color: string): Species => {
    const rnd = random(seed); const n = 5;
    const lobes: [V3, V3][] = Array.from({ length: n }, (_, i) => { const a = (i / n) * 6.283 + rnd(); return [[Math.cos(a) * 0.5, 1.55 + rnd() * 0.35, Math.sin(a) * 0.5], [0.52 + rnd() * 0.12, 0.42 + rnd() * 0.1, 0.52 + rnd() * 0.12]]; });
    lobes.push([[0, 2.1, 0], [0.6, 0.45, 0.6]]);
    const wood = mergeGeometries([limb([0, 0, 0], [0.02, 1.15, 0.01], 0.13, 0.085), ...lobes.map(([c]) => limb([0.02, 1.05, 0.01], [c[0] * 0.8, c[1] - 0.1, c[2] * 0.8], 0.06, 0.025))]);
    return { wood, leaves: leafGeometry((o, r) => { for (const [c, rr] of lobes) cards(o, c, rr, 46, 0.2, r, [0, 1.65, 0]); }, seed), leafMat: leafMaterial(leaf, color) };
  };
  const upright = (seed: number, color: string): Species => {
    const wood = mergeGeometries([limb([0, 0, 0], [0.02, 2.9, 0], 0.11, 0.05)]);
    return { wood, leaves: leafGeometry((o, r) => { for (let i = 0; i < 6; i++) { const y = 1.0 + i * 0.44; const rr = 0.72 * (1 - i / 8); cards(o, [(r() - 0.5) * 0.18, y, (r() - 0.5) * 0.18], [rr, 0.42, rr], 36, 0.17, r, [0, 2, 0]); } }, seed), leafMat: leafMaterial(leaf, color) };
  };
  const palm = (seed: number): Species => {
    const rnd = random(seed);
    const pts: V3[] = [[0, 0, 0], [0.06, 1.1, 0.02], [0.16, 2.2, 0.04], [0.22, 3.2, 0.05]];
    const wood = mergeGeometries(pts.slice(1).map((p, i) => limb(pts[i]!, p, 0.105 - i * 0.015, 0.095 - i * 0.015)));
    const out = { pos: [] as number[], nor: [] as number[], uv: [] as number[], col: [] as number[] };
    const top: V3 = [0.22, 3.2, 0.05];
    for (let f = 0; f < 22; f++) {
      const ring = f % 3; const az = (f / 22) * 6.283 * 3.02 + rnd() * 0.3; const lift = [0.95, 0.45, -0.05][ring]! + rnd() * 0.15; const L = 1.35 + rnd() * 0.3; const W = 0.34; const seg = 7;
      const dx = Math.cos(az), dz = Math.sin(az);
      const at = (t: number): V3 => { const d = L * t * (1 - 0.1 * t); return [top[0] + dx * d * Math.cos(lift * (1 - t)), top[1] + L * (lift * t - 1.15 * t * t * (0.75 + 0.25 * (1 - lift))), top[2] + dz * d * Math.cos(lift * (1 - t))]; };
      for (let i = 0; i < seg; i++) {
        const p0 = at(i / seg), p1 = at((i + 1) / seg);
        // A shallow V: both halves droop from the stem.
        for (const s of [-1, 1]) {
          const ox = -dz * s * W, oz = dx * s * W, drop = -0.13;
          const quad: [V3, number, number][] = [[p0, i / seg, 0.5], [p1, (i + 1) / seg, 0.5], [[p1[0] + ox, p1[1] + drop, p1[2] + oz], (i + 1) / seg, s > 0 ? 1 : 0], [p0, i / seg, 0.5], [[p1[0] + ox, p1[1] + drop, p1[2] + oz], (i + 1) / seg, s > 0 ? 1 : 0], [[p0[0] + ox, p0[1] + drop, p0[2] + oz], i / seg, s > 0 ? 1 : 0]];
          for (const [p, u, v] of quad) { out.pos.push(...p); out.nor.push(dx * 0.25 + ox * 0.5, 0.92, dz * 0.25 + oz * 0.5); out.uv.push(u, v); const k = 0.78 + 0.22 * (i / seg) - ring * 0.07; out.col.push(k, k, k); }
        }
      }
    }
    const g = new THREE.BufferGeometry();
    for (const [k, n] of [['position', 'pos'], ['normal', 'nor'], ['color', 'col']] as const) g.setAttribute(k, new THREE.Float32BufferAttribute(out[n], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
    return { wood, leaves: g, leafMat: leafMaterial(frond, '#c3d488') };
  };
  const shrub = (seed: number, color: string): Species => ({
    wood: limb([0, 0, 0], [0, 0.5, 0], 0.06, 0.04),
    leaves: leafGeometry((o, r) => { cards(o, [0, 0.75, 0], [0.9, 0.7, 0.9], 70, 0.26, r, [0, 0.4, 0]); }, seed), leafMat: leafMaterial(leaf, color),
  });
  species = {
    tree: [broad(1, greens[0]!), broad(2, greens[1]!), broad(3, greens[2]!)], tall: [upright(4, '#94b862'), upright(5, '#a1c468')],
    palm: [palm(6), palm(7)], shrub: [shrub(8, '#abd06a'), shrub(9, '#95c060'), shrub(10, '#c4d070')],
    bark: woody('#6d5540'), palmBark: woody('#8d7a62'),
  };
  return species;
}

/** Plants, one pair of instanced meshes (wood and leaves) per variety. */
export function Plants({ items, shadows = true }: { items: Plant[]; shadows?: boolean }) {
  const meshes = useMemo(() => {
    const k = kinds(); const groups = new Map<Species, { m: THREE.Matrix4[]; c: THREE.Color[]; bark: THREE.Material }>();
    const q = new THREE.Quaternion(); const Y = new THREE.Vector3(0, 1, 0);
    for (const p of items) {
      const list = k[p.kind]; const sp = list[p.seed % list.length]!;
      const r = random(p.seed * 97 + 13);
      const s = p.kind === 'palm' ? 0.72 + p.size * 0.18 : p.size / 2;
      const g = groups.get(sp) ?? { m: [], c: [], bark: p.kind === 'palm' ? k.palmBark : k.bark };
      g.m.push(new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y ?? 0, p.z), q.setFromAxisAngle(Y, r() * 6.283), new THREE.Vector3(s, s * (0.92 + r() * 0.18), s)));
      const t = 0.88 + r() * 0.22; g.c.push(new THREE.Color(t * (0.95 + r() * 0.12), t, t * 0.95));
      groups.set(sp, g);
    }
    const out: THREE.InstancedMesh[] = [];
    for (const [sp, g] of groups) {
      for (const [geo, mat, leaves] of [[sp.wood, g.bark, false], [sp.leaves, sp.leafMat, true]] as const) {
        const m = new THREE.InstancedMesh(geo, mat, g.m.length);
        g.m.forEach((x, i) => { m.setMatrixAt(i, x); if (leaves) m.setColorAt(i, g.c[i]!); });
        m.castShadow = shadows; m.receiveShadow = true; m.computeBoundingSphere();
        out.push(m);
      }
    }
    return out;
  }, [items, shadows]);
  // Geometry and materials are shared by every scene; only the instance buffers belong to these meshes.
  useEffect(() => () => { for (const m of meshes) m.dispose(); }, [meshes]);
  return <>{meshes.map((m, i) => <primitive key={i} object={m} />)}</>;
}

let hedgeKit: { leaf: THREE.Material; flower: THREE.Material; core: THREE.Material } | null = null;
/** Clipped hedges and planted beds: leaf cards over the box, with a dark core so no light shows through. */
export function Hedges({ items }: { items: { x: number; z: number; w: number; d: number; y: number; h: number; flowers?: boolean; seed: number }[] }) {
  const parts = useMemo(() => {
    hedgeKit ??= { leaf: leafMaterial(leafTexture(), '#97c25f'), flower: leafMaterial(flowerTexture(), '#ffffff'), core: new THREE.MeshStandardMaterial({ color: '#2f4a22', roughness: 1 }) };
    const build = (flowers: boolean) => {
      const out = { pos: [] as number[], nor: [] as number[], uv: [] as number[], col: [] as number[] };
      for (const it of items.filter((i) => !!i.flowers === flowers)) {
        const r = random(it.seed + 5); const n = Math.min(900, Math.ceil((it.w * it.d + 2 * (it.w + it.d) * it.h) * (flowers ? 9 : 14)));
        const a = new THREE.Vector3(); const b = new THREE.Vector3(); const q = new THREE.Vector3(); const nrm = new THREE.Vector3(); const p = new THREE.Vector3();
        for (let i = 0; i < n; i++) {
          const topA = it.w * it.d, sideX = it.d * it.h, sideZ = it.w * it.h; let k = r() * (topA + 2 * sideX + 2 * sideZ);
          const u = r() - 0.5, w = r() - 0.5;
          if (flowers || (k -= topA) < 0) { p.set(u * it.w, it.h, w * it.d); nrm.set(0, 1, 0); }
          else if ((k -= sideX) < 0) { p.set(it.w / 2, (w + 0.5) * it.h, u * it.d); nrm.set(1, 0.3, 0); } else if ((k -= sideX) < 0) { p.set(-it.w / 2, (w + 0.5) * it.h, u * it.d); nrm.set(-1, 0.3, 0); }
          else if ((k -= sideZ) < 0) { p.set(u * it.w, (w + 0.5) * it.h, it.d / 2); nrm.set(0, 0.3, 1); } else { p.set(u * it.w, (w + 0.5) * it.h, -it.d / 2); nrm.set(0, 0.3, -1); }
          nrm.normalize();
          q.set(r() - 0.5, r() - 0.5 + (flowers ? 0.2 : 0), r() - 0.5).multiplyScalar(1.6).add(nrm).normalize(); a.set(r() - 0.5, r() - 0.5, r() - 0.5).cross(q).normalize(); b.crossVectors(q, a);
          const s = flowers ? 0.2 + r() * 0.1 : 0.13 + r() * 0.07; const inX = Math.min(it.w / 2, s * 1.1), inZ = Math.min(it.d / 2, s * 1.1);
          // Leaves grow from inside the clipped face, so they never reach through a wall it stands against.
          p.x = Math.max(-it.w / 2 + inX, Math.min(it.w / 2 - inX, p.x)); p.z = Math.max(-it.d / 2 + inZ, Math.min(it.d / 2 - inZ, p.z)); const tone = 0.75 + r() * 0.35;
          for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
            out.pos.push(it.x + p.x + (a.x * x + b.x * y) * s, it.y + p.y + (a.y * x + b.y * y) * s, it.z + p.z + (a.z * x + b.z * y) * s);
            out.nor.push(nrm.x, nrm.y, nrm.z); out.uv.push((x + 1) / 2, (y + 1) / 2); out.col.push(tone, tone, tone);
          }
        }
      }
      if (!out.pos.length) return null;
      const g = new THREE.BufferGeometry();
      for (const [k, n] of [['position', 'pos'], ['normal', 'nor'], ['color', 'col']] as const) g.setAttribute(k, new THREE.Float32BufferAttribute(out[n], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
      return g;
    };
    return { leaf: build(false), flower: build(true) };
  }, [items]);
  useEffect(() => () => { parts.leaf?.dispose(); parts.flower?.dispose(); }, [parts]);
  if (!hedgeKit) return null;
  return (
    <>
      {items.filter((i) => !i.flowers).map((i) => <mesh key={i.seed} position={[i.x, i.y + i.h / 2, i.z]} material={hedgeKit!.core} castShadow><boxGeometry args={[Math.max(0.05, i.w - 0.08), Math.max(0.05, i.h - 0.04), Math.max(0.05, i.d - 0.08)]} /></mesh>)}
      {parts.leaf && <mesh geometry={parts.leaf} material={hedgeKit.leaf} castShadow receiveShadow />}
      {parts.flower && <mesh geometry={parts.flower} material={hedgeKit.flower} castShadow receiveShadow />}
    </>
  );
}
