import type { DesignDocument } from '@design-ai/design-schema';

export interface TaskInput {
  taskId: string;
  filePath: string;
  clientName: string;
  scope: 'document' | string[];
}

/** A handle to one particular writer, never the current tab or current writer. */
export interface TaskSession {
  revision: number;
  end(): Promise<void>;
}

export type BeginTask = (
  input: TaskInput,
  load: () => Promise<DesignDocument>,
  onFinish: () => void,
) => Promise<TaskSession>;
