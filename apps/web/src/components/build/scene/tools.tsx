'use client';
import { useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';

/** Where the building is cut open, and which way one looks at the cut. */
export interface Cut { axis: 'x' | 'y'; at: number }
/** The plane a cut makes: everything on the near side (towards the street, or to the right) is taken away. */
export function cutPlane(cut: Cut, widthM: number, depthM: number) {
  return cut.axis === 'y' ? new THREE.Plane(new THREE.Vector3(0, 0, -1), depthM / 2 - cut.at) : new THREE.Plane(new THREE.Vector3(-1, 0, 0), cut.at - widthM / 2);
}
export function Clipping({ plane }: { plane: THREE.Plane | null }) {
  const gl = useThree((s) => s.gl); const invalidate = useThree((s) => s.invalidate);
  useEffect(() => { gl.localClippingEnabled = !!plane; invalidate(); return () => { gl.localClippingEnabled = false; }; }, [gl, plane, invalidate]);
  return null;
}

/** Tap two points to measure between them; heights and level distances are given too. */
export function Measure({ children, active, onMeasure }: { children: React.ReactNode; active: boolean; onMeasure: (m: { m: number; level: number; rise: number } | null) => void }) {
  const [pts, setPts] = useState<THREE.Vector3[]>([]); const invalidate = useThree((s) => s.invalidate);
  useEffect(() => { if (!active) { setPts([]); onMeasure(null); } }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  const tap = (e: ThreeEvent<MouseEvent>) => {
    if (!active || e.delta > 6) return; e.stopPropagation(); const p = e.point.clone(); const next = pts.length === 1 ? [pts[0]!, p] : [p]; setPts(next); invalidate();
    if (next.length === 2) { const [a, b] = next as [THREE.Vector3, THREE.Vector3]; onMeasure({ m: a.distanceTo(b), level: Math.hypot(a.x - b.x, a.z - b.z), rise: Math.abs(a.y - b.y) }); } else onMeasure(null);
  };
  const line = useMemo(() => (pts.length === 2 ? pts.map((p) => [p.x, p.y, p.z] as [number, number, number]) : null), [pts]);
  return (
    <>
      <group onClick={active ? tap : undefined}>{children}</group>
      {pts.map((p, i) => <mesh key={i} position={p} renderOrder={9}><sphereGeometry args={[0.07, 14, 10]} /><meshBasicMaterial color="#e2571c" depthTest={false} transparent toneMapped={false} /></mesh>)}
      {line && <Line points={line} color="#e2571c" lineWidth={3} depthTest={false} renderOrder={9} />}
    </>
  );
}
