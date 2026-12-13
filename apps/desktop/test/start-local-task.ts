import { act, type RefObject } from 'react';
import type { StartLocalTask } from '../src/electron-render/App';

export async function startLocalTask(
  ref: RefObject<StartLocalTask | null>,
  ...args: Parameters<StartLocalTask>
) {
  const task = await act(async () => ref.current!(...args));
  if (!task.ok) throw new Error(task.error.message);
  return task;
}
