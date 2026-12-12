import {
  layoutAllDesignElements,
  layoutDesignDocument,
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
  type DesignVariables,
  type ElementSize,
  type LayoutBox,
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
  /** Laid-out size, used when a parent-relative size loses its basis. */
  size: ElementSize;
  parentId: string | null;
}

/**
 * Locates every element by id, accumulating the parent border-box offsets the
 * shared layout produces. Root elements start at the canvas origin; nested
 * boxes already include their parent's padding and alignment.
 */
function locateElements(
  document: DesignDocument,
  layout = layoutDesignDocument(document),
): Map<string, LocatedElement> {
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
        size: { width: node.box.width, height: node.box.height },
        parentId,
      });
      if (node.element.type === 'frame') {
        visit(node.children, node.element.id, origin.x, origin.y);
      }
    }
  };
  visit(layout.roots, null, 0, 0);
  return located;
}

/**
 * Whether `id` is the element itself or one of its descendants. Placement
 * validation is shared with the renderer, so panel previews and committed
 * drops reject exactly the same targets.
 */
export function containsElement(element: DesignElement, id: string): boolean {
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
 * Whether an element can hold children. Frames accept children in free and
 * auto layout; every other element type is a leaf.
 */
export function isContainerElement(
  element: DesignElement | undefined,
): element is Extract<DesignElement, { type: 'frame' }> {
  return element !== undefined && element.type === 'frame';
}

/**
 * Whether a container accepts free-positioned children. Only the document root
 * and `none` frames place children by declaration, so auto layout frames and
 * leaf elements cannot become free-layout drop targets.
 */
export function isFreeLayoutContainer(
  element: DesignElement | undefined,
): element is Extract<DesignElement, { type: 'frame' }> {
  return (
    isContainerElement(element) && (element.layout ?? 'horizontal') === 'none'
  );
}

/** Direction of an auto-layout frame. */
export type AutoLayoutDirection = 'horizontal' | 'vertical';

/**
 * One auto-layout child with its absolute canvas box, used to locate the
 * insertion boundary under the pointer.
 */
export interface AutoLayoutChildBox {
  id: string;
  box: LayoutBox;
}

/** Where a pointer inserts among an auto-layout container's children. */
export interface AutoLayoutInsertion {
  /** Slot between `children[slot - 1]` and `children[slot]`. */
  slot: number;
  /** Insert before this remaining sibling; absent appends after the last. */
  beforeId?: string;
}

/**
 * Index in `children` the pointer inserts before, using each child's midpoint
 * along the layout axis. `children.length` means append after the last child.
 */
function autoLayoutInsertionIndex(
  children: readonly AutoLayoutChildBox[],
  direction: AutoLayoutDirection,
  pointer: ElementPosition,
): number {
  const axis = direction === 'vertical' ? 'y' : 'x';
  for (let index = 0; index < children.length; index += 1) {
    const box = children[index]?.box;
    if (box === undefined) {
      continue;
    }
    const middle =
      axis === 'x' ? box.x + box.width / 2 : box.y + box.height / 2;
    if (pointer[axis] < middle) {
      return index;
    }
  }
  return children.length;
}

/**
 * Locates the insertion boundary the pointer expresses over an auto-layout
 * child list. `excluded` names the dragged subtree, which leaves its slot when
 * the drop commits, so `beforeId` is resolved over the remaining children.
 */
export function autoLayoutInsertion(
  children: readonly AutoLayoutChildBox[],
  direction: AutoLayoutDirection,
  pointer: ElementPosition,
  excluded: ReadonlySet<string>,
): AutoLayoutInsertion {
  const slot = autoLayoutInsertionIndex(children, direction, pointer);
  const dragged = children.findIndex((child) => excluded.has(child.id));
  const remaining = children.filter((child) => !excluded.has(child.id));
  const insertIndex = dragged !== -1 && slot > dragged ? slot - 1 : slot;
  return { slot, beforeId: remaining[insertIndex]?.id };
}

/** Absolute canvas boxes of one auto-layout container's children. */
function autoLayoutChildBoxes(
  element: Extract<DesignElement, { type: 'frame' }>,
  located: ReadonlyMap<string, LocatedElement>,
): AutoLayoutChildBox[] {
  const children: AutoLayoutChildBox[] = [];
  for (const child of element.children ?? []) {
    const box = located.get(child.id);
    if (box === undefined) {
      continue;
    }
    children.push({
      id: child.id,
      box: {
        x: box.origin.x,
        y: box.origin.y,
        width: box.size.width,
        height: box.size.height,
      },
    });
  }
  return children;
}

/**
 * Sibling an auto-layout drop inserts before, or undefined to append. The
 * dragged element is excluded so a same-parent reorder counts its removal and
 * insertion once.
 */
function autoLayoutInsertionBeforeId(
  container: LocatedElement,
  elementId: string,
  located: ReadonlyMap<string, LocatedElement>,
  pointer: ElementPosition,
): string | undefined {
  const element = container.element;
  if (!isContainerElement(element)) {
    return undefined;
  }
  const children = autoLayoutChildBoxes(element, located);
  const direction: AutoLayoutDirection =
    element.layout === 'vertical' ? 'vertical' : 'horizontal';
  return autoLayoutInsertion(children, direction, pointer, new Set([elementId]))
    .beforeId;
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

/** One element to move, located in the document before the move. */
interface MoveSource {
  /** Every element's pre-move location, reused for origin conversions. */
  located: Map<string, LocatedElement>;
  element: LocatedElement;
  /** Validated target container; null when the element moves to the root. */
  container: LocatedElement | null;
}

/**
 * Locates the element to move and checks that its target parent can receive
 * it. A missing element, a leaf parent or the element's own subtree rejects
 * the move; `targetKind: 'free'` additionally requires a free-layout frame.
 */
function resolveMoveSource(
  document: DesignDocument,
  elementId: string,
  parentId: string | null,
  targetKind: 'free' | 'container',
  allowHidden = false,
): MoveSource | null {
  const located = locateElements(document);
  let authoredLocations: typeof located | undefined;
  const locate = (id: string) =>
    located.get(id) ??
    (allowHidden
      ? (authoredLocations ??= locateElements(
          document,
          layoutAllDesignElements(document),
        )).get(id)
      : undefined);
  const location = locate(elementId);
  const authored = findElement(document, elementId);
  const element =
    location === undefined || authored === undefined
      ? undefined
      : { ...location, element: authored };
  if (element === undefined) {
    return null;
  }
  if (parentId === null) {
    return { located, element, container: null };
  }
  const container = locate(parentId);
  if (container === undefined || !isContainerElement(container.element)) {
    return null;
  }
  if (targetKind === 'free' && !isFreeLayoutContainer(container.element)) {
    return null;
  }
  if (containsElement(element.element, parentId)) {
    return null;
  }
  return { located, element, container };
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
  const placement = resolveCanvasPlacement(
    document,
    elementId,
    parentId,
    landing,
    landing,
  );
  if (placement === null || placement.kind === 'auto') {
    return null;
  }
  return { parentId: placement.parentId, position: placement.position };
}

/**
 * One canvas drop resolved against its target container. Free layout keeps the
 * landing declaration; auto layout inserts before a sibling (or appends) and
 * lets the target's layout arrange the element.
 */
export type CanvasPlacement =
  | {
      kind: 'free';
      parentId: string | null;
      /** Declaration position inside the target's content box. */
      position: ElementPosition;
    }
  | {
      kind: 'auto';
      parentId: string;
      /** Insert before this sibling; absent appends after the last child. */
      beforeId?: string;
    };

/**
 * Resolves a canvas landing into the target container's placement. Free layout
 * and the root use the landing point; auto layout uses the pointer to choose
 * the insertion boundary and never writes coordinates. Invalid or excluded
 * targets return null.
 */
export function resolveCanvasPlacement(
  document: DesignDocument,
  elementId: string,
  parentId: string | null,
  landing: ElementPosition,
  pointer: ElementPosition,
): CanvasPlacement | null {
  const source = resolveMoveSource(document, elementId, parentId, 'container');
  if (source === null) {
    return null;
  }
  const { container } = source;
  if (container === null) {
    return {
      kind: 'free',
      parentId: null,
      position: { x: round(landing.x), y: round(landing.y) },
    };
  }
  // resolveMoveSource only accepts frames, so a non-free container is auto
  // layout and arranges the element itself.
  if (!isFreeLayoutContainer(container.element)) {
    return {
      kind: 'auto',
      parentId: container.element.id,
      beforeId: autoLayoutInsertionBeforeId(
        container,
        elementId,
        source.located,
        pointer,
      ),
    };
  }
  const origin = contentOrigin(container, document.variables);
  return {
    kind: 'free',
    parentId: container.element.id,
    position: {
      x: round(landing.x - origin.x),
      y: round(landing.y - origin.y),
    },
  };
}

/**
 * Applies one resolved canvas placement as a single edit. Free layout writes
 * the landing declaration; auto layout inserts the element before `beforeId`
 * (or appends) and lets the container arrange it.
 */
export function applyCanvasPlacement(
  document: DesignDocument,
  elementId: string,
  placement: CanvasPlacement,
): DesignDocument {
  if (placement.kind === 'free') {
    return moveElementTo(
      document,
      elementId,
      placement.parentId,
      placement.position,
    );
  }
  return placeElement(document, elementId, {
    parentId: placement.parentId,
    beforeId: placement.beforeId,
    preserveCanvasPosition: false,
  });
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

/**
 * Whether a dimension is a layout mode instead of a fixed number. A mode
 * derives its size from the parent content box or the element's own content,
 * neither of which the document root can supply.
 */
function isModeDimension(dimension: unknown): boolean {
  return dimension === 'fit_content' || dimension === 'fill_container';
}

/**
 * Gives mode dimensions the size they had in the old parent. The document root
 * has no content box to fill and no owning parent to fit, so keeping the mode
 * would make the moved document invalid; a fixed size keeps the element's look
 * instead.
 */
function withRootSize(
  element: DesignElement,
  size: ElementSize,
): DesignElement {
  if (element.type === 'text') {
    const style = element.textStyle;
    const patch: { width?: number; height?: number } = {};
    if (isModeDimension(style.width)) {
      patch.width = round(size.width);
    }
    if (isModeDimension(style.height)) {
      patch.height = round(size.height);
    }
    return Object.keys(patch).length === 0
      ? element
      : { ...element, textStyle: { ...style, ...patch } };
  }
  const patch: { width?: number; height?: number } = {};
  if (isModeDimension(element.width)) {
    patch.width = round(size.width);
  }
  if (isModeDimension(element.height)) {
    patch.height = round(size.height);
  }
  return Object.keys(patch).length === 0
    ? element
    : ({ ...element, ...patch } as DesignElement);
}

/** Removes one element, returning the remaining tree, the element and its index. */
function detachElement(
  elements: readonly DesignElement[],
  id: string,
): { elements: DesignElement[]; removed: DesignElement | null; index: number } {
  const remaining: DesignElement[] = [];
  let removed: DesignElement | null = null;
  let index = -1;
  for (const element of elements) {
    if (removed === null && element.id === id) {
      removed = element;
      index = remaining.length;
      continue;
    }
    if (removed === null && element.type === 'frame') {
      const nested = detachElement(element.children ?? [], id);
      if (nested.removed !== null) {
        removed = nested.removed;
        index = nested.index;
        remaining.push({ ...element, children: nested.elements });
        continue;
      }
    }
    remaining.push(element);
  }
  return { elements: remaining, removed, index };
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
  const source = resolveMoveSource(document, elementId, parentId, 'free');
  if (source === null) {
    return document;
  }
  const { element } = source;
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

  let moved = withPosition(element.element, position, document.variables);
  if (parentId === null) {
    moved = withRootSize(moved, element.size);
  }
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

/** Where one element goes in the element tree. */
export interface ElementPlacement {
  /** New parent: a frame id, or null for the document root. */
  parentId: string | null;
  /** Insert immediately before this sibling, when it survives the detach. */
  beforeId?: string;
  /** Insert immediately after this sibling, when it survives the detach. */
  afterId?: string;
  /**
   * Keeps the element's pre-drag canvas top-left and converts it into the new
   * parent's content box. Layer panel drops carry no canvas landing, so the
   * flag is always explicit and never silently defaults to a jump.
   */
  preserveCanvasPosition: boolean;
}

/** One insertion into a sibling list and the index it took there. */
interface InsertResult {
  elements: DesignElement[];
  index: number;
}

/** Inserts `child` into `list`, resolving a before/after sibling target. */
function insertIntoList(
  list: readonly DesignElement[],
  child: DesignElement,
  beforeId: string | undefined,
  afterId: string | undefined,
): InsertResult | null {
  let index = list.length;
  if (beforeId !== undefined) {
    const at = list.findIndex((element) => element.id === beforeId);
    if (at < 0) {
      return null;
    }
    index = at;
  } else if (afterId !== undefined) {
    const at = list.findIndex((element) => element.id === afterId);
    if (at < 0) {
      return null;
    }
    index = at + 1;
  }
  return {
    elements: [...list.slice(0, index), child, ...list.slice(index)],
    index,
  };
}

/** Inserts `child` into the root list or one frame, by id. */
function insertIntoParent(
  elements: readonly DesignElement[],
  parentId: string | null,
  child: DesignElement,
  beforeId: string | undefined,
  afterId: string | undefined,
): InsertResult | null {
  if (parentId === null) {
    return insertIntoList(elements, child, beforeId, afterId);
  }
  for (let index = 0; index < elements.length; index += 1) {
    const element = elements[index];
    if (element === undefined || element.type !== 'frame') {
      continue;
    }
    if (element.id === parentId) {
      const inserted = insertIntoList(
        element.children ?? [],
        child,
        beforeId,
        afterId,
      );
      if (inserted === null) {
        return null;
      }
      const next = [...elements];
      next[index] = { ...element, children: inserted.elements };
      return { elements: next, index: inserted.index };
    }
    if (element.children === undefined) {
      continue;
    }
    const nested = insertIntoParent(
      element.children,
      parentId,
      child,
      beforeId,
      afterId,
    );
    if (nested !== null) {
      const next = [...elements];
      next[index] = { ...element, children: nested.elements };
      return { elements: next, index: nested.index };
    }
  }
  return null;
}

/**
 * Places one element at an explicit tree position: new parent, sibling order
 * and, when the drop carries a canvas landing or asks to keep one, its
 * declaration coordinates. The insertion resolves after detaching the element,
 * so before/after sibling targets and the final index stay unambiguous.
 *
 * A layer panel drop outside the canvas keeps the element's canvas top-left
 * and converts it into a free-layout target's content box; auto-layout targets
 * and same-parent reorders leave declarations and variable references
 * untouched. Invalid parents (leaves, the element's own subtree) and missing
 * targets return the document unchanged, and an unchanged placement returns
 * the same value.
 */
export function placeElement(
  document: DesignDocument,
  elementId: string,
  placement: ElementPlacement,
): DesignDocument {
  const { parentId } = placement;
  const source = resolveMoveSource(
    document,
    elementId,
    parentId,
    'container',
    true,
  );
  if (source === null) {
    return document;
  }
  const { container, element } = source;
  // Dropping a row before or after itself cannot move anything.
  if (placement.beforeId === elementId || placement.afterId === elementId) {
    return document;
  }

  const detached = detachElement(document.children, elementId);
  if (detached.removed === null) {
    return document;
  }
  const inserted = insertIntoParent(
    detached.elements,
    parentId,
    detached.removed,
    placement.beforeId,
    placement.afterId,
  );
  if (inserted === null) {
    return document;
  }

  const next: DesignDocument = { ...document, children: inserted.elements };
  const sameParent = element.parentId === parentId;
  const orderUnchanged = sameParent && inserted.index === detached.index;
  let placed = detached.removed;

  if (placement.preserveCanvasPosition && !sameParent) {
    // Same-parent reorders already keep every declaration, including variable
    // references, so only a real parent change needs conversion. Auto layout
    // arranges its children itself, so it keeps the declarations untouched.
    if (parentId === null || isFreeLayoutContainer(container?.element)) {
      // Detaching can reflow an auto-layout ancestor of the free frame.
      // Convert from the old canvas point to the frame's new content origin.
      const destination =
        parentId === null
          ? null
          : (locateElements(next).get(parentId) ??
            locateElements(next, layoutAllDesignElements(next)).get(parentId) ??
            container);
      const origin = contentOrigin(destination, document.variables);
      placed = withPosition(
        placed,
        {
          x: round(element.origin.x - origin.x),
          y: round(element.origin.y - origin.y),
        },
        document.variables,
      );
      if (parentId === null) {
        placed = withRootSize(placed, element.size);
      }
    }
  }

  if (orderUnchanged && placed === detached.removed) {
    return document;
  }
  if (placed === detached.removed) {
    return next;
  }
  return updateElement(next, elementId, placed);
}
