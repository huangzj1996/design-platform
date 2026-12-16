import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { app, dialog, ipcMain } from 'electron';
import { McpAccess, startMcpServer } from '@design-ai/mcp-server';
import { runDesignCodex } from '../codex-provider';
import { McpEditor } from './editor';
import type { ConversationStore } from '../conversation-store';
import {
  HISTORY,
  HISTORY_WRITE,
  TOOL_DETAIL,
  type HistoryCommand,
  type HistoryWrite,
} from '../../electron-preload/conversations';
import { AgentRuns } from './agent';
import type { DesignFileSaver } from '../save-design-file';
import { requestRender } from './render';
import {
  TASK_CAN_PUBLISH,
  TASK_RESPONSE,
  type TaskBinding,
  type TaskResponse,
} from '../../electron-preload/tasks';
import {
  EDITOR_SYNC,
  EDITOR_RESPONSE,
  RENAME_COMMIT,
  RENAME_RESPONSE,
  type EditorResponse,
  type EditorWorkspace,
} from '../../electron-preload/editor';
import {
  GET_MCP_STATUS_CHANNEL,
  RUN_AGENT,
  STOP_AGENT,
  type AgentInput,
  GET_MCP_CALLS_CHANNEL,
  UPDATE_MCP_ACCESS_CHANNEL,
  type McpAccessAction,
  type McpAccessResult,
  type McpStatus,
} from '../../electron-preload/contract';

let service: Promise<Awaited<ReturnType<typeof startMcpServer>> | null>;

const editor = new McpEditor();
const agentsByWindow = new WeakMap<Electron.WebContents, AgentRuns>();
let renderWindow: Electron.WebContents | undefined;

export function closeAgents(contents: Electron.WebContents) {
  return agentsByWindow.get(contents)?.close();
}

export async function documentDeleted(filePath: string) {
  (await service)?.documentDeleted(filePath);
}

export async function documentRenamed(previousPath: string, filePath: string) {
  (await service)?.documentRenamed(previousPath, filePath);
}

export function bindMcpEditor(
  contents: Electron.WebContents,
  store: ConversationStore,
) {
  const agents = new AgentRuns(
    editor,
    contents,
    service,
    (request) =>
      runDesignCodex({
        ...request,
        resolveProxy: (url) => contents.session.resolveProxy(url),
      }),
    store,
  );
  agentsByWindow.set(contents, agents);
  const sessions = new Set<string>();
  contents.ipc.handle(HISTORY, (event, command: HistoryCommand) => {
    if (
      event.senderFrame !== contents.mainFrame ||
      (command.type === 'open' &&
        !editor.hasSession(command.sessionId, command.filePath))
    )
      throw new Error('设计稿会话已失效');
    const page = store.history(command);
    if (command.type === 'open') sessions.add(command.sessionId);
    return page;
  });
  contents.ipc.on(HISTORY_WRITE, (event, write: HistoryWrite) => {
    if (event.senderFrame !== contents.mainFrame) return;
    if (write.type === 'finish') agents.record(write);
    else if (write.type === 'elements')
      store.elementsChanged(write.sessionId, write.changes);
    else if (write.type === 'draft')
      store.draft(write.sessionId, write.id, write.text);
    else if (write.type === 'collaboratorLimit')
      store.setCollaboratorLimit(write.sessionId, write.id, write.limit);
    else if (write.type === 'release') {
      sessions.delete(write.sessionId);
      agents.release(write.sessionId, 'stopped');
    }
  });
  contents.ipc.handle(
    TOOL_DETAIL,
    (event, sessionId: string, id: string, toolId: string) =>
      event.senderFrame === contents.mainFrame
        ? store.detail(sessionId, id, toolId)
        : undefined,
  );
  contents.ipc.handle(RUN_AGENT, (event, input: AgentInput) => {
    if (event.senderFrame !== contents.mainFrame)
      return { status: 'failed', error: '无效的编辑器窗口' };
    if (input?.binding?.sessionId) sessions.add(input.binding.sessionId);
    return agents.run(input);
  });
  contents.ipc.handle(STOP_AGENT, (event, binding: TaskBinding) => {
    if (event.senderFrame === contents.mainFrame) agents.stop(binding);
  });
  const detach = () => {
    if (contents === renderWindow) renderWindow = undefined;
    editor.detach(contents);
    for (const id of sessions) agents.release(id, 'interrupted');
    sessions.clear();
  };
  contents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) detach();
  });
  contents.on('did-navigate', () => {
    editor.attach(contents);
    renderWindow = contents;
  });
  contents.on('render-process-gone', detach);
  contents.once('destroyed', detach);
  contents.ipc.on(TASK_CAN_PUBLISH, (event, binding: TaskBinding) => {
    event.returnValue =
      event.senderFrame === contents.mainFrame &&
      editor.tasks.canPublish(event.sender, binding);
  });
  contents.ipc.handle(
    TASK_CAN_PUBLISH,
    (event, binding: TaskBinding) =>
      event.senderFrame === contents.mainFrame &&
      editor.tasks.canPublish(event.sender, binding),
  );
  contents.ipc.handle(
    RENAME_COMMIT,
    (event, requestId: string) =>
      event.senderFrame === contents.mainFrame &&
      editor.renames.commit(event.sender, requestId),
  );
  contents.ipc.on(
    RENAME_RESPONSE,
    (event, requestId: string, applied: boolean) => {
      if (event.senderFrame === contents.mainFrame)
        editor.renames.receive(event.sender, requestId, applied);
    },
  );
  contents.ipc.on(TASK_RESPONSE, (event, response: TaskResponse) => {
    if (event.senderFrame === contents.mainFrame)
      editor.tasks.receive(event.sender, response);
  });
  contents.ipc.on(EDITOR_SYNC, (event, workspace: EditorWorkspace) => {
    if (event.senderFrame === contents.mainFrame)
      editor.sync(event.sender, workspace);
  });
  contents.ipc.on(EDITOR_RESPONSE, (event, response: EditorResponse) => {
    if (event.senderFrame === contents.mainFrame)
      editor.receive(event.sender, response);
  });
}

