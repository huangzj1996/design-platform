import {
  isPlainObject,
  rememberDeletionLayout,
  type DesignDocument,
  type DesignElement,
  type ElementInput,
} from '@design-ai/design-schema';
import {
  containsElement,
  createElementIdAllocator,
  deleteElement,
  findElementLocation,
  findElementParent,
  placeElement,
  validateDocumentEdit,
  writeDeniedError,
  type EditorSession,
  type EditorSnapshot,
} from '@design-ai/editor-core';
import { BatchSources } from './batch-diagnostics';
import { editElementProperties } from './element';
import { canWrite } from './scope';
import {
  validateDesignOperationRequest,
  type DesignOperationParseResult,
} from './request';
import {
  designOperationFailure,
  designOperationSuccess,
  type DesignOperationErrorCode,
  type DesignOperationResponse,
  type DesignOperationSummary,
} from './response';

// Copy every writable child list iteratively. v2 supports deeply nested frames.
function copyTree(
  sources: (DesignElement | ElementInput)[],
  idFor: (element: DesignElement | ElementInput) => string | undefined,
): DesignElement[] {
  const roots: DesignElement[] = [];
  const pending = [{ sources, target: roots }];
  for (let group = pending.pop(); group; group = pending.pop()) {
    for (const element of group.sources) {
      const id = idFor(element);
      // Exhausted the allocation budget. Never return a partial subtree.
      if (id === undefined) return [];
      if (element.type !== 'frame') {
        group.target.push({ ...element, id });
        continue;
      }
      const { children, ...frame } = element;
      const copy: DesignElement = { ...frame, id };
      group.target.push(copy);
      if (children) {
        copy.children = [];
        pending.push({ sources: children, target: copy.children });
      }
    }
  }
  return roots;
}

