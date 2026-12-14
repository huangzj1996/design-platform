import { randomUUID } from 'node:crypto';
import type { McpIdentity } from '../auth/access';
import type { BeginTask, TaskInput, TaskSession } from '../contracts/tasks';
import type { McpDocuments } from '../documents';
import { TaskBatches, type Batch } from './batches';

interface TaskOwner {
  identity: McpIdentity;
  documentId: string;
}

interface ActiveTask extends TaskOwner {
  session: TaskSession;
  batches: TaskBatches;
  inFlight: number;
  timer?: NodeJS.Timeout;
  expiresAt?: number;
}

const idleTimeout = 5 * 60_000;

export class McpTasks {
  private readonly active = new Map<string, ActiveTask>();
  private readonly starting = new Set<TaskOwner>();
  private closed = false;

  constructor(
    private readonly documents: McpDocuments,
    private readonly beginTask?: BeginTask,
  ) {}

  private remove(taskId: string) {
    clearTimeout(this.active.get(taskId)?.timer);
    this.active.delete(taskId);
  }

  private expire(taskId: string, task: ActiveTask) {
    this.remove(taskId);
    // The window may have closed before it can acknowledge the release.
    void task.session.end().catch(() => {});
  }

  recheckAccess(clientId?: string) {
    const lostAccess = ({ identity, documentId }: TaskOwner) =>
      identity.kind === 'external' &&
      (!clientId || identity.id === clientId) &&
      this.documents.resolve(identity, documentId)?.permission !== 'read-write';
    // Regranting access cannot revive a begin request still awaiting the editor.
    for (const pending of this.starting) {
      if (lostAccess(pending)) this.starting.delete(pending);
    }
    for (const [taskId, task] of this.active) {
      if (lostAccess(task)) this.expire(taskId, task);
    }
  }

  private renew(taskId: string, task: ActiveTask) {
    if (task.inFlight > 0 || this.active.get(taskId) !== task) return;
    clearTimeout(task.timer);
    task.expiresAt = Date.now() + idleTimeout;
    task.timer = setTimeout(() => this.expire(taskId, task), idleTimeout);
  }

  heartbeat(identity: McpIdentity, taskId: string) {
    const task = this.owned(identity, taskId);
    if (
      !task ||
      this.documents.resolve(identity, task.documentId)?.permission !==
        'read-write'
    )
      throw new Error('TASK_INACTIVE');
    this.renew(taskId, task);
    return { taskId, status: 'running' };
  }

  owned(identity: McpIdentity, taskId: string) {
    const task = this.active.get(taskId);
    if (task?.expiresAt !== undefined && Date.now() >= task.expiresAt) {
      this.expire(taskId, task);
      return;
    }
    if (
      task &&
      task.identity.id === identity.id &&
      task.identity.credentialId === identity.credentialId
    )
      return task;
  }

  async begin(
    identity: McpIdentity,
    documentId: string,
    scope: TaskInput['scope'],
  ) {
    if (this.closed) throw new Error('TASK_INACTIVE');
    const target = this.documents.resolve(identity, documentId);
    if (target?.permission !== 'read-write')
      throw new Error('设计稿不存在或无权写入');
    if (!this.beginTask) throw new Error('编辑器尚未就绪');
    const taskId = randomUUID();
    let finished = false;
    const pending = { identity, documentId };
    this.starting.add(pending);
    let session: TaskSession;
    try {
      session = await this.beginTask(
        { taskId, filePath: target.filePath, clientName: identity.name, scope },
        async () => {
          const current = await this.documents.read(identity, documentId);
          if (this.closed || !this.starting.has(pending))
            throw new Error('TASK_INACTIVE');
          if (
            current.permission !== 'read-write' ||
            current.filePath !== target.filePath
          )
            throw new Error('设计稿已移动或无权写入');
          return current.document;
        },
        () => {
          finished = true;
          this.remove(taskId);
        },
        () =>
          !!this.owned(identity, taskId) &&
          this.documents.resolve(identity, documentId)?.permission ===
            'read-write',
      );
    } catch (error) {
      this.starting.delete(pending);
      throw error;
    }
    const authorized = this.starting.delete(pending);
    if (finished) throw new Error('TASK_INACTIVE');
    if (this.closed || !authorized) {
      await session.end();
      throw new Error('TASK_INACTIVE');
    }
    if (
      this.documents.resolve(identity, documentId)?.permission !== 'read-write'
    ) {
      await session.end();
      throw new Error('设计稿不存在或无权写入');
    }
    const task = {
      identity,
      documentId,
      session,
      batches: new TaskBatches(),
      inFlight: 0,
    };
    this.active.set(taskId, task);
    this.renew(taskId, task);
    return { taskId, revision: session.revision };
  }

  async submit(identity: McpIdentity, batch: Batch) {
    const { taskId } = batch;
    const task = this.owned(identity, taskId);
    if (!task) throw new Error('TASK_INACTIVE');
    if (
      this.documents.resolve(identity, task.documentId)?.permission !==
      'read-write'
    ) {
      await this.end(identity, taskId);
      throw new Error('TASK_INACTIVE');
    }
    task.inFlight++;
    clearTimeout(task.timer);
    task.expiresAt = undefined;
    try {
      return await task.batches.submit(task.session, batch);
    } catch (error) {
      if (this.active.has(taskId))
        await this.end(identity, taskId).catch(() => {});
      throw error;
    } finally {
      task.inFlight--;
      this.renew(taskId, task);
    }
  }

  async end(identity: McpIdentity, taskId: string) {
    const task = this.owned(identity, taskId);
    if (!task) throw new Error('TASK_INACTIVE');
    this.remove(taskId);
    await task.session.end();
    return { taskId, status: 'ended' };
  }

  async close() {
    this.closed = true;
    await Promise.allSettled(
      Array.from(this.active, ([taskId, task]) =>
        this.end(task.identity, taskId),
      ),
    );
  }
}
