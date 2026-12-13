import type {
  DragEvent as LeaferDragEvent,
  UI as LeaferElement,
} from 'leafer-ui';
import { MIN_POLYGON_SIDES } from '@design-ai/design-schema';
import {
  createDefaultElement,
  type ElementPosition,
} from '@design-ai/editor-core';
import { selectedElementId } from '@design-ai/editor-core/leafer';
import {
  DEFAULT_CANVAS_VIEWPORT,
  type CanvasCreationPreview,
  type CanvasDrop,
  type CanvasEngine,
  type CanvasEngineOptions,
  type CanvasTextEditor,
  type CanvasViewport,
} from './canvas-engine';
import {
  CANVAS_STAGE_PADDING,
  MIN_CANVAS_SIZE,
  canvasSizeTag,
  canvasStageSize,
  collectSceneSubtreeIds,
  findCanvasDropTarget,
  SELECTION_OUTLINE,
  type CanvasDropTarget,
  type CanvasScene,
  type CanvasSceneNode,
  type CanvasSizeTag,
} from './canvas-scene';
import { isAdditiveSelection } from './selection-modifier';

export { selectedElementId };

/** Outline color shared with the selection box. */
const DROP_OUTLINE_COLOR = '#4592FF';
const DROP_TARGET_FILL = 'rgba(69, 146, 255, 0.08)';
const SELECTION_CORNER_SIZE = 8;
const EMPTY_TEXT_HIT_SIZE = 8;
const defaultText = createDefaultElement('text', '');

