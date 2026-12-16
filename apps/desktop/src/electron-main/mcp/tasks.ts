import { randomUUID } from 'node:crypto';
import type { RepairScope, AssignmentScope } from '@design-ai/design-tools';
import path from 'node:path';
import { fileIdentity } from '../design-path';
import { writeDeniedError } from '@design-ai/editor-core';
import { WriteResultUnknown, type BeginTask } from '@design-ai/mcp-server';
import type { EditorWorkspace } from '../../electron-preload/editor';
import {
  TASK_REQUEST,
  type TaskBinding,
  type TaskRequest,
  type TaskResponse,
} from '../../electron-preload/tasks';

type Sender = Pick<Electron.WebContents, 'send'>;
type Pending = {
  request: TaskRequest;
  finish(response?: TaskResponse, error?: Error): void;
};

export class TaskBridge {
  private sender?: Sender;
  private workspace?: EditorWorkspace;
  private pending = new Map<string, Pending>();
  private active = new Map<
    string,
    {
      binding: TaskBinding;
      owner: 'agent' | 'external';
      onFinish(reason?: string): void;
      canPublish(assignmentId?: string): boolean;
    }
  >();

  sync(sender?: Sender, workspace?: EditorWorkspace) {
    this.sender = sender;
    this.workspace = workspace;
    for (const entry of this.pending.values()) {
      const { windowId, documentId, sessionId } = entry.request.payload;
      if (
        windowId !== workspace?.windowId ||
        (documentId &&
          !workspace.tabs.some(
            (tab) =>
              tab.documentId === documentId &&
              (!sessionId || sessionId === tab.sessionId),
          ))
      )
        entry.finish();
    }
    for (const [id, task] of this.active) {
      if (!this.matches(task.binding)) {
        this.active.delete(id);
        task.onFinish();
      }
    }
  }

  private matches(binding: TaskBinding) {
    return (
      this.workspace?.windowId === binding.windowId &&
      this.workspace.tabs.some(
        (tab) =>
          tab.taskId === binding.taskId &&
          tab.sessionId === binding.sessionId &&
          tab.documentId === binding.documentId,
      )
    );
  }

  tab(filePath: string) {
    return this.workspace?.tabs.find(
      (tab) => tab.filePath && path.relative(tab.filePath, filePath) === '',
    );
  }

  openState(filePath: string, identity?: string) {
    const tabs = this.workspace?.tabs;
    if (!tabs?.length) return;
    const exact = this.tab(filePath);
    const key = identity ?? exact?.linkIdentity ?? fileIdentity(filePath);
    const linked = key ? tabs.filter((tab) => tab.linkIdentity === key) : [];
    if (exact?.taskId || linked.some((tab) => tab.taskId)) return 'running';
    if (exact || linked.length) return 'idle';
  }

  canPublish(sender: Sender, binding: TaskBinding) {
    const task = this.active.get(binding.taskId);
    return (
      sender === this.sender &&
      !!task &&
      task.binding.windowId === binding.windowId &&
      task.binding.documentId === binding.documentId &&
      task.binding.sessionId === binding.sessionId &&
      this.matches(binding) &&
      task.canPublish(binding.assignmentId)
    );
  }

  begin: BeginTask = async (input, load, onFinish, canPublish) => {
    const { sender, workspace } = this;
    if (!sender || !workspace) throw new Error('编辑器尚未就绪');
    const { windowId } = workspace;

    const tab = this.tab(input.filePath);
    const document = tab?.sessionId ? undefined : await load();
    const linkIdentity = tab?.linkIdentity ?? fileIdentity(input.filePath);
    const current = this.tab(input.filePath);
    if (
      this.sender !== sender ||
      this.workspace?.windowId !== windowId ||
      current?.documentId !== tab?.documentId ||
      current?.sessionId !== tab?.sessionId
    )
      throw new Error('TASK_INACTIVE');
    if (this.openState(input.filePath, linkIdentity) === 'running') {
      const { code, message } = writeDeniedError();
      throw new Error(code + ' ' + message);
    }
    const request: TaskRequest = {
      command: 'begin-task',
      requestId: randomUUID(),
      payload: {
        windowId,
        ...input,
        filePath: tab?.filePath ?? input.filePath,
        linkIdentity,
        documentId: tab?.documentId,
        sessionId: tab?.sessionId ?? undefined,
        document,
      },
    };
    const { binding, revision } = await this.send(sender, request);
    if (!this.matches(binding)) throw new Error('TASK_INACTIVE');
    return this.bind(
      'external',
      sender,
      binding,
      revision,
      onFinish,
      canPublish,
    );
  };

