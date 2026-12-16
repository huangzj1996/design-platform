import {
  createDiagnostic,
  type DesignDocument,
  type Diagnostic,
} from '@design-ai/design-schema';
import {
  bindDesignTask,
  createDesignBatchSubmitter,
  invalidDocumentError,
  type DesignTaskInput,
  type RepairScope,
  type AssignmentScope,
} from '@design-ai/design-tools';
import {
  createEditorSession,
  findElement,
  updateElement,
  writeDeniedError,
  type CanvasPlacement,
  type EditorCommand,
  type EditorCommandResult,
  type EditorSession,
  type EditorSnapshot,
  type ElementPosition,
  type ElementPreview,
  type ElementTransform,
} from '@design-ai/editor-core';
import { errorMessage } from './error-message';
import type { LayerDropPlacement } from './layer-drop';
import type {
  CreateDesignFileResult,
  DesktopDiagnosticCode,
  OpenDesignFileResult,
  SaveDesignFileResult,
} from '../electron-preload/contract';

/** Diagnostic codes for failures detected in the renderer. */
const OPEN_FAILED_CODE: DesktopDiagnosticCode = 'open_failed';
const FILE_WRITE_ERROR_CODE: DesktopDiagnosticCode = 'file_write_error';

export type PendingAction =
  | { type: 'open' }
  | { type: 'create' }
  | { type: 'close' }
  | { type: 'home' }
  | { type: 'close-project'; projectId: string }
  | { type: 'project'; projectId: string };

export type SaveStatus = 'idle' | 'saving' | 'error';

export const OPEN_FAILURE_TITLE = '无法打开设计稿';
export const CREATE_FAILURE_TITLE = '无法新建设计稿';
export const MOVE_FAILURE_TITLE = '无法移动元素';
export const DELETE_FAILURE_TITLE = '无法删除元素';
export const RENAME_FAILURE_TITLE = '无法重命名图层';
export const PROPERTY_FAILURE_TITLE = '无法修改属性';
export const HISTORY_FAILURE_TITLE = '无法撤销或重做';

export interface EditorState {
  /** Session owning this tab's document, selection and inspector state. */
  session: EditorSession | null;
  /** Reloading the same document in the same tab creates a new session. */
  sessionId: string | null;
  linkIdentity?: string;
  writeSignal?: AbortSignal;
  /** Latest published session snapshot, mirrored into React state. */
  snapshot: EditorSnapshot | null;
  /** Branches collapsed in this tab's layer tree. */
  collapsedLayerIds: ReadonlySet<string>;
  /** Save target of a native document; `null` for an unsaved import. */
  filePath: string | null;
  /** Pencil source of an imported draft, shown until the draft is saved. */
  sourcePath: string | null;
  diagnostics: Diagnostic[];
  diagnosticsTitle: string;
  warnings: Diagnostic[];
  /** Persistent edits since the last successful save; selections do not count. */
  dirty: boolean;
  /** Monotonic counter for persistent edits, used to debounce saves. */
  editVersion: number;
  saveStatus: SaveStatus;
  saveErrors: Diagnostic[];
  /** Close, switch or create waiting for a successful save. */
  pendingAction: PendingAction | null;
}

export const initialEditorState: EditorState = {
  session: null,
  sessionId: null,
  snapshot: null,
  collapsedLayerIds: new Set(),
  filePath: null,
  sourcePath: null,
  diagnostics: [],
  diagnosticsTitle: OPEN_FAILURE_TITLE,
  warnings: [],
  dirty: false,
  editVersion: 0,
  saveStatus: 'idle',
  saveErrors: [],
  pendingAction: null,
};

/** The document currently shown by a tab, sourced from its session. */
export function documentOf(state: EditorState): DesignDocument | null {
  return state.snapshot?.document ?? null;
}

/** The uncommitted property preview shown by the canvas, if any. */
export function previewDocumentOf(state: EditorState): DesignDocument | null {
  return state.snapshot?.previewDocument ?? null;
}

/** Selected element ids in selection order. */
export function selectionIdsOf(state: EditorState): readonly string[] {
  return state.snapshot?.selectedElementIds ?? [];
}

/** The first selected element id, used by element-scoped commands. */
export function selectionIdOf(state: EditorState): string | null {
  return selectionIdsOf(state)[0] ?? null;
}

