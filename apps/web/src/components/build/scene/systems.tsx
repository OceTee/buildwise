'use client';
import { useFrame, useThree } from '@react-three/fiber';
import type { Design, P3, ServiceItem, ServiceSystem, ServicesLayout } from '@bw/domain';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { keepBusy } from './director';
import { useReducedMotion } from './shared';

/** Colours close to the usual convention for pipes and services. */
export const SYSTEM_COLOUR: Record<ServiceSystem, string> = { cooling: '#0fb5c9', air: '#8f7be0', cold: '#2f7fe0', hot: '#e0453a', waste: '#8a5a32', rain: '#3fae7c', power: '#e08a1e', light: '#e8c51f', fire: '#d9272d' };

/** A run of pipe as one tube: straight lengths with a ball at each bend, carrying how far along it each point is. */
function tube(pts: THREE.Vector3[], r: number, rect?: [number, number]): THREE.BufferGeometry {
  const gs: THREE.BufferGeometry[] = []; let s = 0; const Y = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!; const d = b.clone().sub(a); const L = d.length(); if (L < 0.005) continue;
    const g = rect ? new THREE.BoxGeometry(rect[0] / 1000, L, rect[1] / 1000) : new THREE.CylinderGeometry(r, r, L, 10, 1, false);
    const n = g.attributes.position!.count; const along = new Float32Array(n); for (let k = 0; k < n; k++) along[k] = s + g.attributes.position!.getY(k) + L / 2;
    g.setAttribute('along', new THREE.BufferAttribute(along, 1));
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, d.divideScalar(L))); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); gs.push(g.toNonIndexed()); s += L;
    if (!rect && i + 2 < pts.length) { const e = new THREE.SphereGeometry(r * 1.18, 10, 8); e.setAttribute('along', new THREE.BufferAttribute(new Float32Array(e.attributes.position!.count).fill(s), 1)); e.translate(b.x, b.y, b.z); gs.push(e.toNonIndexed()); }
  }
  for (const g of gs) g.deleteAttribute('uv');
  return mergeGeometries(gs) ?? new THREE.BufferGeometry();
}

/** Pulses travelling along a run the way its water, air or power goes. */
function flowMaterial(color: string, time: { value: number }, flow: boolean) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.1, emissive: color, emissiveIntensity: 0.22 });
  m.customProgramCacheKey = () => `bw-flow-${flow}`;
  if (flow) m.onBeforeCompile = (sh) => {
    sh.uniforms.uT = time;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float along; varying float vA;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvA = along;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uT; varying float vA;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n{ float p = fract(vA * 1.1 - uT); totalEmissiveRadiance += diffuseColor.rgb * 1.5 * smoothstep(0.72, 0.9, p) * smoothstep(1.0, 0.92, p); }');
  };
  return m;
}

