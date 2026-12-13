import type {
  DesignDocument,
  DesignElement,
  Diagnostic,
} from '@design-ai/design-schema';
import { getPropertyValue } from '@design-ai/editor-core';
import { invalidDocumentError } from './response';

interface Write {
  operationIndex: number;
  field: string;
  values: object;
  unset?: string[];
}

/** Document paths use final sibling indices. Keep the original request fields
 * by real ID so a later insertion or move doesn't shift the error location. */
export class BatchSources {
  private writes = new Map<string, Write[]>();

  record(id: string, write: Write) {
    const prior = this.writes.get(id) ?? [];
    prior.push(write);
    this.writes.set(id, prior);
  }

  element(root: DesignElement, operationIndex: number) {
    const pending = [{ element: root, field: 'element' }];
    for (let item = pending.pop(); item; item = pending.pop()) {
      const { element, field } = item;
      this.writes.set(element.id, [{ operationIndex, field, values: element }]);
      if (element.type === 'frame') {
        element.children?.forEach((child, index) => {
          pending.push({
            element: child,
            field: `${field}.children[${index}]`,
          });
        });
      }
    }
  }

  error(document: DesignDocument, diagnostics: Diagnostic[]) {
    const error = invalidDocumentError(diagnostics);
    for (const { path } of diagnostics) {
      const match = /^\$((?:\.children\[\d+\])+?)\.(?!children\[)(.+)$/.exec(
        path,
      );
      if (!match) continue;
      const [, location, property] = match;
      const id = getPropertyValue(
        document,
        location.slice(1).replace(/\[(\d+)\]/g, '.$1') + '.id',
      );
      if (typeof id !== 'string') continue;
      const writes = this.writes.get(id);
      if (!writes) continue;
      const key = property.replace(/\[(\d+)\]/g, '.$1');
      for (let i = writes.length - 1; i >= 0; i--) {
        const { operationIndex, field, values, unset } = writes[i];
        const index = unset?.indexOf(property) ?? -1;
        if (index < 0 && getPropertyValue(values, key) === undefined) continue;
        const suffix = index >= 0 ? `unset[${index}]` : `${field}.${property}`;
        return {
          ...error,
          operationIndex,
          path: `$.operations[${operationIndex}].${suffix}`,
        };
      }
    }
    return error;
  }
}
