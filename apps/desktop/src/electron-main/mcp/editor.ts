import { randomUUID } from 'node:crypto';
import { EditorRenames } from './renames';
import { TaskBridge } from './tasks';
import type { TaskBinding } from '../../electron-preload/tasks';
import type { CommittedSnapshot } from '@design-ai/mcp-server';
import {
  EDITOR_REQUEST,
  type EditorWorkspace,
  type EditorRequest,
  type EditorResponse,
} from '../../electron-preload/editor';

type Sender = Pick<Electron.WebContents, 'send'>;

interface Pending {
  request: EditorRequest;
  finish: (result?: CommittedSnapshot, message?: string) => void;
}

export class McpEditor {
  readonly renames = new EditorRenames();
  readonly tasks = new TaskBridge();
  private sender?: Sender;
  private workspace?: EditorWorkspace;
  private pending = new Map<string, Pending>();

  attach(sender: Sender) {
    if (this.sender) this.detach(this.sender);
    this.sender = sender;
  }

  detach(sender: Sender) {
    if (sender !== this.sender) return;
    this.sender = undefined;
    this.workspace = undefined;
    this.renames.sync();
    this.tasks.sync();
    for (const entry of this.pending.values()) entry.finish();
  }

  sync(sender: Sender, workspace: EditorWorkspace) {
    if (sender !== this.sender) return;
    this.workspace = workspace;
    this.renames.sync(workspace);
    this.tasks.sync(sender, workspace);
    for (const {
      request: { payload },
      finish,
    } of this.pending.values()) {
      if (
        payload.windowId !== workspace.windowId ||
        !workspace.tabs.some(
          (tab) =>
            tab.documentId === payload.documentId &&
            tab.sessionId === payload.sessionId &&
            (payload.taskId === undefined
              ? tab.filePath === payload.filePath
              : tab.agent && tab.taskId === payload.taskId),
        )
      )
        finish();
    }
  }

  hasSession(sessionId: string, filePath: string) {
    return this.workspace?.tabs.some(
      (tab) => tab.sessionId === sessionId && tab.filePath === filePath,
    );
  }

  paths() {
    return (
      this.workspace?.tabs.map((tab) => tab.filePath).filter(Boolean) ?? []
    );
  }

  async withRename(
    previousPath: string,
    filePath: string,
    commit: () => Promise<void>,
  ) {
    if (!this.sender || !this.workspace) throw new Error('编辑器尚未就绪');
    return this.renames.request(
      this.sender,
      this.workspace,
      previousPath,
      filePath,
      commit,
    );
  }

  async readSession(filePath: string) {
    const { sender, workspace } = this;
    if (!sender || !workspace) throw new Error('编辑器尚未就绪');
    const tab = this.tasks.tab(filePath);
    if (!tab?.sessionId) return;
    return this.read(sender, {
      windowId: workspace.windowId,
      documentId: tab.documentId,
      sessionId: tab.sessionId,
      filePath: tab.filePath,
    });
  }

  async readAgent(binding: TaskBinding) {
    const { sender } = this;
    if (!sender || !this.tasks.canPublish(sender, binding))
      throw new Error('TASK_INACTIVE');
    const snapshot = await this.read(sender, binding);
    const tab = this.workspace?.tabs.find(
      (item) => item.documentId === binding.documentId,
    );
    if (!tab?.agent || !this.tasks.canPublish(sender, binding))
      throw new Error('TASK_INACTIVE');
    const { document, revision, isActive, task } = snapshot;
    return { document, revision, isActive, task, filePath: tab.filePath };
  }

  private read(sender: Sender, payload: EditorRequest['payload']) {
    const requestId = randomUUID();
    const request: EditorRequest = {
      requestId,
      command: 'read-session',
      payload,
    };
    return new Promise<CommittedSnapshot>((resolve, reject) => {
      const finish: Pending['finish'] = (result, message) => {
        clearTimeout(timer);
        this.pending.delete(requestId);
        if (result) resolve(result);
        else reject(new Error(message ?? '编辑器会话已失效'));
      };
      const timer = setTimeout(
        () => finish(undefined, '编辑器请求超时'),
        15_000,
      );
      this.pending.set(requestId, { request, finish });
      try {
        sender.send(EDITOR_REQUEST, request);
      } catch {
        finish();
      }
    });
  }

  receive(sender: Sender, response: EditorResponse) {
    if (sender !== this.sender) return;
    const entry = this.pending.get(response?.requestId);
    if (!entry || response.command !== entry.request.command) return;
    const { payload } = entry.request;
    if (
      response.payload?.sessionId !== payload.sessionId ||
      response.payload.documentId !== payload.documentId ||
      response.payload.windowId !== payload.windowId ||
      response.payload.taskId !== payload.taskId ||
      response.payload.filePath !== payload.filePath
    )
      return;
    entry.finish('result' in response ? response.result : undefined);
  }
}
