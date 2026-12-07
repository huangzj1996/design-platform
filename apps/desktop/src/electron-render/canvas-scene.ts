import {
  layoutDesignDocument,
  measureText,
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
  type DesignVariables,
  type LayoutBox,
  type LayoutNode,
} from '@design-ai/design-schema';
import {
  autoLayoutInsertion,
  isContainerElement,
  resolveShaderUniforms,
  shaderFillKey,
  type AutoLayoutDirection,
  type FillLayer,
  type ShaderFillSourceRequest,
} from '@design-ai/editor-core';
import {
  createLeaferScene,
  iconPaintKey,
  type IconPaintMap,
  type LeaferScene,
  type LeaferSceneNode,
} from '@design-ai/editor-core/leafer';
import { loadLucideIconPaths } from './lucide-icon';

/** Mountable LeaferJS node tree shared by the canvas engine and its tests. */
export type CanvasSceneNode = LeaferSceneNode;
export type CanvasScene = LeaferScene;

/** Smallest scene dimension, so an empty view still has a valid canvas. */
export const MIN_CANVAS_SIZE = 1;

/** Extra canvas space that keeps outlines and size tags off the stage edge. */
export const CANVAS_STAGE_PADDING = 48;

/** Size of the canvas stage, including room for the selection overlay. */
export function canvasStageSize(scene: CanvasScene): {
  width: number;
  height: number;
} {
  return {
    width: Math.max(MIN_CANVAS_SIZE, scene.width) + CANVAS_STAGE_PADDING * 2,
    height: Math.max(MIN_CANVAS_SIZE, scene.height) + CANVAS_STAGE_PADDING * 2,
  };
}

/** Selected-state styling taken from the Pencil editor reference board. */
export const SELECTION_OUTLINE = {
  color: '#4592FF',
  strokeWidth: 3,
} as const;

const SELECTION_SIZE_TAG_HEIGHT = 24;
const SELECTION_SIZE_TAG_GAP = 7;
const SELECTION_SIZE_TAG_PADDING_X = 11;
const SELECTION_SIZE_TAG_FONT_SIZE = 13;
const SELECTION_SIZE_TAG_FONT_WEIGHT = 600;

export interface CanvasSizeTag {
  box: LayoutBox;
  text: string;
  fill: string;
  color: string;
  fontSize: number;
  fontWeight: number;
  cornerRadius: number;
}

export interface CanvasSelection {
  id: string;
  /** Absolute position and size within the design scene. */
  box: LayoutBox;
  /** Rotation of the selected element, so the outline follows it. */
  rotation: number;
  outline: { color: string; strokeWidth: number };
  sizeTag: CanvasSizeTag;
}

/** Maps a stored image reference to a loadable canvas source. */
export type CanvasImageResolver = (url: string) => string | undefined;

/** Maps a rendered shader fill request to a loadable canvas source. */
export type CanvasShaderResolver = (
  request: ShaderFillSourceRequest,
) => string | undefined;

/** Builds the mountable node tree consumed by the canvas engine. */
export function buildCanvasScene(
  document: DesignDocument,
  icons?: IconPaintMap,
  resolveImageUrl?: CanvasImageResolver,
  resolveShaderFill?: CanvasShaderResolver,
): CanvasScene {
  return createLeaferScene(document, {
    icons,
    ...(resolveImageUrl === undefined ? {} : { resolveImageUrl }),
    ...(resolveShaderFill === undefined ? {} : { resolveShaderFill }),
  });
}

function resolvedString(
  value: unknown,
  variables: Readonly<DesignVariables>,
): string | undefined {
  const resolved = resolveVariableValue(value, variables);
  return typeof resolved === 'string' ? resolved : undefined;
}

/**
 * Keys of every icon the document references. Library and icon names are
 * resolved through the document variables so the paint loader sees the
 * effective declaration.
 */
export function collectCanvasIconKeys(document: DesignDocument): string[] {
  const keys = new Set<string>();

  const visit = (elements: readonly DesignElement[]): void => {
    for (const element of elements) {
      if (element.type === 'icon') {
        const key = elementIconKey(element, document.variables);
        if (key !== undefined) keys.add(key);
      } else if (element.type === 'frame') {
        visit(element.children ?? []);
      }
    }
  };

  visit(document.children);
  return [...keys].sort();
}

