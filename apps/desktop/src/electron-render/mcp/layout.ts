import {
  layoutDesignDocument,
  resolveVariableValue,
} from '@design-ai/design-schema';
import { walkCanvasLayout } from '@design-ai/editor-core/leafer';
import type { LayoutEntry, MeasureLayout } from '@design-ai/mcp-server';

export const measureLayout: MeasureLayout = async ({
  document,
  elementId,
  depth: maxDepth,
}) => {
  const { roots, issues } = layoutDesignDocument(document);
  const entries: LayoutEntry[] = [];
  let startDepth: number | undefined;
  for (const { element, box, depth, parentId, ...position } of walkCanvasLayout(
    roots,
    document.variables,
  )) {
    if (elementId) {
      if (startDepth === undefined) {
        if (element.id !== elementId) continue;
        startDepth = depth;
      } else if (depth <= startDepth) break;
    }
    if (maxDepth !== -1 && depth - (startDepth ?? 0) > maxDepth) continue;
    const name = resolveVariableValue(element.name, document.variables);
    entries.push({
      id: element.id,
      type: element.type,
      name: typeof name === 'string' ? name : undefined,
      parentId: depth === startDepth ? undefined : parentId,
      ...box,
      ...position,
    });
  }
  return { entries, issues };
};