/** The inspector expansion stored by the tab's session snapshot. */
export function inspectorExpandedOf(state: EditorState): boolean {
  return state.snapshot?.inspectorExpanded ?? true;
}

/** Whether the tab's session can restore an earlier design document. */
export function canUndoOf(state: EditorState): boolean {
  return state.session?.canUndo() ?? false;
}

/** Whether the tab's session can reapply the last undone document. */
export function canRedoOf(state: EditorState): boolean {
  return state.session?.canRedo() ?? false;
}

/** Keeps the document snapshot's path in sync with its actual save target. */
function withDocumentPath(
  document: DesignDocument,
  filePath: string,
): DesignDocument {
  if (document.filePath === filePath) {
    return document;
  }
  return { ...document, filePath };
}

/**
 * Applies a fresh document to the editor and creates its session. Opening
 * always starts from an empty selection and a clean save baseline.
 */
function withDocument(
  state: EditorState,
  document: DesignDocument,
  overrides: Partial<EditorState>,
): EditorState {
  const session = createEditorSession(document);
  return {
    ...state,
    session,
    sessionId: crypto.randomUUID(),
    snapshot: session.getSnapshot(),
    collapsedLayerIds: new Set(),
    sourcePath: null,
    diagnostics: [],
    warnings: [],
    dirty: false,
    editVersion: 0,
    saveStatus: 'idle',
    saveErrors: [],
    pendingAction: null,
    ...overrides,
  };
}

/**
 * Applies an open-file result to the editor. A failed or cancelled open leaves
 * the current design untouched; only diagnostics are shown for a failure.
 * An imported Pencil file becomes an unsaved native draft and keeps its
 * conversion warnings visible.
 */
export function applyOpenResult(
  state: EditorState,
  result: OpenDesignFileResult,
): EditorState {
  switch (result.status) {
    case 'cancelled':
      return state;
    case 'failed':
      return {
        ...state,
        diagnostics: result.errors,
        diagnosticsTitle: OPEN_FAILURE_TITLE,
      };
    case 'imported':
      return withDocument(state, result.document, {
        filePath: null,
        sourcePath: result.sourcePath,
        warnings: result.warnings,
      });
    case 'opened': {
      // The selected file is the save target, so record its path in the
      // snapshot; a moved file may still carry its previous path.
      const document = withDocumentPath(result.document, result.filePath);
      return withDocument(state, document, {
        filePath: result.filePath,
        linkIdentity: result.linkIdentity,
      });
    }
  }
}

export function applyCreateResult(
  state: EditorState,
  result: CreateDesignFileResult,
): EditorState {
  if (result.status === 'failed') {
    return {
      ...state,
      diagnostics: result.errors,
      diagnosticsTitle: CREATE_FAILURE_TITLE,
      pendingAction: null,
    };
  }
  return withDocument(state, result.document, {
    filePath: result.filePath,
    linkIdentity: result.linkIdentity,
  });
}

export function applyOpenError(
  state: EditorState,
  error: unknown,
): EditorState {
  return {
    ...state,
    diagnostics: [createDiagnostic(OPEN_FAILED_CODE, '$', errorMessage(error))],
    diagnosticsTitle: OPEN_FAILURE_TITLE,
  };
}

export function applyCreateError(
  state: EditorState,
  error: unknown,
): EditorState {
  return {
    ...state,
    diagnostics: [
      createDiagnostic(FILE_WRITE_ERROR_CODE, '$', errorMessage(error)),
    ],
    diagnosticsTitle: CREATE_FAILURE_TITLE,
    pendingAction: null,
  };
}

/** Marks a published session snapshot as a persistent edit. */
function markEdited(state: EditorState, snapshot: EditorSnapshot): EditorState {
  return {
    ...state,
    snapshot,
    dirty: true,
    editVersion: state.editVersion + 1,
  };
}

type UpdateEditor = (update: (state: EditorState) => EditorState) => void;