function elementIconKey(
  element: Extract<DesignElement, { type: 'icon' }>,
  variables: Readonly<DesignVariables>,
): string | undefined {
  const library = resolvedString(element.library, variables);
  const icon = resolvedString(element.icon, variables);
  return library === undefined || icon === undefined
    ? undefined
    : iconPaintKey(library, icon);
}

/** Fill layers declared by one element's fill and stroke. */
function elementFillLayers(element: DesignElement): FillLayer[] {
  return [...(element.fill ?? []), ...(element.stroke?.fill ?? [])];
}

/** Image references declared by one element's fill and stroke. */
function elementImageUrls(
  element: DesignElement,
  variables: Readonly<DesignVariables>,
): string[] {
  const urls: string[] = [];
  for (const layer of elementFillLayers(element)) {
    if (layer.type !== 'image') {
      continue;
    }
    const url = resolvedString(layer.url, variables);
    if (url !== undefined && url !== '') {
      urls.push(url);
    }
  }
  return urls;
}

/**
 * Unique image references the document needs loaded, in traversal order.
 * Variable-bound references are resolved to their declared value.
 */
export function collectCanvasImageUrls(document: DesignDocument): string[] {
  const urls = new Set<string>();

  const visit = (elements: readonly DesignElement[]): void => {
    for (const element of elements) {
      for (const url of elementImageUrls(element, document.variables)) {
        urls.add(url);
      }
      if (element.type === 'frame') {
        visit(element.children ?? []);
      }
    }
  };

  visit(document.children);
  return [...urls];
}

/** Shader layers declared by one element's fill and stroke. */
function elementShaderFills(
  element: DesignElement,
  box: LayoutBox,
  variables: Readonly<DesignVariables>,
): ShaderFillSourceRequest[] {
  const requests: ShaderFillSourceRequest[] = [];
  for (const layer of elementFillLayers(element)) {
    if (layer.type !== 'shader') {
      continue;
    }
    const url = resolvedString(layer.url, variables);
    if (url === undefined || url === '') {
      continue;
    }
    const uniforms = resolveShaderUniforms(layer.uniforms, variables);
    if (uniforms === undefined) {
      continue;
    }
    requests.push({ url, uniforms, width: box.width, height: box.height });
  }
  return requests;
}

/**
 * Unique shader fills the document needs rendered, in traversal order. The
 * element box is included because shaders may depend on the render size.
 */
export function collectCanvasShaderFills(
  document: DesignDocument,
): ShaderFillSourceRequest[] {
  const layout = layoutDesignDocument(document);
  const requests: ShaderFillSourceRequest[] = [];
  const seen = new Set<string>();

  const visit = (nodes: readonly LayoutNode<DesignElement>[]): void => {
    for (const node of nodes) {
      for (const request of elementShaderFills(
        node.element,
        node.box,
        document.variables,
      )) {
        const key = shaderFillKey(request);
        if (!seen.has(key)) {
          seen.add(key);
          requests.push(request);
        }
      }
      visit(node.children);
    }
  };

  visit(layout.roots);
  return requests;
}

/** Loads the resolved paints for every icon key a document references. */
export async function loadCanvasIconPaints(
  keys: readonly string[],
): Promise<IconPaintMap> {
  const entries = await Promise.all(
    keys.map(async (key) => {
      // Icon names contain no slashes, so the last one ends the library name.
      const separator = key.lastIndexOf('/');
      const library = key.slice(0, separator);
      const icon = key.slice(separator + 1);
      return [key, await loadLucideIconPaths(library, icon)] as const;
    }),
  );
  return Object.fromEntries(entries);
}

/** Space kept between an auto-layout insertion line and its frame edge. */
const INSERTION_LINE_INSET = 6;
/** Thickness of the auto-layout insertion line in scene units. */
const INSERTION_LINE_THICKNESS = 2;

/** An auto-layout boundary the pointer would insert at. */
export interface CanvasDropInsertion {
  layout: AutoLayoutDirection;
  /** Insert before this sibling; absent appends after the last child. */
  beforeId?: string;
  /** Absolute scene-space line drawn during the drag preview. */
  line: LayoutBox;
}

