import {
  createDiagnostic,
  DiagnosticCodes,
  isPlainObject,
  layoutIssueToDiagnostic,
  rememberVisibilityLayout,
  resolveVisibilityLayout,
  validateDesignDocument,
  type DesignDocument,
  type DesignElement,
  type Diagnostic,
  type ValidationResult,
} from '@design-ai/design-schema';
import { findElementParent } from '../document/alignment';
import {
  deleteElement,
  deleteElements,
  findElement,
  mergeElementPatches,
  updateElement,
  type ElementPatch,
} from '../document/edit';
import {
  moveElement,
  moveElementTo,
  placeElement,
  type ElementPlacement,
  type ElementPosition,
} from '../document/move';
import {
  transformElements,
  type ElementTransform,
} from '../document/transform';

type FrameElement = Extract<DesignElement, { type: 'frame' }>;

/** How many design document snapshots one session keeps for undo. */
export const EDIT_HISTORY_LIMIT = 100;

/** A competing edit is busy. A rejected task writer is no longer active. */
export function writeDeniedError(writer?: symbol) {
  return writer === undefined
    ? ({ code: 'DOCUMENT_BUSY', message: '设计稿已有正在进行的任务' } as const)
    : ({ code: 'TASK_INACTIVE', message: '任务已失效' } as const);
}

/** Immutable state read by the canvas, layer tree and inspector. */
export interface EditorSnapshot {
  /** Advances on committed document edits, including undo and redo. */
  readonly revision: number;
  readonly document: DesignDocument;
  /**
   * Uncommitted property preview derived from `document`, or `null`. The
   * canvas may render it, but saving and history read the committed document.
   */
  readonly previewDocument: DesignDocument | null;
  /** Selected element ids in selection order, without duplicates. */
  readonly selectedElementIds: readonly string[];
  readonly inspectorExpanded: boolean;
}

/** One element patch inside a preview transaction. */
export interface ElementPreview {
  readonly elementId: string;
  readonly patch: ElementPatch;
}

/** One atomic session change, expressed as data. */
export type EditorCommand =
  | { type: 'select'; elementIds: readonly string[] }
  | { type: 'set-inspector-expanded'; expanded: boolean }
  | { type: 'replace-document'; document: DesignDocument; writer?: symbol }
  | { type: 'transform-selection'; operation: ElementTransform }
  | {
      type: 'move-element';
      elementId: string;
      /** Design declaration coordinates, relative to the parent content box. */
      position: Partial<ElementPosition>;
    }
  | {
      /**
       * Moves one element into a free-layout container (or the root) as one
       * atomic edit, placing it at a declaration position inside that
       * container's content box. Cross-container moves land in front.
       */
      type: 'move-element-to';
      elementId: string;
      parentId: string | null;
      position: ElementPosition;
    }
  | {
      /**
       * Places one element under a new parent and sibling order as one atomic
       * edit. Free-layout drops preserve the canvas position, auto-layout
       * targets arrange the element themselves, and an unchanged placement is
       * a no-op.
       */
      type: 'place-element';
      elementId: string;
      parentId: string | null;
      beforeId?: string;
      afterId?: string;
      preserveCanvasPosition: boolean;
    }
  | { type: 'delete-element'; elementId: string }
  | { type: 'delete-selection' }
  | {
      /**
       * Renames one element. The name is trimmed; an empty name or the current
       * name is a no-op, so the document keeps its display fallback.
       */
      type: 'rename-element';
      elementId: string;
      name: string;
    }
  | {
      /**
       * Previews a property patch without committing it. Repeated previews for
       * the same element merge, so sibling fields stay visible together.
       */
      type: 'preview-element';
      elementId: string;
      patch: ElementPatch;
    }
  | {
      /**
       * Previews one patch per element as part of the same uncommitted
       * transaction. Repeated batches merge per element, and the whole batch
       * commits or cancels as one history step.
       */
      type: 'preview-elements';
      patches: readonly ElementPreview[];
    }
  | { type: 'commit-preview' }
  | { type: 'cancel-preview' }
  | {
      /** Records the save target without adding a design history step. */
      type: 'set-document-path';
      filePath: string;
    }
  | { type: 'undo' }
  | { type: 'redo' };

