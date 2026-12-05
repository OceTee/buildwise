'use client';
import { useEffect } from 'react';
import type { JourneyEvent } from '@bw/domain';
import { track } from '@/lib/track';

/** Counts a journey event once when the page has loaded (idle time, so it never slows the page). */
export function TrackEvent({ name }: { name: JourneyEvent }) {
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback) { const id = w.requestIdleCallback(() => track(name)); return () => w.cancelIdleCallback?.(id); }
    const t = window.setTimeout(() => track(name), 1500);
    return () => window.clearTimeout(t);
  }, [name]);
  return null;
}
