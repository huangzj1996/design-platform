import type { DesignDocument } from '@design-ai/design-schema';
import type { TaskInput } from '@design-ai/mcp-server';

export const TASK_REQUEST = 'design-ai:task-request';
export const TASK_RESPONSE = 'design-ai:task-response';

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
  | { command: 'end-task'; documentId?: string; sessionId?: string }
);

export type TaskResult =
  | { error: string }
  | { binding: TaskBinding; revision: number };
export type TaskResponse = Pick<
  TaskRequest,
  'requestId' | 'command' | 'windowId' | 'taskId'
> &
  TaskResult;
