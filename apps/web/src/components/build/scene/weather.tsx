'use client';
import { useFrame, useThree } from '@react-three/fiber';
import { stepWetness, sway, type Environment } from '@bw/domain';
import { useEffect, useRef } from 'react';
import { keepBusy } from './director';
import { WET } from './materials';
import { BREEZE } from './plants';
import { useReducedMotion } from './shared';

/**
 * One environment for the whole scene. The same wind leans the trees, ripples the pool and pushes loose things; the same
 * rain wets the ground and dries off it again. `hurry` runs the wetting and drying faster than life, so it can be seen.
 */
export function Weather({ env, frontBearing, hurry = 12, onWet }: { env: Environment; frontBearing: number; hurry?: number; onWet?: (w: number) => void }) {
  const gl = useThree((s) => s.gl); const invalidate = useThree((s) => s.invalidate); const reduce = useReducedMotion(); const last = useRef(0); const told = useRef(-1); const cb = useRef(onWet); cb.current = onWet;
  useEffect(() => {
    const s = sway({ flex: 0.85, size: { x: 4, y: 4, z: 6 } }, env); const a = ((env.windFrom - frontBearing) * Math.PI) / 180;
    // The wind blows away from where it comes from; plan y runs into the scene.
    BREEZE.lean.value.set(Math.sin(a) * s.lean, -Math.cos(a) * s.lean); invalidate();
  }, [env, frontBearing, invalidate]);
  useEffect(() => () => { BREEZE.lean.value.set(0, 0); WET.value = 0; }, []);
  useEffect(() => { if (reduce) { WET.value = env.rainMmH > 0 ? 1 : 0; cb.current?.(WET.value); invalidate(); } }, [env.rainMmH, reduce, invalidate]);
  useFrame(() => {
    if (reduce) return; const now = performance.now(); const dt = Math.min(0.1, (now - last.current) / 1000); last.current = now;
    BREEZE.time.value += dt; WET.value = stepWetness({ ...env, wetness: WET.value }, dt * hurry);
    if (Math.abs(WET.value - told.current) > 0.04) { told.current = WET.value; cb.current?.(WET.value); }
    keepBusy(gl, 80); invalidate();
  });
  return null;
}
