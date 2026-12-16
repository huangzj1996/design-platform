import { useEffectEvent, useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import type {
  BeginTaskPayload,
  TaskBinding,
  TaskRequest,
  TaskResult,
} from '../../electron-preload/tasks';
import type { StartLocalTask } from '../App';
import {
  activeProjectOf,
  projectPath,
  type WorkspaceState,
} from '../workspace';

type RunningTask = {
  binding: TaskBinding;
  clientName: string;
  agent: boolean;
  task: Extract<ReturnType<StartLocalTask>, { ok: true }>;
};

export function useMcpTasks(
  windowId: string,
  ready: boolean,
  workspace: WorkspaceState,
  start: StartLocalTask,
  open: (payload: BeginTaskPayload) => void,
  flush: (id: string) => Promise<unknown> | undefined,
) {
  const [running, setRunning] = useState(new Map<string, RunningTask>());

  function acquire(binding: TaskBinding, external?: BeginTaskPayload) {
    const { taskId, documentId } = binding;
    const task = start(
      {
        taskId,
        targets: external?.scope ?? 'document',
        ...(external && { target: binding }),
        maxCreatedPerBatch: 500,
      },
      async (_, assignmentId) => {
        const api = window.designAi;
        const permission = assignmentId
          ? { ...binding, assignmentId }
          : binding;
        if (
          !api ||
          !(await api.canPublishTask(permission)) ||
          !api.confirmExternalWrite(permission)
        ) {
          if (assignmentId) return false;
          throw new Error('TASK_INACTIVE');
        }
      },
    );
    if (!task.ok) return task;
    task.signal.addEventListener(
      'abort',
      () => {
        setRunning((current) => {
          if (current.get(documentId)?.binding.taskId !== taskId)
            return current;
          const next = new Map(current);
          next.delete(documentId);
          return next;
        });
      },
      { once: true },
    );
    const entry = {
      binding,
      agent: !external,
      clientName: external?.clientName ?? '内置 Agent',
      task,
    };
    flushSync(() =>
      setRunning((current) => new Map(current).set(documentId, entry)),
    );
    return { ok: true, ...entry } as const;
  }

  function beginAgent() {
    const project = activeProjectOf(workspace);
    const { session, sessionId } = project?.state ?? {};
    if (!ready || !project || !session || !sessionId)
      return { error: '设计稿尚未加载完成' } as const;
    const result = acquire({
      windowId,
      documentId: project.id,
      sessionId,
      taskId: crypto.randomUUID(),
    });
    if (!result.ok) return { error: result.error.message } as const;
    return { ...result, session };
  }

  const receive = useEffectEvent(
    async ({ command, payload }: TaskRequest): Promise<TaskResult> => {
      const inactive = { error: 'TASK_INACTIVE' };
      if (windowId !== payload.windowId) return inactive;
      const { taskId, documentId, sessionId } = payload;
      if (command !== 'begin-task') {
        const entry = Array.from(running.values()).find(
          (item) => item.binding.taskId === taskId,
        );
        if (
          !entry ||
          (documentId && documentId !== entry.binding.documentId) ||
          (sessionId && sessionId !== entry.binding.sessionId)
        )
          return inactive;
        if (command === 'batch-design') {
          const batch = await entry.task.submit(
            { operations: payload.operations },
            payload.repair,
            payload.assignment,
          );
          return { binding: entry.binding, revision: batch.revision, batch };
        }
        if (entry.task.hasLinkedSessions) await flush(entry.binding.documentId);
        entry.task.complete();
        return { binding: entry.binding, revision: entry.task.startRevision };
      }
      const { filePath } = payload;
      const project = workspace.projects.find(
        (tab) => projectPath(tab) === filePath,
      );
      if (
        project?.id !== documentId ||
        (project?.state.sessionId ?? undefined) !== sessionId
      )
        return inactive;
      if (!sessionId) open(payload);
      const target = start.targetFor(filePath);
      if (!target || (sessionId && sessionId !== target.sessionId))
        return inactive;
      const binding = { ...target, taskId };
      const result = acquire(binding, payload);
      if (!result.ok)
        return { error: result.error.code + ' ' + result.error.message };
      return { binding, revision: result.task.startRevision };
    },
  );
  useLayoutEffect(() => {
    if (ready)
      return window.designAi?.onTaskRequest?.((request) => receive(request));
  }, [ready]);
  return { running, beginAgent };
}
