'use client';
import type { Plot } from '@bw/domain';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { BoxBuilder, hash2 } from './geometry';
import { WET, patterned } from './materials';
import { Plants, type Plant } from './plants';
import { grassTexture, treelineTexture } from './textures';

/** The photo camera's line of sight on the ground: where it looks from (a unit direction) towards the building's centre. */
export interface Sight { cx: number; cz: number; dx: number; dz: number }
/** How far a point stands from the line of sight, and how far along it (positive is on the camera's side). */
const off = (s: Sight, x: number, z: number) => { const vx = x - s.cx, vz = z - s.cz; return { along: vx * s.dx + vz * s.dz, across: Math.abs(vx * s.dz - vz * s.dx) }; };

/** A grass surface: one texture for the blades, vertex colours for the slow drift between green and dry. */
export function grassMaterial(color: string, repeat: number) {
  const map = grassTexture();
  const m = new THREE.MeshStandardMaterial({ color, roughness: 1 });
  m.customProgramCacheKey = () => 'bw-grass';
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGrass = { value: map }; sh.uniforms.uRep = { value: repeat };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = (modelMatrix * vec4(transformed, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform sampler2D uGrass; uniform float uWet; uniform float uRep; varying vec2 vG;
      float gh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float gn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f); return mix(mix(gh(i), gh(i + vec2(1., 0.)), u.x), mix(gh(i + vec2(0., 1.)), gh(i + vec2(1., 1.)), u.x), u.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      { vec3 g = texture2D(uGrass, vG / uRep).rgb; vec3 g2 = texture2D(uGrass, vG.yx / (uRep * 3.7)).rgb;
        float n = gn(vG * 0.35) * 0.6 + gn(vG * 0.09) * 0.4;
        diffuseColor.rgb *= (0.12 + 1.3 * g.g) * (0.72 + 0.45 * g2.g);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.22, 1.06, 0.74), smoothstep(0.45, 0.85, n)); diffuseColor.rgb *= 1.0 - 0.24 * uWet; }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.6, uWet);');
    sh.uniforms.uWet = WET;
  };
  return m;
}

const C = { field: '#8e9a5b', lawn: '#7ba04a', asphalt: '#4b4c4e', footway: '#b9b1a2', kerb: '#c9c4ba', marking: '#e9e5da', drain: '#8f8a80' };

interface Built { key: string; geo: THREE.BufferGeometry; mat: THREE.Material; cast: boolean }

