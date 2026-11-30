'use client';
import { useEffect, useMemo } from 'react';
import type * as THREE from 'three';
import type { Design } from '@bw/domain';
import { furnitureMaterials, furnitureOf } from './scene/furniture';

/** The furniture, floors and fittings of one storey, one mesh per material. */
export function FurnishedFloor({ design, floor, lit = false, ceiling = true, ghost = false, clip = null }: { design: Design; floor: number; lit?: boolean; ceiling?: boolean; ghost?: boolean; clip?: THREE.Plane | null }) {
  const parts = useMemo(() => furnitureOf(design, floor, ceiling), [design, floor, ceiling]);
  const mats = useMemo(() => { const m = furnitureMaterials(lit); if (ghost) for (const x of Object.values(m)) { x.transparent = true; x.opacity = 0.16; x.depthWrite = false; } if (clip) for (const x of Object.values(m)) { x.clippingPlanes = [clip]; x.clipShadows = true; } return m; }, [lit, ghost, clip]);
  useEffect(() => () => { for (const p of parts) p.geo.dispose(); }, [parts]);
  useEffect(() => () => { for (const m of Object.values(mats)) m.dispose(); }, [mats]);
  return (
    <group position={[0, (floor === 0 ? design.slabM : 0) + 0.004, 0]} name="Furnished floor">
      {parts.map((p) => <mesh key={p.stuff} geometry={p.geo} material={mats[p.stuff]} castShadow={!ghost && p.stuff !== 'glass' && !p.stuff.startsWith('floor')} receiveShadow />)}
    </group>
  );
}
