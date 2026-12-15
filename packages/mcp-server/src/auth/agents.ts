import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { CommittedSnapshot } from '../contracts/editor';
import type { TaskSession } from '../contracts/tasks';
import { TaskBatches } from '../tasks/batches';
import { TaskReview } from '../review/task';
import type { ReviewContext } from '../review/scene';

export type AgentToolCall = {
  id: string;
  name: string;
  args: unknown;
} & (
  | { status: 'running' }
  | {
      status: 'completed' | 'failed';
      durationMs: number;
      result?: unknown;
      error?: string;
      png?: string;
    }
);

/** The editor owns the lock and idle deadline for this exact session. */
export interface AgentTask {
  taskId: string;
  session: TaskSession;
  read(): Promise<Omit<CommittedSnapshot, 'selection'> & { filePath: string }>;
  isActive(): boolean;
  onActivity(): void;
  onTool?(call: AgentToolCall): void;
  review?: ReviewContext;
}

export interface AgentGrant {
  task: AgentTask;
  batches: TaskBatches;
  review: TaskReview;
  isActive(): boolean;
}

export class AgentAccess {
  private readonly grants = new Map<string, AgentGrant>();

  issue(task: AgentTask) {
    for (const grant of this.grants.values()) {
      if (grant.task.taskId === task.taskId) throw new Error('DOCUMENT_BUSY');
    }
    if (!task.isActive()) throw new Error('TASK_INACTIVE');
    const token = randomBytes(32).toString('base64url');
    const isActive = () => this.grants.has(token) && task.isActive();
    const review = new TaskReview(task, isActive);
    this.grants.set(token, {
      task,
      batches: new TaskBatches(),
      isActive,
      review,
    });
    return {
      token,
      report: () => review.report(),
      rememberUnfinished: review.rememberUnfinished.bind(review),
      revoke: () => {
        this.grants.delete(token);
      },
    };
  }

  authenticate(token: Buffer) {
    for (const [key, grant] of this.grants) {
      if (
        key.length === token.length &&
        timingSafeEqual(token, Buffer.from(key))
      ) {
        if (grant.isActive()) return grant;
        this.grants.delete(key);
        return;
      }
    }
  }

  close() {
    this.grants.clear();
  }
}
