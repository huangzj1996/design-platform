import type {
  HistoryCommand,
  HistoryPage,
  HistoryWrite,
  ToolDetail,
  TurnEvent,
} from './conversations';
import type { DesignDocument, Diagnostic } from '@design-ai/design-schema';
import type { EditorWorkspace, EditorRequest, EditorResponse } from './editor';
import type { TaskBinding, TaskRequest, TaskResult } from './tasks';
import type {
  LayerExportFormat,
  LayerExportScale,
} from '@design-ai/editor-core';

export const OPEN_DESIGN_FILE_CHANNEL = 'design-ai:open-design-file';
export const OPEN_DESIGN_FILE_PATH_CHANNEL = 'design-ai:open-design-file-path';
export const CREATE_DESIGN_FILE_CHANNEL = 'design-ai:create-design-file';
export const SAVE_DESIGN_FILE_CHANNEL = 'design-ai:save-design-file';
export const EXPORT_PAGE_DESCRIPTION_CHANNEL =
  'design-ai:export-page-description';
export const SAVE_LAYER_EXPORT_CHANNEL = 'design-ai:save-layer-export';
export const RENAME_DESIGN_FILE_CHANNEL = 'design-ai:rename-design-file';
export const DELETE_DESIGN_FILE_CHANNEL = 'design-ai:delete-design-file';
export const CHOOSE_IMAGE_ASSET_CHANNEL = 'design-ai:choose-image-asset';
export const LOAD_IMAGE_ASSETS_CHANNEL = 'design-ai:load-image-assets';
export const LOAD_SHADER_ASSETS_CHANNEL = 'design-ai:load-shader-assets';
export const LOAD_SESSION_CHANNEL = 'design-ai:load-session';
export const SAVE_SESSION_CHANNEL = 'design-ai:save-session';
export const CLOSE_REQUEST_CHANNEL = 'design-ai:close-request';
export const CONFIRM_CLOSE_CHANNEL = 'design-ai:confirm-close';
export const RUN_AGENT = 'design-ai:run-agent';
export const STOP_AGENT = 'design-ai:stop-agent';
export const AGENT_PROGRESS = 'design-ai:agent-progress';

export interface AgentInput {
  binding: TaskBinding;
  revision: number;
  prompt: string;
  conversationId: string;
  collaboratorLimit: number;
  document: DesignDocument;
}

export type AgentResult =
  | { status: 'completed'; reply: string }
  | { status: 'stopped' }
  | { status: 'failed' | 'timeout'; error: string };

export type AgentProgress = { binding: TaskBinding } & (
  | TurnEvent
  | { type: 'phase'; text: string }
);

/** Tab id of the home page in a persisted app session. */
export const HOME_SESSION_TAB = 'home';

export const DesktopDiagnosticCodes = {
  fileReadError: 'file_read_error',
  fileWriteError: 'file_write_error',
  openFailed: 'open_failed',
  imageCopyError: 'image_copy_error',
  imageLoadError: 'image_load_error',
  shaderLoadError: 'shader_load_error',
} as const;

export type DesktopDiagnosticCode =
  (typeof DesktopDiagnosticCodes)[keyof typeof DesktopDiagnosticCodes];

export type OpenDesignFileResult =
  | {
      status: 'opened';
      filePath: string;
      document: DesignDocument;
      linkIdentity?: string;
    }
  | {
      status: 'imported';
      sourcePath: string;
      document: DesignDocument;
      warnings: Diagnostic[];
    }
  | { status: 'cancelled' }
  | { status: 'failed'; filePath: string; errors: Diagnostic[] };

export type CreateDesignFileResult =
  | {
      status: 'created';
      filePath: string;
      document: DesignDocument;
      linkIdentity?: string;
    }
  | { status: 'failed'; errors: Diagnostic[] };

export interface SaveDesignFileInput {
  /** Associates this snapshot with its open editor session. */
  sessionId?: string;
  /** `null` for an imported draft that has not been written yet. */
  filePath: string | null;
  /** Stable across first-save retries, distinct for each open draft. */
  draftId?: string;
  document: DesignDocument;
}

