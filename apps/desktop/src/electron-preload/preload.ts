import { sanitizeText } from './redact';
import { HISTORY, HISTORY_WRITE, TOOL_DETAIL } from './conversations';
import { contextBridge, ipcRenderer } from 'electron';
import {
  TASK_CAN_PUBLISH,
  TASK_REQUEST,
  TASK_RESPONSE,
  type TaskRequest,
} from './tasks';
import {
  RENDER_REQUEST,
  type RenderRequest,
  type RenderResponse,
} from './render';
import {
  EDITOR_REQUEST,
  EDITOR_RESPONSE,
  EDITOR_SYNC,
  type EditorRequest,
  RENAME_REQUEST,
  RENAME_COMMIT,
  RENAME_RESPONSE,
  type RenameRequest,
} from './editor';
import {
  CHOOSE_IMAGE_ASSET_CHANNEL,
  CLOSE_REQUEST_CHANNEL,
  GET_MCP_STATUS_CHANNEL,
  GET_MCP_CALLS_CHANNEL,
  UPDATE_MCP_ACCESS_CHANNEL,
  CONFIRM_CLOSE_CHANNEL,
  CREATE_DESIGN_FILE_CHANNEL,
  DELETE_DESIGN_FILE_CHANNEL,
  EXPORT_PAGE_DESCRIPTION_CHANNEL,
  RUN_AGENT,
  STOP_AGENT,
  AGENT_PROGRESS,
  LOAD_IMAGE_ASSETS_CHANNEL,
  LOAD_SESSION_CHANNEL,
  LOAD_SHADER_ASSETS_CHANNEL,
  OPEN_DESIGN_FILE_CHANNEL,
  OPEN_DESIGN_FILE_PATH_CHANNEL,
  RENAME_DESIGN_FILE_CHANNEL,
  SAVE_DESIGN_FILE_CHANNEL,
  SAVE_LAYER_EXPORT_CHANNEL,
  SAVE_SESSION_CHANNEL,
  type DesignAiApi,
  type AgentProgress,
} from './contract';

