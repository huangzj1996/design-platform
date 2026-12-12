import {
  isPlainObject,
  type DesignElement,
  type ElementInput,
  type ElementType,
} from '@design-ai/design-schema';
import {
  createElementIdAllocator,
  findElement,
  findElementLocation,
  type EditorSession,
} from '@design-ai/editor-core';
import { editElementProperties } from './element';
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

/** Applies a whole-document batch to the bound local session. */
export function applyDesignOperationBatch(
  session: EditorSession,
  input: unknown,
): DesignOperationResponse {
  const { document, revision } = session.getSnapshot();
  const parsed = validateDesignOperationRequest(input);
  if (!parsed.ok) return designOperationFailure(revision, parsed.error);

  const references = new Map<string, string>();
  const allocate = createElementIdAllocator(document);
  let created = 0;
  const touched = new Map<string, DesignElement>();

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

    function resolve(id: string, field: 'id' | 'parentId') {
      const isReference = id.startsWith('@') && !id.startsWith('@@');
      const target = isReference
        ? references.get(id.slice(1))
        : id.replace(/^@@/, '@');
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
      return { location };
    }

    if (operation.type === 'update') {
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
      const edit = editElementProperties(
        element,
        operation.properties,
        operation.unset,
      );
      if ('property' in edit) {
        return fail(
          'INVALID_OPERATION',
          `properties.${edit.property}`,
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
      siblings[index] = edit.element;
      touched.set(element.id, edit.element);
      continue;
    }
    if (operation.type !== 'insert') {
      return fail('INVALID_OPERATION', 'type', '暂不支持此操作');
    }
    const { parentId, element, ref } = operation;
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
    let siblings = candidate.children;
    if (parentId !== null) {
      const { location, failure } = resolve(parentId, 'parentId');
      if (failure) return failure;
      const parent = location?.element;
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

  let updated = 0;
  for (const [id, after] of touched) {
    const before = findElement(document, id);
    if (before && directProperties(before) !== directProperties(after))
      updated++;
  }
  const summary = { created, updated, deleted: 0 };
  const ids = Object.fromEntries(references);
  if (!created && !updated)
    return designOperationSuccess(revision, ids, summary);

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
  return designOperationSuccess(result.snapshot.revision, ids, summary);
}
