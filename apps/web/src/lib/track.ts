'use client';
import type { JourneyEvent } from '@bw/domain';

/**
 * Counts one step of the journey (`POST /v1/events`): fire and forget, never awaited, never retried, nothing personal
 * sent. The API keeps one anonymous row per event per device per day and ignores staff sessions.
 */
export function track(name: JourneyEvent): void {
  try {
    void fetch('/api/v1/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }), keepalive: true, credentials: 'same-origin' }).catch(() => undefined);
  } catch { /* analytics never break the page */ }
}