/** A container the pointer is over, in absolute scene space. */
export interface CanvasDropTarget {
  /** The container element id, or null for the document root. */
  parentId: string | null;
  /** Absolute canvas box of the container, used for the drag highlight. */
  box: LayoutBox;
  /** Auto-layout insertion hint; free-layout containers have none. */
  insertion?: CanvasDropInsertion;
}

function containsPoint(
  box: LayoutBox,
  point: { x: number; y: number },
): boolean {
  return (
    point.x >= box.x &&
    point.x <= box.x + box.width &&
    point.y >= box.y &&
    point.y <= box.y + box.height
  );
}

/**
 * Computes the insertion hint for one auto-layout frame. Children boxes are
 * converted to scene space and the dragged child is mapped out, so the line
 * and sibling id describe the order committed after the drag.
 */
function autoLayoutDropInsertion(
  node: CanvasSceneNode,
  box: LayoutBox,
  point: { x: number; y: number },
  excluded: ReadonlySet<string>,
): CanvasDropInsertion | undefined {
  const element = node.element;
  if (!isContainerElement(element)) {
    return undefined;
  }
  const layout = element.layout ?? 'horizontal';
  if (layout === 'none') {
    return undefined;
  }
  const children = node.children.map((child) => ({
    id: child.id,
    box: {
      x: box.x + child.box.x,
      y: box.y + child.box.y,
      width: child.box.width,
      height: child.box.height,
    },
  }));
  const { slot, beforeId } = autoLayoutInsertion(
    children,
    layout,
    point,
    excluded,
  );
  // The line follows the pointer's own slot, including the static position of
  // the dragged child, so it still reacts while the element previews away.
  const previous = children[slot - 1];
  const next = children[slot];
  if (previous === undefined && next === undefined) {
    return undefined;
  }
  const axis = layout === 'vertical' ? 'y' : 'x';
  const size = layout === 'vertical' ? 'height' : 'width';
  let coordinate: number;
  if (previous !== undefined && next !== undefined) {
    coordinate = (previous.box[axis] + previous.box[size] + next.box[axis]) / 2;
  } else if (next !== undefined) {
    coordinate = next.box[axis];
  } else if (previous !== undefined) {
    coordinate = previous.box[axis] + previous.box[size];
  } else {
    return undefined;
  }
  const line: LayoutBox =
    layout === 'horizontal'
      ? {
          x: round(coordinate),
          y: round(box.y + INSERTION_LINE_INSET),
          width: INSERTION_LINE_THICKNESS,
          height: Math.max(0, round(box.height - INSERTION_LINE_INSET * 2)),
        }
      : {
          x: round(box.x + INSERTION_LINE_INSET),
          y: round(coordinate),
          width: Math.max(0, round(box.width - INSERTION_LINE_INSET * 2)),
          height: INSERTION_LINE_THICKNESS,
        };
  return { layout, beforeId, line };
}

/**
 * Finds the innermost container under a scene point. Siblings are visited
 * front to back, matching paint order, and children are searched before their
 * own frame; an element's excluded subtree never becomes a target, so a drag
 * cannot land inside itself. A node painted over the point hides every sibling
 * behind it, even when it cannot receive children itself. Points over blank
 * canvas fall back to the document root. Frames that clip hide their children,
 * so a clipped child outside its frame is unreachable. Auto-layout frames also
 * report the insertion boundary the pointer expresses.
 */
