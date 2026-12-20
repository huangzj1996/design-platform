import {
  createDiagnostic,
  findLayoutNode,
  layoutDesignDocument,
  variableReferenceName,
  type DesignDocument,
  type Diagnostic,
  type LayoutNode,
} from '@design-ai/design-schema';
import {
  addElement,
  alignElement,
  applyCanvasPlacement,
  createDefaultElement,
  createElementId,
  findElement,
  resolveCanvasPlacement,
  updateElement,
  type ElementAlignment,
  type ElementPatch,
  type ElementPreview,
  type ElementTransform,
} from '@design-ai/editor-core';
import { drawFrame } from '@design-ai/editor-core/leafer';
import { useMcpEditor } from './mcp/useMcpEditor';
import type {
  EditorSessionTarget,
  RenameListener,
} from '../electron-preload/editor';
import { useMcpTasks } from './mcp/useMcpTasks';
import type { DesignTaskInput } from '@design-ai/design-tools';
import { CircleUser, Play } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import { flushSync } from 'react-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import type {
  AppSession,
  ChooseImageAssetInput,
  ChooseImageAssetResult,
  CreateDesignFileResult,
  DesignAiApi,
  DeleteDesignFileResult,
  ExportPageDescriptionResult,
  LoadImageAssetsInput,
  LoadImageAssetsResult,
  LoadShaderAssetsInput,
  LoadShaderAssetsResult,
  OpenDesignFileResult,
  RenameDesignFileInput,
  RenameDesignFileResult,
  SaveDesignFileInput,
  SaveDesignFileResult,
  SaveLayerExportInput,
} from '../electron-preload/contract';
import type {
  CanvasCreation,
  CanvasDrop,
  CanvasEngineFactory,
} from './canvas-engine';
import { Editor } from './Editor';
import {
  applyCanvasPlacementInState,
  applySaveFailure,
  canRedoOf,
  canUndoOf,
  cancelPreviewInState,
  commitPreviewInState,
  deleteSelectionInState,
  documentName,
  documentOf,
  editDocument,
  initialEditorState,
  inspectorExpandedOf,
  markSaving,
  placeElementInState,
  previewDocumentOf,
  previewPropertiesInState,
  redoInState,
  renameElementInState,
  selectElements,
  selectElement,
  selectionIdOf,
  selectionIdsOf,
  setLayerCollapsed,
  startEditorTask,
  toggleInspectorExpanded,
  toggleLayerVisibility,
  transformSelectionInState,
  undoInState,
  type EditorState,
  type PendingAction,
} from './editor-state';
import { Home } from './Home';
import { elementLabel } from './element-labels';
import { errorMessage } from './error-message';
import type { LayerDropPlacement } from './layer-drop';
import type {
  RenderedLayerExport,
  RenderLayerExportInput,
} from './layer-export';
import { requestLayerSvgFonts } from './layer-export-svg-font-access';
import {
  PropertyDraftContext,
  type PropertyDraftRegistry,
} from './property-drafts';
import { TabBar } from './TabBar';
import {
  renderShaderFill as renderShaderFillToDataUrl,
  type ShaderFillRenderer,
} from './shader-render';
import { ProjectAutosave, type ProjectSaves } from './use-autosave';
import { useImageAssets } from './use-image-assets';
import { useShaderFills } from './use-shader-fills';
import { useAgent } from './use-agent';
import {
  HOME_TAB_ID,
  activateProjectTab,
  activeProjectOf,
  applyCreateErrorToWorkspace,
  applyCreateToWorkspace,
  applyDeleteDesignFileResult,
  applyOpenErrorToWorkspace,
  applyRenameDesignFileResult,
  applyOpenToProject,
  applyOpenToWorkspace,
  applySaveToProject,
  closeProjectTab,
  discardActiveChanges,
  emptySession,
  hasSessionContent,
  homeRecords,
  initialWorkspaceState,
  projectPath,
  restoreWorkspace,
  setPendingActionForActive,
  showHome,
  showHomeOpenError,
  showHomeWithDiagnostics,
  updateProjectState,
  workspaceToSession,
  type WorkspaceState,
} from './workspace';

export type LocalTaskTarget = EditorSessionTarget;

type LocalTaskInput = Pick<
  DesignTaskInput,
  'taskId' | 'targets' | 'referenceIds' | 'maxCreatedPerBatch'
> & {
  /** Passing an unresolved target must never select the active design. */
  target?: LocalTaskTarget;
};

export interface StartLocalTask {
  (
    input: LocalTaskInput,
    beforePublish?: (
      signal: AbortSignal,
      assignmentId?: string,
    ) => Promise<void | boolean>,
  ): ReturnType<typeof startEditorTask>;
  targetFor(filePath: string): LocalTaskTarget | undefined;
}

export interface AppProps {
  /** Omit the target to start a task on the active design. */
  taskRef?: Ref<StartLocalTask>;
  openDesignFile?: () => Promise<OpenDesignFileResult>;
  /** Reads one known design, used to restore a persisted project tab. */
  openDesignFileAt?: (filePath: string) => Promise<OpenDesignFileResult>;
  createDesignFile?: () => Promise<CreateDesignFileResult>;
  saveDesignFile?: (
    input: SaveDesignFileInput,
  ) => Promise<SaveDesignFileResult>;
  exportPageDescription?: (
    input: SaveDesignFileInput,
  ) => Promise<ExportPageDescriptionResult>;
  renderLayerExport?: (
    input: RenderLayerExportInput,
  ) => Promise<RenderedLayerExport>;
  saveLayerExport?: DesignAiApi['saveLayerExport'];
  renameDesignFile?: (
    input: RenameDesignFileInput,
  ) => Promise<RenameDesignFileResult>;
  deleteDesignFile?: (filePath: string) => Promise<DeleteDesignFileResult>;
  /** Lets the user pick a local image and copies it beside the design. */
  chooseImageAsset?: (
    input: ChooseImageAssetInput,
  ) => Promise<ChooseImageAssetResult>;
  /** Resolves stored image references into sources the canvas can load. */
  loadImageAssets?: (
    input: LoadImageAssetsInput,
  ) => Promise<LoadImageAssetsResult>;
  /** Reads stored shader references as GLSL source text. */
  loadShaderAssets?: (
    input: LoadShaderAssetsInput,
  ) => Promise<LoadShaderAssetsResult>;
  /** Rasterizes one shader fill; injectable for tests. */
  renderShaderFill?: ShaderFillRenderer;
  loadSession?: () => Promise<AppSession>;
  saveSession?: (session: AppSession) => Promise<void>;
  subscribeCloseRequest?: (listener: () => void) => () => void;
  subscribeRenameRequest?: (listener: RenameListener) => () => void;
  confirmClose?: () => void;
  saveDelayMs?: number;
  /** Canvas engine factory, injectable for tests. */
  createCanvasEngine?: CanvasEngineFactory;
}