  adoptAgent(
    sender: Sender,
    binding: TaskBinding,
    revision: number,
    onFinish: (reason?: string) => void,
    canPublish: (assignmentId?: string) => boolean,
  ) {
    if (
      this.sender !== sender ||
      this.workspace?.activeTabId !== binding.documentId ||
      !this.matches(binding) ||
      !this.workspace.tabs.some(
        (tab) => tab.documentId === binding.documentId && tab.agent,
      ) ||
      this.active.has(binding.taskId)
    )
      throw new Error('TASK_INACTIVE');
    return this.bind('agent', sender, binding, revision, onFinish, canPublish);
  }

  /** A coordinator can exit while a worker's commit receipt is in flight. */
  revokeAgent(binding: TaskBinding, stopped: boolean) {
    const task = this.active.get(binding.taskId);
    if (task?.owner !== 'agent' || task.binding !== binding) return false;
    this.active.delete(binding.taskId);
    let unconfirmed = false;
    for (const { request, finish } of this.pending.values()) {
      if (
        request.command === 'batch-design' &&
        request.payload.taskId === binding.taskId
      ) {
        if (stopped) finish();
        else {
          unconfirmed = true;
          finish(undefined, new WriteResultUnknown('BATCH_RESULT_UNKNOWN'));
        }
      }
    }
    return unconfirmed;
  }

  private bind(
    owner: 'agent' | 'external',
    sender: Sender,
    binding: TaskBinding,
    revision: number,
    onFinish: (reason?: string) => void,
    canPublish: (assignmentId?: string) => boolean,
  ) {
    const { taskId } = binding;
    const entry = { owner, binding, onFinish, canPublish };
    this.active.set(taskId, entry);
    return {
      revision,
      submit: async (
        operations: unknown[],
        repair?: RepairScope,
        assignment?: AssignmentScope,
      ) => {
        if (assignment && !canPublish(assignment.assignmentId))
          throw new Error('TASK_INACTIVE');
        if (this.active.get(taskId) !== entry || !this.matches(binding))
          throw new Error('TASK_INACTIVE');
        const { batch } = await this.send(sender, {
          command: 'batch-design',
          requestId: randomUUID(),
          payload: { ...binding, operations, repair, assignment },
        });
        if (!batch) throw new Error('TASK_INACTIVE');
        return batch;
      },
      end: async () => {
        if (!this.matches(binding)) throw new Error('TASK_INACTIVE');
        await this.send(sender, {
          command: 'end-task',
          requestId: randomUUID(),
          payload: binding,
        });
      },
    };
  }

  private send(sender: Sender, request: TaskRequest) {
    return new Promise<Extract<TaskResponse, { binding: TaskBinding }>>(
      (resolve, reject) => {
        const finish = (response?: TaskResponse, error?: Error) => {
          clearTimeout(timer);
          this.pending.delete(request.requestId);
          if (response && 'binding' in response) resolve(response);
          else reject(error ?? new Error(response?.error ?? 'TASK_INACTIVE'));
        };
        const timer = setTimeout(() => {
          this.pending.delete(request.requestId);
          const { windowId, taskId } = request.payload;
          const batch = request.command === 'batch-design';
          reject(
            batch
              ? new WriteResultUnknown('BATCH_RESULT_UNKNOWN')
              : new Error('编辑器请求超时'),
          );
          if (batch) {
            const task = this.active.get(taskId);
            this.active.delete(taskId);
            task?.onFinish('BATCH_RESULT_UNKNOWN');
            for (const entry of this.pending.values()) {
              if (entry.request.payload.taskId === taskId) entry.finish();
            }
            if (task?.owner === 'agent') return;
          }
          // Both a delayed begin and an unacknowledged batch may hold the lock.
          if (request.command !== 'end-task' && sender === this.sender) {
            try {
              sender.send(TASK_REQUEST, {
                command: 'end-task',
                requestId: randomUUID(),
                payload: { windowId, taskId },
              } satisfies TaskRequest);
            } catch {
              // A destroyed renderer no longer owns a live session.
            }
          }
        }, 15000);
        this.pending.set(request.requestId, { request, finish });
        try {
          sender.send(TASK_REQUEST, request);
        } catch {
          finish();
        }
      },
    );
  }

  receive(sender: Sender, response: TaskResponse) {
    if (sender !== this.sender) return;
    const entry = this.pending.get(response?.requestId);
    if (!entry) return;
    const { command, payload } = entry.request;
    if (
      response.command !== command ||
      response.windowId !== payload.windowId ||
      response.taskId !== payload.taskId
    )
      return;
    if ('binding' in response) {
      const { binding } = response;
      if (
        binding?.windowId !== payload.windowId ||
        binding.taskId !== payload.taskId ||
        (payload.documentId && binding.documentId !== payload.documentId) ||
        (payload.sessionId && binding.sessionId !== payload.sessionId)
      )
        return;
    }
    entry.finish(response);
  }
}
