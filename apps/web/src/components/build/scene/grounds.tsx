'use client';
import type { LandscapeItem, PavingMaterial, Plot } from '@bw/domain';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { BoxBuilder } from './geometry';
import { patterned } from './materials';
import { BREEZE, Hedges, Plants, type Plant } from './plants';
import { toScene } from './shared';

const GROUNDS = {
  light: { lawn: '#8fbf6a', interlock: '#b7a48d', concrete: '#c9c6bf', gravel: '#a8a297', fence: '#efe9df', gate: '#2f3338', hedge: '#3f6f35', bed: '#7a5434', flowers: '#e07aa0', leaf: '#4f8a3a', palm: '#5d9a3e', trunk: '#6b4a2f', pool: '#4fb3d9', coping: '#f4f1ea', roof: '#5b3a29', lamp: '#fff3c4' },
  dark: { lawn: '#3f6b33', interlock: '#7d6e5d', concrete: '#77746d', gravel: '#6e6a62', fence: '#d8d1c4', gate: '#1d2024', hedge: '#2e5427', bed: '#5a3d26', flowers: '#c25f86', leaf: '#3b6e2c', palm: '#4a7f31', trunk: '#4f3622', pool: '#3b8fb0', coping: '#cfcac0', roof: '#3f281d', lamp: '#ffe9a3' },
};