export function startDesktopMcp(
  projectDirectory: string,
  saver: DesignFileSaver,
) {
  const file = path.join(app.getPath('userData'), 'mcp-settings.json');
  const access = new McpAccess(file);
  service = startMcpServer({
    preferredPort: access.settings().preferredPort,
    openDocumentState: (filePath) => editor.tasks.openState(filePath),
    readSession: (filePath) => editor.readSession(filePath),
    withRename: (previousPath, filePath, commit) =>
      editor.withRename(previousPath, filePath, async () => {
        await commit();
        saver.renamed(previousPath, filePath);
      }),
    renderScreenshot: (input) =>
      requestRender(renderWindow, 'screenshot', input),
    measureLayout: (input) => requestRender(renderWindow, 'layout', input),
    beginTask: editor.tasks.begin,
    access,
  }).catch(() => null);
  ipcMain.handle(
    GET_MCP_CALLS_CHANNEL,
    async () => (await service)?.recentCalls() ?? [],
  );
  ipcMain.handle(GET_MCP_STATUS_CHANNEL, async (): Promise<McpStatus> => {
    const running = await service;
    if (!running) return { status: 'failed' };
    const { address, preferredPort } = running;
    return {
      status: 'running',
      address,
      preferredPort,
      settings: access.settings(),
    };
  });
  ipcMain.handle(
    UPDATE_MCP_ACCESS_CHANNEL,
    async (_event, action: McpAccessAction): Promise<McpAccessResult> => {
      let issued: McpAccessResult['issued'];
      switch (action.type) {
        case 'enable':
          access.setEnabled(action.enabled);
          break;
        case 'create':
          issued = access.createClient(action.name);
          break;
        case 'rotate':
          issued = access.rotate(action.id);
          break;
        case 'revoke':
          access.revoke(action.id);
          break;
        case 'grant': {
          if (action.project) {
            await mkdir(projectDirectory, { recursive: true });
            access.grant(action.id, projectDirectory, 'read');
          } else {
            const selection = await dialog.showOpenDialog({
              title: '授权客户端访问目录',
              properties: ['openDirectory'],
            });
            if (!selection.canceled && selection.filePaths[0])
              access.grant(action.id, selection.filePaths[0], 'read');
          }
          break;
        }
        case 'permission':
          access.setPermission(
            action.id,
            action.directoryId,
            action.permission,
          );
          break;
        case 'remove':
          access.removeDirectory(action.id, action.directoryId);
          break;
      }
      return { settings: access.settings(), issued };
    },
  );
  app.on('will-quit', () => {
    void service.then((running) => running?.close());
  });
}