export interface EditorCommandResult {
  /** False when the command was invalid; the snapshot is then unchanged. */
  ok: boolean;
  /** The published snapshot, equal to the previous one for no-op commands. */
  snapshot: EditorSnapshot;
  /** Validation failures for an invalid document command. */
  diagnostics: Diagnostic[];
  /** Whether this command published a new snapshot. */
  changed: boolean;
}

export interface EditorSelectors {
  elementById(snapshot: EditorSnapshot, id: string): DesignElement | undefined;
  selectedElement(snapshot: EditorSnapshot): DesignElement | undefined;
  selectedElements(snapshot: EditorSnapshot): DesignElement[];
  parentOf(snapshot: EditorSnapshot, id: string): FrameElement | undefined;
  elementsByName(snapshot: EditorSnapshot, name: string): DesignElement[];
}

/** Revision zero identifies elements present when the document opened. */
export interface ElementChanges {
  readonly revision: number;
  readonly removed: readonly string[];
  readonly added: readonly (readonly [id: string, createdAt: number])[];
}

export interface EditorSession {
  /** Applies one command and returns its result synchronously. */
  dispatch(command: EditorCommand): EditorCommandResult;
  /** The current snapshot; unchanged state returns the same object. */
  getSnapshot(): EditorSnapshot;
  /** Stable across edits while present, retired on removal even if the ID returns. */
  elementIdentity(id: string): symbol | undefined;
  /** Listens for published snapshots and returns an unsubscribe function. */
  subscribe(listener: (snapshot: EditorSnapshot) => void): () => void;
  /** Reports IDs retired by each committed edit, including intermediate batches. */
  onElementsRemoved(listener: (ids: readonly string[]) => void): () => void;
  /** Undo and redo restore creation revisions, even for reused IDs. */
  onElementChanges(listener: (changes: ElementChanges) => void): () => void;
  /** A task in a different session owns the same file until this signal aborts. */
  blockWritesUntil(signal: AbortSignal): boolean;
  /** Only this task's writer may publish until finish or session shutdown. */
  beginWriteTask(onFinish?: (changed: boolean) => void):
    | {
        readonly writer: symbol;
        readonly startRevision: number;
        finish(): void;
      }
    | undefined;
  /** Without a writer, checks whether ordinary editing is available. */
  canWrite(writer?: symbol): boolean;
  stopWriteTask(): void;
  /** Whether an earlier design document snapshot can be restored. */
  canUndo(): boolean;
  /** Whether an undone design document snapshot can be restored again. */
  canRedo(): boolean;
  readonly selectors: EditorSelectors;
}

function childElements(element: DesignElement): DesignElement[] {
  return element.type === 'frame' ? (element.children ?? []) : [];
}

function creationRevisions(
  document: DesignDocument,
  revision: number,
  previous?: ReadonlyMap<string, number>,
): ReadonlyMap<string, number> {
  const ids = new Map<string, number>();
  const pending = [...document.children];
  while (pending.length > 0) {
    const element = pending.pop();
    if (element === undefined) {
      continue;
    }
    ids.set(element.id, previous?.get(element.id) ?? revision);
    pending.push(...childElements(element));
  }
  return ids;
}

/** Deduplicates ids in first-seen order, keeping only existing elements. */
function normalizeSelection(
  ids: readonly string[],
  available: ReadonlyMap<string, number>,
): string[] {
  const seen = new Set<string>();
  const selected: string[] = [];
  for (const id of ids) {
    if (!seen.has(id) && available.has(id)) {
      seen.add(id);
      selected.push(id);
    }
  }
  return selected;
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((id, index) => id === right[index])
  );
}

/** Clearing and restoring a field may reorder keys. Only array order matters. */
function sameDocumentContent(
  left: DesignDocument,
  right: DesignDocument,
): boolean {
  // Walk deep frame trees without recursion and skip unchanged subtrees.
  const pending: [unknown, unknown][] = [[left, right]];
  for (let pair = pending.pop(); pair; pair = pending.pop()) {
    const [a, b] = pair;
    if (a === b) continue;
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) pending.push([a[i], b[i]]);
      continue;
    }
    if (!isPlainObject(a) || !isPlainObject(b)) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(b, key)) return false;
      pending.push([a[key], b[key]]);
    }
  }
  return true;
}

