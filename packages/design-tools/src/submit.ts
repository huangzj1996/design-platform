import type { EditorSnapshot } from '@design-ai/editor-core';
import {
  prepareBatch,
  publishBatch,
  type RepairScope,
  type AssignmentScope,
} from './batch';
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
    beforePublish?: (assignmentId?: string) => Promise<void | boolean>;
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
  const assignments = new Map<
    string,
    { direct: Map<string, symbol>; frames: Map<string, symbol> }
  >();
  const bindIds = (ids: string[] = []) => {
    const bound = new Map<string, symbol>();
    for (const id of ids) {
      const identity = session.elementIdentity(id);
      if (identity) bound.set(id, identity);
    }
    return bound;
  };
  const liveIds = (ids: Map<string, symbol>) =>
    [...ids]
      .filter(([id, identity]) => session.elementIdentity(id) === identity)
      .map(([id]) => id);
  return (
    input: unknown,
    repair?: RepairScope,
    assignment?: AssignmentScope,
  ) => {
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
        if (assignment) {
          const { assignmentId } = assignment;
          let bound = assignments.get(assignmentId);
          if (!bound) {
            bound = {
              direct: bindIds(assignment.elementIds),
              frames: bindIds(assignment.frameIds),
            };
            assignments.set(assignmentId, bound);
          }
          assignment = {
            ...assignment,
            elementIds: liveIds(bound.direct),
            frameIds: liveIds(bound.frames),
          };
        }
        return prepareBatch(
          session.getSnapshot(),
          parsed,
          roots,
          binding.maxCreatedPerBatch,
          repair,
          assignment,
        );
      })
      .then(async (batch) => {
        if (!('success' in batch) && beforePublish && isActive()) {
          try {
            if ((await beforePublish(assignment?.assignmentId)) === false)
              return inactive(batch.revision);
          } catch (error) {
            if (!isActive()) return inactive(batch.revision);
            throw error;
          }
        }
        if (!isActive()) return inactive(batch.revision);
        if ('success' in batch) return batch;
        // A worker allowed to add independent top-level content also owns its
        // new roots while running. This includes moves out of an assigned frame.
        const previousRoots = assignment?.insertAtRoot
          ? new Set(session.getSnapshot().document.children.map(({ id }) => id))
          : undefined;
        const response = publishBatch(session, batch, writer);
        if (response.success && response.revision !== batch.revision) {
          if (assignment) {
            const bound = assignments.get(assignment.assignmentId)!;
            for (const id of batch.fresh) {
              const identity = session.elementIdentity(id);
              if (!identity) continue;
              bound.direct.set(id, identity);
              bound.frames.set(id, identity);
            }
          }
          onCommit?.(session.getSnapshot());
          if (repair && batch.moved.size)
            return { ...response, movedIds: [...batch.moved] };
          if (previousRoots) {
            const addedRoots = batch.document.children
              .map(({ id }) => id)
              .filter((id) => !previousRoots.has(id));
            if (addedRoots.length) return { ...response, addedRoots };
          }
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