/** Neighbouring houses: plain, quiet and pale, so the design stays the subject; nothing stands in the camera's way. */
function neighbours(plot: Plot, sight: Sight | undefined) {
  const b: Record<string, BoxBuilder> = {}; const at = (k: string) => (b[k] ??= new BoxBuilder());
  const roof: number[] = [];
  const spots: [number, number, number][] = [];
  const W = plot.widthM, D = plot.depthM;
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) spots.push([s * (W / 2 + 10 + i * 19), -D / 2 + D * 0.36, 1]);
  for (let i = -2; i <= 2; i++) spots.push([i * 19 + 6, -D / 2 - 17, -1]);
  for (let i = -3; i <= 3; i++) spots.push([i * 20 - 8, D / 2 + 22, -1]);
  const plants: Plant[] = [];
  spots.forEach(([x, z, face], i) => {
    const w = 10 + hash2(i, 41) * 3.5, d = 9.5 + hash2(i, 42) * 3, st = hash2(i, 43) > 0.6 ? 2 : 1, h = st * 3.1;
    if (sight) { const o = off(sight, x, z); if (o.along > -4 && o.across < w * 0.75 + 9) return; }
    const wall = `w${Math.floor(hash2(i, 44) * 3)}`;
    at(wall).add(x, h / 2 - 0.1, z, w, h + 0.2, d);
    at('trim').add(x, 0.15, z, w + 0.08, 0.7, d + 0.08);
    for (let s = 0; s < st; s++) for (const f of [1, -1]) {
      const n = Math.round(w / 3.2);
      for (let k = 0; k < n; k++) {
        const u = x - w / 2 + (w * (k + 0.5)) / n; const door = s === 0 && f === face && k === Math.floor(n / 2);
        at('glass').add(u, s * 3.1 + (door ? 1.15 : 1.6), z + f * (d / 2 + 0.01), door ? 1.1 : 1.4, door ? 2.2 : 1.25, 0.05);
        at('trim').add(u, s * 3.1 + (door ? 2.3 : 2.27), z + f * (d / 2 + 0.03), 1.6, 0.1, 0.12);
        if (!door) at('trim').add(u, s * 3.1 + 0.93, z + f * (d / 2 + 0.03), 1.6, 0.08, 0.14);
      }
      const m = Math.round(d / 3.6);
      for (let k = 0; k < m; k++) at('glass').add(x + f * (w / 2 + 0.01), s * 3.1 + 1.6, z - d / 2 + (d * (k + 0.5)) / m, 0.05, 1.2, 1.2);
    }
    // A hipped roof with an eave.
    const e = 0.6, rw = w / 2 + e, rd = d / 2 + e, rh = Math.min(rw, rd) * 0.42; const rl = Math.max(0, rw - rd), rk = Math.max(0, rd - rw);
    const A: [number, number, number] = [x - rw, h, z + rd], B: [number, number, number] = [x + rw, h, z + rd], Cc: [number, number, number] = [x + rw, h, z - rd], Dd: [number, number, number] = [x - rw, h, z - rd];
    const R0: [number, number, number] = [x - rl, h + rh, z + rk], R1: [number, number, number] = [x + rl, h + rh, z - rk];
    const quad = (p: number[][]) => { for (const t of [[0, 1, 2], [0, 2, 3]]) for (const k of t) roof.push(...p[k]!); };
    if (rl > 0) { quad([A, B, R1, R0]); quad([Cc, Dd, R0, R1]); roof.push(...B, ...Cc, ...R1, ...Dd, ...A, ...R0); } else { quad([B, Cc, R1, R0]); quad([Dd, A, R0, R1]); roof.push(...A, ...B, ...R0, ...Cc, ...Dd, ...R1); }
    at('trim').add(x, h + 0.02, z, rw * 2, 0.16, rd * 2);
    plants.push({ x: x + w * 0.62, z: z + face * d * 0.7, size: 3.6 + hash2(i, 45) * 2, seed: i + 300, kind: hash2(i, 46) > 0.6 ? 'palm' : 'tree' });
  });
  return { b, roof, plants };
}