function createSelectors(): EditorSelectors {
  return {
    elementById(snapshot, id) {
      return findElement(snapshot.document, id);
    },

    selectedElement(snapshot) {
      if (snapshot.selectedElementIds.length !== 1) {
        return undefined;
      }
      const [id] = snapshot.selectedElementIds;
      return id === undefined ? undefined : findElement(snapshot.document, id);
    },

    selectedElements(snapshot) {
      return snapshot.selectedElementIds.flatMap((id) => {
        const element = findElement(snapshot.document, id);
        return element === undefined ? [] : [element];
      });
    },

    parentOf(snapshot, id) {
      return findElementParent(snapshot.document, id) ?? undefined;
    },

    elementsByName(snapshot, name) {
      const matches: DesignElement[] = [];
      const visit = (elements: readonly DesignElement[]): void => {
        for (const element of elements) {
          if (element.name === name) {
            matches.push(element);
          }
          visit(childElements(element));
        }
      };
      visit(snapshot.document.children);
      return matches;
    },
  };
}

/** Check a complete candidate and its visible layout without publishing it. */
export function validateDocumentEdit(
  document: DesignDocument,
  previous: DesignDocument,
): ValidationResult {
  const validation = validateDesignDocument(document);
  if (!validation.ok) return validation;
  const { document: next, issues } = resolveVisibilityLayout(
    validation.document,
    previous,
  );
  return issues.length
    ? { ok: false, errors: issues.map(layoutIssueToDiagnostic) }
    : { ok: true, document: next };
}

/**
 * Creates an independent editor session around one design document. The
 * session owns the immutable snapshot; views commit changes only through
 * `dispatch` and read the result as one snapshot.
 */
