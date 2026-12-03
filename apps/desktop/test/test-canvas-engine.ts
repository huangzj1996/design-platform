import { act } from 'react';
import type {
  CanvasCreationPreview,
  CanvasEngine,
  CanvasEngineFactory,
  CanvasEngineOptions,
  CanvasViewport,
} from '../src/electron-render/canvas-engine';
import {
  collectSceneSubtreeIds,
  findCanvasDropTarget,
  findCanvasSelection,
  findSceneNodeBox,
  type CanvasScene,
  type CanvasSceneNode,
  type CanvasSelection,
} from '../src/electron-render/canvas-scene';

/** Records the scene and viewport handed to the canvas. */
class TestCanvasEngine implements CanvasEngine {
  scene: CanvasScene | null = null;
  selections: readonly CanvasSelection[] = [];
  viewport: CanvasViewport | null = null;
  creationPreview: CanvasCreationPreview | null = null;
  destroyed = false;

  constructor(private readonly options: CanvasEngineOptions) {}

  get selection(): CanvasSelection | null {
    return this.selections[0] ?? null;
  }

  setScene(scene: CanvasScene, selectionIds: readonly string[]): void {
    this.scene = scene;
    this.selections = selectionIds.flatMap(
      (id) => findCanvasSelection(scene, id) ?? [],
    );
  }

  setViewport(viewport: CanvasViewport): void {
    this.viewport = viewport;
  }

  scenePoint({ clientX, clientY }: { clientX: number; clientY: number }) {
    return { x: clientX, y: clientY };
  }

  setCreationPreview(preview: CanvasCreationPreview | null): void {
    this.creationPreview = preview;
  }

  /** Simulates a pointer tap on the given design element. */
  tap(id: string | null, additive = false): void {
    this.options.onSelect(id, additive);
  }

  doubleClickText(id: string): void {
    this.options.onTextEdit?.(id);
  }

  selectMany(ids: readonly string[], additive = false): void {
    this.options.onSelectMany?.(ids, additive);
  }

  /**
   * Simulates dragging an element between parent-local positions, selecting
   * it first as the real drag start does. The pointer is assumed to follow
   * the element's top-left, and the drop target is resolved from the scene.
   */
  drag(
    id: string,
    from: { x: number; y: number },
    to: { x: number; y: number },
  ): boolean {
    void from;
    const scene = this.scene;
    if (scene === null) {
      this.options.onSelect(id);
      return false;
    }
    const located = findSceneNodeBox(scene, id);
    if (located === null) {
      this.options.onSelect(id);
      return false;
    }
    // `to` is parent-local; the absolute parent origin is the difference
    // between the element's absolute box and its local box.
    const parentOrigin = {
      x: located.box.x - located.node.box.x,
      y: located.box.y - located.node.box.y,
    };
    const landing = { x: parentOrigin.x + to.x, y: parentOrigin.y + to.y };
    return this.dragTo(id, landing, landing);
  }

  /**
   * Simulates a drag whose pointer ends at `pointer` while the element's
   * top-left lands at `landing`, both in absolute scene coordinates.
   */
  dragTo(
    id: string,
    pointer: { x: number; y: number },
    landing: { x: number; y: number },
  ): boolean {
    this.options.onSelect(id);
    const scene = this.scene;
    if (scene === null) {
      return false;
    }
    const target = findCanvasDropTarget(
      scene,
      pointer,
      collectSceneSubtreeIds(scene, id),
    );
    return (
      this.options.onDropElement?.({
        elementId: id,
        parentId: target.parentId,
        position: landing,
        pointer,
      }) ?? false
    );
  }

  destroy(): void {
    this.destroyed = true;
  }
}

/** Keeps the latest engine created by the injectable canvas factory. */
export class TestCanvasRegistry {
  engine: TestCanvasEngine | null = null;

  readonly factory: CanvasEngineFactory = (_host, options) => {
    this.engine = new TestCanvasEngine(options);
    return this.engine;
  };
}

export async function openCanvasTextEditor(
  canvas: TestCanvasRegistry,
  container: HTMLElement,
  id: string,
): Promise<HTMLTextAreaElement> {
  await act(async () => canvas.engine?.doubleClickText(id));
  const input = container.querySelector<HTMLTextAreaElement>(
    '[data-testid="canvas-text-input"]',
  );
  if (input === null) {
    throw new Error(`Canvas text editor did not open for ${id}`);
  }
  return input;
}

export async function editCanvasText(
  canvas: TestCanvasRegistry,
  container: HTMLElement,
  id: string,
  value: string,
): Promise<void> {
  const input = await openCanvasTextEditor(canvas, container, id);
  input.value = value;
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

export function hasSceneNode(scene: CanvasScene | null, id: string): boolean {
  if (scene === null) {
    return false;
  }
  const visit = (nodes: CanvasSceneNode[]): boolean =>
    nodes.some((node) => node.id === id || visit(node.children));
  return visit(scene.roots);
}

export function findSceneNode(
  scene: CanvasScene | null,
  id: string,
): CanvasSceneNode {
  if (scene === null) {
    throw new Error('Canvas scene not rendered');
  }
  const visit = (nodes: CanvasSceneNode[]): CanvasSceneNode | undefined => {
    for (const node of nodes) {
      if (node.id === id) {
        return node;
      }
      const nested = visit(node.children);
      if (nested !== undefined) {
        return nested;
      }
    }
    return undefined;
  };

  const node = visit(scene.roots);
  if (node === undefined) {
    throw new Error(`No canvas scene node for ${id}`);
  }
  return node;
}