/** Keep each successful batch saveable, but close history only once per task. */
export function startEditorTask(
  input: DesignTaskInput,
  updateEditor: UpdateEditor,
  beforePublish?: (
    signal: AbortSignal,
    assignmentId?: string,
  ) => Promise<void | boolean>,
  linkedSessions: EditorSession[] = [],
) {
  const { session } = input;
  const busy = { ok: false, error: writeDeniedError() } as const;
  if (!session.canWrite()) return busy;
  const preview = session.dispatch({ type: 'commit-preview' });
  if (!preview.ok || preview.changed) {
    updateEditor((state) =>
      state.session === session
        ? applyDocumentResult(state, preview, PROPERTY_FAILURE_TITLE)
        : state,
    );
  }
  if (!preview.ok) {
    return {
      ok: false,
      error: invalidDocumentError(preview.diagnostics),
    } as const;
  }
  const bound = bindDesignTask(input);
  if (!bound.ok) return bound;
  const { binding } = bound;
  const controller = new AbortController();
  const refreshControls = () =>
    updateEditor((state) =>
      state.session === session
        ? {
            ...state,
            writeSignal: controller.signal.aborted
              ? undefined
              : controller.signal,
          }
        : state,
    );
  let changed = false;
  const task = session.beginWriteTask((netChange) => {
    changed = netChange;
    controller.abort();
    refreshControls();
  });
  if (!task) return busy;
  for (const peer of linkedSessions) {
    if (!peer.blockWritesUntil(controller.signal)) {
      task.finish();
      return busy;
    }
  }
  refreshControls();
  const submit = createDesignBatchSubmitter(
    binding,
    () => (session.canWrite(task.writer) ? binding : undefined),
    (snapshot) =>
      updateEditor((state) =>
        state.session === session ? markEdited(state, snapshot) : state,
      ),
    {
      writer: task.writer,
      beforePublish:
        beforePublish && ((id) => beforePublish(controller.signal, id)),
    },
  );
  return {
    ok: true,
    hasLinkedSessions: linkedSessions.length > 0,
    startRevision: task.startRevision,
    get changed() {
      return changed;
    },
    signal: controller.signal,
    submit: (
      request: unknown,
      repair?: RepairScope,
      assignment?: AssignmentScope,
    ) =>
      submit(request, repair, assignment).catch((error: unknown) => {
        task.finish();
        throw error;
      }),
    complete: task.finish,
    stop: task.finish,
    fail: task.finish,
  } as const;
}

/**
 * Records one persistent document edit through the session. An invalid
 * document keeps the previous snapshot and the save baseline unchanged.
 */
export function editDocument(
  state: EditorState,
  document: DesignDocument,
  selectionId: string | null = selectionIdOf(state),
): EditorState {
  if (state.session === null) {
    return state;
  }
  const beforeDocument = state.snapshot?.document ?? null;
  const replaced = state.session.dispatch({
    type: 'replace-document',
    document,
  });
  if (!replaced.ok) {
    return state;
  }
  const selected = state.session.dispatch({
    type: 'select',
    elementIds: selectionId === null ? [] : [selectionId],
  });
  // A session snapshot can change only to clear a preview; that is view
  // state, not a persistent edit.
  if (selected.snapshot.document === beforeDocument) {
    return { ...state, snapshot: selected.snapshot };
  }
  return markEdited(state, selected.snapshot);
}

/**
 * Commands applied through `applyDocumentCommand`. Preview commands update
 * the snapshot without dirtying the tab.
 */
type EditCommand = Exclude<
  EditorCommand,
  { type: 'select' | 'set-inspector-expanded' | 'set-document-path' }
>;

/**
 * Applies one edit command through the session. Invalid commands keep the last
 * valid snapshot and its history; unchanged commands do not touch the save
 * baseline.
 */
function applyDocumentCommand(
  state: EditorState,
  command: EditCommand,
  failureTitle: string,
): EditorState {
  if (state.session === null) {
    return state;
  }
  return applyDocumentResult(
    state,
    state.session.dispatch(command),
    failureTitle,
  );
}

function applyDocumentResult(
  state: EditorState,
  result: EditorCommandResult,
  failureTitle: string,
): EditorState {
  if (!result.ok) {
    return {
      ...state,
      diagnostics: result.diagnostics,
      diagnosticsTitle: failureTitle,
    };
  }
  if (!result.changed) {
    return state;
  }
  if (result.snapshot.document !== state.snapshot?.document) {
    return { ...markEdited(state, result.snapshot), diagnostics: [] };
  }
  return { ...state, snapshot: result.snapshot, diagnostics: [] };
}

/** Commits one drag landing as a single history step. */
export function moveElementInState(
  state: EditorState,
  elementId: string,
  position: Partial<ElementPosition>,
): EditorState {
  return applyDocumentCommand(
    state,
    { type: 'move-element', elementId, position },
    MOVE_FAILURE_TITLE,
  );
}