export function PhotoSite({ plot, reach, sight, elev, walled = false }: { plot: Plot; reach: number; sight?: Sight; elev: number; /** The plot has its own garden wall. */ walled?: boolean }) {
  const W = plot.widthM; const D = plot.depthM;
  const G = Math.max(900, reach * 18);
  const roadW = 7; const road0 = D / 2 + 1.3; const roadZ = road0 + roadW / 2;
  const kit = useMemo(() => {
    const std = (color: string, roughness = 0.9, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
    const near = neighbours(plot, sight);
    const built: Built[] = [];
    const wallMats: Record<string, THREE.Material> = { w0: patterned('#e6dcc8', 0.95, 0, 'render'), w1: patterned('#dcd5c9', 0.95, 0, 'render'), w2: patterned('#d9c6a5', 0.95, 0, 'render'), trim: std('#cfc8ba'), glass: std('#36424a', 0.15, 0.2) };
    for (const [k, b] of Object.entries(near.b)) { const geo = b.geometry(); if (geo) built.push({ key: k, geo, mat: wallMats[k]!, cast: k !== 'glass' }); }
    if (near.roof.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(near.roof, 3)); g.computeVertexNormals(); built.push({ key: 'roof', geo: g, mat: new THREE.MeshStandardMaterial({ color: '#7a5246', roughness: 0.75, side: THREE.DoubleSide }), cast: true }); }
    // The neighbours' walls run on from the plot; the street has kerbs, an open drain with slabs, poles and wires.
    const wall = new BoxBuilder(); const L = 70;
    for (const s of [-1, 1]) {
      const z = D / 2 - 0.1;
      // It starts at the plot's own corner pillar when there is one, and each bay ends in a pillar of its own.
      let first = true;
      for (let x = W / 2; x < L; x += 9) {
        const cx = s * (x + 4.5);
        if (sight) { const o = off(sight, cx, z); if (o.along > 0 && o.across < 12) continue; }
        wall.add(cx, 0.8, z, 9, 2.2, 0.2); if (!(first && walled && x === W / 2)) wall.add(s * x, 1.05, z, 0.34, 2.1, 0.34); first = false;
      }
    }
    // Behind, the same line as the plot's rear wall; the plot's own stretch is its own wall, never a second one beside it.
    const back = -D / 2 + 0.11;
    for (const s of [-1, 1]) for (let x = W / 2; x < L; x += 9) wall.add(s * (x + 4.5), 0.8, back, 9, 2.2, 0.2);
    if (!walled) wall.add(0, 0.8, -D / 2 - 0.12, W, 2.2, 0.2);
    const wg = wall.geometry(); if (wg) built.push({ key: 'fences', geo: wg, mat: patterned('#d3c9b6', 0.95, 0, 'render'), cast: true });
    const street: Record<string, BoxBuilder> = { kerb: new BoxBuilder(), slab: new BoxBuilder(), mark: new BoxBuilder(), pole: new BoxBuilder(), lamp: new BoxBuilder() };
    const S = Math.min(G / 2, 160);
    for (const z of [road0 - 0.08, road0 + roadW + 0.08]) street.kerb!.add(0, 0.07, z, S * 2, 0.16, 0.16);
    for (let x = -S; x < S; x += 1.2) if (Math.abs(x) < 60) street.slab!.add(x, 0.05, D / 2 + 0.75, 1.16, 0.08, 0.7);
    for (let x = -S; x < S; x += 7.5) street.mark!.add(x, 0.012, roadZ, 3, 0.004, 0.12);
    const poles: number[] = [];
    for (let x = -68; x <= 68; x += 34) {
      const px = x + 6, pz = road0 + roadW + 1.0;
      if (sight) { const o = off(sight, px, pz); if (o.across < 9 && o.along > 0) continue; }
      street.pole!.add(px, 4.1, pz, 0.2, 8.2, 0.2); street.pole!.add(px, 7.6, pz, 0.1, 0.1, 1.9);
      street.pole!.add(px, 6.6, pz - 0.9, 0.07, 0.07, 1.8); street.lamp!.add(px, 6.55, pz - 1.75, 0.22, 0.08, 0.5);
      poles.push(px);
    }
    const wire: number[] = [];
    for (let i = 0; i + 1 < poles.length; i++) for (const dz of [-0.85, 0, 0.85]) for (let k = 0; k < 12; k++) {
      const a = k / 12, b = (k + 1) / 12; const y = (t: number) => 7.7 - 0.7 * 4 * t * (1 - t); const X = (t: number) => poles[i]! + (poles[i + 1]! - poles[i]!) * t; const z = road0 + roadW + 1.0 + dz;
      wire.push(X(a), y(a), z, X(b), y(b), z);
    }
    const mats: Record<string, THREE.Material> = { kerb: std(C.kerb), slab: patterned('#a9a294', 0.95, 0, 'concrete'), mark: std(C.marking, 0.7), pole: std('#8d8880', 0.8), lamp: std('#e8e4da', 0.4) };
    for (const [k, b] of Object.entries(street)) { const geo = b.geometry(); if (geo) built.push({ key: `st-${k}`, geo, mat: mats[k]!, cast: k === 'pole' || k === 'kerb' }); }
    const wires = wire.length ? new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(wire, 3)), new THREE.LineBasicMaterial({ color: '#2c2c2c' })) : null;
    // Trees: a belt behind, a few beside the rear half, street trees on the far side, all clear of the view.
    const plants: Plant[] = [...near.plants];
    const R = Math.max(W / 2 + 45, 60);
    for (let x = -R, i = 0; x <= R; x += 9, i++) plants.push({ x: x + (hash2(i, 5) - 0.5) * 5, z: -D / 2 - 5 - hash2(i, 6) * 5, size: 5.5 + hash2(i, 7) * 3, seed: i + 50, kind: hash2(i, 47) > 0.82 ? 'palm' : hash2(i, 48) > 0.75 ? 'tall' : 'tree' });
    for (let x = -R - 20, i = 0; x <= R + 20; x += 13, i++) plants.push({ x: x + (hash2(i, 61) - 0.5) * 8, z: -D / 2 - 32 - hash2(i, 62) * 14, size: 7 + hash2(i, 63) * 4, seed: i + 500, kind: hash2(i, 64) > 0.85 ? 'palm' : 'tree' });
    for (let z = -D / 2 + 4, i = 0; z < -2; z += 9, i++) for (const s of [-1, 1]) plants.push({ x: s * (W / 2 + 3 + hash2(i, 8 + s) * 2), z: z + hash2(i, 9) * 3, size: 4.2 + hash2(i, 10) * 1.8, seed: i + 100 + s * 7, kind: hash2(i, 49) > 0.7 ? 'palm' : 'tree' });
    for (let x = -R, i = 0; x <= R; x += 14, i++) plants.push({ x: x + (hash2(i, 1) - 0.5) * 3, z: road0 + roadW + 2.6, size: 4.6 + hash2(i, 2) * 1.6, seed: i, kind: 'tree' });
    const clear = plants.filter((t) => {
      if (Math.abs(t.x) < W / 2 + 1 && Math.abs(t.z) < D / 2 + 0.6) return false;
      if (!sight) return true;
      const o = off(sight, t.x, t.z);
      return o.along <= 0 || o.across > t.size * 0.6 + 5 + Math.max(0, o.along - 20) * 0.1;
    });
    const line = treelineTexture().clone(); line.repeat.set(3, 1); line.needsUpdate = true;
    const grounds = {
      field: grassMaterial(C.field, 3.1), lawn: grassMaterial(C.lawn, 2.2), road: patterned(C.asphalt, 0.95, 0, 'render'), foot: patterned(C.footway, 0.95, 0, 'pavers'), drain: std('#57534c'),
      line: new THREE.MeshBasicMaterial({ map: line, transparent: true, alphaTest: 0.35, side: THREE.BackSide, fog: true }),
    };
    return { built, wires, plants: clear, grounds };
  }, [plot, sight?.cx, sight?.cz, sight?.dx, sight?.dz, G, reach, walled]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    for (const b of kit.built) { b.geo.dispose(); b.mat.dispose(); }
    kit.wires?.geometry.dispose(); for (const m of Object.values(kit.grounds)) m.dispose();
  }, [kit]);
  useEffect(() => { kit.grounds.line.color.set('#ffffff').lerp(new THREE.Color('#2a2a3c'), THREE.MathUtils.clamp((12 - elev) / 14, 0, 0.94)); }, [kit, elev]);
  const lineR = Math.max(170, reach * 4.4);
  const flat = (w: number, d: number, y: number, z: number, mat: THREE.Material) => <mesh rotation-x={-Math.PI / 2} position={[0, y, z]} material={mat} receiveShadow><planeGeometry args={[w, d]} /></mesh>;
  return (
    <group>
      {flat(G, G, -0.03, 0, kit.grounds.field)}
      {flat(W, D, 0.02, 0, kit.grounds.lawn)}
      {flat(Math.min(G, 320), 1.3, 0.008, D / 2 + 0.65, kit.grounds.drain)}
      {flat(Math.min(G, 320), roadW, 0.004, roadZ, kit.grounds.road)}
      {flat(Math.min(G, 320), 1.8, 0.1, road0 + roadW + 1.06, kit.grounds.foot)}
      {kit.built.map((b) => <mesh key={b.key} geometry={b.geo} material={b.mat} castShadow={b.cast} receiveShadow />)}
      {kit.wires && <primitive object={kit.wires} />}
      <Plants items={kit.plants} />
      <mesh position={[0, lineR * 0.032, 0]} material={kit.grounds.line}><cylinderGeometry args={[lineR, lineR, lineR * 0.075, 64, 1, true]} /></mesh>
    </group>
  );
}
