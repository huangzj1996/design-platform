import type { UI as LeaferElement } from 'leafer-ui';
import type { ElementPosition } from '@design-ai/editor-core';
import { selectedElementId } from '@design-ai/editor-core/leafer';
import {
  DEFAULT_CANVAS_VIEWPORT,
  type CanvasDrop,
  type CanvasEngine,
  type CanvasEngineOptions,
  type CanvasViewport,
} from './canvas-engine';
import {
  CANVAS_STAGE_PADDING,
  MIN_CANVAS_SIZE,
  canvasStageSize,
  collectSceneSubtreeIds,
  findCanvasDropTarget,
  type CanvasDropTarget,
  type CanvasScene,
  type CanvasSceneNode,
  type CanvasSelection,
} from './canvas-scene';

export { selectedElementId };

/** Outline color shared with the selection box. */
const DROP_OUTLINE_COLOR = '#4592FF';
const DROP_TARGET_FILL = 'rgba(69, 146, 255, 0.08)';

/** The subset of a mounted leaf the drag handling reads and writes. */
interface DraggedLeaf {
  data?: { elementId?: unknown };
  draggable?: unknown;
  x: number;
  y: number;
  overflow?: unknown;
}

/** A dragged leaf that belongs to a movable design element. */
type DraggableLeaf = DraggedLeaf & { data: { elementId: string } };

/** A frame whose clipping is lifted while a drag passes through it. */
interface LiftedClip {
  leaf: DraggedLeaf;
  overflow: unknown;
}

interface ActiveDrag {
  id: string;
  leaf: DraggableLeaf;
  start: ElementPosition;
  /** Absolute origin of the element's parent border box at drag start. */
  origin: ElementPosition;
  /** The dragged element and its descendants, never valid drop targets. */
  excluded: ReadonlySet<string>;
  /** Clipping ancestors restored when the drag ends. */
  lifted: LiftedClip[];
  /** Last highlighted container, so the outline follows the pointer. */
  target: CanvasDropTarget | null;
  /** Set by Escape or an invalid release so the drag lands uncommitted. */
  cancelled: boolean;
}

/** The pointer facts a drag event carries, narrowed from Leafer's event. */
interface DragRelease {
  x?: unknown;
  y?: unknown;
  /** Set by Leafer when the pointer gesture was cancelled, not released. */
  isCancel?: unknown;
  origin?: { clientX?: unknown; clientY?: unknown };
  /** Converts the pointer to scene (page) coordinates under zoom and pan. */
  getPagePoint?: () => { x?: unknown; y?: unknown } | undefined;
}

function isDraggableLeaf(leaf: DraggedLeaf): leaf is DraggableLeaf {
  return leaf.draggable === true && typeof leaf.data?.elementId === 'string';
}

/**
 * Creates the LeaferJS rendering of one design scene. The scene already holds
 * mountable nodes adapted from the design document, so the engine only mounts
 * them and owns the viewport and selection overlay.
 */
