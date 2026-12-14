import { randomUUID } from 'node:crypto';
import type { McpIdentity } from '../auth/access';
import type { BeginTask, TaskInput, TaskSession } from '../contracts/tasks';
import type { McpDocuments } from '../documents';

interface ActiveTask {
  identity: McpIdentity;
  documentId: string;
  session: TaskSession;
}

export class McpTasks {
  private readonly active = new Map<string, ActiveTask>();

  constructor(
    private readonly documents: McpDocuments,
    private readonly beginTask?: BeginTask,
  ) {}

  owned(identity: McpIdentity, taskId: string) {
    const task = this.active.get(taskId);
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
    const target = this.documents.resolve(identity, documentId);
    if (target?.permission !== 'read-write')
      throw new Error('设计稿不存在或无权写入');
    if (!this.beginTask) throw new Error('编辑器尚未就绪');
    const taskId = randomUUID();
    let finished = false;
    const session = await this.beginTask(
      { taskId, filePath: target.filePath, clientName: identity.name, scope },
      async () => {
        const current = await this.documents.read(identity, documentId);
        if (
          current.permission !== 'read-write' ||
          current.filePath !== target.filePath
        )
          throw new Error('设计稿已移动或无权写入');
        return current.document;
      },
      () => {
        finished = true;
        this.active.delete(taskId);
      },
      () =>
        !!this.owned(identity, taskId) &&
        this.documents.resolve(identity, documentId)?.permission ===
          'read-write',
    );
    if (finished) throw new Error('TASK_INACTIVE');
    if (
      this.documents.resolve(identity, documentId)?.permission !== 'read-write'
    ) {
      await session.end();
      throw new Error('设计稿不存在或无权写入');
    }
    this.active.set(taskId, { identity, documentId, session });
    return { taskId, revision: session.revision };
  }

  async submit(identity: McpIdentity, taskId: string, operations: unknown[]) {
    const task = this.owned(identity, taskId);
    if (!task) throw new Error('TASK_INACTIVE');
    if (
      this.documents.resolve(identity, task.documentId)?.permission !==
      'read-write'
    ) {
      await this.end(identity, taskId);
      throw new Error('TASK_INACTIVE');
    }
    try {
      return await task.session.submit(operations);
    } catch (error) {
      if (this.active.delete(taskId)) await task.session.end().catch(() => {});
      throw error;
    }
  }

  async end(identity: McpIdentity, taskId: string) {
    const task = this.owned(identity, taskId);
    if (!task) throw new Error('TASK_INACTIVE');
    this.active.delete(taskId);
    await task.session.end();
    return { taskId, status: 'ended' };
  }
}
