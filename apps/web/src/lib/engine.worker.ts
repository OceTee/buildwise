import { TASKS, type TaskName } from './engine-tasks';

self.onmessage = (e: MessageEvent<{ id: number; task: TaskName; args: unknown }>) => {
  const { id, task, args } = e.data;
  // Progress (a page of options drawing) goes back as it happens; the result last.
  try { self.postMessage({ id, result: (TASKS[task] as (a: unknown, p: (x: unknown) => void) => unknown)(args, (progress) => self.postMessage({ id, progress })) }); }
  catch (err) { self.postMessage({ id, error: String(err) }); }
};
