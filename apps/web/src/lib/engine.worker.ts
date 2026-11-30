import { TASKS, type TaskName } from './engine-tasks';

self.onmessage = (e: MessageEvent<{ id: number; task: TaskName; args: unknown }>) => {
  const { id, task, args } = e.data;
  try { self.postMessage({ id, result: (TASKS[task] as (a: unknown) => unknown)(args) }); }
  catch (err) { self.postMessage({ id, error: String(err) }); }
};