/**
 * Commits one drag landing into its resolved container as a single history
 * step, so position, parent and sibling order change atomically.
 */
export function moveElementToInState(
  state: EditorState,
  elementId: string,
  parentId: string | null,
  position: ElementPosition,
): EditorState {
  return applyDocumentCommand(
    state,
    { type: 'move-element-to', elementId, parentId, position },
    MOVE_FAILURE_TITLE,
  );
}

/**
 * Commits one layer panel placement — parent, sibling order and preserved
 * canvas position — as a single history step.
 */
export function placeElementInState(
  state: EditorState,
  placement: LayerDropPlacement,
): EditorState {
  const next = applyDocumentCommand(
    state,
    {
      type: 'place-element',
      elementId: placement.elementId,
      parentId: placement.parentId,
      beforeId: placement.beforeId,
      afterId: placement.afterId,
      preserveCanvasPosition: placement.preserveCanvasPosition,
    },
    MOVE_FAILURE_TITLE,
  );
  if (
    documentOf(next) !== documentOf(state) &&
    placement.parentId !== null &&
    placement.beforeId === undefined &&
    placement.afterId === undefined
  ) {
    return setLayerCollapsed(next, placement.parentId, false);
  }
  return next;
}

export function setLayerCollapsed(
  state: EditorState,
  id: string,
  collapsed: boolean,
): EditorState {
  if (state.collapsedLayerIds.has(id) === collapsed) {
    return state;
  }
  const collapsedLayerIds = new Set(state.collapsedLayerIds);
  if (collapsed) {
    collapsedLayerIds.add(id);
  } else {
    collapsedLayerIds.delete(id);
  }
  return { ...state, collapsedLayerIds };
}

export function toggleLayerVisibility(
  state: EditorState,
  id: string,
): EditorState {
  const document = documentOf(state);
  const element = document === null ? undefined : findElement(document, id);
  if (document === null || element === undefined) {
    return state;
  }
  return applyDocumentCommand(
    state,
    {
      type: 'replace-document',
      document: updateElement(document, id, {
        enabled: element.enabled === false,
      }),
    },
    PROPERTY_FAILURE_TITLE,
  );
}

/**
 * Commits one resolved canvas placement as a single history step: a free
 * landing moves the element to its declaration, while an auto-layout insertion
 * places it among the target's children.
 */
export function applyCanvasPlacementInState(
  state: EditorState,
  elementId: string,
  placement: CanvasPlacement,
): EditorState {
  if (placement.kind === 'free') {
    return moveElementToInState(
      state,
      elementId,
      placement.parentId,
      placement.position,
    );
  }
  return placeElementInState(state, {
    elementId,
    parentId: placement.parentId,
    beforeId: placement.beforeId,
    preserveCanvasPosition: false,
  });
}

/** Deletes the current selection as a single undo step. */
export function deleteSelectionInState(state: EditorState): EditorState {
  return applyDocumentCommand(
    commitPreviewInState(state),
    { type: 'delete-selection' },
    DELETE_FAILURE_TITLE,
  );
}

/**
 * Commits one trimmed layer name as a single undo step. A blank or unchanged
 * name leaves the document and the save baseline untouched.
 */
export function renameElementInState(
  state: EditorState,
  elementId: string,
  name: string,
): EditorState {
  return applyDocumentCommand(
    state,
    { type: 'rename-element', elementId, name },
    RENAME_FAILURE_TITLE,
  );
}

/**
 * Updates the uncommitted canvas preview for every supplied element patch.
 * Preview state is view-only: it does not dirty the tab, add history or enter
 * the saved document. The previews share one transaction and one commit.
 */
export function previewPropertiesInState(
  state: EditorState,
  previews: readonly ElementPreview[],
): EditorState {
  return applyDocumentCommand(
    state,
    { type: 'preview-elements', patches: previews },
    PROPERTY_FAILURE_TITLE,
  );
}

/** Commits the accumulated property preview as exactly one undo step. */
export function commitPreviewInState(state: EditorState): EditorState {
  if (!state.snapshot?.previewDocument) return state;
  return applyDocumentCommand(
    state,
    { type: 'commit-preview' },
    PROPERTY_FAILURE_TITLE,
  );
}