export type SaveDesignFileResult =
  | {
      status: 'saved';
      filePath: string;
      fingerprint: string;
      linkIdentity?: string;
    }
  | { status: 'skipped'; filePath: string; fingerprint: string }
  | { status: 'failed'; filePath: string | null; errors: Diagnostic[] };

export type ExportPageDescriptionResult =
  | { status: 'exported'; filePath: string }
  | { status: 'failed'; errors: Diagnostic[] };

export interface SaveLayerExportInput {
  format: LayerExportFormat;
  scale: LayerExportScale;
  elementName: string;
  /** Path of the source design, or `null` for a new draft. */
  filePath: string | null;
  bytes: Uint8Array;
}

export type SaveLayerExportResult =
  | ExportPageDescriptionResult
  | { status: 'cancelled' };

export interface RenameDesignFileInput {
  filePath: string;
  newName: string;
}

export type RenameDesignFileResult =
  | { status: 'renamed'; previousPath: string; filePath: string }
  | { status: 'failed'; filePath: string; errors: Diagnostic[] };

export type DeleteDesignFileResult =
  | { status: 'deleted'; filePath: string }
  /** The original path was already absent. Only remove the workspace entry. */
  | { status: 'missing'; filePath: string }
  | { status: 'cancelled' }
  | { status: 'failed'; filePath: string; errors: Diagnostic[] };

export interface ChooseImageAssetInput {
  /**
   * Save target of the active design. Assets are copied next to it; `null`
   * uses the configured project directory of an unsaved draft.
   */
  filePath: string | null;
}

export type ChooseImageAssetResult =
  | {
      status: 'chosen';
      /** Reference stored in the design, relative to the design file. */
      url: string;
      /** Absolute path of the copied asset. */
      filePath: string;
    }
  | { status: 'cancelled' }
  | { status: 'failed'; errors: Diagnostic[] };

export interface LoadImageAssetsInput {
  /** Save target of the active design; `null` uses the project directory. */
  filePath: string | null;
  /** Image references stored in the design, without duplicates. */
  urls: readonly string[];
}

export interface LoadedImageAsset {
  /** Reference as stored in the design document. */
  url: string;
  /** Loadable source for the canvas; absent when loading failed. */
  source?: string;
  /** Reason shown next to the image fill when loading failed. */
  error?: Diagnostic;
}

export interface LoadImageAssetsResult {
  assets: LoadedImageAsset[];
}

export interface LoadShaderAssetsInput {
  /** Save target of the active design; `null` uses the project directory. */
  filePath: string | null;
  /** Shader references stored in the design, without duplicates. */
  urls: readonly string[];
}

export interface LoadedShaderAsset {
  /** Reference as stored in the design document. */
  url: string;
  /** GLSL source for the canvas renderer; absent when loading failed. */
  source?: string;
  /** Reason shown next to the shader fill when loading failed. */
  error?: Diagnostic;
}

export interface LoadShaderAssetsResult {
  assets: LoadedShaderAsset[];
}

/** One design the app can reopen, with the time it was last opened. */
export interface SessionProject {
  /** Native design file or the Pencil source of an imported draft. */
  filePath: string;
  /** ISO 8601 timestamp of the last time the project was opened. */
  openedAt: string;
}

/** The working position restored on the next launch. */
export interface AppSession {
  /** `home` or the file path of the active project. */
  activeTab: string;
  /** Open project tabs in tab-bar order. */
  projects: SessionProject[];
  /** Recently opened designs, most recent first. */
  recent: SessionProject[];
}

export const GET_MCP_STATUS_CHANNEL = 'design-ai:get-mcp-status';
export const GET_MCP_CALLS_CHANNEL = 'design-ai:get-mcp-calls';
export const UPDATE_MCP_ACCESS_CHANNEL = 'design-ai:update-mcp-access';
export type McpAccessSettings = ReturnType<
  import('@design-ai/mcp-server').McpAccess['settings']
