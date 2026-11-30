'use client';
import { Line } from '@react-three/drei';
import type { Plot } from '@bw/domain';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { fbm, vnoise } from './geometry';
import { PALETTE, toScene } from './shared';

export function Site({ plot, setbacks, dark, empty }: { plot: Plot; setbacks: { front: number; side: number; rear: number }; dark: boolean; empty: boolean }) {
  const c = dark ? PALETTE.dark : PALETTE.light;
  const at = toScene(plot);
  const W = plot.widthM; const D = plot.depthM;
  const corners: [number, number][] = [[0, 0], [W, 0], [W, D], [0, D]];
  const boundary = [...corners, corners[0]!].map(([x, y]) => { const [X, Z] = at(x, y); return new THREE.Vector3(X, 0.06, Z); });
  const env = [[setbacks.side, setbacks.front], [W - setbacks.side, setbacks.front], [W - setbacks.side, D - setbacks.rear], [setbacks.side, D - setbacks.rear], [setbacks.side, setbacks.front]]
    .map(([x, y]) => { const [X, Z] = at(x!, y!); return new THREE.Vector3(X, 0.07, Z); });
  const size = Math.max(W, D) * 4;
  const roadDepth = 7;
  const lawn = useMemo(() => !empty ? null : grassPlane(W, D, dark ? '#3f5c38' : '#70964b', 0.24, 1.1, false), [W, D, dark, empty]);
  useEffect(() => () => lawn?.dispose(), [lawn]);
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, lawn ? -0.65 : -0.02, 0]} receiveShadow>
        <planeGeometry args={[size, size]} />
        <meshStandardMaterial color={lawn ? (dark ? '#202420' : '#e8e3da') : c.ground} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.01, D / 2 + roadDepth / 2 + 0.5]} receiveShadow>
        <planeGeometry args={[lawn ? W + 14 : size, roadDepth]} />
        <meshStandardMaterial color={c.road} />
      </mesh>
      {lawn ? <>
        <mesh position={[0, -0.3, 0]} castShadow receiveShadow>
          <boxGeometry args={[W, 0.6, D]} />
          <meshStandardMaterial color={dark ? '#4d3b2c' : '#87694c'} />
        </mesh>
        <mesh geometry={lawn} rotation-x={-Math.PI / 2} position={[0, 0.02, 0]} receiveShadow>
          <meshStandardMaterial vertexColors />
        </mesh>
        {Array.from({ length: Math.floor((W + 12) / 4) }, (_, i) => (
          <mesh key={i} rotation-x={-Math.PI / 2} position={[i * 4 - W / 2 - 4, 0.01, D / 2 + 4]}>
            <planeGeometry args={[1.8, 0.1]} />
            <meshStandardMaterial color="#e8e4d9" />
          </mesh>
        ))}
      </> : <>
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.02, 0]} receiveShadow>
          <planeGeometry args={[W, D]} />
          <meshStandardMaterial color={c.plot} />
        </mesh>
        <gridHelper args={[Math.ceil(Math.max(W, D)), Math.ceil(Math.max(W, D)), dark ? '#4a4237' : '#d6cab5', dark ? '#3d362d' : '#e0d5c2']} position={[0, 0.03, 0]} />
      </>}
      <Line points={boundary} color={c.boundary} lineWidth={2.5} />
      <Line points={env} color={c.envelope} lineWidth={1.5} dashed dashSize={0.6} gapSize={0.4} />
      {corners.map(([x, y]) => { const [X, Z] = at(x, y); return (
        <mesh key={`${x},${y}`} position={[X, 0.25, Z]} castShadow>
          <cylinderGeometry args={[0.12, 0.12, 0.5, 12]} />
          <meshStandardMaterial color={c.boundary} />
        </mesh>
      ); })}
    </group>
  );
}


/** A ground plane with gently varying grass colour; with `fade` the variation dies out at the edges into the base colour. */
function grassPlane(w: number, d: number, base: string, amp: number, cell: number, fade: boolean) {
  const sw = Math.min(160, Math.max(4, Math.ceil((w / cell) * 4))); const sd = Math.min(160, Math.max(4, Math.ceil((d / cell) * 4)));
  const g = new THREE.PlaneGeometry(w, d, sw, sd);
  const pos = g.attributes.position!;
  const col = new Float32Array(pos.count * 3);
  const c0 = new THREE.Color(base); const dry = new THREE.Color('#b3a866'); const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    let k = 1;
    if (fade) k = Math.min(1, Math.min(w / 2 - Math.abs(x), d / 2 - Math.abs(y)) / (0.2 * Math.min(w, d)));
    const n = fbm(x / cell, y / cell) * k; const n2 = Math.max(0, vnoise(x / (cell * 2.7) + 17, y / (cell * 2.7) + 4)) * k;
    c.copy(c0).multiplyScalar(1 + amp * n).lerp(dry, 0.35 * n2);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
