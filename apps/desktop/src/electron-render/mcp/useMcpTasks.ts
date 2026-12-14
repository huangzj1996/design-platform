import { useEffectEvent, useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import type {
  TaskBinding,
  TaskRequest,
  TaskResult,
} from '../../electron-preload/tasks';
import type { StartLocalTask } from '../App';
import { projectPath, type WorkspaceState } from '../workspace';

type RunningTask = {
  binding: TaskBinding;
  clientName: string;
  task: Extract<ReturnType<StartLocalTask>, { ok: true }>;
};

export function useMcpTasks(
  windowId: string,
  ready: boolean,
  workspace: WorkspaceState,
  start: StartLocalTask,
  open: (request: Extract<TaskRequest, { command: 'begin-task' }>) => void,
) {
  const [running, setRunning] = useState(new Map<string, RunningTask>());
  const receive = useEffectEvent(
    async (request: TaskRequest): Promise<TaskResult> => {
      const inactive = { error: 'TASK_INACTIVE' };
      if (windowId !== request.windowId) return inactive;
      const { taskId, documentId, sessionId } = request;
      if (request.command !== 'begin-task') {
        const entry = Array.from(running.values()).find(
          (item) => item.binding.taskId === taskId,
        );
        if (
          !entry ||
          (documentId && documentId !== entry.binding.documentId) ||
          (sessionId && sessionId !== entry.binding.sessionId)
        )
          return inactive;
        if (request.command === 'batch-design') {
          const batch = await entry.task.submit({
            operations: request.operations,
          });
          return { binding: entry.binding, revision: batch.revision, batch };
        }
        entry.task.complete();
        return { binding: entry.binding, revision: entry.task.startRevision };
      }
      const { filePath, scope, clientName } = request;
      const project = workspace.projects.find(
        (tab) => projectPath(tab) === filePath,
      );
      if (
        project?.id !== documentId ||
        (project?.state.sessionId ?? undefined) !== sessionId
      )
        return inactive;
      if (!sessionId) open(request);
      const target = start.targetFor(filePath);
      if (!target || (sessionId && sessionId !== target.sessionId))
        return inactive;
      const binding = { ...target, taskId };
      const task = start(
        { taskId, targets: scope, target, maxCreatedPerBatch: 500 },
        async () => {
          if (!(await window.designAi?.canPublishTask(binding)))
            throw new Error('TASK_INACTIVE');
        },
      );
      if (!task.ok)
        return { error: task.error.code + ' ' + task.error.message };
      task.signal.addEventListener(
        'abort',
        () => {
          setRunning((current) => {
            if (current.get(target.documentId)?.binding.taskId !== taskId)
              return current;
            const next = new Map(current);
            next.delete(target.documentId);
            return next;
          });
        },
        { once: true },
      );
      flushSync(() =>
        setRunning((current) =>
          new Map(current).set(target.documentId, {
            binding,
            clientName,
            task,
          }),
        ),
      );
      return { binding, revision: task.startRevision };
    },
  );
  useLayoutEffect(() => {
    if (ready)
      return window.designAi?.onTaskRequest?.((request) => receive(request));
  }, [ready]);
  return running;
}
