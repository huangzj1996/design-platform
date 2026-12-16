import type { DesignDocument } from '@design-ai/design-schema';
import type {
  DesignOperationResponse,
  RepairScope,
  AssignmentScope,
} from '@design-ai/design-tools';
import type { TaskInput } from '@design-ai/mcp-server';
import type { EditorSessionTarget } from './editor';

export const TASK_REQUEST = 'design-ai:task-request';
export const TASK_RESPONSE = 'design-ai:task-response';
export const TASK_CAN_PUBLISH = 'design-ai:task-can-publish';

export interface TaskBinding extends EditorSessionTarget {
  taskId: string;
  assignmentId?: string;
}

// Begin may open a new tab. Timeout cleanup may precede its binding reply.
type UnboundTask = Pick<TaskBinding, 'windowId' | 'taskId'> &
  Partial<Pick<EditorSessionTarget, 'documentId' | 'sessionId'>>;

export type BeginTaskPayload = TaskInput &
  UnboundTask & {
    document?: DesignDocument;
    linkIdentity?: string;
  };

export type TaskRequest = {
  requestId: string;
} & (
  | { command: 'begin-task'; payload: BeginTaskPayload }
  | {
      command: 'batch-design';
      payload: TaskBinding & {
        operations: unknown[];
        repair?: RepairScope;
        assignment?: AssignmentScope;
      };
    }
  | { command: 'end-task'; payload: UnboundTask }
);

export type TaskResult =
  | { error: string }
  | {
      binding: TaskBinding;
      revision: number;
      batch?: DesignOperationResponse & {
        addedRoots?: string[];
        movedIds?: string[];
      };
    };
export type TaskResponse = Pick<TaskRequest, 'requestId' | 'command'> &
  Pick<TaskBinding, 'windowId' | 'taskId'> &
  TaskResult;
