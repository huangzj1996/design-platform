import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { AssignmentScope } from '@design-ai/design-tools';
import type { Delegation } from '../tools/collaboration';
import type { CommittedSnapshot } from '../contracts/editor';
import type { TaskSession } from '../contracts/tasks';
import { TaskBatches } from '../tasks/batches';
import { TaskReview } from '../review/task';
import type { ReviewContext } from '../review/scene';
import { TurnMessages } from './messages';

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
export type IssueWorker = (
  scope: AssignmentScope,
  hooks: Pick<AgentTask, 'isActive' | 'onActivity' | 'onTool'>,
) => { token: string; revoke(): Promise<void> };

/** Validate and grant in the same serialized step as a fresh delegation. */
export type Revalidate = (start: (issue: IssueWorker) => void) => Promise<void>;

export interface Collaboration {
  sanitizeText(text: string, token: string): string;
  delegate(
    input: Delegation,
    issue: IssueWorker,
    revalidate: Revalidate,
  ): Record<string, unknown>;
  receive(subtaskId: string, waitMs?: number): Promise<Record<string, unknown>>;
  busy(): boolean;
  allCompleted(): boolean;
}

export interface AgentTask {
  collaboration?: Collaboration;
  taskId: string;
  session: TaskSession;
  read(): Promise<Omit<CommittedSnapshot, 'selection'> & { filePath: string }>;
  isActive(): boolean;
  onActivity(): void;
  onTool?(call: AgentToolCall): void;
  review?: ReviewContext;
}

export type AgentGrant = {
  task: AgentTask;
  review: TaskReview;
  isActive(): boolean;
} & (
  | { role: 'coordinator'; issueWorker: IssueWorker; messages?: TurnMessages }
  | { role: 'designer'; batches: TaskBatches }
  | {
      role: 'worker';
      batches: TaskBatches;
      scope: AssignmentScope;
      messages: ReturnType<TurnMessages['open']>;
    }
);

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
    const children = new Set<string>();
    const { collaboration } = task;
    const messages =
      collaboration && !review.readOnly
        ? new TurnMessages((text) => collaboration.sanitizeText(text, token))
        : undefined;
    const issueWorker: IssueWorker = (scope, hooks) => {
      if (!isActive() || !collaboration || !messages)
        throw new Error('TASK_INACTIVE');
      const key = randomBytes(32).toString('base64url');
      review.reserve(scope);
      const active = () =>
        this.grants.has(key) && isActive() && hooks.isActive();
      this.grants.set(key, {
        task: { ...task, collaboration: undefined, ...hooks, isActive: active },
        role: 'worker',
        messages: messages.open(scope.assignmentId, active, (text) =>
          collaboration.sanitizeText(text, key),
        ),
        scope,
        review,
        batches: new TaskBatches(),
        isActive: active,
      });
      children.add(key);
      return {
        token: key,
        revoke: () => {
          this.grants.delete(key);
          messages.close(scope.assignmentId);
          children.delete(key);
          review.release(scope.assignmentId);
          // A batch may already be published but still awaiting its IPC response.
          return review.settled();
        },
      };
    };
    const grant: AgentGrant = {
      task,
      isActive,
      review,
      ...(review.readOnly || task.collaboration
        ? { role: 'coordinator', issueWorker, messages }
        : { role: 'designer', batches: new TaskBatches() }),
    };
    this.grants.set(token, grant);
    return {
      token,
      role: grant.role,
      readOnly: review.readOnly,
      report: () => review.report(),
      rememberUnfinished: review.rememberUnfinished.bind(review),
      revoke: () => {
        this.grants.delete(token);
        for (const key of children) this.grants.delete(key);
        children.clear();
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
