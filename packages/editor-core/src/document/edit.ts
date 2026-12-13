import {
  DESIGN_DOCUMENT_VERSION,
  MIN_POLYGON_SIDES,
  isPlainObject,
  type DesignDocument,
  type DesignElement,
  type ElementType,
} from '@design-ai/design-schema';

export type ElementPatch = Record<string, unknown>;

/** Stroke paint applied when an edit first gives an element a stroke. */
export const DEFAULT_STROKE_COLOR = '#000000';

export const DEFAULT_ICON_SIZE = 14;

const NUMBERED_ID = /^([a-z]+)-(\d+)$/;

/**
 * Creates the document used by the home page's new-design action.
 */
export function createBlankDocument(): DesignDocument {
  return {
    version: DESIGN_DOCUMENT_VERSION,
    children: [],
    variables: {},
  };
}

/**
 * Finds an element anywhere in the document tree.
 */
export function findElement(
  document: DesignDocument,
  id: string,
): DesignElement | undefined {
  return findElementLocation(document, id)?.element;
}

/** Locate the element and its slot without recursing through nested frames. */
export function findElementLocation(document: DesignDocument, id: string) {
  const pending = [document.children];
  for (let siblings = pending.pop(); siblings; siblings = pending.pop()) {
    for (const [index, element] of siblings.entries()) {
      if (element.id === id) return { element, siblings, index };
      if (element.type === 'frame' && element.children) {
        pending.push(element.children);
      }
    }
  }
  return undefined;
}

/**
 * Derives an id that is unique within the document by continuing after the
 * highest existing `<type>-<number>` suffix, for example `text-1` or `frame-3`.
 */
export function createElementId(
  document: DesignDocument,
  type: ElementType,
): string {
  return createElementIdAllocator(document)(type);
}

/** Reserve IDs for a batch, including descendants not yet in the document. */
export function createElementIdAllocator(document: DesignDocument) {
  const highest = new Map<string, bigint>();
  walk(document.children, ({ id }) => {
    const match = NUMBERED_ID.exec(id);
    if (!match) return;
    const [, prefix, digits] = match;
    const suffix = BigInt(digits);
    if (suffix > (highest.get(prefix) ?? 0n)) highest.set(prefix, suffix);
  });
  return (type: ElementType): string => {
    const next = (highest.get(type) ?? 0n) + 1n;
    highest.set(type, next);
    return `${type}-${next}`;
  };
}

/**
 * Builds the element inserted by the editor's create actions. Defaults keep
 * every type valid, including root text, which only needs measured content.
 */
export function createDefaultElement(
  type: ElementType,
  id: string,
): DesignElement {
  switch (type) {
    case 'frame':
      return {
        id,
        type,
        layout: 'vertical',
        width: 320,
        height: 240,
        padding: [16, 16, 16, 16],
        gap: 8,
        fill: [{ type: 'color', color: '#ffffff' }],
        cornerRadius: 8,
        children: [],
      };
    case 'rectangle':
      return {
        id,
        type,
        width: 120,
        height: 80,
        fill: [{ type: 'color', color: '#dbeafe' }],
        cornerRadius: 8,
      };
    case 'ellipse':
      return {
        id,
        type,
        width: 80,
        height: 80,
        fill: [{ type: 'color', color: '#bfdbfe' }],
      };
    case 'polygon':
      return {
        id,
        type,
        width: 80,
        height: 80,
        sides: MIN_POLYGON_SIDES,
        fill: [{ type: 'color', color: '#bfdbfe' }],
      };
    case 'text':
      return {
        id,
        type,
        textStyle: {
          content: '标题',
          fontSize: 24,
          fontWeight: 600,
        },
        fill: [{ type: 'color', color: '#1f2328' }],
      };
    case 'icon':
      return {
        id,
        type,
        library: 'lucide',
        icon: 'star',
        width: DEFAULT_ICON_SIZE,
        height: DEFAULT_ICON_SIZE,
        fill: [{ type: 'color', color: '#1f2328' }],
      };
  }
}

/**
 * Appends an element to the document root (`parentId` is null) or to the
 * selected frame. Returns a new document; the source document is not mutated.
 */
export function addElement(
  document: DesignDocument,
  parentId: string | null,
  element: DesignElement,
): DesignDocument {
  if (parentId === null) {
    return { ...document, children: [...document.children, element] };
  }

  const parent = findElement(document, parentId);
  if (parent === undefined) {
    throw new Error(`找不到父元素 "${parentId}"`);
  }
  if (parent.type !== 'frame') {
    throw new Error(`元素 "${parentId}" 不是容器，不能包含子元素`);
  }

  return {
    ...document,
    children: mapElements(document.children, (candidate) => {
      if (candidate.id !== parentId || candidate.type !== 'frame') {
        return candidate;
      }
      return {
        ...candidate,
        children: [...(candidate.children ?? []), element],
      };
    }),
  };
}

