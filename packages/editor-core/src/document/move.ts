import {
  layoutDesignDocument,
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
  type DesignVariables,
  type LayoutNode,
} from '@design-ai/design-schema';
import { findElementParent, resolvedPadding } from './alignment';
import { findElement, updateElement } from './edit';

/** Horizontal and vertical declaration coordinates of one element. */
export interface ElementPosition {
  x: number;
  y: number;
}

const round = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * Converts a canvas position, relative to the parent's border box, into the
 * element's design declaration. Root elements keep canvas coordinates;
 * children of free-layout frames are relative to the parent's content box.
 * Auto-layout children have no draggable declaration, and unknown elements
 * have no position.
 */
export function declarationPosition(
  document: DesignDocument,
  elementId: string,
  canvasPosition: ElementPosition,
): ElementPosition | null {
  if (findElement(document, elementId) === undefined) {
    return null;
  }
  const parent = findElementParent(document, elementId);
  if (parent === null) {
    return { x: round(canvasPosition.x), y: round(canvasPosition.y) };
  }
  if ((parent.layout ?? 'horizontal') !== 'none') {
    return null;
  }
  const [top, , , left] = resolvedPadding(parent.padding, document.variables);
  return {
    x: round(canvasPosition.x - left),
    y: round(canvasPosition.y - top),
  };
}

function currentCoordinate(
  element: DesignElement,
  axis: 'x' | 'y',
  variables: Readonly<DesignVariables>,
): number {
  const resolved = resolveVariableValue(element[axis], variables);
  return typeof resolved === 'number' ? resolved : 0;
}

/**
 * Computes the declaration patch for a drag between two canvas positions.
 * Unmoved axes stay out of the patch, so their declarations and variable
 * references survive. Moved axes become the resolved declaration plus the
 * drag distance, which avoids rewriting an axis because layout rounding made
 * its canvas position differ from the declared value. The patch is empty when
 * no axis moved; null means the element has no draggable declaration.
 */
export function dragMoveTarget(
  document: DesignDocument,
  elementId: string,
  from: ElementPosition,
  to: ElementPosition,
): Partial<ElementPosition> | null {
  const element = findElement(document, elementId);
  if (element === undefined) {
    return null;
  }
  const start = declarationPosition(document, elementId, from);
  const landing = declarationPosition(document, elementId, to);
  if (start === null || landing === null) {
    return null;
  }

  const target: Partial<ElementPosition> = {};
  for (const axis of ['x', 'y'] as const) {
    const distance = round(landing[axis] - start[axis]);
    if (distance === 0) {
      continue;
    }
    target[axis] = round(
      currentCoordinate(element, axis, document.variables) + distance,
    );
  }
  return target;
}

/**
 * Moves one element to the given declaration coordinates. Only axes whose
 * resolved position changes are written, so an untouched axis keeps its
 * declaration and variable reference. A changed axis is written as the
 * numeric landing value; variable definitions stay untouched.
 */
export function moveElement(
  document: DesignDocument,
  elementId: string,
  position: Partial<ElementPosition>,
): DesignDocument {
  const element = findElement(document, elementId);
  if (element === undefined) {
    return document;
  }

  const patch: Partial<ElementPosition> = {};
  for (const axis of ['x', 'y'] as const) {
    const target = position[axis];
    if (target === undefined) {
      continue;
    }
    if (currentCoordinate(element, axis, document.variables) !== target) {
      patch[axis] = target;
    }
  }
  if (patch.x === undefined && patch.y === undefined) {
    return document;
  }
  return updateElement(document, elementId, patch);
}

/** One element located in canvas space with its owning container. */
interface LocatedElement {
  element: DesignElement;
  /** Absolute top-left of the element's border box within the canvas. */
  origin: ElementPosition;
  parentId: string | null;
}

/**
 * Locates every element by id, accumulating the parent border-box offsets the
 * shared layout produces. Root elements start at the canvas origin; nested
 * boxes already include their parent's padding and alignment.
 */
function locateElements(document: DesignDocument): Map<string, LocatedElement> {
  const located = new Map<string, LocatedElement>();
  const visit = (
    nodes: readonly LayoutNode<DesignElement>[],
    parentId: string | null,
    offsetX: number,
    offsetY: number,
  ): void => {
    for (const node of nodes) {
      const origin = { x: offsetX + node.box.x, y: offsetY + node.box.y };
      located.set(node.element.id, {
        element: node.element,
        origin,
        parentId,
      });
      if (node.element.type === 'frame') {
        visit(node.children, node.element.id, origin.x, origin.y);
      }
    }
  };
  const layout = layoutDesignDocument(document);
  visit(layout.roots, null, 0, 0);
  return located;
}

/** Whether `id` is the element itself or one of its descendants. */
function containsElement(element: DesignElement, id: string): boolean {
  const pending: DesignElement[] = [element];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined) {
      continue;
    }
    if (current.id === id) {
      return true;
    }
    if (current.type === 'frame') {
      pending.push(...(current.children ?? []));
    }
  }
  return false;
}

/**
 * Whether a container accepts free-positioned children. Only the document root
 * and `none` frames place children by declaration, so auto layout frames and
 * leaf elements cannot become drop targets.
 */
function acceptsFreeChildren(
  element: DesignElement | undefined,
): element is Extract<DesignElement, { type: 'frame' }> {
  return (
    element !== undefined &&
    element.type === 'frame' &&
    (element.layout ?? 'horizontal') === 'none'
  );
}

/**
 * Absolute origin of a container's content box, where free-positioned
 * children declare their coordinates.
 */
