import type { DesignDocument } from '@design-ai/design-schema';
import type {
  DesignOperationResponse,
  RepairScope,
  AssignmentScope,
} from '@design-ai/design-tools';

export interface TaskInput {
  taskId: string;
  filePath: string;
  clientName: string;
  scope: 'document' | string[];
}

/** A handle to one particular writer, never the current tab or current writer. */
export interface TaskSession {
  revision: number;
  submit(
    operations: unknown[],
    repair?: RepairScope,
    assignment?: AssignmentScope,
  ): Promise<
    DesignOperationResponse & { addedRoots?: string[]; movedIds?: string[] }
  >;
  end(): Promise<void>;
}

export type BeginTask = (
  input: TaskInput,
  load: () => Promise<DesignDocument>,
  onFinish: () => void,
  canPublish: () => boolean,
) => Promise<TaskSession>;
