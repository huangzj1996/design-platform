import type { DesignDocument } from '@design-ai/design-schema';
import type { DesignOperationResponse } from '@design-ai/design-tools';
import type { TaskInput } from '@design-ai/mcp-server';

export const TASK_REQUEST = 'design-ai:task-request';
export const TASK_RESPONSE = 'design-ai:task-response';
export const TASK_CAN_PUBLISH = 'design-ai:task-can-publish';

export interface TaskBinding {
  windowId: string;
  taskId: string;
  documentId: string;
  sessionId: string;
}

export type TaskRequest = {
  requestId: string;
  windowId: string;
  taskId: string;
} & (
  | ({
      command: 'begin-task';
      documentId?: string;
      sessionId?: string;
      document?: DesignDocument;
    } & TaskInput)
  | ({ command: 'batch-design'; operations: unknown[] } & TaskBinding)
  | { command: 'end-task'; documentId?: string; sessionId?: string }
);

export type TaskResult =
  | { error: string }
  | { binding: TaskBinding; revision: number; batch?: DesignOperationResponse };
export type TaskResponse = Pick<
  TaskRequest,
  'requestId' | 'command' | 'windowId' | 'taskId'
> &
  TaskResult;