export function createEditorSession(document: DesignDocument): EditorSession {
  let snapshot: EditorSnapshot = {
    revision: 0,
    document,
    previewDocument: null,
    selectedElementIds: [],
    inspectorExpanded: true,
  };
  const listeners = new Set<(snapshot: EditorSnapshot) => void>();
  const elementListeners = new Set<(changes: ElementChanges) => void>();
  let blockedBy: AbortSignal | undefined;
  const selectors = createSelectors();
  let available = creationRevisions(document, 0);
  const identities = new Map<string, symbol>();
  type HistoryEntry = {
    document: DesignDocument;
    births: ReadonlyMap<string, number>;
  };
  /** Documents before each committed edit, oldest first, bounded. */
  let undoStack: HistoryEntry[] = [];
  /** Documents superseded by undo, most recently undone last. */
  let redoStack: HistoryEntry[] = [];
  let historyGroup:
    | {
        document: DesignDocument;
        revision: number;
        writer: symbol;
        births: ReadonlyMap<string, number>;
        onFinish?: (changed: boolean) => void;
      }
    | undefined;
  /** Merged per-element patches behind the current preview; never history. */
  let previewPatches = new Map<string, ElementPatch>();

  function publish(next: EditorSnapshot): EditorCommandResult {
    snapshot = next;
    for (const listener of [...listeners]) {
      listener(next);
    }
    return { ok: true, snapshot: next, diagnostics: [], changed: true };
  }

  /** A valid command that leaves the current snapshot in place. */
  function noChange(): EditorCommandResult {
    return { ok: true, snapshot, diagnostics: [], changed: false };
  }

  /** An invalid command that leaves the current snapshot in place. */
  function invalid(diagnostics: Diagnostic[]): EditorCommandResult {
    return { ok: false, snapshot, diagnostics, changed: false };
  }

  function select(elementIds: readonly string[]): EditorCommandResult {
    const selected = normalizeSelection(elementIds, available);
    if (sameIds(selected, snapshot.selectedElementIds)) {
      return noChange();
    }
    return publish({ ...snapshot, selectedElementIds: selected });
  }

  function setInspectorExpanded(expanded: boolean): EditorCommandResult {
    if (snapshot.inspectorExpanded === expanded) {
      return noChange();
    }
    return publish({ ...snapshot, inspectorExpanded: expanded });
  }

  /** Adds one snapshot to the bounded undo stack. */
  function pushUndo(entry: HistoryEntry): void {
    undoStack.push(entry);
    if (undoStack.length > EDIT_HISTORY_LIMIT) {
      undoStack.shift();
    }
  }

  /** Records the document before a committed edit and invalidates redo. */
  function recordEdit(document: DesignDocument, births = available): void {
    pushUndo({ document, births });
    redoStack.length = 0;
  }

  /**
   * Drops the merged patches behind the preview without touching the committed
   * document or the snapshot.
   */
  function clearPreviewPatch(): void {
    previewPatches = new Map();
  }

  function restoreElements(
    next: ReadonlyMap<string, number>,
    revision: number,
  ) {
    if (next === available) return;
    const removed: string[] = [];
    const added: [string, number][] = [];
    for (const [id, birth] of available) {
      if (next.get(id) === birth) continue;
      identities.delete(id);
      removed.push(id);
    }
    for (const [id, birth] of next) {
      if (available.get(id) !== birth) added.push([id, birth]);
    }
    if (!removed.length && !added.length) return;
    available = next;
    return { revision, removed, added };
  }

  /** Publishes an edited or restored document, keeping valid selections. */
  function publishDocument(
    document: DesignDocument,
    births = creationRevisions(document, snapshot.revision + 1, available),
  ): EditorCommandResult {
    clearPreviewPatch();
    const changes = restoreElements(births, snapshot.revision + 1);
    const selectedElementIds = normalizeSelection(
      snapshot.selectedElementIds,
      available,
    );
    const result = publish({
      ...snapshot,
      revision: snapshot.revision + 1,
      document,
      previewDocument: null,
      selectedElementIds,
    });
    if (changes)
      for (const listener of [...elementListeners]) listener(changes);
    return result;
  }

  /**
   * Validates one edited document, then records and publishes it as a single
   * history step. Invalid documents and edits that restore the committed
   * content leave the snapshot and history unchanged.
   */
  function commitDocument(document: DesignDocument): EditorCommandResult {
    const validation = validateDocumentEdit(document, snapshot.document);
    if (!validation.ok) {
      return invalid(validation.errors);
    }
    const next = validation.document;
    if (sameDocumentContent(next, snapshot.document)) {
      if (snapshot.previewDocument === null) {
        return noChange();
      }
      clearPreviewPatch();
      return publish({ ...snapshot, previewDocument: null });
    }
    if (!historyGroup) recordEdit(snapshot.document);
    return publishDocument(next);
  }

  /** An invalid result for a command whose target element is missing. */
  function elementNotFound(
    elementId: string,
    action: string,
  ): EditorCommandResult {
    return invalid([
      createDiagnostic(
        DiagnosticCodes.elementNotFound,
        '$',
        `找不到要${action}的元素 "${elementId}"`,
      ),
    ]);
  }

  function replaceDocument(document: DesignDocument): EditorCommandResult {
    if (document === snapshot.document) {
      return noChange();
    }
    return commitDocument(document);
  }

  function moveElementCommand(command: {
    elementId: string;
    position: Partial<ElementPosition>;
  }): EditorCommandResult {
    if (findElement(snapshot.document, command.elementId) === undefined) {
      return elementNotFound(command.elementId, '移动');
    }
    const document = moveElement(
      snapshot.document,
      command.elementId,
      command.position,
    );
    if (document === snapshot.document) {
      return noChange();
    }
    return commitDocument(document);
  }

  function moveElementToCommand(command: {
    elementId: string;
    parentId: string | null;
    position: ElementPosition;
  }): EditorCommandResult {
    if (findElement(snapshot.document, command.elementId) === undefined) {
      return elementNotFound(command.elementId, '移动');
    }
    const document = moveElementTo(
      snapshot.document,
      command.elementId,
      command.parentId,
      command.position,
    );
    if (document === snapshot.document) {
      return noChange();
    }
    return commitDocument(document);
  }

  /** Applies a layer panel placement as one history step. */
  function placeElementCommand(command: {
    elementId: string;
    parentId: string | null;
    beforeId?: string;
    afterId?: string;
    preserveCanvasPosition: boolean;
  }): EditorCommandResult {
    if (findElement(snapshot.document, command.elementId) === undefined) {
      return elementNotFound(command.elementId, '移动');
    }
    const placement: ElementPlacement = {
      parentId: command.parentId,
      beforeId: command.beforeId,
      afterId: command.afterId,
      preserveCanvasPosition: command.preserveCanvasPosition,
    };
    const document = placeElement(
      snapshot.document,
      command.elementId,
      placement,
    );
    if (document === snapshot.document) {
      return noChange();
    }
    return commitDocument(document);
  }

  function deleteElementCommand(elementId: string): EditorCommandResult {
    if (findElement(snapshot.document, elementId) === undefined) {
      return elementNotFound(elementId, '删除');
    }
    return commitDocument(deleteElement(snapshot.document, elementId));
  }

  /**
   * Commits an explicit name. Blank names keep the element's display fallback
   * and an unchanged name adds neither history nor a save.
   */
  function renameElementCommand(
    elementId: string,
    name: string,
  ): EditorCommandResult {
    const element = findElement(snapshot.document, elementId);
    if (element === undefined) {
      return elementNotFound(elementId, '重命名');
    }
    const trimmed = name.trim();
    if (trimmed.length === 0 || trimmed === element.name) {
      return noChange();
    }
    return commitDocument(
      updateElement(snapshot.document, elementId, { name: trimmed }),
    );
  }

  /**
   * Builds an uncommitted document from the committed one. Preview publishes
   * are view state: they never record history, clear redo or mark the
   * document for saving. A batch either previews every named element or
   * leaves the current preview untouched.
   */
  function previewElementsCommand(command: {
    patches: readonly ElementPreview[];
  }): EditorCommandResult {
    if (command.patches.length === 0) {
      return noChange();
    }
    for (const entry of command.patches) {
      if (findElement(snapshot.document, entry.elementId) === undefined) {
        return elementNotFound(entry.elementId, '预览');
      }
    }

    const merged = new Map(previewPatches);
    for (const entry of command.patches) {
      const current = merged.get(entry.elementId);
      merged.set(
        entry.elementId,
        current === undefined
          ? { ...entry.patch }
          : mergeElementPatches(current, entry.patch),
      );
    }

    let document = snapshot.document;
    for (const [elementId, patch] of merged) {
      document = updateElement(document, elementId, patch);
    }
    const validation = validateDesignDocument(document);
    if (!validation.ok) {
      return invalid(validation.errors);
    }
    previewPatches = merged;
    return publish({
      ...snapshot,
      previewDocument: rememberVisibilityLayout(
        validation.document,
        snapshot.document,
      ),
    });
  }

  function previewElementCommand(command: {
    elementId: string;
    patch: ElementPatch;
  }): EditorCommandResult {
    return previewElementsCommand({
      patches: [{ elementId: command.elementId, patch: command.patch }],
    });
  }

  /**
   * Commits the accumulated preview as exactly one history step. Committing a
   * preview that restored the committed content only clears the preview.
   */
  function commitPreviewCommand(): EditorCommandResult {
    if (snapshot.previewDocument === null) {
      return noChange();
    }
    return commitDocument(snapshot.previewDocument);
  }

  /** Restores the committed document view and discards the preview. */
  function cancelPreviewCommand(): EditorCommandResult {
    if (previewPatches.size === 0 && snapshot.previewDocument === null) {
      return noChange();
    }
    clearPreviewPatch();
    return publish({ ...snapshot, previewDocument: null });
  }

  function setDocumentPath(filePath: string): EditorCommandResult {
    if (snapshot.document.filePath === filePath) {
      return noChange();
    }
    // The save target belongs to every version of the document, so restored
    // snapshots and previews keep pointing at it without becoming edits.
    const withPath = (document: DesignDocument): DesignDocument =>
      document.filePath === filePath ? document : { ...document, filePath };
    const relocate = (entry: HistoryEntry) => ({
      ...entry,
      document: withPath(entry.document),
    });
    undoStack = undoStack.map(relocate);
    redoStack = redoStack.map(relocate);
    if (historyGroup) historyGroup.document = withPath(historyGroup.document);
    return publish({
      ...snapshot,
      document: withPath(snapshot.document),
      previewDocument:
        snapshot.previewDocument === null
          ? null
          : withPath(snapshot.previewDocument),
    });
  }

  function undoCommand(): EditorCommandResult {
    const entry = undoStack.pop();
    if (entry === undefined) {
      return noChange();
    }
    redoStack.push({ document: snapshot.document, births: available });
    return publishDocument(entry.document, entry.births);
  }

  function redoCommand(): EditorCommandResult {
    const entry = redoStack.pop();
    if (entry === undefined) {
      return noChange();
    }
    pushUndo({ document: snapshot.document, births: available });
    return publishDocument(entry.document, entry.births);
  }

  function stopWriteTask() {
    const start = historyGroup;
    if (!start) return;
    historyGroup = undefined;
    const changed =
      snapshot.revision !== start.revision &&
      !sameDocumentContent(start.document, snapshot.document);
    if (changed) recordEdit(start.document, start.births);
    else {
      const changes = restoreElements(start.births, snapshot.revision);
      if (changes)
        for (const listener of [...elementListeners]) listener(changes);
    }
    start.onFinish?.(changed);
  }

  function canWrite(writer?: symbol) {
    return (!blockedBy || blockedBy.aborted) && historyGroup?.writer === writer;
  }

  return {
    dispatch(command) {
      const writer =
        command.type === 'replace-document' ? command.writer : undefined;
      if (
        command.type !== 'select' &&
        command.type !== 'set-inspector-expanded' &&
        command.type !== 'set-document-path' &&
        !canWrite(writer)
      ) {
        const { code, message } = writeDeniedError(writer);
        return invalid([createDiagnostic(code, '$', message)]);
      }
      switch (command.type) {
        case 'select':
          return select(command.elementIds);
        case 'set-inspector-expanded':
          return setInspectorExpanded(command.expanded);
        case 'replace-document':
          return replaceDocument(command.document);
        case 'transform-selection':
          return commitDocument(
            transformElements(
              snapshot.document,
              snapshot.selectedElementIds,
              command.operation,
            ),
          );
        case 'move-element':
          return moveElementCommand(command);
        case 'move-element-to':
          return moveElementToCommand(command);
        case 'place-element':
          return placeElementCommand(command);
        case 'delete-element':
          return deleteElementCommand(command.elementId);
        case 'delete-selection':
          return snapshot.selectedElementIds.length === 0
            ? noChange()
            : commitDocument(
                deleteElements(snapshot.document, snapshot.selectedElementIds),
              );
        case 'rename-element':
          return renameElementCommand(command.elementId, command.name);
        case 'preview-element':
          return previewElementCommand(command);
        case 'preview-elements':
          return previewElementsCommand(command);
        case 'commit-preview':
          return commitPreviewCommand();
        case 'cancel-preview':
          return cancelPreviewCommand();
        case 'set-document-path':
          return setDocumentPath(command.filePath);
        case 'undo':
          return undoCommand();
        case 'redo':
          return redoCommand();
      }
    },

    getSnapshot() {
      return snapshot;
    },

    elementIdentity(id) {
      if (!available.has(id)) return undefined;
      const identity = identities.get(id) ?? Symbol(id);
      identities.set(id, identity);
      return identity;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    onElementsRemoved(listener) {
      const notify = ({ removed }: ElementChanges) => {
        if (removed.length) listener(removed);
      };
      elementListeners.add(notify);
      return () => {
        elementListeners.delete(notify);
      };
    },

    onElementChanges(listener) {
      elementListeners.add(listener);
      return () => {
        elementListeners.delete(listener);
      };
    },

    blockWritesUntil(signal) {
      if (!canWrite() || snapshot.previewDocument) return false;
      blockedBy = signal;
      return true;
    },

    beginWriteTask(onFinish) {
      if (!canWrite() || snapshot.previewDocument) return undefined;
      const start = {
        document: snapshot.document,
        revision: snapshot.revision,
        writer: Symbol(),
        births: available,
        onFinish,
      };
      historyGroup = start;
      return {
        writer: start.writer,
        startRevision: start.revision,
        finish() {
          if (historyGroup === start) stopWriteTask();
        },
      };
    },

    stopWriteTask,
    canWrite,

    canUndo() {
      return canWrite() && undoStack.length > 0;
    },

    canRedo() {
      return canWrite() && redoStack.length > 0;
    },

    selectors,
  };
}
