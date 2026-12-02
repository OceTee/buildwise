'use client';

import { OrbitControls } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { useMemo } from 'react';
import { PLAN_READ, type PlanReading } from '@bw/domain';

/** A box: centre and size in metres (x across the sheet, y up, z down the sheet). */
interface Piece { key: string; at: [number, number, number]; size: [number, number, number]; glass?: boolean }

/** The walls standing up from the plan: solid up to the ceiling, with doors cut to the door head and windows from sill to head. */
export function planPieces(r: PlanReading): { pieces: Piece[]; floor: { at: [number, number, number]; size: [number, number, number] }; span: number } {
  const s = r.scale; const H = PLAN_READ.wallHeightM, head = PLAN_READ.doorHeadM, sill = PLAN_READ.sillM;
  const xs = r.walls.flatMap((w) => [w.a.x, w.b.x]), ys = r.walls.flatMap((w) => [w.a.y, w.b.y]);
  const cx = ((Math.min(...xs) + Math.max(...xs)) / 2) * s, cz = ((Math.min(...ys) + Math.max(...ys)) / 2) * s;
  const pieces: Piece[] = [];
  for (const w of r.walls) {
    const horiz = w.a.y === w.b.y; const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y); const t = w.t * s;
    const put = (from: number, to: number, y0: number, y1: number, key: string, glass = false) => {
      if (to - from <= 0.5 || y1 - y0 <= 0.01) return; const mid = (from + to) / 2; const p = { x: w.a.x + (horiz ? mid : 0), y: w.a.y + (horiz ? 0 : mid) };
      // Walls overlap at the corners by half a thickness each way, so the corners close.
      const along = (to - from) * s + (from === 0 || to === len ? t : 0);
      pieces.push({ key, at: [p.x * s - cx, (y0 + y1) / 2, p.y * s - cz], size: horiz ? [along, y1 - y0, t] : [t, y1 - y0, along], glass });
    };
    const ops = r.openings.filter((o) => o.wall === w.id).sort((a, b) => a.from - b.from); let at = 0;
    ops.forEach((o, i) => {
      put(at, o.from, 0, H, `${w.id}-${i}`);
      put(o.from, o.to, head, H, `${w.id}-${i}-head`);
      if (o.kind === 'window') { put(o.from, o.to, 0, sill, `${w.id}-${i}-sill`); put(o.from, o.to, sill, head, `${w.id}-${i}-glass`, true); }
      at = o.to;
    });
    put(at, len, 0, H, `${w.id}-end`);
  }
  const fw = (Math.max(...xs) - Math.min(...xs)) * s, fd = (Math.max(...ys) - Math.min(...ys)) * s;
  return { pieces, floor: { at: [0, -0.05, 0], size: [fw, 0.1, fd] }, span: Math.max(fw, fd, 4) };
}

export default function PlanModel3D({ reading }: { reading: PlanReading }) {
  const { pieces, floor, span } = useMemo(() => planPieces(reading), [reading]);
  return (
    <Canvas className="plan3d-canvas" shadows dpr={[1, 1.75]} camera={{ fov: 40, position: [span * 0.95, span * 1.05, span * 1.35], near: 0.1, far: span * 20 }}
      role="img" aria-label={`3D model of the walls in your plan: ${reading.walls.length} walls, ${reading.openings.length} openings.`} fallback={<p>This device could not start the 3D viewer.</p>}>
      <color attach="background" args={['#eef1f4']} />
      <hemisphereLight args={['#ffffff', '#c9c2b6', 1.1]} />
      <directionalLight castShadow position={[span, span * 1.6, span * 0.8]} intensity={2} shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-span} shadow-camera-right={span} shadow-camera-top={span} shadow-camera-bottom={-span} />
      <mesh position={[0, -0.11, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow><planeGeometry args={[span * 6, span * 6]} /><meshStandardMaterial color="#d9d6cd" /></mesh>
      <mesh position={floor.at} receiveShadow><boxGeometry args={floor.size} /><meshStandardMaterial color="#cbbfa9" /></mesh>
      {pieces.map((p) => (
        <mesh key={p.key} position={p.at} castShadow={!p.glass} receiveShadow>
          <boxGeometry args={p.size} />
          {p.glass ? <meshStandardMaterial color="#9cc7e6" transparent opacity={0.35} roughness={0.05} /> : <meshStandardMaterial color="#f3efe7" roughness={0.85} />}
        </mesh>
      ))}
      <OrbitControls makeDefault target={[0, 1, 0]} maxPolarAngle={Math.PI / 2.05} />
    </Canvas>
  );
}