/** Fence, paving, lawn, plants and garden structures, one mesh each (counts are small). */
export function ModelGrounds({ plot, items, dark }: { plot: Plot; items: LandscapeItem[]; dark: boolean }) {
  const c = dark ? GROUNDS.dark : GROUNDS.light;
  const at = toScene(plot);
  const flat = (it: LandscapeItem, y: number, color: string) => {
    const [X, Z] = at(it.x + it.w / 2, it.y + it.d / 2);
    return <mesh key={it.id} rotation-x={-Math.PI / 2} position={[X, y, Z]} receiveShadow><planeGeometry args={[it.w, it.d]} /><meshStandardMaterial color={color} roughness={1} /></mesh>;
  };
  const box = (key: string, it: { x: number; y: number; w: number; d: number }, y0: number, h: number, color: string, opts: { metal?: boolean } = {}) => {
    const [X, Z] = at(it.x + it.w / 2, it.y + it.d / 2);
    return <mesh key={key} position={[X, y0 + h / 2, Z]} castShadow receiveShadow><boxGeometry args={[it.w, h, it.d]} /><meshStandardMaterial color={color} roughness={opts.metal ? 0.4 : 0.9} metalness={opts.metal ? 0.5 : 0} /></mesh>;
  };
  return (
    <group>
      {items.map((it, n) => {
        const [X, Z] = at(it.x + it.w / 2, it.y + it.d / 2);
        switch (it.kind) {
          case 'lawn': return flat(it, 0.025, c.lawn);
          case 'paving': return flat(it, 0.04 + (it.use === 'apron' ? 0 : 0.005), c[it.material ?? 'concrete']);
          case 'fence': return (
            <group key={it.id}>
              {box(`${it.id}w`, it, 0, it.heightM ?? 2.1, c.fence)}
              {it.railing && box(`${it.id}r`, { ...it, w: it.w > it.d ? it.w : 0.06, d: it.d > it.w ? it.d : 0.06 }, it.heightM ?? 2.1, it.railM ?? 0.6, c.gate, { metal: true })}
            </group>
          );
          case 'gate': return box(it.id, { ...it, d: Math.min(it.d, 0.08), y: it.y + it.d / 2 - 0.04 }, 0, it.heightM ?? 2.1, c.gate, { metal: true });
          case 'hedge': return box(it.id, it, 0, it.heightM ?? 1.1, c.hedge);
          case 'bed': return (
            <group key={it.id}>
              {box(`${it.id}b`, it, 0, 0.22, c.bed)}
              <mesh rotation-x={-Math.PI / 2} position={[X, 0.23, Z]}><planeGeometry args={[it.w * 0.9, it.d * 0.7]} /><meshStandardMaterial color={c.flowers} /></mesh>
            </group>
          );
          case 'pool': return (
            <group key={it.id}>
              {box(`${it.id}c`, { x: it.x - 0.3, y: it.y - 0.3, w: it.w + 0.6, d: it.d + 0.6 }, 0, 0.08, c.coping)}
              <mesh rotation-x={-Math.PI / 2} position={[X, 0.09, Z]}>
                <planeGeometry args={[it.w, it.d]} />
                <meshStandardMaterial color={c.pool} roughness={0.1} metalness={0.2} />
              </mesh>
            </group>
          );
          case 'gazebo': return (
            <group key={it.id} position={[X, 0, Z]}>
              {[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => (
                <mesh key={`${sx}${sz}`} position={[sx! * (it.w / 2 - 0.15), 1.25, sz! * (it.d / 2 - 0.15)]} castShadow><boxGeometry args={[0.15, 2.5, 0.15]} /><meshStandardMaterial color={c.trunk} /></mesh>
              ))}
              <mesh position={[0, 3.1, 0]} rotation-y={Math.PI / 4} castShadow><coneGeometry args={[it.w * 0.78, 1.2, 4]} /><meshStandardMaterial color={c.roof} /></mesh>
            </group>
          );
          case 'tree': return (
            <group key={it.id} position={[X, 0, Z]}>
              <mesh position={[0, 1.3, 0]} castShadow><cylinderGeometry args={[0.15, 0.22, 2.6, 8]} /><meshStandardMaterial color={c.trunk} /></mesh>
              <mesh position={[0, 3.6, 0]} castShadow><sphereGeometry args={[it.w / 2, 14, 10]} /><meshStandardMaterial color={c.leaf} roughness={0.95} /></mesh>
            </group>
          );
          case 'palm': return (
            <group key={it.id} position={[X, 0, Z]}>
              <mesh position={[0, 2.6, 0]} castShadow><cylinderGeometry args={[0.1, 0.16, 5.2, 8]} /><meshStandardMaterial color={c.trunk} /></mesh>
              <mesh position={[0, 5.3, 0]} scale={[1, 0.35, 1]} castShadow><sphereGeometry args={[it.w / 2, 12, 8]} /><meshStandardMaterial color={c.palm} roughness={0.95} /></mesh>
            </group>
          );
          case 'shrub': return <mesh key={it.id} position={[X, it.w / 2 * 0.8, Z]} castShadow><sphereGeometry args={[it.w / 2, 10, 8]} /><meshStandardMaterial color={c.hedge} roughness={0.95} /></mesh>;
          case 'light': return (
            <group key={it.id} position={[X, 0, Z]}>
              <mesh position={[0, 0.4, 0]}><cylinderGeometry args={[0.05, 0.06, 0.8, 8]} /><meshStandardMaterial color={c.gate} /></mesh>
              <mesh position={[0, 0.85, 0]}><sphereGeometry args={[0.1, 10, 8]} /><meshStandardMaterial color={c.lamp} emissive={c.lamp} emissiveIntensity={dark ? 1.4 : 0.4} /></mesh>
            </group>
          );
          default: return null;
        }
      })}
    </group>
  );
}

