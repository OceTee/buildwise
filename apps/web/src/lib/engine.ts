import type { TaskName, Tasks } from './engine-tasks';

/**
 * The design engine in a worker, so the page stays smooth while it tries hundreds of houses. Where workers are not
 * available (or one fails) the same work runs on the page instead.
 */
let worker: Worker | null | undefined; let next = 0;
const waiting = new Map<number, { resolve: (v: unknown) => void; retry: () => void; progress?: (p: unknown) => void }>();
function start(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string; progress?: unknown }>) => {
      const w = waiting.get(e.data.id); if (!w) return;
      if ('progress' in e.data && !('result' in e.data)) { w.progress?.(e.data.progress); return; }
      waiting.delete(e.data.id);
      if (e.data.error) w.retry(); else w.resolve(e.data.result);
    };
    worker.onerror = () => { worker?.terminate(); worker = null; const all = [...waiting.values()]; waiting.clear(); all.forEach((w) => w.retry()); };
  } catch { worker = null; }
  return worker;
}
/** Starts the worker ahead of its first job. */
export function warmEngine() { if (typeof window !== 'undefined') start(); }
export function engine<K extends TaskName>(task: K, args: Parameters<Tasks[K]>[0], progress?: (p: unknown) => void): Promise<ReturnType<Tasks[K]>> {
  return new Promise((resolve, reject) => {
    const here = () => { import('./engine-tasks').then(({ TASKS }) => resolve((TASKS[task] as (a: unknown, p?: (x: unknown) => void) => unknown)(args, progress) as ReturnType<Tasks[K]>)).catch(reject); };
    const w = start(); if (!w) { here(); return; }
    const id = ++next; waiting.set(id, { resolve: resolve as (v: unknown) => void, retry: here, ...(progress ? { progress } : {}) });
    try { w.postMessage({ id, task, args }); } catch { waiting.delete(id); here(); }
  });
}