function contentOrigin(
  container: LocatedElement | null,
  variables: DesignDocument['variables'],
): ElementPosition {
  if (container === null) {
    return { x: 0, y: 0 };
  }
  const element = container.element;
  const padding =
    element.type === 'frame'
      ? resolvedPadding(element.padding, variables)
      : [0, 0, 0, 0];
  const [top, , , left] = padding;
  return { x: container.origin.x + left, y: container.origin.y + top };
}

/** A landing resolved against one container. */
export interface DropTarget {
  /** The free-layout container receiving the element, or null for the root. */
  parentId: string | null;
  /** Declaration position inside the target's content box. */
  position: ElementPosition;
}

/**
 * Converts a canvas landing into the declaration that places the element at
 * that spot inside `parentId`, or null when the target cannot receive it.
 * Rejects leaf and auto-layout containers and the element's own subtree.
 */
export function resolveDropTarget(
  document: DesignDocument,
  elementId: string,
  parentId: string | null,
  landing: ElementPosition,
): DropTarget | null {
  const located = locateElements(document);
  const element = located.get(elementId);
  if (element === undefined) {
    return null;
  }
  let container: LocatedElement | null = null;
  if (parentId !== null) {
    const candidate = located.get(parentId);
    if (!acceptsFreeChildren(candidate?.element)) {
      return null;
    }
    if (containsElement(element.element, parentId)) {
      return null;
    }
    container = candidate ?? null;
  }
  const origin = contentOrigin(container, document.variables);
  return {
    parentId,
    position: {
      x: round(landing.x - origin.x),
      y: round(landing.y - origin.y),
    },
  };
}

/**
 * Computes the declaration patch for a move inside the same container. Only
 * axes the pointer actually crossed are written, so a fractional declaration
 * or variable reference survives even when the shared layout rounded its
 * displayed position into the landing.
 */
function declarationPatch(
  element: DesignElement,
  landing: ElementPosition,
  variables: Readonly<DesignVariables>,
): Partial<ElementPosition> {
  const patch: Partial<ElementPosition> = {};
  for (const axis of ['x', 'y'] as const) {
    const current = currentCoordinate(element, axis, variables);
    const distance = round(landing[axis] - current);
    if (distance === 0) {
      continue;
    }
    patch[axis] = round(current + distance);
  }
  return patch;
}

/** Applies a position patch, keeping axes whose declaration is unchanged. */
function withPosition(
  element: DesignElement,
  position: ElementPosition,
  variables: Readonly<DesignVariables>,
): DesignElement {
  const patch: Partial<ElementPosition> = {};
  for (const axis of ['x', 'y'] as const) {
    if (currentCoordinate(element, axis, variables) !== position[axis]) {
      patch[axis] = position[axis];
    }
  }
  return Object.keys(patch).length === 0
    ? element
    : ({ ...element, ...patch } as DesignElement);
}

/** Removes one element, returning the remaining tree and the element. */
function detachElement(
  elements: readonly DesignElement[],
  id: string,
): { elements: DesignElement[]; removed: DesignElement | null } {
  const remaining: DesignElement[] = [];
  let removed: DesignElement | null = null;
  for (const element of elements) {
    if (removed === null && element.id === id) {
      removed = element;
      continue;
    }
    if (removed === null && element.type === 'frame') {
      const nested = detachElement(element.children ?? [], id);
      if (nested.removed !== null) {
        removed = nested.removed;
        remaining.push({ ...element, children: nested.elements });
        continue;
      }
    }
    remaining.push(element);
  }
  return { elements: remaining, removed };
}

/** Appends a child as the last, front-most child of one frame. */
function appendChild(
  elements: readonly DesignElement[],
  parentId: string,
  child: DesignElement,
): DesignElement[] | null {
  let changed = false;
  const next = elements.map((element) => {
    if (element.type !== 'frame') {
      return element;
    }
    if (element.id === parentId) {
      changed = true;
      return { ...element, children: [...(element.children ?? []), child] };
    }
    if (element.children === undefined) {
      return element;
    }
    const nested = appendChild(element.children, parentId, child);
    if (nested === null) {
      return element;
    }
    changed = true;
    return { ...element, children: nested };
  });
  return changed ? next : null;
}

/**
 * Moves one element to another free-layout container in a single document
 * value. A cross-container landing is appended after the target's existing
 * children, which is the front of the stack Leafer paints last; a same-parent
 * move keeps the sibling order. Invalid targets return the document unchanged.
 */
export function moveElementTo(
  document: DesignDocument,
  elementId: string,
  parentId: string | null,
  position: ElementPosition,
): DesignDocument {
  const located = locateElements(document);
  const element = located.get(elementId);
  if (element === undefined) {
    return document;
  }
  if (parentId !== null) {
    const container = located.get(parentId);
    if (!acceptsFreeChildren(container?.element)) {
      return document;
    }
    if (containsElement(element.element, parentId)) {
      return document;
    }
  }
  if (parentId === element.parentId) {
    const patch = declarationPatch(
      element.element,
      position,
      document.variables,
    );
    if (patch.x === undefined && patch.y === undefined) {
      return document;
    }
    return moveElement(document, elementId, patch);
  }

  const moved = withPosition(element.element, position, document.variables);
  const detached = detachElement(document.children, elementId);
  if (detached.removed === null) {
    return document;
  }
  if (parentId === null) {
    return { ...document, children: [...detached.elements, moved] };
  }
  const children = appendChild(detached.elements, parentId, moved);
  if (children === null) {
    return document;
  }
  return { ...document, children };
}
