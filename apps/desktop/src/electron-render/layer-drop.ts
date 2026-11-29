import type { DesignDocument, DesignElement } from '@design-ai/design-schema';
import {
  containsElement,
  isContainerElement,
  type ElementPlacement,
} from '@design-ai/editor-core';

/** Where a pointer sits inside one layer row. */
export type LayerDropZone = 'before' | 'after' | 'inside';

/** One resolved layer panel drop, ready for the editor session. */
export interface LayerDropPlacement extends ElementPlacement {
  elementId: string;
}

interface LayerLocation {
  element: DesignElement;
  parentId: string | null;
}

/** Layer indexes by document, which is immutable and replaced on every edit. */
const layerIndexes = new WeakMap<DesignDocument, Map<string, LayerLocation>>();

/** Locates every layer together with its current parent. */
function locateLayers(document: DesignDocument): Map<string, LayerLocation> {
  const cached = layerIndexes.get(document);
  if (cached !== undefined) {
    return cached;
  }
  const located = new Map<string, LayerLocation>();
  const visit = (
    elements: readonly DesignElement[],
    parentId: string | null,
  ): void => {
    for (const element of elements) {
      located.set(element.id, { element, parentId });
      if (element.type === 'frame') {
        visit(element.children ?? [], element.id);
      }
    }
  };
  visit(document.children, null);
  layerIndexes.set(document, located);
  return located;
}

/**
 * Whether a layer can be dragged in the panel. Every existing element can
 * start a drag, including auto-layout children; their containers arrange them
 * after the drop.
 */
export function isDraggableLayer(
  document: DesignDocument,
  elementId: string,
): boolean {
  return locateLayers(document).has(elementId);
}

/**
 * Resolves a panel drop onto one row into its target parent and sibling
 * position. A container row's middle accepts the element as its front-most
 * child; a row's top or bottom edge inserts among that row's siblings. Leaves
 * and the dragged element's own subtree are invalid.
 */
export function resolveLayerDrop(
  document: DesignDocument,
  elementId: string,
  rowId: string,
  zone: LayerDropZone,
): LayerDropPlacement | null {
  const layers = locateLayers(document);
  const dragged = layers.get(elementId);
  const row = layers.get(rowId);
  if (dragged === undefined || row === undefined) {
    return null;
  }
  // A container can never move into itself or one of its descendants.
  if (containsElement(dragged.element, rowId)) {
    return null;
  }
  if (zone === 'inside') {
    if (!isContainerElement(row.element)) {
      return null;
    }
    return {
      elementId,
      parentId: rowId,
      preserveCanvasPosition: true,
    };
  }
  if (row.parentId !== null) {
    const parent = layers.get(row.parentId);
    if (parent === undefined || !isContainerElement(parent.element)) {
      return null;
    }
  }
  return {
    elementId,
    parentId: row.parentId,
    ...(zone === 'before' ? { beforeId: rowId } : { afterId: rowId }),
    preserveCanvasPosition: true,
  };
}

/** The root drop target: appends the element as the front-most root layer. */
export function rootLayerDrop(
  document: DesignDocument,
  elementId: string,
): LayerDropPlacement | null {
  if (!isDraggableLayer(document, elementId)) {
    return null;
  }
  return { elementId, parentId: null, preserveCanvasPosition: true };
}
