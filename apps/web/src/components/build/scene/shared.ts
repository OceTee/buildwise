'use client';
import type { Design, Plot, ServiceSystem } from '@bw/domain';
import { useMemo } from 'react';

export type View = 'outside' | number; // a storey number shows that floor's plan with everything above removed

export const PALETTE = {
  light: { ground: '#d9e3cf', plot: '#e9dfcc', boundary: '#5b4636', envelope: '#c2410c', road: '#3f3f46', slab: '#cfccc6', wallExt: '#f4efe7', wallInt: '#fbf9f5', glass: '#8fb8d8', door: '#7a4a2a', pad: '#a8a29e' },
  dark: { ground: '#1d2a1f', plot: '#3a3328', boundary: '#e7d7c2', envelope: '#fb7a2c', road: '#18181b', slab: '#57534e', wallExt: '#e7e1d6', wallInt: '#d6d0c4', glass: '#5b8db5', door: '#8a5a37', pad: '#44403c' },
};

export function useReducedMotion() {
  return useMemo(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
}

export const toScene = (plot: Plot) => (x: number, y: number) => [x - plot.widthM / 2, plot.depthM / 2 - y] as const;

export const typeOfBrief = (d: Design): string | undefined => {
  const t = (d.brief as { type?: unknown }).type;
  return typeof t === 'string' ? t : undefined;
};

/** Colours close to the usual convention for pipes and services. */
export const SYSTEM_COLOUR: Record<ServiceSystem, string> = { cooling: '#0fb5c9', air: '#8f7be0', cold: '#2f7fe0', hot: '#e0453a', waste: '#8a5a32', rain: '#3fae7c', power: '#e08a1e', light: '#e8c51f', fire: '#d9272d' };