// Reordering JSON object keys (e.g. clearing then restoring a field) isn't
// an edit. Array order matters, and child edits count against their own IDs.
function directProperties(element: DesignElement) {
  return JSON.stringify({ ...element, children: undefined }, (_, value) =>
    isPlainObject(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
}

function indexTree(roots: DesignElement[]) {
  const entries = new Map<
    string,
    { element: DesignElement; parentId: string | null }
  >();
  const pending: { children: DesignElement[]; parentId: string | null }[] = [
    { children: roots, parentId: null },
  ];
  for (let group = pending.pop(); group; group = pending.pop()) {
    for (const element of group.children) {
      entries.set(element.id, { element, parentId: group.parentId });
      if (element.type === 'frame' && element.children) {
        pending.push({ children: element.children, parentId: element.id });
      }
    }
  }
  return entries;
}

// Compare order only among siblings that kept their parent. Inserts, removals
// and arrivals from another parent can all shift the absolute index.
export function retainedRanks(
  tree: ReadonlyMap<string, { parentId?: string | null }>,
  other: ReadonlyMap<string, { parentId?: string | null }>,
) {
  const ranks = new Map<string, number>();
  const counts = new Map<string | null, number>();
  for (const [id, { parentId = null }] of tree) {
    if (!other.has(id) || (other.get(id)?.parentId ?? null) !== parentId)
      continue;
    const index = counts.get(parentId) ?? 0;
    ranks.set(id, index);
    counts.set(parentId, index + 1);
  }
  return ranks;
}

interface Candidate {
  sources: BatchSources;
  moved: Set<string>;
  fresh: Set<string>;
  document: DesignDocument;
  revision: number;
  references: Record<string, string>;
  summary: DesignOperationSummary;
}

/** Only the host supplies this scope. A frame grants its interior, not its own properties. */
export interface AssignmentScope {
  assignmentId: string;
  elementIds?: string[];
  frameIds?: string[];
  /** Restrict a cross-region grant to moving this child from frameIds[0] to frameIds[1]. */
  moveId?: string;
  insertAtRoot?: boolean;
}

export interface RepairScope {
  round: number;
  revision: number;
  elementIds: string[];
}

/** Synchronous whole-document edits for local session callers. */
export function applyDesignOperationBatch(
  session: EditorSession,
  input: unknown,
): DesignOperationResponse {
  const batch = prepareBatch(
    session.getSnapshot(),
    validateDesignOperationRequest(input),
  );
  return publishBatch(session, batch);
}

export function prepareBatch(
  { document, revision }: EditorSnapshot,
  parsed: DesignOperationParseResult,
  roots: ReadonlySet<string> | 'document' = 'document',
  maxCreated = Infinity,
  repair?: RepairScope,
  assignment?: AssignmentScope,
): Candidate | DesignOperationResponse {
  if (!parsed.ok) return designOperationFailure(revision, parsed.error);
  if (repair && repair.revision !== revision)
    return designOperationFailure(revision, {
      code: 'STALE_REVISION',
      message: '修复依据已过期，请重新检查',
    });
  const approved = repair && new Set(repair.elementIds);

  const fresh = new Set<string>();
  const direct = new Set(assignment?.elementIds);
  const frames = new Set(assignment?.frameIds);
  function assigned(id: string | null, parent: boolean) {
    if (!assignment) return true;
    if (id === null) return !!assignment.insertAtRoot;
    if (fresh.has(id) || (!parent && direct.has(id))) return true;
    return (parent || !frames.has(id)) && canWrite(candidate, frames, id);
  }
  const references = new Map<string, string>();
  const sources = new BatchSources();
  const allocate = createElementIdAllocator(document);
  let allocated = 0;
  function newId(type: DesignElement['type']) {
    if (allocated >= maxCreated) return undefined;
    allocated++;
    const id = allocate(type);
    fresh.add(id);
    return id;
  }
  const touched = new Set<string>();
  const moved = new Set<string>();
  const replaced = new Set<string>();

  function preserveId(element: DesignElement | ElementInput) {
    return 'id' in element ? element.id : newId(element.type);
  }

  let candidate = {
    ...document,
    children: copyTree(document.children, preserveId),
  };
  if (document.layoutFallbacks) {
    candidate.layoutFallbacks = { ...document.layoutFallbacks };
  }

  function allocateIdAndCopyLayoutFallback(
    element: DesignElement | ElementInput,
  ) {
    const id = newId(element.type);
    if (id === undefined) return undefined;
    const saved = candidate.layoutFallbacks;
    if (saved && 'id' in element && Object.hasOwn(saved, element.id)) {
      saved[id] = { ...saved[element.id] };
    }
    return id;
  }

  const { operations } = parsed.request;
  for (const [operationIndex, operation] of operations.entries()) {
    function fail(
      code: Exclude<DesignOperationErrorCode, 'INVALID_DOCUMENT'>,
      field: string,
      message: string,
    ) {
      return designOperationFailure(revision, {
        code,
        operationIndex,
        path: `$.operations[${operationIndex}].${field}`,
        message,
      });
    }

    function limitExceeded(field: string) {
      return fail(
        'BATCH_LIMIT_EXCEEDED',
        field,
        `每批最多新增 ${maxCreated} 个元素（含复制及后代），请拆分批次`,
      );
    }

    function resolve(id: string | null, field: 'id' | 'parentId') {
      const isReference =
        id !== null && id.startsWith('@') && !id.startsWith('@@');
      const target = isReference
        ? references.get(id.slice(1))
        : id?.replace(/^@@/, '@');
      const location =
        target === undefined
          ? undefined
          : findElementLocation(candidate, target);
      if (isReference && !location) {
        return {
          failure: fail(
            'INVALID_REFERENCE',
            field,
            `批内引用 "${id}" 未定义或已失效`,
          ),
        };
      }
      // A copy reads its source. Every other resolved slot is a write.
      const writes = field === 'parentId' || operation.type !== 'copy';
      if (
        writes &&
        (location || id === null) &&
        (!canWrite(candidate, roots, location?.element.id ?? null) ||
          !assigned(location?.element.id ?? null, field === 'parentId') ||
          (approved && (!location || !approved.has(location.element.id))))
      ) {
        return {
          failure: fail(
            'OUT_OF_EDIT_SCOPE',
            field,
            '目标不在本次任务的编辑范围内',
          ),
        };
      }
      return { location };
    }

    function destination(
      parentId: string | null,
      requestedIndex?: number,
      source?: DesignElement,
    ) {
      const { location, failure } = resolve(parentId, 'parentId');
      if (failure) return { failure };
      let siblings = candidate.children;
      if (parentId !== null) {
        const parent = location?.element;
        if (parent?.type !== 'frame') {
          return {
            failure: fail(
              'INVALID_PARENT',
              'parentId',
              '父级必须是已存在的画框',
            ),
          };
        }
        if (source && containsElement(source, parent.id)) {
          return {
            failure: fail(
              'INVALID_PARENT',
              'parentId',
              '不能将元素移入自身或其后代',
            ),
          };
        }
        parentId = parent.id;
        siblings = parent.children ??= [];
      }
      const remaining = source
        ? siblings.filter((child) => child !== source)
        : siblings;
      const index = requestedIndex ?? remaining.length;
      if (index > remaining.length) {
        return {
          failure: fail(
            'INVALID_INDEX',
            'index',
            `插入索引必须在 0 到 ${remaining.length} 之间`,
          ),
        };
      }
      return { parentId, siblings: remaining, index };
    }

    // A repair grants existing identities only. Creating content under an
    // approved frame would otherwise reopen ordinary drawing.
    if (approved && (operation.type === 'insert' || operation.type === 'copy'))
      return fail('OUT_OF_EDIT_SCOPE', 'parentId', '修复不能新增未获准的元素');

    if (assignment?.moveId && operation.type !== 'move')
      return fail('OUT_OF_EDIT_SCOPE', 'type', '本次仅允许移动获准元素');
    let source: ElementInput;
    if (operation.type === 'insert') {
      source = operation.element;
    } else {
      const { location, failure } = resolve(operation.id, 'id');
      if (failure) return failure;
      if (!location) {
        return fail(
          'ELEMENT_NOT_FOUND',
          'id',
          `找不到目标元素 "${operation.id}"`,
        );
      }
      const { element, siblings, index } = location;
      if (
        (approved || assignment) &&
        operation.type !== 'update' &&
        operation.type !== 'copy'
      ) {
        const descendants = [element];
        for (const node of descendants) {
          if ((approved && !approved.has(node.id)) || !assigned(node.id, false))
            return fail('OUT_OF_EDIT_SCOPE', 'id', '未批准改动后代 ' + node.id);
          if (node.type === 'frame' && node.children)
            descendants.push(...node.children);
        }
        if (operation.type !== 'replace') {
          const parent = findElementParent(candidate, element.id);
          if (
            !assigned(parent?.id ?? null, true) ||
            (parent && approved && !approved.has(parent.id))
          )
            return fail(
              'OUT_OF_EDIT_SCOPE',
              'id',
              '未批准改动原父级 ' + (parent?.id ?? '顶层'),
            );
        }
      }
      if (operation.type === 'delete') {
        const parent = findElementParent(candidate, element.id);
        const next = deleteElement(candidate, element.id);
        candidate =
          parent && parent.layout !== 'none'
            ? rememberDeletionLayout(next, candidate, parent.id)
            : next;
        continue;
      }
      if (operation.type === 'move') {
        const target = destination(
          operation.parentId,
          operation.index,
          element,
        );
        if (target.failure) return target.failure;
        if (assignment?.moveId) {
          const [from, to] = assignment.frameIds ?? [];
          if (
            !from ||
            !to ||
            element.id !== assignment.moveId ||
            target.parentId !== to ||
            findElementParent(candidate, element.id)?.id !== from
          )
            return fail(
              'OUT_OF_EDIT_SCOPE',
              'id',
              '本次仅允许在指定区域间移动获准元素',
            );
        }
        const next = placeElement(candidate, element.id, {
          parentId: target.parentId,
          beforeId: target.siblings[target.index]?.id,
          preserveCanvasPosition: true,
        });
        if (next !== candidate) {
          touched.add(element.id);
          moved.add(element.id);
        }
        candidate = next;
        continue;
      }
      if (operation.type === 'replace') {
        if (
          operation.element.type === 'frame' &&
          operation.element.children?.length &&
          (approved || !assigned(element.id, true))
        )
          return fail(
            'OUT_OF_EDIT_SCOPE',
            'element',
            '未批准向此画框内增加内容',
          );
        const replacement = { ...operation.element, id: element.id };
        const [next] = copyTree([replacement], preserveId);
        if (!next) return limitExceeded('element');
        siblings[index] = next;
        sources.recordSubtree(siblings[index], operationIndex);
        // A replacement must establish its own layout, even with the same ID.
        delete candidate.layoutFallbacks?.[element.id];
        touched.add(element.id);
        replaced.add(element.id);
        continue;
      }
      const edit =
        operation.type === 'copy'
          ? editElementProperties(element, operation.overrides)
          : editElementProperties(
              element,
              operation.properties,
              operation.unset,
            );
      if ('property' in edit) {
        const field = operation.type === 'copy' ? 'overrides' : 'properties';
        return fail(
          'INVALID_OPERATION',
          `${field}.${edit.property}`,
          `${element.type} 元素不支持字段 "${edit.property}"`,
        );
      }
      if ('unsetIndex' in edit) {
        return fail(
          'INVALID_OPERATION',
          `unset[${edit.unsetIndex}]`,
          `${element.type} 元素不支持清除此字段`,
        );
      }
      if (operation.type === 'update') {
        siblings[index] = edit.element;
        sources.record(element.id, {
          operationIndex,
          field: 'properties',
          values: operation.properties ?? {},
          unset: operation.unset,
        });
        touched.add(element.id);
        continue;
      }
      source = edit.element;
    }
    const { parentId, ref } = operation;
    if (ref?.startsWith('@')) {
      return fail(
        'INVALID_REFERENCE',
        'ref',
        '引用名称不能以 @ 开头，@@ 用于转义真实 ID',
      );
    }
    if (ref !== undefined && references.has(ref)) {
      return fail('INVALID_REFERENCE', 'ref', `批内引用 "${ref}" 重复定义`);
    }
    const target = destination(parentId, operation.index);
    if (target.failure) return target.failure;
    const [inserted] = copyTree([source], allocateIdAndCopyLayoutFallback);
    if (!inserted)
      return limitExceeded(operation.type === 'copy' ? 'id' : 'element');
    if (operation.type === 'insert')
      sources.recordSubtree(inserted, operationIndex);
    else if (operation.overrides)
      sources.record(inserted.id, {
        operationIndex,
        field: 'overrides',
        values: operation.overrides,
      });
    target.siblings.splice(target.index, 0, inserted);
    if (ref !== undefined) references.set(ref, inserted.id);
  }

  // A complete replacement can clear a saved size or omit an empty child
  // list without changing any descendant IDs or other direct properties.
  function changedFrameState(before: DesignElement, after: DesignElement) {
    const { id } = before;
    if (
      !replaced.has(id) ||
      before.type !== 'frame' ||
      after.type !== 'frame'
    ) {
      return false;
    }
    return (
      (Object.hasOwn(document.layoutFallbacks ?? {}, id) &&
        !Object.hasOwn(candidate.layoutFallbacks ?? {}, id)) ||
      (before.children === undefined && after.children?.length === 0) ||
      (after.children === undefined && before.children?.length === 0)
    );
  }

  let updated = 0;
  const original = indexTree(document.children);
  const final = indexTree(candidate.children);
  const beforeRanks = retainedRanks(original, final);
  const afterRanks = retainedRanks(final, original);
  for (const id of touched) {
    const before = original.get(id);
    const after = final.get(id);
    if (
      before &&
      after &&
      (before.parentId !== after.parentId ||
        (moved.has(id) && beforeRanks.get(id) !== afterRanks.get(id)) ||
        changedFrameState(before.element, after.element) ||
        directProperties(before.element) !== directProperties(after.element))
    )
      updated++;
  }
  let deleted = 0;
  for (const id of original.keys()) {
    if (!final.has(id)) deleted++;
  }
  const created = final.size - (original.size - deleted);
  const summary = { created, updated, deleted };
  const ids = Object.fromEntries(
    [...references].filter(([, id]) => final.has(id)),
  );
  return {
    document: candidate,
    revision,
    references: ids,
    summary,
    sources,
    moved,
    fresh,
  };
}

export function publishBatch(
  session: EditorSession,
  batch: Candidate | DesignOperationResponse,
  writer?: symbol,
): DesignOperationResponse {
  if ('success' in batch) return batch;
  const { revision, references, summary, document } = batch;
  if (!session.canWrite(writer)) {
    return designOperationFailure(revision, writeDeniedError(writer));
  }
  const latest = session.getSnapshot();
  if (latest.revision !== revision) {
    return designOperationFailure(revision, {
      code: 'STALE_REVISION',
      message: '设计稿版本已变化，请基于最新版本重试',
    });
  }
  // Saving under a new path doesn't advance the document revision.
  if (latest.document.filePath !== undefined)
    document.filePath = latest.document.filePath;
  if (!summary.created && !summary.updated && !summary.deleted) {
    const validation = validateDocumentEdit(document, latest.document);
    return validation.ok
      ? designOperationSuccess(revision, references, summary)
      : designOperationFailure(
          revision,
          batch.sources.error(document, validation.errors),
        );
  }
  const result = session.dispatch({
    type: 'replace-document',
    document,
    writer,
  });
  if (!result.ok) {
    return designOperationFailure(
      revision,
      batch.sources.error(document, result.diagnostics),
    );
  }
  return designOperationSuccess(result.snapshot.revision, references, summary);
}