export function findCanvasDropTarget(
  scene: CanvasScene,
  point: { x: number; y: number },
  excluded: ReadonlySet<string>,
): CanvasDropTarget {
  const visit = (
    nodes: readonly CanvasSceneNode[],
    offsetX: number,
    offsetY: number,
  ): CanvasDropTarget | null => {
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const node = nodes[index];
      if (node === undefined || excluded.has(node.id)) {
        continue;
      }
      const box: LayoutBox = {
        x: offsetX + node.box.x,
        y: offsetY + node.box.y,
        width: node.box.width,
        height: node.box.height,
      };
      const inside = containsPoint(box, point);
      if (inside || !node.clips) {
        const nested = visit(node.children, box.x, box.y);
        if (nested !== null) {
          return nested;
        }
      }
      if (inside) {
        if (isContainerElement(node.element)) {
          const insertion = autoLayoutDropInsertion(node, box, point, excluded);
          return insertion === undefined
            ? { parentId: node.id, box }
            : { parentId: node.id, box, insertion };
        }
        // The front-most node under the pointer paints over what is behind.
        return null;
      }
    }
    return null;
  };

  return (
    visit(scene.roots, 0, 0) ?? {
      parentId: null,
      box: { x: 0, y: 0, width: scene.width, height: scene.height },
    }
  );
}

/** Ids of one scene node and every node beneath it. */
export function collectSceneSubtreeIds(
  scene: CanvasScene,
  id: string,
): Set<string> {
  const ids = new Set<string>();
  const find = (nodes: readonly CanvasSceneNode[]): CanvasSceneNode | null => {
    for (const node of nodes) {
      if (node.id === id) {
        return node;
      }
      const nested = find(node.children);
      if (nested !== null) {
        return nested;
      }
    }
    return null;
  };
  const root = find(scene.roots);
  if (root === null) {
    return ids;
  }
  const pending = [root];
  while (pending.length > 0) {
    const node = pending.pop();
    if (node === undefined) {
      continue;
    }
    ids.add(node.id);
    pending.push(...node.children);
  }
  return ids;
}

interface LocatedNode {
  node: CanvasSceneNode;
  box: LayoutBox;
}

/** Absolute canvas box of one scene node, or null when it is missing. */
export function findSceneNodeBox(
  scene: CanvasScene,
  id: string,
): LocatedNode | null {
  return locateNode(scene.roots, id, 0, 0);
}

function locateNode(
  nodes: CanvasSceneNode[],
  id: string,
  offsetX: number,
  offsetY: number,
): LocatedNode | null {
  for (const node of nodes) {
    const x = offsetX + node.box.x;
    const y = offsetY + node.box.y;
    if (node.id === id) {
      return {
        node,
        box: { x, y, width: node.box.width, height: node.box.height },
      };
    }
    const nested = locateNode(node.children, id, x, y);
    if (nested !== null) {
      return nested;
    }
  }
  return null;
}

function round(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function formatDimension(value: number): string {
  return String(round(value));
}

/** Places a dimension label beneath a selection rectangle. */
export function canvasSizeTag(box: LayoutBox, uiScale = 1): CanvasSizeTag {
  const text = `${formatDimension(box.width)} × ${formatDimension(box.height)}`;
  const textWidth = measureText(text, {
    fontSize: SELECTION_SIZE_TAG_FONT_SIZE,
    fontWeight: SELECTION_SIZE_TAG_FONT_WEIGHT,
  }).width;
  const width =
    Math.ceil(textWidth + SELECTION_SIZE_TAG_PADDING_X * 2) * uiScale;

  return {
    box: {
      x: round(box.x + box.width / 2 - width / 2),
      y: round(box.y + box.height + SELECTION_SIZE_TAG_GAP * uiScale),
      width,
      height: SELECTION_SIZE_TAG_HEIGHT * uiScale,
    },
    text,
    fill: SELECTION_OUTLINE.color,
    color: '#FFFFFF',
    fontSize: SELECTION_SIZE_TAG_FONT_SIZE * uiScale,
    fontWeight: SELECTION_SIZE_TAG_FONT_WEIGHT,
    cornerRadius: 7 * uiScale,
  };
}

/**
 * Describes the selection outline and dimension tag for one element. Boxes are
 * absolute stage coordinates because the overlay is not nested in the tree.
 */
export function findCanvasSelection(
  scene: CanvasScene,
  selectionId: string | null,
): CanvasSelection | null {
  if (selectionId === null) {
    return null;
  }
  const located = locateNode(scene.roots, selectionId, 0, 0);
  if (located === null) {
    return null;
  }

  return {
    id: selectionId,
    box: located.box,
    rotation: located.node.node.rotation ?? 0,
    outline: { ...SELECTION_OUTLINE },
    sizeTag: canvasSizeTag(located.box),
  };
}
