'use client';
import { useFrame, useThree } from '@react-three/fiber';
import { AirFlow, roofHeights, roofRunoff, sunHours, type CompassPoint, type Design } from '@bw/domain';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { keepBusy } from './director';
import { BREEZE } from './plants';
import { random } from './textures';
import { useReducedMotion } from './shared';

/** A picture laid on a floor: one texel per cell. */
function FloorMap({ design, z, nx, ny, cell, colour, x0 = 0, y0 = 0, w, d }: { design: Design; z: number; nx: number; ny: number; cell: (k: number) => number; colour: (v: number) => [number, number, number, number] | null; x0?: number; y0?: number; w: number; d: number }) {
  const tex = useMemo(() => {
    const data = new Uint8Array(nx * ny * 4); for (let k = 0; k < nx * ny; k++) { const c = colour(cell(k)); if (c) { data[k * 4] = c[0]; data[k * 4 + 1] = c[1]; data[k * 4 + 2] = c[2]; data[k * 4 + 3] = c[3]; } }
    const t = new THREE.DataTexture(data, nx, ny); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
  }, [nx, ny, cell, colour]);
  useEffect(() => () => tex.dispose(), [tex]);
  // Row 0 is the street side, which is towards the viewer.
  return <mesh rotation-x={-Math.PI / 2} position={[x0 + w / 2 - design.plot.widthM / 2, z, design.plot.depthM / 2 - y0 - d / 2]} renderOrder={4}><planeGeometry args={[w, d]} /><meshBasicMaterial map={tex} transparent depthWrite={false} toneMapped={false} polygonOffset polygonOffsetFactor={-2} /></mesh>;
}

const SUN = (h: number): [number, number, number, number] | null => (h < 0 ? null : h === 0 ? [70, 90, 130, 70] : h < 1 ? [250, 220, 130, 150] : h < 2.5 ? [252, 180, 70, 180] : h < 4 ? [246, 130, 40, 195] : [220, 60, 30, 205]);
/** How many hours of direct sun reach each part of a floor. */
export function SunMap({ design, floor, latitude, day, front, onRooms }: { design: Design; floor: number; latitude: number; day: number; front: CompassPoint | null; onRooms?: (r: ReturnType<typeof sunHours>['rooms']) => void }) {
  const s = useMemo(() => sunHours(design, floor, latitude, day, front), [design, floor, latitude, day, front]);
  const cb = useRef(onRooms); cb.current = onRooms; useEffect(() => { cb.current?.(s.rooms); }, [s]);
  const cell = useMemo(() => (k: number) => s.hours[k]!, [s]); const invalidate = useThree((x) => x.invalidate); useEffect(() => { invalidate(); }, [s, invalidate]);
  return <FloorMap design={design} z={floor * design.storeyHeightM + (floor === 0 ? design.slabM : 0) + 0.05} nx={s.nx} ny={s.ny} w={s.nx * s.step} d={s.ny * s.step} cell={cell} colour={SUN} />;
}

const STREAKS = 1700;
/** Wind through a floor: the fluid is solved while you watch, and streaks are carried along by it. */
export function WindFlow({ design, floor, from, front, windowsOpen, onRooms }: { design: Design; floor: number; from: number; front: CompassPoint | null; windowsOpen: boolean; onRooms?: (r: ReturnType<AirFlow['rooms']>) => void }) {
  const gl = useThree((s) => s.gl); const invalidate = useThree((s) => s.invalidate); const reduce = useReducedMotion();
  const sim = useMemo(() => {
    const air = new AirFlow(design, floor, windowsOpen); air.wind(from, front); const r = random(5); const W = design.plot.widthM + 4, D = design.plot.depthM + 4;
    const p = Array.from({ length: STREAKS }, () => ({ x: r() * W - 2, y: r() * D - 2, age: r() * 5 })); return { air, p, r, W, D, told: 0 };
  }, [design, floor, from, front, windowsOpen]);
  const geo = useMemo(() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(STREAKS * 6), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(STREAKS * 6), 3)); return g; }, []);
  useEffect(() => () => geo.dispose(), [geo]);
  const cb = useRef(onRooms); cb.current = onRooms; const last = useRef(0); const c = useMemo(() => new THREE.Color(), []);
  const z = floor * design.storeyHeightM + (floor === 0 ? design.slabM : 0) + 1.15;
  useEffect(() => { if (reduce) { sim.air.run(700); cb.current?.(sim.air.rooms()); } invalidate(); }, [sim, reduce, invalidate]);
  useFrame(() => {
    const now = performance.now(); const dt = Math.min(0.05, (now - last.current) / 1000); last.current = now; const { air, p } = sim;
    if (!reduce && air.steps < 1400) { const t0 = performance.now(); do air.run(1); while (performance.now() - t0 < 7); }
    if (air.steps > 400 && air.steps - sim.told > 250) { sim.told = air.steps; cb.current?.(air.rooms()); }
    const pos = geo.attributes.position!.array as Float32Array, col = geo.attributes.color!.array as Float32Array;
    p.forEach((q, k) => {
      const v = air.at(q.x, q.y); q.age += dt; const s = Math.hypot(v.x, v.y);
      if (!reduce) { q.x += v.x * 2.6 * dt; q.y += v.y * 2.6 * dt; }
      if (air.blocked(q.x, q.y) || q.x < -2 || q.y < -2 || q.x > sim.W - 2 || q.y > sim.D - 2 || q.age > 6) {
        // Half start anywhere in the house, so quiet rooms show too.
        const room = k % 2 ? design.rooms[Math.floor(sim.r() * design.rooms.length)]! : null; q.x = room ? room.x + sim.r() * room.w : sim.r() * sim.W - 2; q.y = room ? room.y + sim.r() * room.d : sim.r() * sim.D - 2; q.age = sim.r() * 2;
      }
      const L = 0.85; pos.set([q.x - design.plot.widthM / 2, z, design.plot.depthM / 2 - q.y, q.x - v.x * L - design.plot.widthM / 2, z, design.plot.depthM / 2 - q.y + v.y * L], k * 6);
      c.setHSL(0.6 - Math.min(0.56, s * 0.5), 0.9, 0.36 + Math.min(0.1, s * 0.08)); col.set([c.r, c.g, c.b, c.r, c.g, c.b], k * 6);
    });
    geo.attributes.position!.needsUpdate = true; geo.attributes.color!.needsUpdate = true;
    if (!reduce) { keepBusy(gl, 80); invalidate(); }
  });
  return <lineSegments geometry={geo} frustumCulled={false} renderOrder={6}><lineBasicMaterial vertexColors toneMapped={false} depthTest={false} transparent opacity={0.9} /></lineSegments>;
}