/**
 * Merges a local patch into one element. Fields not present in the patch keep
 * their current value, an explicit `undefined` removes a declaration so its
 * default applies again, and unrelated elements are returned unchanged.
 */
export function updateElement(
  document: DesignDocument,
  id: string,
  patch: ElementPatch,
): DesignDocument {
  if (findElement(document, id) === undefined) {
    return document;
  }

  return {
    ...document,
    children: mapElements(document.children, (element) =>
      element.id === id ? applyElementPatch(element, patch) : element,
    ),
  };
}

/**
 * Merges one patch value into the current value. Plain objects merge
 * recursively so a nested patch keeps sibling fields; an explicit undefined
 * removes that key. Arrays and scalars replace the current value.
 */
function mergePatchValue(current: unknown, value: unknown): unknown {
  if (!isPlainObject(current) || !isPlainObject(value)) {
    return value;
  }
  const merged: Record<string, unknown> = { ...current };
  for (const [key, nested] of Object.entries(value)) {
    if (nested === undefined) {
      delete merged[key];
    } else {
      merged[key] = mergePatchValue(merged[key], nested);
    }
  }
  return merged;
}

/**
 * Merges patch values into a plain JSON object. Nested patches combine with
 * their declared object so sibling fields survive, while `undefined` removes
 * the leaf and an object left without fields disappears.
 */
function mergePatch(
  target: Record<string, unknown> | undefined,
  patch: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const next: Record<string, unknown> = { ...(target ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      delete next[key];
      continue;
    }
    if (isPlainObject(value)) {
      const merged = mergePatch(
        isPlainObject(next[key]) ? next[key] : undefined,
        value,
      );
      if (merged === undefined) {
        delete next[key];
      } else {
        next[key] = merged;
      }
      continue;
    }
    next[key] = value;
  }
  return Object.keys(next).length === 0 ? undefined : next;
}

export function applyElementPatch(
  element: DesignElement,
  patch: ElementPatch,
): DesignElement {
  const current = element as unknown as Record<string, unknown>;
  const next = mergePatch(current, patch) ?? current;
  if (
    patch.stroke !== undefined &&
    isPlainObject(next.stroke) &&
    next.stroke.fill === undefined
  ) {
    // A stroke must declare paint, so first editing one of its other fields
    // starts from the default black stroke.
    next.stroke = {
      fill: [{ type: 'color', color: DEFAULT_STROKE_COLOR }],
      ...next.stroke,
    };
  }
  return next as DesignElement;
}

/**
 * Merges two element patches, keeping nested objects deep. `undefined` is a
 * deletion marker, so a later clear overrides an earlier previewed value.
 */
export function mergeElementPatches(
  base: ElementPatch,
  patch: ElementPatch,
): ElementPatch {
  const next: ElementPatch = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      next[key] = undefined;
    } else {
      next[key] = mergePatchValue(next[key], value);
    }
  }
  return next;
}

/**
 * Removes one element. Removing a frame also removes every descendant.
 */
export function deleteElement(
  document: DesignDocument,
  id: string,
): DesignDocument {
  return deleteElements(document, [id]);
}

/** Removes selected elements and their descendants in one tree pass. */
export function deleteElements(
  document: DesignDocument,
  ids: readonly string[],
): DesignDocument {
  return {
    ...document,
    children: removeElements(document.children, new Set(ids)),
  };
}

function removeElements(
  elements: readonly DesignElement[],
  ids: ReadonlySet<string>,
): DesignElement[] {
  const roots: DesignElement[] = [];
  const pending = [{ elements, target: roots }];
  for (let group = pending.pop(); group; group = pending.pop()) {
    for (const element of group.elements) {
      if (ids.has(element.id)) continue;
      if (element.type === 'frame' && element.children) {
        const children: DesignElement[] = [];
        group.target.push({ ...element, children });
        pending.push({ elements: element.children, target: children });
      } else {
        group.target.push(element);
      }
    }
  }
  return roots;
}

function mapElements(
  elements: readonly DesignElement[],
  map: (element: DesignElement) => DesignElement,
): DesignElement[] {
  return elements.map((element) => {
    const mapped = map(element);
    if (mapped.type !== 'frame' || mapped.children === undefined) {
      return mapped;
    }
    return {
      ...mapped,
      children: mapElements(mapped.children, map),
    };
  });
}

function walk(
  elements: readonly DesignElement[],
  visit: (element: DesignElement) => void,
): void {
  const pending = [elements];
  for (let group = pending.pop(); group; group = pending.pop()) {
    for (const element of group) {
      visit(element);
      if (element.type === 'frame' && element.children) {
        pending.push(element.children);
      }
    }
  }
}