export async function createLeaferEngine(
  host: HTMLElement,
  options: CanvasEngineOptions,
): Promise<CanvasEngine> {
  const leaferModule = await import('leafer-ui');
  const { Leafer, Box, Text, Group, Rect, DragEvent } = leaferModule;

  // Without an explicit size the canvas follows the host element, so the
  // viewport can pan and zoom the scene inside the editor area.
  const leafer = new Leafer({
    view: host,
    fill: '#f6f6f6',
  });
  leafer.on('tap', (event) => {
    options.onSelect(selectedElementId(event.target));
  });

  let content: LeaferElement | null = null;
  let overlay: LeaferElement | null = null;
  let dropOutline: LeaferElement | null = null;
  let dropInsertionLine: LeaferElement | null = null;
  let lastScene: CanvasScene | null = null;
  let lastSelection: CanvasSelection | null = null;
  let activeDrag: ActiveDrag | null = null;
  let sceneNodesById = new Map<string, CanvasSceneNode>();
  let viewport: CanvasViewport = DEFAULT_CANVAS_VIEWPORT;

  /** Absolute origin of the dragged element's parent border box. */
  function parentOrigin(
    path: readonly DraggedLeaf[],
    leaf: DraggedLeaf,
  ): ElementPosition {
    const origin: ElementPosition = { x: 0, y: 0 };
    const index = path.indexOf(leaf);
    if (index === -1) {
      return origin;
    }
    for (let cursor = index + 1; cursor < path.length; cursor += 1) {
      const node = path[cursor];
      if (node === undefined || (node as unknown) === content) {
        break;
      }
      origin.x += node.x;
      origin.y += node.y;
    }
    return origin;
  }

  /**
   * Lifts clipping on the frames the dragged element sits in, so its preview
   * stays visible while the pointer crosses a container boundary.
   */
  function liftClipping(leaves: readonly DraggedLeaf[]): LiftedClip[] {
    const lifted: LiftedClip[] = [];
    for (const leaf of leaves) {
      const id = leaf.data?.elementId;
      if (typeof id !== 'string') {
        continue;
      }
      const node = sceneNodesById.get(id);
      if (node?.clips !== true) {
        continue;
      }
      lifted.push({ leaf, overflow: leaf.overflow });
      leaf.overflow = 'show';
    }
    return lifted;
  }

  function restoreClipping(drag: ActiveDrag): void {
    for (const entry of drag.lifted) {
      entry.leaf.overflow = entry.overflow;
    }
    drag.lifted = [];
  }

  /** Scene coordinates of the pointer, independent of zoom and pan. */
  function pointerScenePoint(event: DragRelease): ElementPosition | null {
    const page = event.getPagePoint?.();
    if (
      page !== undefined &&
      typeof page.x === 'number' &&
      typeof page.y === 'number'
    ) {
      return {
        x: page.x - CANVAS_STAGE_PADDING,
        y: page.y - CANVAS_STAGE_PADDING,
      };
    }
    return null;
  }

  function showDropOutline(target: CanvasDropTarget | null): void {
    if (dropOutline !== null) {
      dropOutline.destroy();
      dropOutline = null;
    }
    if (dropInsertionLine !== null) {
      dropInsertionLine.destroy();
      dropInsertionLine = null;
    }
    if (target === null) {
      return;
    }
    dropOutline = new Rect({
      x: CANVAS_STAGE_PADDING + target.box.x,
      y: CANVAS_STAGE_PADDING + target.box.y,
      width: target.box.width,
      height: target.box.height,
      stroke: DROP_OUTLINE_COLOR,
      strokeWidth: 2,
      fill: target.parentId === null ? undefined : DROP_TARGET_FILL,
      hittable: false,
      zIndex: 2,
    });
    leafer.add(dropOutline);
    const line = target.insertion?.line;
    if (line !== undefined) {
      dropInsertionLine = new Rect({
        x: CANVAS_STAGE_PADDING + line.x,
        y: CANVAS_STAGE_PADDING + line.y,
        width: line.width,
        height: line.height,
        fill: DROP_OUTLINE_COLOR,
        hittable: false,
        zIndex: 3,
        data: { dropInsertion: true },
      });
      leafer.add(dropInsertionLine);
    }
  }

  /** Whether two targets express the same container and insertion boundary. */
  function sameDropTarget(
    left: CanvasDropTarget | null,
    right: CanvasDropTarget | null,
  ): boolean {
    if (left === null || right === null) {
      return left === right;
    }
    const leftLine = left.insertion?.line;
    const rightLine = right.insertion?.line;
    return (
      left.parentId === right.parentId &&
      left.insertion?.layout === right.insertion?.layout &&
      left.insertion?.beforeId === right.insertion?.beforeId &&
      leftLine?.x === rightLine?.x &&
      leftLine?.y === rightLine?.y &&
      leftLine?.width === rightLine?.width &&
      leftLine?.height === rightLine?.height
    );
  }

  /** Resolves and highlights the innermost container under the pointer. */
  function updateDropTarget(event: DragRelease): CanvasDropTarget | null {
    const drag = activeDrag;
    if (drag === null || lastScene === null || drag.cancelled) {
      return null;
    }
    const landing = {
      x: drag.origin.x + drag.leaf.x,
      y: drag.origin.y + drag.leaf.y,
    };
    const point = pointerScenePoint(event) ?? landing;
    const target = findCanvasDropTarget(lastScene, point, drag.excluded);
    if (!sameDropTarget(target, drag.target)) {
      drag.target = target;
      showDropOutline(target);
    }
    return target;
  }

  /**
   * Leafer moves draggable nodes during a pointer drag, which is the canvas
   * preview. On release the landing container and position are committed
   * through the editor; an uncommitted landing restores the pre-drag position.
   */
  leafer.on(DragEvent.START, (event) => {
    if (options.onDropElement === undefined) {
      return;
    }
    const leaves = (event.path?.list ?? []) as DraggedLeaf[];
    const leaf = leaves.find(isDraggableLeaf);
    if (leaf === undefined) {
      return;
    }
    const id = leaf.data.elementId;
    if (activeDrag !== null) {
      restoreClipping(activeDrag);
    }
    activeDrag = {
      id,
      leaf,
      start: { x: leaf.x, y: leaf.y },
      origin: parentOrigin(leaves, leaf),
      excluded:
        lastScene === null
          ? new Set([id])
          : collectSceneSubtreeIds(lastScene, id),
      // Only ancestors clip the preview; the element's own clip still applies.
      lifted: liftClipping(leaves.slice(leaves.indexOf(leaf) + 1)),
      target: null,
      cancelled: false,
    };
    showDropOutline(null);
    options.onSelect(id);
    // The element itself previews the move; the static outline would lag.
    showSelection(null);
  });

  /** Restores the pre-drag position without committing. */
  function cancelActiveDrag(): void {
    const drag = activeDrag;
    if (drag === null) {
      return;
    }
    drag.cancelled = true;
    drag.leaf.x = drag.start.x;
    drag.leaf.y = drag.start.y;
    showDropOutline(null);
  }

  // Leafer keeps moving the node after Escape, so a cancelled drag pins the
  // preview at its start until the pointer is released.
  leafer.on(DragEvent.DRAG, (event: DragRelease) => {
    if (activeDrag === null) {
      return;
    }
    if (activeDrag.cancelled) {
      activeDrag.leaf.x = activeDrag.start.x;
      activeDrag.leaf.y = activeDrag.start.y;
      return;
    }
    updateDropTarget(event);
  });

  /**
   * A release outside the editor area is not a landing: the pointer left the
   * canvas, so the drag restores its start position instead of committing.
   */
  function isInsideEditor(release: DragRelease): boolean {
    const rect = host.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      // An unmeasurable host (tests) cannot prove the pointer was outside.
      return true;
    }
    const origin = release.origin;
    let clientX: number | undefined;
    let clientY: number | undefined;
    if (
      typeof origin?.clientX === 'number' &&
      typeof origin?.clientY === 'number'
    ) {
      clientX = origin.clientX;
      clientY = origin.clientY;
    } else if (typeof release.x === 'number' && typeof release.y === 'number') {
      // Leafer pointer coordinates are relative to the canvas.
      clientX = rect.left + release.x;
      clientY = rect.top + release.y;
    }
    if (clientX === undefined || clientY === undefined) {
      return true;
    }
    return (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    );
  }

  leafer.on(DragEvent.END, (event: DragRelease) => {
    const drag = activeDrag;
    if (drag === null) {
      return;
    }
    activeDrag = null;
    const landing: ElementPosition = {
      x: drag.origin.x + drag.leaf.x,
      y: drag.origin.y + drag.leaf.y,
    };
    const pointer = pointerScenePoint(event) ?? landing;
    const target =
      !drag.cancelled && event.isCancel !== true && isInsideEditor(event)
        ? lastScene === null
          ? null
          : findCanvasDropTarget(lastScene, pointer, drag.excluded)
        : null;
    const drop: CanvasDrop | null =
      target === null
        ? null
        : {
            elementId: drag.id,
            parentId: target.parentId,
            position: landing,
            pointer,
          };
    const accepted = drop !== null && (options.onDropElement?.(drop) ?? false);
    if (!accepted) {
      drag.leaf.x = drag.start.x;
      drag.leaf.y = drag.start.y;
    }
    restoreClipping(drag);
    showDropOutline(null);
    showSelection(lastSelection);
  });

  const ownerDocument = host.ownerDocument ?? document;
  const handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || activeDrag === null) {
      return;
    }
    event.preventDefault();
    cancelActiveDrag();
  };
  ownerDocument.addEventListener('keydown', handleKeyDown);

  /**
   * Centers the scene in the host and applies the UI viewport on top. The
   * editor owns zoom and pan as UI state; applying them through Leafer's
   * viewport properties keeps rendering and hit testing at the actual scale.
   */
  function applyViewport(): void {
    const stage =
      lastScene === null
        ? { width: MIN_CANVAS_SIZE, height: MIN_CANVAS_SIZE }
        : canvasStageSize(lastScene);
    const hostWidth = host.clientWidth || stage.width;
    const hostHeight = host.clientHeight || stage.height;
    leafer.scale = viewport.scale;
    leafer.x = (hostWidth - stage.width * viewport.scale) / 2 + viewport.x;
    leafer.y = (hostHeight - stage.height * viewport.scale) / 2 + viewport.y;
  }

  const resizeObserver =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => applyViewport())
      : null;
  resizeObserver?.observe(host);

  function buildContent(scene: CanvasScene): LeaferElement {
    const root = new Box({
      x: CANVAS_STAGE_PADDING,
      y: CANVAS_STAGE_PADDING,
      width: Math.max(MIN_CANVAS_SIZE, scene.width),
      height: Math.max(MIN_CANVAS_SIZE, scene.height),
      fill: '#ffffff',
      hitFill: 'all',
      zIndex: 0,
    });
    for (const node of scene.roots) {
      root.add(node.node);
    }
    return root;
  }

  function showSelection(selection: CanvasSelection | null): void {
    if (overlay !== null) {
      overlay.destroy();
      overlay = null;
    }
    if (selection === null) {
      return;
    }

    const selectionOverlay = new Group({
      hittable: false,
      zIndex: 1,
      data: { selectionId: selection.id },
    });
    selectionOverlay.add(
      new Rect({
        x: CANVAS_STAGE_PADDING + selection.box.x,
        y: CANVAS_STAGE_PADDING + selection.box.y,
        width: selection.box.width,
        height: selection.box.height,
        stroke: selection.outline.color,
        strokeWidth: selection.outline.strokeWidth,
        rotation: selection.rotation,
        origin: 'center',
        hittable: false,
      }),
    );

    const tag = selection.sizeTag;
    selectionOverlay.add(
      new Box({
        x: CANVAS_STAGE_PADDING + tag.box.x,
        y: CANVAS_STAGE_PADDING + tag.box.y,
        width: tag.box.width,
        height: tag.box.height,
        fill: tag.fill,
        cornerRadius: tag.cornerRadius,
        hittable: false,
      }),
    );
    selectionOverlay.add(
      new Text({
        x: CANVAS_STAGE_PADDING + tag.box.x,
        y: CANVAS_STAGE_PADDING + tag.box.y,
        width: tag.box.width,
        height: tag.box.height,
        text: tag.text,
        fill: tag.color,
        fontSize: tag.fontSize,
        fontWeight: tag.fontWeight,
        textAlign: 'center',
        verticalAlign: 'middle',
        hittable: false,
      }),
    );

    overlay = selectionOverlay;
    leafer.add(selectionOverlay);
  }

  return {
    setScene(scene: CanvasScene, selection: CanvasSelection | null): void {
      lastSelection = selection;
      if (scene !== lastScene) {
        lastScene = scene;
        sceneNodesById = new Map<string, CanvasSceneNode>();
        const indexNodes = (nodes: readonly CanvasSceneNode[]): void => {
          for (const node of nodes) {
            sceneNodesById.set(node.id, node);
            indexNodes(node.children);
          }
        };
        indexNodes(scene.roots);
        if (content !== null) {
          content.destroy();
        }
        content = buildContent(scene);
        leafer.add(content);
        applyViewport();
      }
      showSelection(activeDrag === null ? selection : null);
    },

    setViewport(next: CanvasViewport): void {
      viewport = next;
      applyViewport();
    },

    destroy(): void {
      ownerDocument.removeEventListener('keydown', handleKeyDown);
      resizeObserver?.disconnect();
      leafer.destroy(true);
    },
  };
}
