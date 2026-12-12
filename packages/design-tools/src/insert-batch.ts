import type {
  DesignElement,
  ElementInput,
  ElementType,
} from '@design-ai/design-schema';
import {
  createElementIdAllocator,
  findElement,
  type EditorSession,
} from '@design-ai/editor-core';
import { validateDesignOperationRequest } from './request';
import {
  designOperationFailure,
  designOperationSuccess,
  invalidDocumentError,
  type DesignOperationErrorCode,
  type DesignOperationResponse,
} from './response';

// Copy every writable child list iteratively. v2 supports deeply nested frames.
function copyTree(
  sources: (DesignElement | ElementInput)[],
  newId: (type: ElementType) => string,
): DesignElement[] {
  const roots: DesignElement[] = [];
  const pending = [{ sources, target: roots }];
  for (let group = pending.pop(); group; group = pending.pop()) {
    for (const element of group.sources) {
      const id = 'id' in element ? element.id : newId(element.type);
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

/** Applies a whole-document insert request to the bound local session. */
export function applyInsertBatch(
  session: EditorSession,
  input: unknown,
): DesignOperationResponse {
  const { document, revision } = session.getSnapshot();
  const parsed = validateDesignOperationRequest(input);
  if (!parsed.ok) return designOperationFailure(revision, parsed.error);

  const references = new Map<string, string>();
  const allocate = createElementIdAllocator(document);
  let created = 0;

  function newId(type: ElementType) {
    created++;
    return allocate(type);
  }

  const candidate = {
    ...document,
    children: copyTree(document.children, newId),
  };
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

    if (operation.type !== 'insert') {
      return fail('INVALID_OPERATION', 'type', '此入口只支持 insert 操作');
    }
    const { parentId, element, ref } = operation;
    if (ref !== undefined && references.has(ref)) {
      return fail('INVALID_REFERENCE', 'ref', `批内引用 "${ref}" 重复定义`);
    }
    let siblings = candidate.children;
    if (parentId !== null) {
      const isReference =
        parentId.startsWith('@') && !parentId.startsWith('@@');
      const target = isReference
        ? references.get(parentId.slice(1))
        : parentId.replace(/^@@/, '@');
      const parent =
        target === undefined ? undefined : findElement(candidate, target);
      if (isReference && !parent) {
        return fail(
          'INVALID_REFERENCE',
          'parentId',
          `批内引用 "${parentId}" 未定义或已失效`,
        );
      }
      if (parent?.type !== 'frame') {
        return fail('INVALID_PARENT', 'parentId', '父级必须是已存在的画框');
      }
      siblings = parent.children ??= [];
    }
    const index = operation.index ?? siblings.length;
    if (index > siblings.length) {
      return fail(
        'INVALID_INDEX',
        'index',
        `插入索引必须在 0 到 ${siblings.length} 之间`,
      );
    }
    const [inserted] = copyTree([element], newId);
    siblings.splice(index, 0, inserted);
    if (ref !== undefined) references.set(ref, inserted.id);
  }

  const result = session.dispatch({
    type: 'replace-document',
    document: candidate,
  });
  if (!result.ok) {
    return designOperationFailure(
      revision,
      invalidDocumentError(result.diagnostics),
    );
  }
  return designOperationSuccess(
    result.snapshot.revision,
    Object.fromEntries(references),
    {
      created,
      updated: 0,
      deleted: 0,
    },
  );
}