/** Applies one position tool to the current selection as a single edit. */
export function transformSelectionInState(
  state: EditorState,
  operation: ElementTransform,
): EditorState {
  return applyDocumentCommand(
    commitPreviewInState(state),
    { type: 'transform-selection', operation },
    PROPERTY_FAILURE_TITLE,
  );
}

/** Discards the property preview and restores the committed values. */
export function cancelPreviewInState(state: EditorState): EditorState {
  return applyDocumentCommand(
    state,
    { type: 'cancel-preview' },
    PROPERTY_FAILURE_TITLE,
  );
}

/** Restores the design document before the last committed edit. */
export function undoInState(state: EditorState): EditorState {
  return applyDocumentCommand(state, { type: 'undo' }, HISTORY_FAILURE_TITLE);
}

/** Reapplies the design document restored by the last undo. */
export function redoInState(state: EditorState): EditorState {
  return applyDocumentCommand(state, { type: 'redo' }, HISTORY_FAILURE_TITLE);
}

/** Commands that only change view state, never the design document. */
type ViewCommand = Extract<
  EditorCommand,
  { type: 'select' | 'set-inspector-expanded' }
>;

/**
 * Applies a view-only command through the session. The design document and
 * the save baseline stay exactly as they were.
 */
function applyViewCommand(
  state: EditorState,
  command: ViewCommand,
): EditorState {
  if (state.session === null) {
    return state;
  }
  const result = state.session.dispatch(command);
  return result.changed ? { ...state, snapshot: result.snapshot } : state;
}

/** Replaces the selection with the given ids, in selection order. */
export function selectElements(
  state: EditorState,
  elementIds: readonly string[],
): EditorState {
  return applyViewCommand(state, {
    type: 'select',
    elementIds,
  });
}

/** Selects one element, or clears the selection when the id is null. */
export function selectElement(
  state: EditorState,
  selectionId: string | null,
): EditorState {
  return selectElements(state, selectionId === null ? [] : [selectionId]);
}

/** Toggles the inspector expansion stored by the tab's session snapshot. */
export function toggleInspectorExpanded(state: EditorState): EditorState {
  return applyViewCommand(state, {
    type: 'set-inspector-expanded',
    expanded: !inspectorExpandedOf(state),
  });
}

export function markSaving(state: EditorState): EditorState {
  return { ...state, saveStatus: 'saving', saveErrors: [] };
}

/**
 * Applies a successful write. `savedVersion` is the edit version captured when
 * the snapshot was taken; edits made during the write leave the document dirty.
 */
export function applySaveResult(
  state: EditorState,
  result: Extract<SaveDesignFileResult, { status: 'saved' | 'skipped' }>,
  savedVersion: number,
): EditorState {
  if (state.session === null || state.snapshot === null) {
    return state;
  }

  // The saved snapshot records its own path so reopening keeps the target.
  // Recording it is not a design edit, so it leaves undo and redo intact.
  const saved = state.session.dispatch({
    type: 'set-document-path',
    filePath: result.filePath,
  });
  if (!saved.ok) {
    return state;
  }

  return {
    ...state,
    snapshot: saved.snapshot,
    filePath: result.filePath,
    linkIdentity:
      result.status === 'saved' ? result.linkIdentity : state.linkIdentity,
    dirty: state.dirty && state.editVersion !== savedVersion,
    saveStatus: 'idle',
    saveErrors: [],
  };
}

export function applySaveFailure(
  state: EditorState,
  errors: Diagnostic[],
): EditorState {
  return { ...state, saveStatus: 'error', saveErrors: errors };
}

/**
 * Abandons unsaved changes so a failed close can continue to the last
 * complete file. The in-memory document only serves the closing window.
 */
export function discardUnsavedChanges(state: EditorState): EditorState {
  return {
    ...state,
    dirty: false,
    saveStatus: 'idle',
    saveErrors: [],
    pendingAction: null,
  };
}

export function setPendingAction(
  state: EditorState,
  pendingAction: PendingAction | null,
): EditorState {
  return { ...state, pendingAction };
}

export function documentName(filePath: string | null): string {
  if (filePath === null) {
    return '尚未打开设计稿';
  }
  const segments = filePath.split(/[\\/]/).filter((segment) => segment !== '');
  return segments.at(-1) ?? filePath;
}