export function Systems({ design, layout, show, flow = true, picked, onPick }: { design: Design; layout: ServicesLayout; show: ReadonlySet<ServiceSystem>; flow?: boolean; picked?: string | null; onPick?: (id: string | null) => void }) {
  const W2 = design.plot.widthM / 2, D2 = design.plot.depthM / 2;
  const gl = useThree((s) => s.gl); const invalidate = useThree((s) => s.invalidate); const reduce = useReducedMotion();
  const time = useMemo(() => ({ value: 0 }), []); const moving = flow && !reduce;
  const built = useMemo(() => {
    const V = (p: P3) => new THREE.Vector3(p.x - W2, p.z, D2 - p.y);
    const runs = layout.runs.filter((r) => show.has(r.system)).map((r) => ({ r, geo: tube(r.pts.map(V), Math.max(r.system === 'light' || r.system === 'power' ? 0.016 : 0.026, (r.mm / 2000) * 1.15), r.rect) }));
    const bySystem = new Map<ServiceSystem, THREE.BufferGeometry[]>(); for (const k of runs) { const l = bySystem.get(k.r.system); if (l) l.push(k.geo); else bySystem.set(k.r.system, [k.geo]); }
    const merged = [...bySystem].map(([system, gs]) => ({ system, geo: mergeGeometries(gs)! }));
    for (const k of runs) k.geo.dispose();
    const kinds = new Map<string, ServiceItem[]>(); for (const i of layout.items) if (show.has(i.system)) { const l = kinds.get(i.kind); if (l) l.push(i); else kinds.set(i.kind, [i]); }
    const pack = (list: ServiceItem[]) => {
      const gs: THREE.BufferGeometry[] = []; const ranges: { id: string; from: number; to: number }[] = []; let f = 0;
      for (const i of list) { for (const g of shape(i)) { g.translate(i.x - W2, i.z, D2 - i.y); gs.push(g); const n = g.attributes.position!.count / 3; const last = ranges[ranges.length - 1]; if (last?.id === i.id) last.to = f + n; else ranges.push({ id: i.id, from: f, to: f + n }); f += n; } }
      return { geo: mergeGeometries(gs)!, ranges };
    };
    const kit = [...kinds].map(([kind, list]) => ({ kind, ...pack(list) }));
    const below = [...kinds].filter(([, list]) => list.some((i) => i.z < 0)).map(([kind, list]) => ({ kind, ...pack(list.filter((i) => i.z < 0)) }));
    return { merged, kit, below };
  }, [layout, show, W2, D2]);
  useEffect(() => () => { for (const m of [...built.merged, ...built.kit, ...built.below]) m.geo.dispose(); }, [built]);
  const mats = useMemo(() => Object.fromEntries(Object.entries(SYSTEM_COLOUR).map(([k, c]) => [k, flowMaterial(c, time, true)])) as Record<ServiceSystem, THREE.MeshStandardMaterial>, [time]);
  useEffect(() => () => { for (const m of Object.values(mats)) m.dispose(); }, [mats]);
  const on = picked ? layout.items.find((i) => i.id === picked) : null;
  const last = useRef(0);
  useFrame(() => { if (!moving) return; const now = performance.now(); time.value += Math.min(0.1, (now - last.current) / 1000) * 0.9; last.current = now; keepBusy(gl, 80); invalidate(); });
  useEffect(() => { invalidate(); }, [built, moving, invalidate]);
  return (
    <group name="systems">
      {/* Once as it stands, and once faintly through everything, so what is underground or behind shows too. */}
      {built.merged.map((m) => <mesh key={`x${m.system}`} geometry={m.geo} renderOrder={5}><meshBasicMaterial color={SYSTEM_COLOUR[m.system]} transparent opacity={0.3} depthTest={false} depthWrite={false} toneMapped={false} /></mesh>)}
      {built.merged.map((m) => <mesh key={m.system} geometry={m.geo} material={mats[m.system]} renderOrder={2} />)}
      {built.kit.map((k) => (
        <mesh key={k.kind} geometry={k.geo} renderOrder={3} onClick={onPick ? (e) => { e.stopPropagation(); const f = e.faceIndex ?? -1; const hit = k.ranges.find((r) => f >= r.from && f < r.to); if (hit) onPick(hit.id === picked ? null : hit.id); } : undefined}>
          <meshStandardMaterial color={BODY[k.kind] ?? '#cccccc'} roughness={k.kind === 'panel' ? 0.15 : 0.55} metalness={k.kind === 'panel' ? 0.3 : 0} emissive={k.kind === 'light' ? '#ffdf9a' : '#000000'} emissiveIntensity={k.kind === 'light' ? 0.9 : 0} />
        </mesh>
      ))}
      {built.below.map((b) => <mesh key={`u${b.kind}`} geometry={b.geo} renderOrder={4}><meshBasicMaterial color={BODY[b.kind] ?? '#999999'} transparent opacity={0.45} depthTest={false} depthWrite={false} toneMapped={false} /></mesh>)}
      {on && <mesh position={[on.x - W2, on.z, D2 - on.y]} renderOrder={6}><sphereGeometry args={[Math.max(on.w, on.d, on.h) * 0.62, 24, 18]} /><meshBasicMaterial color="#ff7a1a" transparent opacity={0.28} depthTest={false} depthWrite={false} /></mesh>}
    </group>
  );
}

const BODY: Record<string, string> = { tank: '#24445e', 'ground-tank': '#24445e', stand: '#6f747a', septic: '#9a8f80', soakaway: '#857a6a', chamber: '#8f897f', borehole: '#3d6ea8', heater: '#f0eee9', indoor: '#f6f7f8', outdoor: '#e3e5e6', ahu: '#c9cdd1', diffuser: '#f2f2f0', fan: '#f2f2f0', board: '#d9dcdf', meter: '#c9ccd0', inverter: '#e8863a', battery: '#2d3338', panel: '#14233f', generator: '#d9a32a', socket: '#f6f5f2', light: '#fff3cf', detector: '#f6f6f4', extinguisher: '#c9242b' };
/** A piece of equipment about its own middle. */
function shape(i: ServiceItem): THREE.BufferGeometry[] {
  const clean = (g: THREE.BufferGeometry) => { const k = g.index ? g.toNonIndexed() : g; k.deleteAttribute('uv'); return k; };
  if (i.shape !== 'box') return [clean(new THREE.CylinderGeometry(i.w / 2, i.w / 2, i.h, 20))];
  const g = new THREE.BoxGeometry(i.w, i.h, i.d); if (i.tilt) g.rotateX(-i.tilt); return [clean(g)];
}
