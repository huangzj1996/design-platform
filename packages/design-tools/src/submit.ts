import type { EditorSnapshot } from '@design-ai/editor-core';
import { prepareBatch, publishBatch, type RepairScope } from './batch';
import { validateDesignOperationRequest } from './request';
import { designOperationFailure } from './response';
import { invalidReference, type DesignTaskBinding } from './scope';

export type ActiveTaskLookup = (
  windowId: string,
  sessionId: string,
) => DesignTaskBinding | undefined;

/** Create once per task. Only the host can supply or resolve the binding. */
export function createDesignBatchSubmitter(
  binding: DesignTaskBinding,
  activeTask: ActiveTaskLookup,
  onCommit?: (snapshot: EditorSnapshot) => void,
  {
    writer,
    beforePublish,
  }: {
    writer?: symbol;
    beforePublish?: () => Promise<void>;
  } = {},
) {
  const { windowId, sessionId, taskId, scope, session, bodyReferences } =
    binding;
  function isActive() {
    const current = activeTask(windowId, sessionId);
    return (
      current?.session === session &&
      current.windowId === windowId &&
      current.sessionId === sessionId &&
      current.taskId === taskId &&
      current.scope === scope &&
      current.bodyReferences === bodyReferences
    );
  }

  function inactive(revision: number) {
    return designOperationFailure(revision, {
      code: 'TASK_INACTIVE',
      message: '设计稿会话或任务已失效',
    });
  }

  let queue = Promise.resolve();
  let authorized:
    { round: number; identities: Map<string, symbol | undefined> } | undefined;
  return (input: unknown, repair?: RepairScope) => {
    const parsed = validateDesignOperationRequest(input);
    const result = queue
      .then(() => {
        if (!isActive()) return inactive(session.getSnapshot().revision);
        for (const { id, identity } of bodyReferences ?? []) {
          if (session.elementIdentity(id) !== identity) {
            return designOperationFailure(
              session.getSnapshot().revision,
              invalidReference(id),
            );
          }
        }
        const roots =
          scope === 'document'
            ? scope
            : new Set(
                scope
                  .filter(
                    ({ id, identity }) =>
                      session.elementIdentity(id) === identity,
                  )
                  .map(({ id }) => id),
              );
        if (repair) {
          if (!authorized || authorized.round !== repair.round)
            authorized = {
              round: repair.round,
              identities: new Map(
                repair.elementIds.map((id) => [
                  id,
                  session.elementIdentity(id),
                ]),
              ),
            };
          const { identities } = authorized;
          repair = {
            ...repair,
            elementIds: repair.elementIds.filter(
              (id) =>
                identities.has(id) &&
                identities.get(id) === session.elementIdentity(id),
            ),
          };
        }
        return prepareBatch(
          session.getSnapshot(),
          parsed,
          roots,
          binding.maxCreatedPerBatch,
          repair,
        );
      })
      .then(async (batch) => {
        if (!('success' in batch) && beforePublish && isActive()) {
          try {
            await beforePublish();
          } catch (error) {
            if (!isActive()) return inactive(batch.revision);
            throw error;
          }
        }
        if (!isActive()) return inactive(batch.revision);
        if ('success' in batch) return batch;
        const response = publishBatch(session, batch, writer);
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
