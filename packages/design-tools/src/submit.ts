import type { EditorSession, EditorSnapshot } from '@design-ai/editor-core';
import { prepareBatch, publishBatch } from './batch';
import { validateDesignOperationRequest } from './request';
import { designOperationFailure } from './response';

export interface DesignTaskBinding {
  readonly windowId: string;
  readonly sessionId: string;
  readonly taskId: string;
  readonly scope: 'document';
  readonly session: EditorSession;
}

export type ActiveTaskLookup = (
  windowId: string,
  sessionId: string,
) => DesignTaskBinding | undefined;

/** Create once per task. Only the host can supply or resolve the binding. */
export function createDesignBatchSubmitter(
  binding: DesignTaskBinding,
  activeTask: ActiveTaskLookup,
  onCommit?: (snapshot: EditorSnapshot) => void,
) {
  const { windowId, sessionId, taskId, scope, session } = binding;
  function isActive() {
    const current = activeTask(windowId, sessionId);
    return (
      current?.session === session &&
      current.windowId === windowId &&
      current.sessionId === sessionId &&
      current.taskId === taskId &&
      current.scope === scope &&
      scope === 'document'
    );
  }

  function inactive(revision: number) {
    return designOperationFailure(revision, {
      code: 'TASK_INACTIVE',
      message: '设计稿会话或任务已失效',
    });
  }

  let queue = Promise.resolve();
  return (input: unknown) => {
    const parsed = validateDesignOperationRequest(input);
    const result = queue
      .then(() => {
        if (!isActive()) return inactive(session.getSnapshot().revision);
        return prepareBatch(session.getSnapshot(), parsed);
      })
      .then((batch) => {
        if ('success' in batch) return batch;
        if (!isActive()) return inactive(batch.revision);
        const response = publishBatch(session, batch);
        if (response.success && response.revision !== batch.revision) {
          onCommit?.(session.getSnapshot());
        }
        return response;
      });
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}