/** The subset of a mounted leaf the drag handling reads and writes. */
interface DraggedLeaf {
  data?: { elementId?: unknown };
  parent?: DraggedLeaf | null;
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

interface ActiveMarquee {
  additive: boolean;
  baseIds: readonly string[];
  previewIds: readonly string[];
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

/** Hit ancestry in front-to-back order, excluding Leafer-only paint nodes. */
function hitElements(target: DraggedLeaf | null): DraggableLeaf[] {
  const hits: DraggableLeaf[] = [];
  for (let leaf = target; leaf !== null; leaf = leaf.parent ?? null) {
    if (isDraggableLeaf(leaf)) {
      hits.push(leaf);
    }
  }
  return hits;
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
  const {
    Bounds,
    Leafer,
    Box,
    Text,
    Group,
    Rect,
    Ellipse,
    Path,
    Polygon,
    DragEvent,
    PointerEvent,
  } = leaferModule;

  // Without an explicit size the canvas follows the host element, so the
  // viewport can pan and zoom the scene inside the editor area.
  const leafer = new Leafer({
    view: host,
    fill: '#f6f6f6',
    move: { holdSpaceKey: false, holdMiddleKey: false },
  });

  let content: LeaferElement | null = null;
  let overlay: LeaferElement | null = null;
  let hoverOutline: LeaferElement | null = null;
  let hoveredFrameId: string | null = null;
  let marqueeOutline: InstanceType<typeof Rect> | null = null;
  let activeMarquee: ActiveMarquee | null = null;
  let dropOutline: LeaferElement | null = null;
  let dropInsertionLine: LeaferElement | null = null;
  let lastScene: CanvasScene | null = null;
  let sceneHasBlur = false;
  let selectedIds = new Set<string>();
  let selectable = true;
  let activeDrag: ActiveDrag | null = null;
  let sceneNodesById = new Map<string, CanvasSceneNode>();
  let viewport: CanvasViewport = DEFAULT_CANVAS_VIEWPORT;
  const originOffset = { x: 0, y: 0 };
  let textEditor: CanvasTextEditor | null = null;
  let editingText: InstanceType<typeof Text> | null = null;
  let textAtFirstPress: string | null = null;
  let creationPreview: {
    type: CanvasCreationPreview['type'];
    node: LeaferElement;
  } | null = null;

  function clickTarget(hits: readonly DraggableLeaf[]): string | null {
    const selectedIndex = hits.findIndex((leaf) =>
      selectedIds.has(leaf.data.elementId),
    );
    if (selectedIndex >= 0) {
      return hits[Math.max(0, selectedIndex - 1)]?.data.elementId ?? null;
    }

    const firstSelectedId = selectedIds.values().next().value;
    if (firstSelectedId !== undefined) {
      const parentId = selectedElementId(
        sceneNodesById.get(firstSelectedId)?.node.parent,
      );
      const parentIndex = hits.findIndex(
        ({ data }) => data.elementId === parentId,
      );
      if (
        parentIndex >= 0 &&
        [...selectedIds].every(
          (id) =>
            selectedElementId(sceneNodesById.get(id)?.node.parent) === parentId,
        )
      ) {
        // Stay within the shared parent. Its own hit is the container's blank area.
        return hits[Math.max(0, parentIndex - 1)]?.data.elementId ?? null;
      }
    }

    return hits.at(-1)?.data.elementId ?? null;
  }

  function selectedEmptyTextAt(
    topId: string | null,
    point: ElementPosition,
  ): string | null {
    const radius = EMPTY_TEXT_HIT_SIZE / viewport.scale;
    for (const id of selectedIds) {
      const entry = sceneNodesById.get(id);
      if (entry?.type !== 'text' || entry.box.width > 0) {
        continue;
      }
      // A zero-width text still has a selection outline. Allow hits near that
      // outline when no unrelated element occupies the point.
      if (
        topId !== null &&
        topId !== id &&
        topId !== selectedElementId(entry.node.parent)
      ) {
        continue;
      }
      const local = entry.node.getInnerPoint(point);
      if (
        Math.abs(local.x) <= radius &&
        local.y >= -radius &&
        local.y <= entry.box.height + radius
      ) {
        return id;
      }
    }
    return null;
  }

  function selectedTextAt(event: MouseEvent): string | null {
    const point = leafer.getWorldPointByClient(event, true);
    const topId = selectedElementId(leafer.pick(point).target);
    if (
      topId !== null &&
      selectedIds.has(topId) &&
      sceneNodesById.get(topId)?.type === 'text'
    ) {
      return topId;
    }
    return selectedEmptyTextAt(topId, point);
  }

  function rememberTextBeforeClick(event: MouseEvent): void {
    if (event.detail <= 1) {
      textAtFirstPress =
        selectable && event.button === 0 && !isAdditiveSelection(event)
          ? selectedTextAt(event)
          : null;
    }
  }

  function openTextOnDoubleClick(event: MouseEvent): void {
    const id = textAtFirstPress;
    textAtFirstPress = null;
    if (selectable && id !== null && id === selectedTextAt(event)) {
      options.onTextEdit?.(id);
    }
  }

  // Use the desktop's double-click interval while Leafer continues to handle
  // single-click selection immediately.
  host.addEventListener('mousedown', rememberTextBeforeClick);
  host.addEventListener('dblclick', openTextOnDoubleClick);

  leafer.on(PointerEvent.TAP, (event) => {
    if (selectable) {
      const hits = hitElements(event.target ?? null);
      options.onSelect(
        selectedEmptyTextAt(hits[0]?.data.elementId ?? null, event) ??
          clickTarget(hits),
        isAdditiveSelection(event),
      );
    }
  });

  function showFrameHover(id: string | null): void {
    const frame =
      id === null || selectedIds.has(id) ? undefined : sceneNodesById.get(id);
    const nextId = frame?.id ?? null;
    if (nextId === hoveredFrameId) {
      return;
    }
    hoverOutline?.destroy();
    hoverOutline = null;
    hoveredFrameId = nextId;
    if (frame === undefined) {
      return;
    }
    const outline = new Rect({
      width: frame.box.width,
      height: frame.box.height,
      stroke: SELECTION_OUTLINE.color,
      strokeWidth: 1 / viewport.scale,
      hittable: false,
      zIndex: 1,
      data: { hoveredFrameId: frame.id },
    });
    outline.setTransform(frame.node.getTransform('page'));
    hoverOutline = outline;
    leafer.add(outline);
  }

  leafer.on(PointerEvent.MOVE, (event) => {
    if (!selectable || activeDrag !== null || activeMarquee !== null) {
      return;
    }
    const hits = hitElements(event.target ?? null);
    const nextId = clickTarget(hits);
    const frameId =
      nextId !== null && sceneNodesById.get(nextId)?.type === 'frame'
        ? nextId
        : (hits.find(
            ({ data }) => sceneNodesById.get(data.elementId)?.type === 'frame',
          )?.data.elementId ?? null);
    showFrameHover(frameId);
  });

  const clearHover = (): void => showFrameHover(null);
  host.addEventListener('pointerleave', clearHover);

  function clearMarquee(): void {
    marqueeOutline?.destroy();
    marqueeOutline = null;
  }

  function cancelMarquee(): boolean {
    if (activeMarquee === null || activeMarquee.cancelled) {
      return false;
    }
    activeMarquee.cancelled = true;
    clearMarquee();
    return true;
  }

  function elementLayoutBounds(
    element: CanvasSceneNode,
    transform = element.node.getTransform('page'),
  ): InstanceType<typeof Bounds> {
    return new Bounds(0, 0, element.box.width, element.box.height).toOuterOf(
      transform,
    );
  }

  function marqueeSelection(bounds: InstanceType<typeof Bounds>): string[] {
    const ids: string[] = [];
    const visit = (nodes: readonly CanvasSceneNode[]): void => {
      for (const node of nodes) {
        const overlap = bounds.getIntersect(elementLayoutBounds(node));
        if (overlap.width > 0 && overlap.height > 0) {
          ids.push(node.id);
        } else if (!node.clips && node.children.length > 0) {
          visit(node.children);
        }
      }
    };
    if (lastScene !== null && bounds.width > 0 && bounds.height > 0) {
      visit(lastScene.roots);
    }
    return ids;
  }

  function updateMarqueePreview(
    marquee: ActiveMarquee,
    bounds: InstanceType<typeof Bounds>,
  ): string[] {
    const hits = marqueeSelection(bounds);
    const { additive, baseIds, previewIds } = marquee;
    const nextIds = additive ? [...new Set([...baseIds, ...hits])] : hits;
    if (
      nextIds.length !== previewIds.length ||
      nextIds.some((id, index) => id !== previewIds[index])
    ) {
      marquee.previewIds = nextIds;
      showSelection();
    }
    return hits;
  }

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
    if (target === null || target.parentId === null) {
      return;
    }
    dropOutline = new Rect({
      x: CANVAS_STAGE_PADDING + target.box.x,
      y: CANVAS_STAGE_PADDING + target.box.y,
      width: target.box.width,
      height: target.box.height,
      stroke: DROP_OUTLINE_COLOR,
      strokeWidth: 2,
      fill: DROP_TARGET_FILL,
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
    if (!selectable) {
      DragEvent.setList([]);
      return;
    }
    const leaves = (event.path?.list ?? []) as DraggedLeaf[];
    const hits = leaves.filter(isDraggableLeaf);
    const leaf =
      hits.find(({ data }) => selectedIds.has(data.elementId)) ?? hits.at(-1);
    clearHover();
    if (leaf === undefined) {
      const additive = isAdditiveSelection(event);
      const baseIds = additive ? [...selectedIds] : [];
      activeMarquee = {
        additive,
        baseIds,
        previewIds: baseIds,
        cancelled: false,
      };
      showSelection();
      return;
    }
    const sceneNode = sceneNodesById.get(leaf.data.elementId);
    if (
      options.onDropElement === undefined ||
      options.canDragElement?.() === false ||
      sceneNode === undefined
    ) {
      DragEvent.setList([]);
      return;
    }
    // Leafer's default drag target is the nearest hit leaf. Override it so
    // moving a frame carries its entire subtree even when pressed on a child.
    DragEvent.setList(sceneNode.node);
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
    showSelection();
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
  leafer.on(DragEvent.DRAG, (event: LeaferDragEvent) => {
    if (activeMarquee !== null && !activeMarquee.cancelled) {
      const bounds = event.getPageBounds();
      if (marqueeOutline === null) {
        marqueeOutline = new Rect({
          ...bounds,
          stroke: SELECTION_OUTLINE.color,
          strokeWidth: 1 / viewport.scale,
          fill: DROP_TARGET_FILL,
          hittable: false,
          zIndex: 1,
          data: { selectionMarquee: true },
        });
        leafer.add(marqueeOutline);
      } else {
        marqueeOutline.set(bounds);
      }

      updateMarqueePreview(activeMarquee, new Bounds(bounds));
    }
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

  leafer.on(DragEvent.END, (event: LeaferDragEvent & DragRelease) => {
    if (activeMarquee !== null) {
      const { additive, cancelled } = activeMarquee;
      const onSelectMany = options.onSelectMany;
      const hits =
        selectable &&
        !cancelled &&
        event.isCancel !== true &&
        onSelectMany !== undefined
          ? updateMarqueePreview(
              activeMarquee,
              new Bounds(event.getPageBounds()),
            )
          : null;
      activeMarquee = null;
      clearMarquee();
      if (hits === null) {
        showSelection();
      } else {
        onSelectMany?.(hits, additive);
      }
    }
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
    showSelection();
  });

  const ownerDocument = host.ownerDocument ?? document;
  const handleKeyDown = (event: KeyboardEvent): void => {
    if (
      event.key !== 'Escape' ||
      (activeDrag === null && activeMarquee === null)
    ) {
      return;
    }
    event.preventDefault();
    if (cancelMarquee()) {
      showSelection();
    }
    cancelActiveDrag();
  };
  ownerDocument.addEventListener('keydown', handleKeyDown);

  function synchronizeTextEditor(): void {
    const target = textEditor?.target;
    const entry =
      target !== undefined && 'elementId' in target
        ? sceneNodesById.get(target.elementId)
        : undefined;
    const text = entry?.node instanceof Text ? entry.node : null;
    if (text !== editingText) {
      if (editingText !== null) {
        editingText.textEditing = false;
        editingText.forceUpdate('text');
      }
      editingText = text;
      if (text !== null) {
        text.textEditing = true;
        text.forceUpdate('text');
      }
    }
    if (textEditor === null || target === undefined) {
      return;
    }

    const { style } = textEditor.input;
    if (text !== null && entry?.element.type === 'text') {
      const { a, b, c, d, e, f } = text.getTransform('world');
      const growth = entry.element.textStyle.textGrowth ?? 'auto';
      const fill = Array.isArray(text.fill) ? text.fill.at(-1) : text.fill;
      Object.assign(style, {
        transform: `matrix(${a}, ${b}, ${c}, ${d}, ${e}, ${f})`,
        width: growth === 'auto' ? 'auto' : `${entry.box.width}px`,
        minWidth: growth === 'auto' ? '0.65em' : '',
        height: growth === 'fixed-width-height' ? `${entry.box.height}px` : '',
        fontSize: `${text.fontSize}px`,
        fontFamily: text.fontFamily,
        fontWeight: String(text.fontWeight ?? 'normal'),
        lineHeight:
          typeof text.lineHeight === 'number'
            ? `${text.lineHeight}px`
            : String(text.lineHeight?.value ?? 1.2),
        textAlign: text.textAlign,
        letterSpacing: `${text.letterSpacing}px`,
        paddingTop:
          text.verticalAlign === 'top'
            ? ''
            : `${Math.max(0, text.getBounds('content', 'inner').y)}px`,
        color:
          typeof fill === 'string'
            ? fill
            : fill?.type === 'solid'
              ? leaferModule.ColorConvert.string(fill.color)
              : '',
        whiteSpace: growth === 'auto' ? 'pre' : 'pre-wrap',
      });
    } else if ('bounds' in target && defaultText.type === 'text') {
      const { bounds } = target;
      const point = leafer.getWorldPointByPage({
        x: bounds.x + CANVAS_STAGE_PADDING,
        y: bounds.y + CANVAS_STAGE_PADDING,
      });
      const scale = viewport.scale;
      const fill = defaultText.fill?.[0];
      Object.assign(style, {
        transform: `matrix(${scale}, 0, 0, ${scale}, ${point.x}, ${point.y})`,
        width: `${bounds.width}px`,
        fontSize: `${defaultText.textStyle.fontSize}px`,
        fontWeight: String(defaultText.textStyle.fontWeight),
        color: fill?.type === 'color' ? fill.color : '',
      });
    }
  }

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
    leafer.x =
      (hostWidth - stage.width * viewport.scale) / 2 +
      viewport.x +
      originOffset.x * viewport.scale;
    leafer.y =
      (hostHeight - stage.height * viewport.scale) / 2 +
      viewport.y +
      originOffset.y * viewport.scale;
    synchronizeTextEditor();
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
      hitFill: 'all',
      zIndex: 0,
    });
    for (const node of scene.roots) {
      root.add(node.node);
    }
    return root;
  }

  function addSizeTag(
    group: InstanceType<typeof Group>,
    tag: CanvasSizeTag,
  ): void {
    const placement = {
      ...tag.box,
      hittable: false,
    };
    group.add(
      new Box({ ...placement, fill: tag.fill, cornerRadius: tag.cornerRadius }),
    );
    group.add(
      new Text({
        ...placement,
        text: tag.text,
        fill: tag.color,
        fontSize: tag.fontSize,
        fontWeight: tag.fontWeight,
        textAlign: 'center',
        verticalAlign: 'middle',
      }),
    );
  }

  function addSelectionFrame(
    group: InstanceType<typeof Group>,
    bounds: InstanceType<typeof Bounds>,
  ): void {
    const uiScale = 1 / viewport.scale;
    const border = {
      stroke: SELECTION_OUTLINE.color,
      strokeWidth: uiScale,
      hittable: false,
    };
    group.add(
      new Rect({
        ...bounds.get(),
        ...border,
        data: { selectionFrame: true },
      }),
    );
    const size = SELECTION_CORNER_SIZE * uiScale;
    for (const { x, y } of bounds.getPoints()) {
      group.add(
        new Rect({
          x: x - size / 2,
          y: y - size / 2,
          width: size,
          height: size,
          fill: '#FFFFFF',
          ...border,
          data: { selectionCorner: true },
        }),
      );
    }
    addSizeTag(group, canvasSizeTag(bounds, uiScale));
  }

  function showSelection(): void {
    if (overlay !== null) {
      overlay.destroy();
      overlay = null;
    }
    const visibleIds =
      activeMarquee !== null && !activeMarquee.cancelled
        ? activeMarquee.previewIds
        : selectedIds;
    const primaryId = visibleIds.values().next().value;
    if (activeDrag !== null || primaryId === undefined) {
      return;
    }

    const strokeWidth = 1 / viewport.scale;
    const bounds: InstanceType<typeof Bounds>[] = [];
    const selectionOverlay = new Group({
      hittable: false,
      zIndex: 2,
      data: { selectionId: primaryId },
    });
    for (const id of visibleIds) {
      const element = sceneNodesById.get(id);
      if (element === undefined) {
        continue;
      }
      const transform = element.node.getTransform('page');
      const { width, height } = element.box;
      const outlineStyle = {
        stroke: SELECTION_OUTLINE.color,
        strokeWidth,
        hittable: false,
        data: { outlinedElementId: id },
      };
      const outline =
        element.type === 'text' || element.type === 'icon'
          ? new Rect({ ...outlineStyle, width, height })
          : new Path({
              ...outlineStyle,
              path: element.node.getPath(false, true),
            });
      outline.setTransform(transform);
      selectionOverlay.add(outline);
      bounds.push(elementLayoutBounds(element, transform));
    }

    if (bounds.length > 0) {
      addSelectionFrame(selectionOverlay, new Bounds().setList(bounds));
    }

    overlay = selectionOverlay;
    leafer.add(selectionOverlay);
  }

  return {
    setScene(scene, selectionIds, preserveOrigin = false): void {
      selectedIds = new Set(selectionIds);
      if (hoveredFrameId !== null && selectedIds.has(hoveredFrameId)) {
        clearHover();
      }
      if (scene !== lastScene) {
        clearHover();
        cancelMarquee();
        if (preserveOrigin && lastScene !== null) {
          const previous = canvasStageSize(lastScene);
          const next = canvasStageSize(scene);
          originOffset.x += (next.width - previous.width) / 2;
          originOffset.y += (next.height - previous.height) / 2;
        }
        lastScene = scene;
        sceneNodesById = new Map<string, CanvasSceneNode>();
        const wasBlurred = sceneHasBlur;
        sceneHasBlur = false;
        const indexNodes = (nodes: readonly CanvasSceneNode[]): void => {
          for (const node of nodes) {
            sceneNodesById.set(node.id, node);
            sceneHasBlur ||= node.hasBlur === true;
            indexNodes(node.children);
          }
        };
        indexNodes(scene.roots);
        // Both blur passes sample neighboring pixels beyond the dirty region.
        if (leafer.renderer)
          leafer.renderer.config.usePartRender = !sceneHasBlur;
        if (wasBlurred && !sceneHasBlur) leafer.forceRender();
        if (content !== null) {
          editingText = null;
          content.destroy();
        }
        content = buildContent(scene);
        leafer.add(content);
        applyViewport();
      }
      showSelection();
    },

    setSelectable(next: boolean): void {
      selectable = next;
      if (!selectable) {
        textAtFirstPress = null;
        clearHover();
        if (cancelMarquee()) {
          showSelection();
        }
        cancelActiveDrag();
      }
    },

    setViewport(next: CanvasViewport): void {
      clearHover();
      const zoomChanged = next.scale !== viewport.scale;
      viewport = next;
      applyViewport();
      if (zoomChanged) {
        if (marqueeOutline !== null) {
          marqueeOutline.strokeWidth = 1 / viewport.scale;
        }
        showSelection();
      }
    },

    scenePoint(pointer): ElementPosition {
      const point = leafer.getPagePointByClient(pointer, true);
      return {
        x: point.x - CANVAS_STAGE_PADDING,
        y: point.y - CANVAS_STAGE_PADDING,
      };
    },

    setTextEditor(editor): void {
      textEditor = editor;
      synchronizeTextEditor();
    },

    setCreationPreview(preview): void {
      if (preview === null || creationPreview?.type !== preview.type) {
        creationPreview?.node.destroy();
        creationPreview = null;
      }
      if (preview === null) {
        return;
      }
      if (creationPreview === null) {
        const { type } = preview;
        const isIcon = type === 'icon';
        const input = {
          fill: isIcon ? undefined : DROP_TARGET_FILL,
          stroke: DROP_OUTLINE_COLOR,
          strokeAlign: 'inside' as const,
          strokeWidth: 1,
          dashPattern: isIcon ? [2, 2] : undefined,
          hittable: false,
          zIndex: 4,
          data: { creationPreview: type },
        };
        let node: LeaferElement;
        switch (type) {
          case 'ellipse':
            node = new Ellipse(input);
            break;
          case 'polygon':
            node = new Polygon({ ...input, sides: MIN_POLYGON_SIDES });
            break;
          default:
            node = new Rect(input);
        }
        creationPreview = { type, node };
        leafer.add(node);
      }
      const { x, y, width, height } = preview.bounds;
      creationPreview.node.set({
        x: x + CANVAS_STAGE_PADDING,
        y: y + CANVAS_STAGE_PADDING,
        width,
        height,
      });
    },

    destroy(): void {
      host.removeEventListener('pointerleave', clearHover);
      host.removeEventListener('mousedown', rememberTextBeforeClick);
      host.removeEventListener('dblclick', openTextOnDoubleClick);
      ownerDocument.removeEventListener('keydown', handleKeyDown);
      resizeObserver?.disconnect();
      leafer.destroy(true);
    },
  };
}