/** Pool water: ripples from several wave trains running with the wind, the bottom showing through, sky at a slant. */
function waterMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: '#2aa3c9', roughness: 0.03, metalness: 0 });
  m.customProgramCacheKey = () => 'bw-water';
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uT = BREEZE.time; sh.uniforms.uLean = BREEZE.lean;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vW; uniform float uT; uniform vec2 uLean;
      vec2 ripple(vec2 p) { vec2 g = vec2(0.0); vec2 w = normalize(uLean + vec2(0.31, 0.17)); float a = 0.012 + min(0.05, length(uLean) * 0.06);
        for (int i = 0; i < 4; i++) { float f = 2.2 + float(i) * 2.1; float an = float(i) * 0.9 - 1.2; vec2 d = mat2(cos(an), -sin(an), sin(an), cos(an)) * w; g += d * f * a / (1.0 + float(i)) * cos(dot(p, d) * f + uT * sqrt(9.81 * f) * 0.6); } return g; }`)
      .replace('#include <normal_fragment_maps>', '{ vec2 g = ripple(vW); normal = normalize((viewMatrix * vec4(normalize(vec3(-g.x, 1.0, -g.y)), 0.0)).xyz); }')
      .replace('#include <color_fragment>', '#include <color_fragment>\n{ vec2 g = ripple(vW * 0.7 + 3.0); float c = pow(clamp(0.5 + (g.x + g.y) * 4.0, 0.0, 1.0), 3.0); diffuseColor.rgb = mix(diffuseColor.rgb * 0.8, vec3(0.62, 0.9, 0.95), c * 0.35); }');
  };
  return m;
}

/** Photo look: the same items in real materials, merged into one mesh per material. */
export function PhotoGrounds({ plot, items, dusk }: { plot: Plot; items: LandscapeItem[]; dusk: boolean }) {
  const kit = useMemo(() => {
    const at = toScene(plot); const b: Record<string, BoxBuilder> = {}; const add = (m: string) => (b[m] ??= new BoxBuilder());
    const box = (m: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => { const [X, Z] = at((x0 + x1) / 2, (y0 + y1) / 2); add(m).add(X, (z0 + z1) / 2, Z, x1 - x0, z1 - z0, y1 - y0); };
    const plants: Plant[] = []; const hedges: Parameters<typeof Hedges>[0]['items'] = []; const lamps: [number, number][] = []; const pools: { x: number; z: number; w: number; d: number }[] = [];
    items.forEach((it, n) => {
      const x1 = it.x + it.w, y1 = it.y + it.d; const [X, Z] = at(it.x + it.w / 2, it.y + it.d / 2); const long = it.w >= it.d; const L = Math.max(it.w, it.d);
      switch (it.kind) {
        case 'paving': box(it.material ?? 'concrete', it.x, x1, it.y, y1, -0.1, it.use === 'apron' ? 0.07 : it.use === 'walkway' ? 0.061 : 0.055); break;
        case 'fence': {
          const h = it.heightM ?? 2.1; box('fence', it.x, x1, it.y, y1, -0.25, h); box('coping', it.x - 0.04, x1 + 0.04, it.y - 0.04, y1 + 0.04, h, h + 0.07);
          const np = Math.max(1, Math.round(L / 3)); const rail = it.railing ? it.railM ?? 0.6 : 0; const t = Math.min(it.w, it.d) / 2 + 0.06;
          const cx = it.x + it.w / 2, cy = it.y + it.d / 2;
          for (let k = 0; k <= np; k++) {
            // The corner pillars belong to the front and rear walls; a side wall starts one bay in.
            if (!long && (k === 0 || k === np)) continue;
            const u = (long ? it.x : it.y) + (L * k) / np; const px = long ? u : cx, py = long ? cy : u;
            box('fence', px - t, px + t, py - t, py + t, -0.25, h + rail + 0.12); box('coping', px - t - 0.04, px + t + 0.04, py - t - 0.04, py + t + 0.04, h + rail + 0.12, h + rail + 0.19);
          }
          if (rail) {
            for (const zr of [h + 0.18, h + rail - 0.08]) long ? box('metal', it.x, x1, cy - 0.02, cy + 0.02, zr, zr + 0.04) : box('metal', cx - 0.02, cx + 0.02, it.y, y1, zr, zr + 0.04);
            const nb = Math.floor(L / 0.13);
            for (let k = 1; k < nb; k++) { const u = (long ? it.x : it.y) + (L * k) / nb; long ? box('metal', u - 0.009, u + 0.009, cy - 0.009, cy + 0.009, h + 0.07, h + rail) : box('metal', cx - 0.009, cx + 0.009, u - 0.009, u + 0.009, h + 0.07, h + rail); }
          }
          break;
        }
        case 'gate': {
          // A steel frame with upright flats and a solid lower panel.
          const h = it.heightM ?? 2.1; const cy = it.y + it.d / 2, cx = it.x + it.w / 2; const g = (a0: number, a1: number, z0: number, z1: number, t = 0.03) => (long ? box('metal', a0, a1, cy - t, cy + t, z0, z1) : box('metal', cx - t, cx + t, a0, a1, z0, z1));
          const o = long ? it.x : it.y; g(o, o + L, 0.06, 0.12); g(o, o + L, h - 0.06, h); g(o, o + L, 0.8, 0.85); g(o, o + 0.06, 0.06, h); g(o + L - 0.06, o + L, 0.06, h); g(o + 0.06, o + L - 0.06, 0.12, 0.8, 0.012);
          const nb = Math.floor(L / 0.12); for (let k = 1; k < nb; k++) { const u = o + (L * k) / nb; g(u - 0.02, u + 0.02, 0.85, h - 0.06, 0.012); }
          for (const u of [o - 0.18, o + L + 0.18]) { const p = long ? [u, cy] : [cx, u]; box('fence', p[0]! - 0.18, p[0]! + 0.18, p[1]! - 0.18, p[1]! + 0.18, 0, h + 0.2); box('coping', p[0]! - 0.23, p[0]! + 0.23, p[1]! - 0.23, p[1]! + 0.23, h + 0.2, h + 0.28); lamps.push([p[0]!, p[1]!]); }
          break;
        }
        case 'hedge': hedges.push({ x: X, z: Z, w: it.w, d: it.d, y: 0, h: (it.heightM ?? 1.1) * 0.8, seed: n }); break;
        case 'bed': box('coping', it.x, x1, it.y, y1, 0, 0.14); box('soil', it.x + 0.06, x1 - 0.06, it.y + 0.06, y1 - 0.06, 0.1, 0.16); hedges.push({ x: X, z: Z, w: it.w - 0.2, d: it.d - 0.2, y: 0.02, h: 0.28, flowers: true, seed: n }); break;
        case 'pool': box('coping', it.x - 0.4, x1 + 0.4, it.y - 0.4, it.y, 0, 0.08); box('coping', it.x - 0.4, x1 + 0.4, y1, y1 + 0.4, 0, 0.08); box('coping', it.x - 0.4, it.x, it.y, y1, 0, 0.08); box('coping', x1, x1 + 0.4, it.y, y1, 0, 0.08); pools.push({ x: X, z: Z, w: it.w, d: it.d }); break;
        case 'gazebo': {
          for (const sx of [it.x + 0.2, x1 - 0.2]) for (const sy of [it.y + 0.2, y1 - 0.2]) box('wood', sx - 0.08, sx + 0.08, sy - 0.08, sy + 0.08, 0.1, 2.5);
          box('interlock', it.x, x1, it.y, y1, 0, 0.1); box('wood', it.x, x1, it.y + 0.12, it.y + 0.26, 2.4, 2.56); box('wood', it.x, x1, y1 - 0.26, y1 - 0.12, 2.4, 2.56); box('wood', it.x + 0.12, it.x + 0.26, it.y, y1, 2.4, 2.56); box('wood', x1 - 0.26, x1 - 0.12, it.y, y1, 2.4, 2.56);
          break;
        }
        case 'tree': plants.push({ x: X, z: Z, size: it.w, seed: n, kind: 'tree' }); break;
        case 'palm': plants.push({ x: X, z: Z, size: it.w, seed: n, kind: 'palm' }); break;
        case 'shrub': plants.push({ x: X, z: Z, size: it.w, seed: n, kind: 'shrub' }); break;
        case 'light': box('metal', it.x + it.w / 2 - 0.04, it.x + it.w / 2 + 0.04, it.y + it.d / 2 - 0.04, it.y + it.d / 2 + 0.04, 0, 0.75); box('lamp', it.x + it.w / 2 - 0.07, it.x + it.w / 2 + 0.07, it.y + it.d / 2 - 0.07, it.y + it.d / 2 + 0.07, 0.75, 0.9); break;
        default: break;
      }
    });
    // Foliage spreads wider than the spot it is planted in: a crown that hangs lower than a garden wall keeps to its own
    // side of it, moved in a little and, where that is not enough, grown smaller.
    const walls = items.filter((i) => i.kind === 'fence').map((i) => { const [X0, Z1] = at(i.x, i.y); const [X1, Z0] = at(i.x + i.w, i.y + i.d); return { x0: Math.min(X0, X1), x1: Math.max(X0, X1), z0: Math.min(Z0, Z1), z1: Math.max(Z0, Z1), h: (i.heightM ?? 2.1) + (i.railing ? i.railM ?? 0 : 0) }; });
    const spread = { tree: 1.36, tall: 0.95, palm: 0, shrub: 1.2 } as const; const under = { tree: 0.95, tall: 0.5, palm: 9, shrub: 0 } as const;
    for (const p of plants) {
      for (const w of walls) {
        const s = p.size / 2; const R = spread[p.kind] * s; if (!R || under[p.kind] * s > w.h) continue;
        const nx = Math.min(w.x1, Math.max(w.x0, p.x)), nz = Math.min(w.z1, Math.max(w.z0, p.z)); const dx = p.x - nx, dz = p.z - nz; const gap = Math.hypot(dx, dz) || 1e-3;
        const short = R + 0.08 - gap; if (short <= 0) continue;
        const move = Math.min(short, 0.5); p.x += (dx / gap) * move; p.z += (dz / gap) * move;
        if (short > move) p.size *= Math.max(0.4, (gap + move - 0.08) / R);
      }
    }
    for (const [x, y] of lamps) box('lamp', x - 0.09, x + 0.09, y - 0.09, y + 0.09, 2.38, 2.6);
    const paving: Record<PavingMaterial, THREE.Material> = { interlock: patterned('#a58f78', 0.9, 0, 'tile'), concrete: patterned('#bdb8ad', 0.95, 0, 'concrete'), gravel: patterned('#a69d8c', 1, 0, 'render') };
    const mats: Record<string, THREE.Material> = { ...paving, fence: patterned('#e7dfd0', 0.95, 0, 'render'), coping: patterned('#cfc8bb', 0.85, 0, 'render'), metal: new THREE.MeshStandardMaterial({ color: '#23272b', roughness: 0.45, metalness: 0.6 }), soil: new THREE.MeshStandardMaterial({ color: '#4a3526', roughness: 1 }), wood: patterned('#7c5535', 0.7, 0, 'grain'),
      lamp: new THREE.MeshStandardMaterial({ color: '#fff1cf', emissive: '#ffcf8a', emissiveIntensity: dusk ? 3.2 : 0.25 }), water: waterMaterial(), thatch: patterned('#7b5a3c', 1, 0, 'boards') };
    return { meshes: Object.entries(b).map(([k, x]) => ({ k, geo: x.geometry()!, mat: mats[k]! })).filter((x) => x.geo), mats, plants, hedges, pools, gazebos: items.filter((i) => i.kind === 'gazebo') };
  }, [plot, items, dusk]);
  useEffect(() => () => { for (const m of kit.meshes) m.geo.dispose(); for (const m of Object.values(kit.mats)) m.dispose(); }, [kit]);
  const at = toScene(plot);
  return (
    <group>
      {kit.meshes.map((m) => <mesh key={m.k} geometry={m.geo} material={m.mat} castShadow receiveShadow />)}
      {kit.pools.map((p, i) => <mesh key={i} rotation-x={-Math.PI / 2} position={[p.x, 0.045, p.z]} material={kit.mats.water} receiveShadow><planeGeometry args={[p.w, p.d]} /></mesh>)}
      {kit.gazebos.map((g) => { const [X, Z] = at(g.x + g.w / 2, g.y + g.d / 2); return <mesh key={g.id} position={[X, 3.05, Z]} rotation-y={Math.PI / 4} material={kit.mats.thatch} castShadow receiveShadow><coneGeometry args={[g.w * 0.82, 1.1, 4]} /></mesh>; })}
      {kit.plants.length > 0 && <Plants items={kit.plants} />}
      {kit.hedges.length > 0 && <Hedges items={kit.hedges} />}
    </group>
  );
}