function layerHasText(node: LayoutNode): boolean {
  return node.element.type === 'text' || node.children.some(layerHasText);
}

function requireDesignAi(operation: string): DesignAiApi {
  if (window.designAi === undefined) {
    throw new Error(`设计稿${operation}桥接不可用`);
  }
  return window.designAi;
}

async function openThroughBridge(): Promise<OpenDesignFileResult> {
  return requireDesignAi('打开').openDesignFile();
}

async function openAtThroughBridge(
  filePath: string,
): Promise<OpenDesignFileResult> {
  return requireDesignAi('打开').openDesignFileAt(filePath);
}

async function createThroughBridge(): Promise<CreateDesignFileResult> {
  return requireDesignAi('新建').createDesignFile();
}

async function saveThroughBridge(
  input: SaveDesignFileInput,
): Promise<SaveDesignFileResult> {
  return requireDesignAi('保存').saveDesignFile(input);
}

async function exportThroughBridge(
  input: SaveDesignFileInput,
): Promise<ExportPageDescriptionResult> {
  return requireDesignAi('导出').exportPageDescription(input);
}

const saveLayerExportThroughBridge: DesignAiApi['saveLayerExport'] = (input) =>
  requireDesignAi('导出图层').saveLayerExport(input);

async function renameThroughBridge(
  input: RenameDesignFileInput,
): Promise<RenameDesignFileResult> {
  return requireDesignAi('重命名').renameDesignFile(input);
}

async function deleteThroughBridge(
  filePath: string,
): Promise<DeleteDesignFileResult> {
  return requireDesignAi('删除').deleteDesignFile(filePath);
}

async function chooseImageThroughBridge(
  input: ChooseImageAssetInput,
): Promise<ChooseImageAssetResult> {
  return requireDesignAi('选择图片').chooseImageAsset(input);
}

async function loadImagesThroughBridge(
  input: LoadImageAssetsInput,
): Promise<LoadImageAssetsResult> {
  return requireDesignAi('加载图片').loadImageAssets(input);
}

async function loadShadersThroughBridge(
  input: LoadShaderAssetsInput,
): Promise<LoadShaderAssetsResult> {
  return requireDesignAi('加载着色器').loadShaderAssets(input);
}

async function loadSessionThroughBridge(): Promise<AppSession> {
  if (window.designAi === undefined) {
    return emptySession;
  }
  return window.designAi.loadSession();
}

async function saveSessionThroughBridge(session: AppSession): Promise<void> {
  await window.designAi?.saveSession(session);
}

function subscribeThroughBridge(listener: () => void): () => void {
  return window.designAi?.onCloseRequest(listener) ?? (() => {});
}

function confirmThroughBridge(): void {
  window.designAi?.confirmClose();
}

function DiagnosticList({ diagnostics }: { diagnostics: Diagnostic[] }) {
  return (
    <ul>
      {diagnostics.map((diagnostic, index) => (
        <li key={`${diagnostic.code}-${diagnostic.path}-${index}`}>
          <code className="diagnostic-code">{diagnostic.code}</code>
          <code className="diagnostic-path">{diagnostic.path}</code>
          <span className="diagnostic-message">{diagnostic.message}</span>
        </li>
      ))}
    </ul>
  );
}

/** Describes the save state shown next to the current document name. */
function saveStatusText(state: EditorState): string {
  if (state.saveStatus === 'saving') {
    return '正在保存…';
  }
  if (state.saveStatus === 'error') {
    return state.dirty ? '保存失败，修改未保存' : '保存失败';
  }
  if (state.dirty) {
    return '未保存的修改';
  }
  return state.filePath === null ? '未保存' : '已保存';
}

/**
 * Commits an edit through the tab's session, so property inputs can never
 * persist a document that no longer satisfies the current contract.
 */
function commitEdit(
  state: EditorState,
  document: DesignDocument | null,
  selectionId: string | null = selectionIdOf(state),
): EditorState {
  if (document === null) {
    return state;
  }
  return editDocument(state, document, selectionId);
}

function literalText(content: string): string {
  return variableReferenceName(content) === undefined
    ? content
    : `\\${content}`;
}

export function App(props: AppProps) {
  return (
    <TooltipProvider>
      <AppContent {...props} />
    </TooltipProvider>
  );
}