const FALL = 1600, RUN = 900;
/** Rain: drops fall, land on the roof, run down its slopes to the gutters and fall from them; the rest wets the ground. */
export function Rain({ design, onRunoff }: { design: Design; onRunoff?: (r: ReturnType<typeof roofRunoff>) => void }) {
  const gl = useThree((s) => s.gl); const invalidate = useThree((s) => s.invalidate); const reduce = useReducedMotion(); const W2 = design.plot.widthM / 2, D2 = design.plot.depthM / 2;
  const sim = useMemo(() => {
    const roof = roofHeights(design); const r = random(9); const span = Math.max(design.plot.widthM, design.plot.depthM) + 14;
    const fall = Array.from({ length: FALL }, () => ({ x: (r() - 0.5) * span + W2, y: (r() - 0.5) * span + D2, z: r() * 16 }));
    const land = () => { for (let k = 0; k < 30; k++) { const x = roof.x0 + r() * (roof.x1 - roof.x0), y = roof.y0 + r() * (roof.y1 - roof.y0); const s = roof.surface(x, y); if (s) return { x, y, z: s.z, vx: 0, vy: 0, vz: 0, on: true, age: 0 }; } return { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, on: false, age: 9 }; };
    return { roof, r, span, fall, run: Array.from({ length: RUN }, () => ({ ...land(), age: r() * 3 })), land };
  }, [design, W2, D2]);
  useEffect(() => { onRunoff?.(roofRunoff(design)); }, [design]); // eslint-disable-line react-hooks/exhaustive-deps
  const gFall = useMemo(() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(FALL * 6), 3)); return g; }, []);
  const gRun = useMemo(() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RUN * 6), 3)); return g; }, []);
  useEffect(() => () => { gFall.dispose(); gRun.dispose(); }, [gFall, gRun]);
  const last = useRef(0);
  useFrame(() => {
    const now = performance.now(); const dt = reduce ? 0 : Math.min(0.04, (now - last.current) / 1000); last.current = now; const { roof, r } = sim;
    // The same wind that leans the trees slants the rain (scene z runs against plan y).
    const wx = 0.4 + BREEZE.lean.value.x * 7, wy = -BREEZE.lean.value.y * 7;
    const a = gFall.attributes.position!.array as Float32Array;
    sim.fall.forEach((p, k) => {
      p.z -= 8.2 * dt; p.x += wx * dt; p.y += wy * dt; const s = roof.surface(p.x, p.y); if (p.z < (s?.z ?? 0)) { p.z = 12 + r() * 4; p.x = (r() - 0.5) * sim.span + W2; p.y = (r() - 0.5) * sim.span + D2; }
      a.set([p.x - W2, p.z, D2 - p.y, p.x - wx * 0.056 - W2, p.z + 0.46, D2 - p.y + wy * 0.056], k * 6);
    });
    const b = gRun.attributes.position!.array as Float32Array;
    sim.run.forEach((p, k) => {
      p.age += dt;
      if (p.on) {
        const s = roof.surface(p.x, p.y);
        if (!s) { p.on = false; } else {
          // Gravity down the slope against the drag of a thin film.
          const g = 9.81 * s.nz; p.vx += (s.nx * g - p.vx * 3.2) * dt; p.vy += (s.ny * g - p.vy * 3.2) * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z = s.z + 0.02; p.vz = 0;
          if (p.age > 9) Object.assign(p, sim.land());
        }
      } else { p.vz -= 9.81 * dt; p.x += p.vx * 0.5 * dt; p.y += p.vy * 0.5 * dt; p.z += p.vz * dt; if (p.z < 0) Object.assign(p, sim.land()); }
      const L = p.on ? 0.14 : 0; b.set([p.x - W2, p.z, D2 - p.y, p.x - p.vx * L - W2, p.z - (p.on ? 0 : p.vz * 0.05), D2 - p.y + p.vy * L], k * 6);
    });
    gFall.attributes.position!.needsUpdate = true; gRun.attributes.position!.needsUpdate = true;
    if (!reduce) { keepBusy(gl, 80); invalidate(); }
  });
  return (
    <group>
      <lineSegments geometry={gFall} frustumCulled={false}><lineBasicMaterial color="#dfe9f2" transparent opacity={0.4} toneMapped={false} depthWrite={false} /></lineSegments>
      <lineSegments geometry={gRun} frustumCulled={false} renderOrder={3}><lineBasicMaterial color="#8fd0ff" transparent opacity={0.95} toneMapped={false} depthWrite={false} /></lineSegments>
    </group>
  );
}