const api: DesignAiApi = {
  canPublishTask: (binding) => ipcRenderer.invoke(TASK_CAN_PUBLISH, binding),
  confirmExternalWrite: (binding) =>
    ipcRenderer.sendSync(TASK_CAN_PUBLISH, binding),
  onDocumentRename: (listener) => {
    const receive = async (
      _event: Electron.IpcRendererEvent,
      request: RenameRequest,
    ) => {
      if (request.command !== 'rename-document') return;
      try {
        await listener(request.payload, async () => {
          if (!(await ipcRenderer.invoke(RENAME_COMMIT, request.requestId)))
            throw new Error('无法重命名设计稿');
        });
        ipcRenderer.send(RENAME_RESPONSE, request.requestId, true);
      } catch {
        ipcRenderer.send(RENAME_RESPONSE, request.requestId, false);
      }
    };
    ipcRenderer.on(RENAME_REQUEST, receive);
    return () => {
      ipcRenderer.removeListener(RENAME_REQUEST, receive);
    };
  },
  onRender: (handlers) => {
    const receive = async (
      event: Electron.IpcRendererEvent,
      request: RenderRequest,
    ) => {
      const [port] = event.ports;
      const { requestId, command, payload } = request;
      if (!port || (command !== 'screenshot' && command !== 'layout')) return;
      try {
        const result =
          command === 'screenshot'
            ? await handlers.screenshot(payload)
            : await handlers.layout(payload);
        port.postMessage({
          requestId,
          command,
          result,
        } satisfies RenderResponse);
      } catch {
        port.postMessage({
          requestId,
          command,
          error: 'RENDER_FAILED',
        } satisfies RenderResponse);
      } finally {
        port.close();
      }
    };
    ipcRenderer.on(RENDER_REQUEST, receive);
    return () => {
      ipcRenderer.removeListener(RENDER_REQUEST, receive);
    };
  },
  onTaskRequest: (listener) => {
    const receive = async (
      _event: Electron.IpcRendererEvent,
      request: TaskRequest,
    ) => {
      const { requestId, command, payload } = request;
      if (
        command !== 'begin-task' &&
        command !== 'end-task' &&
        command !== 'batch-design'
      )
        return;
      const { windowId, taskId } = payload;
      const header = { requestId, command, windowId, taskId };
      try {
        ipcRenderer.send(TASK_RESPONSE, {
          ...header,
          ...(await listener(request)),
        });
      } catch {
        ipcRenderer.send(TASK_RESPONSE, { ...header, error: 'TASK_INACTIVE' });
      }
    };
    ipcRenderer.on(TASK_REQUEST, receive);
    return () => {
      ipcRenderer.removeListener(TASK_REQUEST, receive);
    };
  },
  syncEditor: (workspace) => ipcRenderer.send(EDITOR_SYNC, workspace),
  onEditorRequest: (listener) => {
    const receive = (
      _event: Electron.IpcRendererEvent,
      request: EditorRequest,
    ) => {
      if (request.command !== 'read-session') return;
      try {
        ipcRenderer.send(EDITOR_RESPONSE, listener(request));
      } catch {
        ipcRenderer.send(EDITOR_RESPONSE, {
          ...request,
          error: 'SESSION_INACTIVE',
        });
      }
    };
    ipcRenderer.on(EDITOR_REQUEST, receive);
    return () => {
      ipcRenderer.removeListener(EDITOR_REQUEST, receive);
    };
  },
  getMcpStatus: () => ipcRenderer.invoke(GET_MCP_STATUS_CHANNEL),
  getMcpCalls: () => ipcRenderer.invoke(GET_MCP_CALLS_CHANNEL),
  updateMcpAccess: (action) =>
    ipcRenderer.invoke(UPDATE_MCP_ACCESS_CHANNEL, action),
  history: (command) => ipcRenderer.invoke(HISTORY, command),
  writeHistory: (write) => ipcRenderer.send(HISTORY_WRITE, write),
  toolDetail: (sessionId, id, toolId) =>
    ipcRenderer.invoke(TOOL_DETAIL, sessionId, id, toolId),
  publicPrompt: (text) => sanitizeText(text),
  runAgent: (input) => ipcRenderer.invoke(RUN_AGENT, input),
  stopAgent: (input) => ipcRenderer.invoke(STOP_AGENT, input),
  onAgentProgress: (listener) => {
    const receive = (
      _event: Electron.IpcRendererEvent,
      progress: AgentProgress,
    ) => listener(progress);
    ipcRenderer.on(AGENT_PROGRESS, receive);
    return () => {
      ipcRenderer.removeListener(AGENT_PROGRESS, receive);
    };
  },
  openDesignFile: () => ipcRenderer.invoke(OPEN_DESIGN_FILE_CHANNEL),
  openDesignFileAt: (filePath) =>
    ipcRenderer.invoke(OPEN_DESIGN_FILE_PATH_CHANNEL, filePath),
  createDesignFile: () => ipcRenderer.invoke(CREATE_DESIGN_FILE_CHANNEL),
  saveDesignFile: (input) =>
    ipcRenderer.invoke(SAVE_DESIGN_FILE_CHANNEL, input),
  exportPageDescription: (input) =>
    ipcRenderer.invoke(EXPORT_PAGE_DESCRIPTION_CHANNEL, input),
  saveLayerExport: (input) =>
    ipcRenderer.invoke(SAVE_LAYER_EXPORT_CHANNEL, input),
  renameDesignFile: (input) =>
    ipcRenderer.invoke(RENAME_DESIGN_FILE_CHANNEL, input),
  deleteDesignFile: (filePath) =>
    ipcRenderer.invoke(DELETE_DESIGN_FILE_CHANNEL, filePath),
  chooseImageAsset: (input) =>
    ipcRenderer.invoke(CHOOSE_IMAGE_ASSET_CHANNEL, input),
  loadImageAssets: (input) =>
    ipcRenderer.invoke(LOAD_IMAGE_ASSETS_CHANNEL, input),
  loadShaderAssets: (input) =>
    ipcRenderer.invoke(LOAD_SHADER_ASSETS_CHANNEL, input),
  loadSession: () => ipcRenderer.invoke(LOAD_SESSION_CHANNEL),
  saveSession: (session) => ipcRenderer.invoke(SAVE_SESSION_CHANNEL, session),
  onCloseRequest: (listener) => {
    ipcRenderer.on(CLOSE_REQUEST_CHANNEL, listener);
    return () => {
      ipcRenderer.removeListener(CLOSE_REQUEST_CHANNEL, listener);
    };
  },
  confirmClose: () => {
    ipcRenderer.send(CONFIRM_CLOSE_CHANNEL);
  },
};

contextBridge.exposeInMainWorld('designAi', api);