function AppContent({
  taskRef,
  openDesignFile = openThroughBridge,
  openDesignFileAt = openAtThroughBridge,
  createDesignFile = createThroughBridge,
  saveDesignFile = saveThroughBridge,
  exportPageDescription = exportThroughBridge,
  renderLayerExport,
  saveLayerExport = saveLayerExportThroughBridge,
  renameDesignFile = renameThroughBridge,
  deleteDesignFile = deleteThroughBridge,
  chooseImageAsset = chooseImageThroughBridge,
  loadImageAssets = loadImagesThroughBridge,
  loadShaderAssets = loadShadersThroughBridge,
  renderShaderFill = renderShaderFillToDataUrl,
  loadSession = loadSessionThroughBridge,
  saveSession = saveSessionThroughBridge,
  subscribeCloseRequest = subscribeThroughBridge,
  subscribeRenameRequest = window.designAi?.onDocumentRename,
  confirmClose = confirmThroughBridge,
  saveDelayMs,
  createCanvasEngine,
}: AppProps) {
  const [workspace, setWorkspace] = useState<WorkspaceState>(
    initialWorkspaceState,
  );
  /** Correction prompt for an invalid property draft, shown across tabs. */
  const [inputNotice, setInputNotice] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<{
    message: string;
    failed: boolean;
  } | null>(null);
  const invalidDraftsRef = useRef(new Map<string, string>());
  // Draft changes live in the ref so action handlers see them synchronously;
  // this revision only makes the open-draft state visible to render.
  const [, setDraftRevision] = useState(0);
  const draftRegistry = useMemo<PropertyDraftRegistry>(() => {
    const changed = () => {
      setDraftRevision((revision) => revision + 1);
    };
    const prompt = (label: string) => {
      setInputNotice(`“${label}”的输入无效，请修正后再继续。`);
    };
    return {
      markInvalid(propertyId, label) {
        const drafts = invalidDraftsRef.current;
        if (drafts.get(propertyId) === label) {
          return;
        }
        drafts.set(propertyId, label);
        changed();
      },
      clear(propertyId) {
        if (invalidDraftsRef.current.delete(propertyId)) {
          changed();
        }
      },
      promptInvalid: prompt,
      promptFirstInvalid() {
        const label = invalidDraftsRef.current.values().next().value;
        if (label === undefined) {
          return false;
        }
        prompt(label);
        return true;
      },
    };
  }, []);
  const [opening, setOpening] = useState(false);
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState<'page' | 'layer' | null>(null);
  const exportingRef = useRef(false);
  const [layerExportOptions, setLayerExportOptions] = useState<
    Pick<SaveLayerExportInput, 'format' | 'scale'>
  >({ format: 'png', scale: 1 });
  const [managing, setManaging] = useState(false);
  const [closingProject, setClosingProject] = useState(false);
  const managingRef = useRef(false);
  const closingProjectRef = useRef<string | null>(null);
  const closingWindowRef = useRef(false);
  const busy =
    opening || creating || exporting !== null || managing || closingProject;

  const activeProject = activeProjectOf(workspace);
  const editorState = activeProject?.state ?? initialEditorState;
  const document = documentOf(editorState);
  const selectionIds = selectionIdsOf(editorState);
  const hasSelection = selectionIds.length > 0;
  const layout = useMemo(
    () =>
      document !== null && hasSelection ? layoutDesignDocument(document) : null,
    [document, hasSelection],
  );
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const editorStateRef = useRef(editorState);
  editorStateRef.current = editorState;
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const [windowId] = useState(() => crypto.randomUUID());
  const [editorReady, setEditorReady] = useState(false);
  const [saves] = useState<ProjectSaves>(() => new Map());
  const startTask = useMemo<StartLocalTask>(() => {
    const available = (id: string) =>
      saves.has(id) &&
      id !== closingProjectRef.current &&
      !closingWindowRef.current;
    const targetFor = (filePath: string): LocalTaskTarget | undefined => {
      const project = workspaceRef.current.projects.find(
        (tab) => projectPath(tab) === filePath,
      );
      if (!project?.state.sessionId || !available(project.id)) return undefined;
      return {
        windowId,
        documentId: project.id,
        sessionId: project.state.sessionId,
      };
    };
    const start = (
      input: LocalTaskInput,
      beforePublish?: (
        signal: AbortSignal,
        assignmentId?: string,
      ) => Promise<void | boolean>,
    ) => {
      const current = workspaceRef.current;
      const { target, ...request } = input;
      const project =
        'target' in input
          ? current.projects.find(
              (tab) =>
                tab.id === target?.documentId &&
                target.windowId === windowId &&
                target.sessionId === tab.state.sessionId,
            )
          : activeProjectOf(current);
      const { session, sessionId } = project?.state ?? initialEditorState;
      if (!project || !session || !sessionId || !available(project.id)) {
        return {
          ok: false,
          error: {
            code: 'TASK_INACTIVE',
            message: '目标设计稿未打开、正在关闭或会话已失效',
          },
        } as const;
      }
      // Only the active design owns mounted input fields. Each session still
      // commits its own pending property preview in startEditorTask.
      if (project.id === current.activeTabId) {
        if (draftRegistry.promptFirstInvalid()) {
          return {
            ok: false,
            error: { code: 'INVALID_OPERATION', message: '请修正输入后再继续' },
          } as const;
        }
        // Canvas text and inline layer names commit on blur. Invalid property
        // drafts above must retain focus and their exact input.
        const focused = window.document.activeElement;
        if (
          focused instanceof HTMLInputElement ||
          focused instanceof HTMLTextAreaElement
        ) {
          flushSync(() => focused.blur());
        }
      }
      const identity = project.state.linkIdentity;
      const linkedSessions = identity
        ? current.projects.flatMap(({ state }) =>
            state.linkIdentity === identity &&
            state.session &&
            state.session !== session
              ? [state.session]
              : [],
          )
        : [];
      return startEditorTask(
        { ...request, windowId, sessionId, session },
        (update) => {
          if (saves.has(project.id)) {
            flushSync(() =>
              setWorkspace((current) =>
                updateProjectState(current, project.id, update),
              ),
            );
          }
        },
        beforePublish,
        linkedSessions,
      );
    };
    return Object.assign(start, { targetFor });
  }, [windowId, saves, draftRegistry]);
  useImperativeHandle(taskRef, () => startTask, [startTask]);
  const { running: runningTasks, beginAgent } = useMcpTasks(
    windowId,
    editorReady,
    workspace,
    startTask,
    ({ filePath, document, linkIdentity }) => {
      if (!document || closingWindowRef.current) return;
      flushSync(() =>
        setWorkspace((current) => ({
          ...applyOpenToWorkspace(
            current,
            {
              status: 'opened',
              filePath,
              linkIdentity,
              document,
            },
            'write-path',
          ),
          activeTabId: current.activeTabId,
          homeDiagnostics: current.homeDiagnostics,
        })),
      );
    },
    (id) => saves.get(id)?.flush(),
  );
  useMcpEditor(windowId, workspace, editorReady, runningTasks);
  const agent = useAgent(workspace, beginAgent, editorReady);
  const loadSessionRef = useRef(loadSession);
  loadSessionRef.current = loadSession;
  const saveSessionRef = useRef(saveSession);
  saveSessionRef.current = saveSession;
  const openAtRef = useRef(openDesignFileAt);
  openAtRef.current = openDesignFileAt;
  /** Keeps the initial empty state from overwriting the stored session. */
  const sessionReadyRef = useRef(false);
  const lastSavedSessionRef = useRef<string | null>(null);

  // Image references resolve through the main process; only a changed set
  // re-reads assets, so typing and element edits stay cheap.
  const {
    sources: imageSources,
    errors: imageErrors,
    retry: retryImages,
  } = useImageAssets(document, editorState.filePath, loadImageAssets);
  const previewDocument = previewDocumentOf(editorState);
  // Shader renders follow the preview document so uniform edits reach the
  // canvas before the field commits.
  const {
    sources: shaderSources,
    errors: shaderErrors,
    retry: retryShaders,
  } = useShaderFills(
    previewDocument ?? document,
    editorState.filePath,
    loadShaderAssets,
    renderShaderFill,
  );

  useEffect(() => {
    let cancelled = false;

    const restore = async () => {
      let session: AppSession;
      try {
        session = await loadSessionRef.current();
      } catch {
        if (!cancelled) {
          sessionReadyRef.current = true;
        }
        return;
      }
      if (cancelled) {
        return;
      }

      const restored = restoreWorkspace(session);
      sessionReadyRef.current = true;
      // The stored position only applies while the user has not touched the
      // window yet.
      const untouched = () => workspaceRef.current === initialWorkspaceState;
      const active = activeProjectOf(restored);
      const activePath = active === null ? null : projectPath(active);
      if (active === null || activePath === null) {
        if (hasSessionContent(session) && untouched()) {
          setWorkspace(restored);
        }
        return;
      }

      try {
        const result = await openAtRef.current(activePath);
        if (!cancelled && untouched()) {
          setWorkspace(applyOpenToProject(restored, active.id, result));
        }
      } catch (error) {
        if (!cancelled && untouched()) {
          setWorkspace(showHomeOpenError(restored, error));
        }
      }
    };

    void restore().then(() => {
      if (!cancelled) setEditorReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!sessionReadyRef.current) {
      return;
    }
    const session = workspaceToSession(workspace);
    const serialized = JSON.stringify(session);
    if (serialized === lastSavedSessionRef.current) {
      return;
    }
    lastSavedSessionRef.current = serialized;
    void saveSessionRef.current(session).catch(() => {
      // A failed session write must not interrupt editing; the close flow
      // writes the final position again.
      lastSavedSessionRef.current = null;
    });
  }, [workspace]);

  const updateActiveEditor = (
    update: (current: EditorState) => EditorState,
  ) => {
    setWorkspace((current) =>
      updateProjectState(current, current.activeTabId, update),
    );
  };

  // A legal preview and an invalid draft both keep the edit open: neither may
  // let a delayed save run before the user finishes or cancels.
  const invalidDraftOpen = invalidDraftsRef.current.size > 0;
  const flush = (id = workspaceRef.current.activeTabId) =>
    saves.get(id)?.flush();

  const runCreate = async () => {
    setCreating(true);
    try {
      const result = await createDesignFile();
      setWorkspace((current) => applyCreateToWorkspace(current, result));
    } catch (error) {
      setWorkspace((current) => applyCreateErrorToWorkspace(current, error));
    } finally {
      setCreating(false);
    }
  };

  const openNow = async () => {
    setOpening(true);
    try {
      const result = await openDesignFile();
      setWorkspace((current) => applyOpenToWorkspace(current, result));
    } catch (error) {
      setWorkspace((current) => applyOpenErrorToWorkspace(current, error));
    } finally {
      setOpening(false);
    }
  };

  /** A close only proceeds after the latest design and position persist. */
  const finishClose = async () => {
    try {
      await saveSessionRef.current(workspaceToSession(workspaceRef.current));
    } catch {
      // A failed session write must not block a close whose design saved.
    }
    confirmClose();
  };

  /**
   * Commits an open property preview. The flush that follows reads rendered
   * state, so render the committed snapshot synchronously before saving.
   */
  const commitOpenPreview = () => {
    if (previewDocumentOf(editorStateRef.current) === null) {
      return;
    }
    flushSync(() => {
      updateActiveEditor(commitPreviewInState);
    });
  };

  /**
   * Flushes pending edits before an action that closes, replaces or leaves the
   * current design. A failed save keeps the design open and records the action
   * for the retry entry.
   */
  const saveBeforeAction = async (action: PendingAction): Promise<boolean> => {
    // An invalid draft never touched the document and its committed values
    // are already restored, so keep its correction prompt visible while the
    // navigation proceeds. Otherwise, commit the legal draft before saving.
    if (!draftRegistry.promptFirstInvalid()) {
      commitOpenPreview();
    }
    if (documentOf(editorStateRef.current) === null) {
      return true;
    }
    const saved = await flush();
    if (saved !== 'failed') {
      return true;
    }
    setWorkspace((current) => setPendingActionForActive(current, action));
    return false;
  };

  /**
   * Ctrl+S completes a legal property draft, cancels the pending delay and
   * saves immediately. An invalid draft stays in its input and keeps the
   * committed values; its correction prompt replaces the commit.
   */
  const handleSave = async () => {
    if (!draftRegistry.promptFirstInvalid()) {
      setInputNotice(null);
      commitOpenPreview();
    }
    await flush();
  };

  const beginExport = (kind: 'page' | 'layer') => {
    exportingRef.current = true;
    setExporting(kind);
    setExportNotice(null);
  };

  const finishExport = () => {
    exportingRef.current = false;
    setExporting(null);
  };

  const handleExport = async () => {
    if (exportingRef.current || draftRegistry.promptFirstInvalid()) {
      return;
    }
    commitOpenPreview();
    const state = editorStateRef.current;
    const document = documentOf(state);
    if (document === null) {
      return;
    }
    beginExport('page');
    try {
      const result = await exportPageDescription({
        document,
        filePath: state.filePath,
      });
      setExportNotice(
        result.status === 'exported'
          ? { message: `已导出页面 JSON 到 ${result.filePath}`, failed: false }
          : {
              message: result.errors[0]?.message ?? '无法导出页面 JSON',
              failed: true,
            },
      );
    } catch (error) {
      setExportNotice({
        message: `无法导出页面 JSON：${errorMessage(error)}`,
        failed: true,
      });
    } finally {
      finishExport();
    }
  };

  const handleExportLayer = async () => {
    if (busy || exportingRef.current || draftRegistry.promptFirstInvalid()) {
      return;
    }
    commitOpenPreview();
    const state = editorStateRef.current;
    const document = documentOf(state);
    const selection = selectionIdsOf(state);
    const elementId = selection.length === 1 ? selection[0] : undefined;
    const currentLayout = layoutRef.current;
    if (
      document === null ||
      elementId === undefined ||
      currentLayout === null
    ) {
      return;
    }
    const node = findLayoutNode(currentLayout, elementId);
    if (node === undefined) {
      return;
    }

    beginExport('layer');
    try {
      const fonts =
        layerExportOptions.format === 'svg' && layerHasText(node)
          ? requestLayerSvgFonts()
          : undefined;
      const renderInput: RenderLayerExportInput = {
        ...layerExportOptions,
        document,
        elementId,
        filePath: state.filePath,
        ...(fonts === undefined ? {} : { fonts }),
      };
      const { bytes, rasterized } =
        renderLayerExport === undefined
          ? await import('./layer-export').then(
              ({ renderLayerExport: render }) =>
                render(
                  renderInput,
                  { loadImageAssets, loadShaderAssets, renderShaderFill },
                  node,
                ),
            )
          : await renderLayerExport(renderInput);
      const result = await saveLayerExport({
        ...layerExportOptions,
        elementName: elementLabel(node.element),
        filePath: state.filePath ?? state.sourcePath,
        bytes,
      });
      if (result.status === 'exported') {
        const rasterizedNote =
          renderInput.format === 'svg' && rasterized
            ? '（SVG 已整体栅格化）'
            : '';
        setExportNotice({
          message: `已导出图层到 ${result.filePath}${rasterizedNote}`,
          failed: false,
        });
      } else if (result.status === 'failed') {
        setExportNotice({
          message: result.errors[0]?.message ?? '无法导出图层：写入失败',
          failed: true,
        });
      }
    } catch (error) {
      setExportNotice({
        message: `无法导出图层：${errorMessage(error)}`,
        failed: true,
      });
    } finally {
      finishExport();
    }
  };

  /** Reads a known design file and applies its result to the workspace. */
  const openDesignAt = async (
    filePath: string,
    apply: (
      workspace: WorkspaceState,
      result: OpenDesignFileResult,
    ) => WorkspaceState,
  ) => {
    try {
      const result = await openAtRef.current(filePath);
      setWorkspace((current) => apply(current, result));
    } catch (error) {
      setWorkspace((current) => showHomeOpenError(current, error));
    }
  };

  const handleSelectProject = async (projectId: string) => {
    if (managingRef.current || closingProjectRef.current) {
      return;
    }
    const current = workspaceRef.current;
    if (current.activeTabId === projectId) {
      return;
    }
    if (!(await saveBeforeAction({ type: 'project', projectId }))) {
      return;
    }
    const target = workspaceRef.current.projects.find(
      (project) => project.id === projectId,
    );
    const filePath = target === undefined ? null : projectPath(target);
    // A restored tab stays unloaded until the user selects it.
    if (
      target !== undefined &&
      documentOf(target.state) === null &&
      filePath !== null
    ) {
      await openDesignAt(filePath, (latest, result) =>
        applyOpenToProject(latest, target.id, result),
      );
      return;
    }
    // Coming from home counts as reopening, so a created design adopts its
    // actual file name in the tab.
    setWorkspace((latest) =>
      activateProjectTab(latest, projectId, {
        preferFileName: latest.activeTabId === HOME_TAB_ID,
      }),
    );
  };

  /**
   * Reopens a design from a home record. An open tab is reused; a record for
   * another file is loaded from its saved path.
   */
  const handleOpenRecord = async (filePath: string) => {
    const target = workspaceRef.current.projects.find(
      (project) => projectPath(project) === filePath,
    );
    if (target !== undefined) {
      await handleSelectProject(target.id);
      return;
    }

    setOpening(true);
    try {
      await openDesignAt(filePath, applyOpenToWorkspace);
    } finally {
      setOpening(false);
    }
  };

  const runPendingAction = async (action: PendingAction) => {
    switch (action.type) {
      case 'close':
        await handleCloseRequest();
        return;
      case 'create':
        await runCreate();
        return;
      case 'open':
        await openNow();
        return;
      case 'home':
        setWorkspace(showHome);
        return;
      case 'project':
        await handleSelectProject(action.projectId);
        return;
      case 'close-project':
        await handleCloseProject(action.projectId);
        return;
    }
  };

  const handleOpen = async () => {
    // Reading the target after the flush also avoids reopening a stale copy of
    // the currently open file.
    if (await saveBeforeAction({ type: 'open' })) {
      await openNow();
    }
  };

  const handleCreate = async () => {
    if (await saveBeforeAction({ type: 'create' })) {
      await runCreate();
    }
  };

  const handleSelectHome = async () => {
    if (workspaceRef.current.activeTabId === HOME_TAB_ID) {
      return;
    }
    if (await saveBeforeAction({ type: 'home' })) {
      setWorkspace(showHome);
    }
  };

  const saveBackgroundBeforeClose = async (
    projectId: string,
    action: PendingAction,
  ) => {
    if ((await flush(projectId)) !== 'failed') return true;
    setWorkspace((latest) =>
      setPendingActionForActive(activateProjectTab(latest, projectId), action),
    );
    return false;
  };

  const handleCloseProject = async (projectId: string) => {
    if (managingRef.current || closingProjectRef.current) {
      return;
    }
    const current = workspaceRef.current;
    closingProjectRef.current = projectId;
    setClosingProject(true);
    try {
      current.projects
        .find((tab) => tab.id === projectId)
        ?.state.session?.stopWriteTask();
      if (current.activeTabId !== projectId) {
        if (
          await saveBackgroundBeforeClose(projectId, {
            type: 'close-project',
            projectId,
          })
        ) {
          flushSync(() =>
            setWorkspace((latest) => closeProjectTab(latest, projectId)),
          );
        }
        return;
      }
      if (!(await saveBeforeAction({ type: 'close-project', projectId }))) {
        return;
      }
      const closed = closeProjectTab(workspaceRef.current, projectId);
      const next = activeProjectOf(closed);
      const filePath = next === null ? null : projectPath(next);
      flushSync(() =>
        setWorkspace((latest) => closeProjectTab(latest, projectId)),
      );
      if (
        next !== null &&
        filePath !== null &&
        documentOf(next.state) === null
      ) {
        try {
          const result = await openAtRef.current(filePath);
          setWorkspace((latest) => applyOpenToProject(latest, next.id, result));
        } catch (error) {
          setWorkspace((latest) => showHomeOpenError(latest, error));
        }
      }
    } finally {
      closingProjectRef.current = null;
      setClosingProject(false);
    }
  };

  /** Serialize home and MCP file actions with autosave for this project. */
  const manageFile = async <
    Result extends RenameDesignFileResult | DeleteDesignFileResult,
  >(
    filePath: string,
    title: string,
    operation: () => Promise<Result>,
    applyResult: (workspace: WorkspaceState, result: Result) => WorkspaceState,
    source: 'home' | 'mcp' = 'home',
  ): Promise<boolean> => {
    if (
      managingRef.current ||
      (source === 'home' && workspaceRef.current.activeTabId !== HOME_TAB_ID)
    ) {
      return false;
    }
    managingRef.current = true;
    setManaging(true);
    try {
      const project = workspaceRef.current.projects.find(
        (tab) => projectPath(tab) === filePath,
      );
      const queue = project && saves.get(project.id);
      const apply = async () => {
        const result = await operation();
        // A queued save must observe the renamed path or the tab's removal.
        flushSync(() => setWorkspace((latest) => applyResult(latest, result)));
        return result;
      };
      const result = await (queue ? queue.enqueue(apply) : apply());
      return (
        result.status === 'renamed' ||
        result.status === 'deleted' ||
        result.status === 'missing'
      );
    } catch (error) {
      if (source === 'mcp') throw error;
      setWorkspace((latest) =>
        showHomeWithDiagnostics(
          latest,
          [createDiagnostic('file_write_error', '$', errorMessage(error))],
          title,
        ),
      );
      return false;
    } finally {
      managingRef.current = false;
      setManaging(false);
    }
  };

  const receiveRename = useEffectEvent<RenameListener>(
    async (target, commit) => {
      const { previousPath, filePath } = target;
      const project = workspaceRef.current.projects.find(
        (tab) => projectPath(tab) === previousPath,
      );
      if (
        target.windowId !== windowId ||
        target.documentId !== (project?.id ?? null) ||
        target.sessionId !== (project?.state.sessionId ?? null) ||
        closingWindowRef.current ||
        closingProjectRef.current ||
        opening ||
        creating
      )
        throw new Error('编辑器会话已失效');
      const renamed = await manageFile(
        previousPath,
        '无法重命名设计稿',
        async () => {
          await commit();
          return { status: 'renamed' as const, previousPath, filePath };
        },
        applyRenameDesignFileResult,
        'mcp',
      );
      if (!renamed) throw new Error('正在管理设计稿');
    },
  );
  useLayoutEffect(() => {
    if (editorReady)
      return subscribeRenameRequest?.((target, commit) =>
        receiveRename(target, commit),
      );
  }, [editorReady, subscribeRenameRequest]);

  const handleRenameRecord = (filePath: string, newName: string) =>
    manageFile(
      filePath,
      '无法重命名设计稿',
      () => renameDesignFile({ filePath, newName }),
      applyRenameDesignFileResult,
    );

  const handleDeleteRecord = (filePath: string) =>
    manageFile(
      filePath,
      '无法删除设计稿',
      () => deleteDesignFile(filePath),
      applyDeleteDesignFileResult,
    );

  const handleCloseRequest = async () => {
    if (closingWindowRef.current) return;
    closingWindowRef.current = true;
    let confirmed = false;
    try {
      const { projects, activeTabId } = workspaceRef.current;
      for (const { state } of projects) state.session?.stopWriteTask();
      if (!(await saveBeforeAction({ type: 'close' }))) return;
      for (const { id } of projects) {
        if (
          id !== activeTabId &&
          !(await saveBackgroundBeforeClose(id, { type: 'close' }))
        )
          return;
      }
      await finishClose();
      confirmed = true;
    } finally {
      // Main may still be releasing resources after the confirmation IPC.
      if (!confirmed) closingWindowRef.current = false;
    }
  };

  const closeHandlerRef = useRef<() => void>(() => {});
  closeHandlerRef.current = () => {
    void handleCloseRequest();
  };

  useEffect(
    () => subscribeCloseRequest(() => closeHandlerRef.current()),
    [subscribeCloseRequest],
  );

  const handleRetry = async () => {
    const saved = await flush();
    if (saved === 'failed') {
      return;
    }
    const action = editorStateRef.current.pendingAction;
    setWorkspace((current) => setPendingActionForActive(current, null));
    if (action !== null) {
      await runPendingAction(action);
    }
  };

  /** Continues a failed close with the last complete file on disk. */
  const handleDiscardClose = async () => {
    flushSync(() => setWorkspace((current) => discardActiveChanges(current)));
    await handleCloseRequest();
  };

  /** Keeps the editor open after a failed close so the save can be retried. */
  const handleCancelClose = () => {
    setWorkspace((current) => setPendingActionForActive(current, null));
  };

  /**
   * Selection changes complete a pending property edit first, so a legal
   * draft becomes one history step instead of being discarded. An additive
   * click toggles one element in the existing multi-selection.
   */
  const handleSelect = (id: string | null, additive = false) => {
    // An invalid input has already restored the committed preview. Its value
    // is dropped with the selection, so explain why before moving on.
    draftRegistry.promptFirstInvalid();
    updateActiveEditor((current) => {
      const committed = commitPreviewInState(current);
      if (id === null) {
        return selectElements(committed, []);
      }
      if (!additive) {
        return selectElement(committed, id);
      }
      const selected = selectionIdsOf(committed);
      const next = selected.includes(id)
        ? selected.filter((selectedId) => selectedId !== id)
        : [...selected, id];
      return selectElements(committed, next);
    });
  };

  const handleSelectMany = (ids: readonly string[], additive: boolean) => {
    draftRegistry.promptFirstInvalid();
    updateActiveEditor((current) => {
      const committed = commitPreviewInState(current);
      const next = additive
        ? [...new Set([...selectionIdsOf(committed), ...ids])]
        : ids;
      return selectElements(committed, next);
    });
  };

  const handlePreviewProperties = (previews: readonly ElementPreview[]) => {
    // Only legal values reach a preview, so typing one clears the correction
    // prompt from an earlier invalid attempt.
    setInputNotice(null);
    updateActiveEditor((current) =>
      previewPropertiesInState(current, previews),
    );
  };

  const handleCommitProperty = () => {
    setInputNotice(null);
    updateActiveEditor(commitPreviewInState);
  };

  const handleCancelProperty = () => {
    setInputNotice(null);
    updateActiveEditor(cancelPreviewInState);
  };

  const handleToggleInspector = () => {
    updateActiveEditor((current) =>
      toggleInspectorExpanded(commitPreviewInState(current)),
    );
  };

  /**
   * Resolves one drag landing into its target container and commits it as one
   * atomic edit. Free layout keeps the landing declaration; auto layout uses
   * the pointer to choose the insertion order. Returns false when the target
   * cannot be applied or changes nothing, so the canvas restores its preview.
   */
  const handleDropElement = (drop: CanvasDrop): boolean => {
    const document = documentOf(editorStateRef.current);
    if (document === null) {
      return false;
    }
    const placement = resolveCanvasPlacement(
      document,
      drop.elementId,
      drop.parentId,
      drop.position,
      drop.pointer,
    );
    if (placement === null) {
      return false;
    }
    // A landing that changes nothing is not a commit, so the canvas restores
    // its preview instead of leaving the element at an unrecorded position.
    if (
      applyCanvasPlacement(document, drop.elementId, placement) === document
    ) {
      return false;
    }
    // The canvas needs the answer synchronously, but the commit must resolve
    // against the latest tab state in case the document changed mid-drag.
    updateActiveEditor((latest) => {
      const committed = commitPreviewInState(latest);
      const latestDocument = documentOf(committed);
      if (latestDocument === null) {
        return committed;
      }
      const latestPlacement = resolveCanvasPlacement(
        latestDocument,
        drop.elementId,
        drop.parentId,
        drop.position,
        drop.pointer,
      );
      if (latestPlacement === null) {
        return committed;
      }
      return applyCanvasPlacementInState(
        committed,
        drop.elementId,
        latestPlacement,
      );
    });
    return true;
  };

  /** Copies a local image beside the design and returns its stored reference. */
  const handleChooseImage = async (): Promise<string | undefined> => {
    try {
      const result = await chooseImageAsset({
        filePath: editorStateRef.current.filePath,
      });
      if (result.status === 'chosen') {
        return result.url;
      }
      if (result.status === 'failed') {
        setInputNotice(result.errors[0]?.message ?? '无法复制图片资源');
      }
    } catch (error) {
      setInputNotice(errorMessage(error));
    }
    return undefined;
  };

  const handleUpdate = (patch: ElementPatch) => {
    updateActiveEditor((current) => {
      const committed = commitPreviewInState(current);
      const document = documentOf(committed);
      const selectionId = selectionIdOf(committed);
      if (document === null || selectionId === null) {
        return committed;
      }
      return commitEdit(committed, updateElement(document, selectionId, patch));
    });
  };

  const handleAlign = (alignment: ElementAlignment) => {
    updateActiveEditor((current) => {
      const committed = commitPreviewInState(current);
      const document = documentOf(committed);
      const selectionId = selectionIdOf(committed);
      if (document === null || selectionId === null) {
        return committed;
      }
      return commitEdit(
        committed,
        alignElement(document, selectionId, alignment),
      );
    });
  };

  const handleTransform = (operation: ElementTransform) => {
    updateActiveEditor((current) =>
      transformSelectionInState(current, operation),
    );
  };

  const handleCreateElement = (creation: CanvasCreation) => {
    const { type, bounds } = creation;
    updateActiveEditor((current) => {
      const committed = commitPreviewInState(current);
      const document = documentOf(committed);
      if (document === null) {
        return committed;
      }
      const id = createElementId(document, type);
      if (creation.type === 'frame') {
        return commitEdit(committed, drawFrame(document, id, bounds), id);
      }
      const { parentId, pointer } = creation;
      const defaults = createDefaultElement(type, id);
      const element =
        defaults.type === 'text' && creation.type === 'text'
          ? {
              ...defaults,
              textStyle: {
                ...defaults.textStyle,
                content: literalText(creation.content),
                textGrowth: 'fixed-width' as const,
                width: bounds.width,
              },
            }
          : { ...defaults, width: bounds.width, height: bounds.height };
      const staged = addElement(document, null, element);
      const placement = resolveCanvasPlacement(
        staged,
        id,
        parentId,
        bounds,
        pointer,
      );
      return placement === null
        ? committed
        : commitEdit(
            committed,
            applyCanvasPlacement(staged, id, placement),
            id,
          );
    });
  };

  const handleEditText = (id: string, content: string) => {
    updateActiveEditor((current) => {
      const committed = commitPreviewInState(current);
      const document = documentOf(committed);
      if (document === null || findElement(document, id)?.type !== 'text') {
        return committed;
      }
      return commitEdit(
        committed,
        updateElement(document, id, {
          textStyle: { content: literalText(content) },
        }),
        id,
      );
    });
  };

  const handleRename = (id: string, name: string) => {
    updateActiveEditor((current) =>
      renameElementInState(commitPreviewInState(current), id, name),
    );
  };

  const handlePlaceElement = (placement: LayerDropPlacement) => {
    updateActiveEditor((current) =>
      placeElementInState(commitPreviewInState(current), placement),
    );
  };

  const handleDelete = () => {
    updateActiveEditor(deleteSelectionInState);
  };

  const handleUndo = () => {
    updateActiveEditor((current) => undoInState(cancelPreviewInState(current)));
  };

  const handleRedo = () => {
    updateActiveEditor((current) => redoInState(cancelPreviewInState(current)));
  };

  const showingHome = workspace.activeTabId === HOME_TAB_ID;
  const diagnostics = showingHome
    ? workspace.homeDiagnostics
    : editorState.diagnostics;
  const diagnosticsTitle = showingHome
    ? workspace.homeDiagnosticsTitle
    : editorState.diagnosticsTitle;

  const tabBar = (
    <TabBar
      activeTabId={workspace.activeTabId}
      projects={workspace.projects}
      runningTasks={runningTasks}
      busy={busy}
      onSelectHome={handleSelectHome}
      onSelectProject={handleSelectProject}
      onCloseProject={handleCloseProject}
      onCreate={handleCreate}
    />
  );

  return (
    <PropertyDraftContext.Provider value={draftRegistry}>
      {workspace.projects.map(
        ({ id, state }) =>
          state.session && (
            <ProjectAutosave
              key={id}
              projectId={id}
              session={state.session}
              saves={saves}
              document={documentOf(state)}
              filePath={state.filePath}
              dirty={state.dirty}
              paused={
                previewDocumentOf(state) !== null ||
                (id === workspace.activeTabId && invalidDraftOpen)
              }
              editVersion={state.editVersion}
              saveDesignFile={(input) =>
                saveDesignFile(
                  input.filePath === null
                    ? { ...input, draftId: `${windowId}:${id}` }
                    : { ...input, sessionId: state.sessionId ?? undefined },
                )
              }
              delayMs={saveDelayMs}
              onSaving={() =>
                setWorkspace((current) =>
                  updateProjectState(current, id, markSaving),
                )
              }
              onSaved={(result, version) =>
                setWorkspace((current) =>
                  applySaveToProject(current, id, result, version),
                )
              }
              onFailed={(errors) =>
                setWorkspace((current) =>
                  updateProjectState(current, id, (editor) =>
                    applySaveFailure(editor, errors),
                  ),
                )
              }
            />
          ),
      )}
      <div className="flex h-full flex-col overflow-hidden bg-[#F6F6F6] text-[#1A1A1A]">
        {exportNotice === null ? null : (
          <div
            role={exportNotice.failed ? 'alert' : 'status'}
            className="flex items-center justify-between gap-2 px-5 pt-3 text-xs"
          >
            <p className="break-all">{exportNotice.message}</p>
            <button
              type="button"
              onClick={() => setExportNotice(null)}
              className="cursor-pointer"
            >
              关闭
            </button>
          </div>
        )}
        {inputNotice === null ? null : (
          <section
            className="diagnostics input-notice"
            role="alert"
            aria-live="assertive"
            data-testid="input-notice"
          >
            <h2>请修正输入</h2>
            <p>{inputNotice}</p>
          </section>
        )}

        {diagnostics.length > 0 ? (
          <section className="diagnostics" role="alert" aria-live="polite">
            <h2>{diagnosticsTitle}</h2>
            <DiagnosticList diagnostics={diagnostics} />
          </section>
        ) : null}

        {showingHome ? (
          <>
            <header
              data-testid="window-chrome"
              className="relative flex h-[63px] shrink-0 items-center justify-center bg-[#F6F6F6] px-3 md:px-24"
            >
              {tabBar}
              <div
                aria-hidden="true"
                className="absolute right-3 hidden h-8 items-center gap-5 rounded-full bg-[#F6F6F6] px-2 text-[#222222] md:flex"
              >
                <CircleUser size={16} strokeWidth={2} />
                <Play size={16} strokeWidth={2} />
              </div>
            </header>
            <Home
              records={homeRecords(workspace)}
              opening={opening}
              creating={creating}
              managing={managing || closingProject}
              onOpen={handleOpen}
              onCreate={handleCreate}
              onOpenRecord={handleOpenRecord}
              onRenameRecord={handleRenameRecord}
              onDeleteRecord={handleDeleteRecord}
            />
          </>
        ) : (
          <>
            {editorState.saveStatus === 'error' ? (
              <section
                className="diagnostics save-error"
                role="alert"
                aria-live="assertive"
                data-testid="save-error"
              >
                <h2>保存失败</h2>
                <DiagnosticList diagnostics={editorState.saveErrors} />
                <p className="save-error-hint">
                  最近一次成功保存的文件保持不变，当前编辑仍在编辑器中。
                </p>
                <div className="flex gap-2">
                  <button type="button" onClick={handleRetry}>
                    重试保存
                  </button>
                  {editorState.pendingAction?.type === 'close' ? (
                    <>
                      <button type="button" onClick={handleDiscardClose}>
                        放弃修改并关闭
                      </button>
                      <button type="button" onClick={handleCancelClose}>
                        取消关闭
                      </button>
                    </>
                  ) : null}
                </div>
              </section>
            ) : null}

            {editorState.warnings.length > 0 ? (
              <section
                className="diagnostics import-warnings"
                role="status"
                aria-live="polite"
                data-testid="import-warnings"
              >
                <h2>导入提示</h2>
                <DiagnosticList diagnostics={editorState.warnings} />
              </section>
            ) : null}

            <Editor
              writeLocked={editorState.session?.canWrite() === false}
              agent={agent}
              document={document}
              layout={layout}
              canvasSessionKey={workspace.activeTabId}
              previewDocument={previewDocument}
              imageSources={imageSources}
              imageErrors={imageErrors}
              shaderSources={shaderSources}
              shaderErrors={shaderErrors}
              onRetryImage={retryImages}
              onRetryShader={retryShaders}
              onChooseImage={handleChooseImage}
              selectionIds={selectionIds}
              collapsedLayerIds={editorState.collapsedLayerIds}
              inspectorExpanded={inspectorExpandedOf(editorState)}
              tabBar={tabBar}
              documentName={documentName(
                editorState.filePath ?? editorState.sourcePath,
              )}
              saveStatus={
                document === null ? null : saveStatusText(editorState)
              }
              busy={busy}
              onOpen={handleOpen}
              onCreate={handleCreate}
              onExport={handleExport}
              layerExport={{
                options: layerExportOptions,
                disabled: busy,
                exporting: exporting === 'layer',
                onOptionsChange: setLayerExportOptions,
                onExport: handleExportLayer,
              }}
              onSelect={handleSelect}
              onSelectMany={handleSelectMany}
              onToggleInspector={handleToggleInspector}
              onDropElement={handleDropElement}
              onCreateElement={handleCreateElement}
              onEditText={handleEditText}
              onUpdate={handleUpdate}
              onPreviewProperties={handlePreviewProperties}
              onCommitProperty={handleCommitProperty}
              onCancelProperty={handleCancelProperty}
              onAlign={handleAlign}
              onTransform={handleTransform}
              onRename={handleRename}
              onSetLayerCollapsed={(id, collapsed) =>
                updateActiveEditor((current) =>
                  setLayerCollapsed(current, id, collapsed),
                )
              }
              onToggleLayerVisibility={(id) =>
                updateActiveEditor((current) =>
                  toggleLayerVisibility(commitPreviewInState(current), id),
                )
              }
              onPlaceElement={handlePlaceElement}
              onDelete={handleDelete}
              canUndo={canUndoOf(editorState)}
              canRedo={canRedoOf(editorState)}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onSave={handleSave}
              createCanvasEngine={createCanvasEngine}
            />
          </>
        )}
      </div>
    </PropertyDraftContext.Provider>
  );
}