>;
export type McpAccessAction =
  | { type: 'enable'; enabled: boolean }
  | { type: 'create'; name: string }
  | { type: 'grant'; id: string; project: boolean }
  | {
      type: 'permission';
      id: string;
      directoryId: string;
      permission: 'read' | 'read-write';
    }
  | { type: 'remove'; id: string; directoryId: string }
  | { type: 'rotate' | 'revoke'; id: string };
export interface McpAccessResult {
  settings: McpAccessSettings;
  issued?: { id: string; token: string };
}
export type McpStatus =
  | {
      status: 'running';
      address: string;
      preferredPort: number;
      settings: McpAccessSettings;
    }
  | { status: 'failed' };

export interface DesignAiApi {
  onDocumentRename(listener: import('./editor').RenameListener): () => void;
  onRender(handlers: import('./render').RenderHandlers): () => void;
  syncEditor(workspace: EditorWorkspace): void;
  onTaskRequest(
    listener: (request: TaskRequest) => TaskResult | Promise<TaskResult>,
  ): () => void;
  canPublishTask(binding: TaskBinding): Promise<boolean>;
  confirmExternalWrite(binding: TaskBinding): boolean;
  onEditorRequest(
    listener: (request: EditorRequest) => EditorResponse,
  ): () => void;
  getMcpStatus(): Promise<McpStatus>;
  getMcpCalls(): Promise<import('@design-ai/mcp-server').McpCall[]>;
  updateMcpAccess(action: McpAccessAction): Promise<McpAccessResult>;
  history(command: HistoryCommand): Promise<HistoryPage>;
  writeHistory(write: HistoryWrite): void;
  toolDetail(
    sessionId: string,
    id: string,
    toolId: string,
  ): Promise<ToolDetail | undefined>;
  publicPrompt(text: string): { text: string; title: string };
  runAgent(input: AgentInput): Promise<AgentResult>;
  stopAgent(binding: TaskBinding): Promise<void>;
  onAgentProgress(listener: (progress: AgentProgress) => void): () => void;
  openDesignFile(): Promise<OpenDesignFileResult>;
  /** Reads a known design file, used when restoring a previous session. */
  openDesignFileAt(filePath: string): Promise<OpenDesignFileResult>;
  createDesignFile(): Promise<CreateDesignFileResult>;
  saveDesignFile(input: SaveDesignFileInput): Promise<SaveDesignFileResult>;
  exportPageDescription(
    input: SaveDesignFileInput,
  ): Promise<ExportPageDescriptionResult>;
  /** Saves the encoded layer at a path chosen in the native dialog. */
  saveLayerExport(input: SaveLayerExportInput): Promise<SaveLayerExportResult>;
  renameDesignFile(
    input: RenameDesignFileInput,
  ): Promise<RenameDesignFileResult>;
  /** Confirms deletion and moves the file to the system trash. */
  deleteDesignFile(filePath: string): Promise<DeleteDesignFileResult>;
  /** Lets the user pick a local image and copies it beside the design. */
  chooseImageAsset(
    input: ChooseImageAssetInput,
  ): Promise<ChooseImageAssetResult>;
  /** Resolves stored image references into sources the canvas can load. */
  loadImageAssets(input: LoadImageAssetsInput): Promise<LoadImageAssetsResult>;
  /** Reads stored shader references as GLSL source text. */
  loadShaderAssets(
    input: LoadShaderAssetsInput,
  ): Promise<LoadShaderAssetsResult>;
  /** Reads the persisted working position. */
  loadSession(): Promise<AppSession>;
  /** Replaces the persisted working position. */
  saveSession(session: AppSession): Promise<void>;
  /** Registers a listener for the main process's window-close request. */
  onCloseRequest(listener: () => void): () => void;
  /** Tells the main process that pending saves finished and the close may proceed. */
  confirmClose(): void;
}
