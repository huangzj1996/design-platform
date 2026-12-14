import type { DesignDocument } from '@design-ai/design-schema';
import { containsElement, type EditorSession } from '@design-ai/editor-core';
import type { DesignOperationError } from './response';

interface TaskHost {
  readonly windowId: string;
  readonly sessionId: string;
  readonly taskId: string;
  readonly session: EditorSession;
  /** Host policy, never supplied by a batch. Counts all fresh element IDs. */
  readonly maxCreatedPerBatch?: number;
}

interface BoundElement {
  readonly id: string;
  readonly identity: symbol;
}

function bindElement(
  session: EditorSession,
  id: string,
): BoundElement | undefined {
  const identity = session.elementIdentity(id);
  return identity && Object.freeze({ id, identity });
}

export interface DesignTaskBinding extends TaskHost {
  readonly scope: 'document' | readonly BoundElement[];
  readonly bodyReferences?: readonly BoundElement[];
}

export interface DesignTaskInput extends TaskHost {
  /** Omit to use the current selection. An empty list explicitly clears it. */
  readonly targets?: 'document' | readonly string[];
  /** Real IDs from body mentions, never batch-local @refs. */
  readonly referenceIds?: readonly string[];
}

export function invalidReference(id: string): DesignOperationError {
  return {
    code: 'INVALID_REFERENCE',
    message: `参考元素 "${id}" 已失效，请移除或重新选择`,
  };
}

export function canWrite(
  document: DesignDocument,
  roots: ReadonlySet<string> | 'document',
  id: string | null,
): boolean {
  if (roots === 'document') return true;
  if (id === null) return false;
  const pending = [document.children];
  for (let children = pending.pop(); children; children = pending.pop()) {
    for (const element of children) {
      if (roots.has(element.id)) {
        if (containsElement(element, id)) return true;
      } else if (element.type === 'frame' && element.children) {
        pending.push(element.children);
      }
    }
  }
  return false;
}

export function bindDesignTask({
  targets,
  referenceIds = [],
  ...host
}: DesignTaskInput):
  | { ok: true; binding: DesignTaskBinding }
  | { ok: false; error: DesignOperationError } {
  const snapshot = host.session.getSnapshot();
  const { document, selectedElementIds } = snapshot;
  const references: BoundElement[] = [];
  for (const id of referenceIds) {
    const reference = bindElement(host.session, id);
    if (!reference) return { ok: false, error: invalidReference(id) };
    references.push(reference);
  }
  const bodyReferences = Object.freeze(references);
  const scope =
    targets ?? (document.children.length ? selectedElementIds : 'document');
  if (scope === 'document')
    return { ok: true, binding: { ...host, scope, bodyReferences } };
  if (!scope.length) {
    return {
      ok: false,
      error: {
        code: 'OUT_OF_EDIT_SCOPE',
        message: '请重新选择目标或明确选择整份设计稿',
      },
    };
  }
  const roots = new Map<string, BoundElement>();
  for (const id of scope) {
    const root = bindElement(host.session, id);
    if (!root) {
      return {
        ok: false,
        error: {
          code: 'ELEMENT_NOT_FOUND',
          message: `目标 "${id}" 已失效，请重新选择`,
        },
      };
    }
    roots.set(id, root);
  }
  const pending = [{ children: document.children, covered: false }];
  for (let group = pending.pop(); group; group = pending.pop()) {
    for (const element of group.children) {
      if (group.covered) roots.delete(element.id);
      if (element.type === 'frame' && element.children) {
        pending.push({
          children: element.children,
          covered: group.covered || roots.has(element.id),
        });
      }
    }
  }
  return {
    ok: true,
    binding: {
      ...host,
      scope: Object.freeze([...roots.values()]),
      bodyReferences,
    },
  };
}
