// @vitest-environment jsdom

import {
  validateDesignDocument,
  type DesignDocument,
} from '@design-ai/design-schema';
import { describe, expect, it, vi } from 'vitest';
import type {
  CanvasDrop,
  CanvasEngine,
  CanvasEngineOptions,
} from '../src/electron-render/canvas-engine';
import {
  buildCanvasScene,
  findSceneNodeBox,
} from '../src/electron-render/canvas-scene';

const fakeLeafer = vi.hoisted(() => {
  class FakeNode {
    children: FakeNode[] = [];
    data: { elementId?: unknown } | undefined;
    draggable: unknown;
    overflow: unknown;
    stroke: unknown = undefined;
    x = 0;
    y = 0;
    destroyed = false;

    constructor(input: Record<string, unknown> = {}) {
      Object.assign(this, input);
    }

    add(child: FakeNode): this {
      this.children.push(child);
      return this;
    }

    setTransform(): void {}

    destroy(): void {
      this.destroyed = true;
    }
  }

  class FakeLeafer extends FakeNode {
    scale = 1;
    private readonly listeners = new Map<
      string,
      Array<(event: unknown) => void>
    >();

    constructor(input: Record<string, unknown> = {}) {
      super(input);
      instances.current = this;
    }

    on(type: string, listener: (event: unknown) => void): this {
      const listeners = this.listeners.get(type) ?? [];
      listeners.push(listener);
      this.listeners.set(type, listeners);
      return this;
    }

    emit(type: string, event: unknown): void {
      for (const listener of this.listeners.get(type) ?? []) {
        listener(event);
      }
    }
  }

  const instances: { current: FakeLeafer | null } = { current: null };

  return {
    FakeLeafer,
    FakeNode,
    instances,
    DragEvent: {
      START: 'drag.start',
      DRAG: 'drag.drag',
      END: 'drag.end',
      setList() {},
    },
  };
});

vi.mock('leafer-ui', async () => ({
  Bounds: (await import('@leafer-ui/draw')).Bounds,
  Leafer: fakeLeafer.FakeLeafer,
  Box: fakeLeafer.FakeNode,
  Text: fakeLeafer.FakeNode,
  Group: fakeLeafer.FakeNode,
  Rect: fakeLeafer.FakeNode,
  Ellipse: fakeLeafer.FakeNode,
  Path: fakeLeafer.FakeNode,
  Polygon: fakeLeafer.FakeNode,
  DragEvent: fakeLeafer.DragEvent,
  PointerEvent: { TAP: 'tap', MOVE: 'pointer.move' },
}));

function documentFrom(input: unknown) {
  const result = validateDesignDocument(input);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.errors));
  }
  return result.document;
}

const designDocument = documentFrom({
  version: 2,
  children: [
    {
      id: 'board',
      type: 'frame',
      layout: 'none',
      width: 400,
      height: 300,
      children: [
        { id: 'rect', type: 'rectangle', x: 5, y: 6, width: 20, height: 20 },
        {
          id: 'card',
          type: 'frame',
          layout: 'none',
          x: 100,
          y: 100,
          width: 120,
          height: 80,
          padding: [10, 10, 10, 10],
          children: [],
        },
      ],
    },
  ],
});

const autoDocument = documentFrom({
  version: 2,
  children: [
    {
      id: 'row',
      type: 'frame',
      layout: 'horizontal',
      width: 300,
      height: 60,
      padding: [10, 10, 10, 10],
      gap: 10,
      children: [
        { id: 'one', type: 'rectangle', width: 40, height: 20 },
        { id: 'two', type: 'rectangle', width: 40, height: 20 },
      ],
    },
    { id: 'free', type: 'rectangle', x: 400, y: 200, width: 20, height: 20 },
  ],
});

const stagePadding = 48;

function setSelectedScene(
  engine: CanvasEngine,
  document: DesignDocument,
  id: string,
): void {
  const scene = buildCanvasScene(document);
  const selected = findSceneNodeBox(scene, id)!;
  const { x, y } = selected.box;
  // These tests stub the renderer, so there is no Leafer layout to query.
  vi.spyOn(selected.node.node, 'getTransform').mockReturnValue({
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    e: stagePadding + x,
    f: stagePadding + y,
  });
  vi.spyOn(selected.node.node, 'getPath').mockReturnValue([]);
  engine.setScene(scene, [id]);
}

function pagePoint(x: number, y: number) {
  return () => ({ x: stagePadding + x, y: stagePadding + y });
}

async function engineWith(options: Partial<CanvasEngineOptions>) {
  const { createLeaferEngine } =
    await import('../src/electron-render/leafer-canvas');
  const engine = await createLeaferEngine(document.createElement('div'), {
    onSelect: () => {},
    ...options,
  });
  setSelectedScene(engine, designDocument, 'rect');
  const leafer = fakeLeafer.instances.current;
  const content = leafer?.children[0];
  const board = content?.children[0];
  const rect = board?.children[0];
  const card = board?.children[1];
  const path = { list: [rect, board, content, leafer] };
  return { engine, leafer, content, board, rect, card, path };
}

async function autoEngineWith(options: Partial<CanvasEngineOptions>) {
  const { createLeaferEngine } =
    await import('../src/electron-render/leafer-canvas');
  const engine = await createLeaferEngine(document.createElement('div'), {
    onSelect: () => {},
    ...options,
  });
  setSelectedScene(engine, autoDocument, 'one');
  const leafer = fakeLeafer.instances.current;
  const content = leafer?.children[0];
  const row = content?.children[0];
  const one = row?.children[0];
  const two = row?.children[1];
  const free = content?.children[1];
  const path = { list: [one, row, content, leafer] };
  return { engine, leafer, content, row, one, two, free, path };
}

function dropOutline(
  leafer: InstanceType<typeof fakeLeafer.FakeLeafer> | null,
) {
  return leafer?.children.find(
    (child) => child.stroke === '#4592FF' && !child.destroyed,
  );
}

function insertionLine(
  leafer: InstanceType<typeof fakeLeafer.FakeLeafer> | null,
) {
  return leafer?.children.find(
    (child) =>
      (child.data as { dropInsertion?: unknown } | undefined)?.dropInsertion ===
        true && !child.destroyed,
  );
}

describe('Leafer drag handling', () => {
  it('previews the node and reports the landing container and position', async () => {
    const drops: CanvasDrop[] = [];
    const { leafer, rect, path } = await engineWith({
      onDropElement: (drop: CanvasDrop) => {
        drops.push(drop);
        return true;
      },
    });

    leafer?.emit(fakeLeafer.DragEvent.START, { path });
    if (rect !== undefined) {
      rect.x = 15;
    }
    leafer?.emit(fakeLeafer.DragEvent.DRAG, {
      path,
      getPagePoint: pagePoint(20, 20),
    });

    // The pointer's innermost free-layout container is highlighted.
    expect(dropOutline(leafer)).toMatchObject({
      x: stagePadding,
      y: stagePadding,
      width: 400,
      height: 300,
    });

    leafer?.emit(fakeLeafer.DragEvent.END, {
      path,
      getPagePoint: pagePoint(20, 20),
    });

    expect(drops).toEqual([
      {
        elementId: 'rect',
        parentId: 'board',
        position: { x: 15, y: 6 },
        pointer: { x: 20, y: 20 },
      },
    ]);
    expect(dropOutline(leafer)).toBeUndefined();
  });

  it('moves a landing into a nested free-layout container', async () => {
    const drops: CanvasDrop[] = [];
    const { leafer, rect, path } = await engineWith({
      onDropElement: (drop: CanvasDrop) => {
        drops.push(drop);
        return true;
      },
    });

    leafer?.emit(fakeLeafer.DragEvent.START, { path });
    if (rect !== undefined) {
      rect.x = 110;
      rect.y = 110;
    }
    // The pointer sits inside the card, whose content box starts at 110,110.
    leafer?.emit(fakeLeafer.DragEvent.DRAG, {
      path,
      getPagePoint: pagePoint(130, 130),
    });
    expect(dropOutline(leafer)).toMatchObject({
      x: stagePadding + 100,
      y: stagePadding + 100,
      width: 120,
      height: 80,
    });

    leafer?.emit(fakeLeafer.DragEvent.END, {
      path,
      getPagePoint: pagePoint(130, 130),
    });

    expect(drops).toEqual([
      {
        elementId: 'rect',
        parentId: 'card',
        position: { x: 110, y: 110 },
        pointer: { x: 130, y: 130 },
      },
    ]);
  });

  it('never targets the dragged element itself and falls back to the root', async () => {
    const drops: CanvasDrop[] = [];
    const { leafer, content, board } = await engineWith({
      onDropElement: (drop: CanvasDrop) => {
        drops.push(drop);
        return true;
      },
    });
    const boardPath = { list: [board, content, leafer] };

    leafer?.emit(fakeLeafer.DragEvent.START, { path: boardPath });
    if (board !== undefined) {
      board.x = 20;
    }
    // The pointer is over the dragged board's own area, so the root wins.
    leafer?.emit(fakeLeafer.DragEvent.END, {
      path: boardPath,
      getPagePoint: pagePoint(30, 30),
    });

    expect(drops).toEqual([
      {
        elementId: 'board',
        parentId: null,
        position: { x: 20, y: 0 },
        pointer: { x: 30, y: 30 },
      },
    ]);
  });

  it('restores the preview position when the editor rejects the landing', async () => {
    const { leafer, rect, path } = await engineWith({
      onDropElement: () => false,
    });

    leafer?.emit(fakeLeafer.DragEvent.START, { path });
    if (rect !== undefined) {
      rect.x = 40;
      rect.y = 50;
    }
    leafer?.emit(fakeLeafer.DragEvent.END, {
      path,
      getPagePoint: pagePoint(20, 20),
    });

    expect(rect).toMatchObject({ x: 5, y: 6 });
  });

  it('restores the preview and skips the commit when Escape cancels the drag', async () => {
    const drops = vi.fn();
    const { leafer, rect, path } = await engineWith({ onDropElement: drops });

    leafer?.emit(fakeLeafer.DragEvent.START, { path });
    if (rect !== undefined) {
      rect.x = 15;
      rect.y = 9;
    }

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(rect).toMatchObject({ x: 5, y: 6 });
    expect(dropOutline(leafer)).toBeUndefined();

    // Leafer keeps moving the mounted node until the pointer is released.
    if (rect !== undefined) {
      rect.x = 40;
      rect.y = 50;
    }
    leafer?.emit(fakeLeafer.DragEvent.DRAG, {
      path,
      getPagePoint: pagePoint(20, 20),
    });
    expect(rect).toMatchObject({ x: 5, y: 6 });

    leafer?.emit(fakeLeafer.DragEvent.END, {
      path,
      getPagePoint: pagePoint(20, 20),
    });

    expect(drops).not.toHaveBeenCalled();
    expect(rect).toMatchObject({ x: 5, y: 6 });
  });

  it('restores the preview when the pointer is released outside the editor', async () => {
    const drops = vi.fn(() => true);
    const host = document.createElement('div');
    Object.defineProperty(host, 'getBoundingClientRect', {
      value: () => ({
        left: 100,
        top: 50,
        right: 900,
        bottom: 650,
        width: 800,
        height: 600,
        x: 100,
        y: 50,
        toJSON: () => ({}),
      }),
    });
    const { createLeaferEngine } =
      await import('../src/electron-render/leafer-canvas');
    const engine = await createLeaferEngine(host, {
      onSelect: () => {},
      onDropElement: drops,
    });
    setSelectedScene(engine, designDocument, 'rect');
    const leafer = fakeLeafer.instances.current;
    const content = leafer?.children[0];
    const board = content?.children[0];
    const rect = board?.children[0];
    const path = { list: [rect, board, content, leafer] };

    leafer?.emit(fakeLeafer.DragEvent.START, { path });
    if (rect !== undefined) {
      rect.x = 40;
      rect.y = 50;
    }

    leafer?.emit(fakeLeafer.DragEvent.END, {
      path,
      getPagePoint: pagePoint(20, 20),
      origin: { clientX: 950, clientY: 300 },
    });

    expect(drops).not.toHaveBeenCalled();
    expect(rect).toMatchObject({ x: 5, y: 6 });

    // A release inside the editor still commits the landing.
    leafer?.emit(fakeLeafer.DragEvent.START, { path });
    if (rect !== undefined) {
      rect.x = 40;
      rect.y = 50;
    }
    leafer?.emit(fakeLeafer.DragEvent.END, {
      path,
      getPagePoint: pagePoint(20, 20),
      origin: { clientX: 500, clientY: 300 },
    });

    expect(drops).toHaveBeenCalledTimes(1);
    expect(drops).toHaveBeenCalledWith({
      elementId: 'rect',
      parentId: 'board',
      position: { x: 40, y: 50 },
      pointer: { x: 20, y: 20 },
    });
  });

  it('ignores drags that start outside a movable element', async () => {
    const drops = vi.fn();
    const { leafer, content } = await engineWith({ onDropElement: drops });

    leafer?.emit(fakeLeafer.DragEvent.START, { path: { list: [content] } });
    leafer?.emit(fakeLeafer.DragEvent.END, { path: { list: [content] } });

    expect(drops).not.toHaveBeenCalled();
  });

  it('starts a drag from an auto-layout child and previews its insertion', async () => {
    const drops: CanvasDrop[] = [];
    const { leafer, one, path } = await autoEngineWith({
      onDropElement: (drop: CanvasDrop) => {
        drops.push(drop);
        return true;
      },
    });

    leafer?.emit(fakeLeafer.DragEvent.START, { path });
    // The child previews under the pointer while the pointer moves between
    // the two auto-layout children.
    if (one !== undefined) {
      one.x = 10;
    }
    leafer?.emit(fakeLeafer.DragEvent.DRAG, {
      path,
      getPagePoint: pagePoint(75, 20),
    });

    // One spans 10-50 and two 60-100, so the boundary is at x=55, inset from
    // the row's vertical edges.
    expect(insertionLine(leafer)).toMatchObject({
      x: stagePadding + 55,
      y: stagePadding + 6,
      width: 2,
      height: 48,
      fill: '#4592FF',
    });
    expect(dropOutline(leafer)).toMatchObject({
      x: stagePadding,
      y: stagePadding,
      width: 300,
      height: 60,
    });

    // Moving before the first child moves the insertion line with the pointer.
    leafer?.emit(fakeLeafer.DragEvent.DRAG, {
      path,
      getPagePoint: pagePoint(5, 20),
    });
    expect(insertionLine(leafer)).toMatchObject({ x: stagePadding + 10 });
    // Moving the preview is not a commit: only the release reports a drop.
    expect(drops).toEqual([]);

    leafer?.emit(fakeLeafer.DragEvent.END, {
      path,
      getPagePoint: pagePoint(75, 20),
    });

    expect(drops).toEqual([
      {
        elementId: 'one',
        parentId: 'row',
        position: { x: 10, y: 10 },
        pointer: { x: 75, y: 20 },
      },
    ]);
    expect(insertionLine(leafer)).toBeUndefined();
  });

  it('clears the drop outline when dragging an auto-layout child to the canvas root', async () => {
    const drops: CanvasDrop[] = [];
    const { leafer, one, path } = await autoEngineWith({
      onDropElement: (drop: CanvasDrop) => {
        drops.push(drop);
        return true;
      },
    });

    leafer?.emit(fakeLeafer.DragEvent.START, { path });
    leafer?.emit(fakeLeafer.DragEvent.DRAG, {
      path,
      getPagePoint: pagePoint(75, 20),
    });
    expect(dropOutline(leafer)).toBeDefined();
    expect(insertionLine(leafer)).toBeDefined();

    if (one !== undefined) {
      one.x = 450;
      one.y = 250;
    }
    leafer?.emit(fakeLeafer.DragEvent.DRAG, {
      path,
      getPagePoint: pagePoint(500, 300),
    });
    expect(dropOutline(leafer)).toBeUndefined();
    expect(insertionLine(leafer)).toBeUndefined();

    leafer?.emit(fakeLeafer.DragEvent.END, {
      path,
      getPagePoint: pagePoint(500, 300),
    });

    expect(drops).toEqual([
      {
        elementId: 'one',
        parentId: null,
        position: { x: 450, y: 250 },
        pointer: { x: 500, y: 300 },
      },
    ]);
  });

  it('chooses the insertion from page coordinates, not the preview offset', async () => {
    const drops: CanvasDrop[] = [];
    const { leafer, one, path } = await autoEngineWith({
      onDropElement: (drop: CanvasDrop) => {
        drops.push(drop);
        return true;
      },
    });

    leafer?.emit(fakeLeafer.DragEvent.START, { path });
    // The preview is far to the right of the pointer, but the insertion is
    // still driven by the pointer's page point.
    if (one !== undefined) {
      one.x = 260;
    }
    leafer?.emit(fakeLeafer.DragEvent.DRAG, {
      path,
      getPagePoint: pagePoint(5, 20),
    });
    expect(insertionLine(leafer)).toMatchObject({ x: stagePadding + 10 });

    leafer?.emit(fakeLeafer.DragEvent.END, {
      path,
      getPagePoint: pagePoint(5, 20),
    });
    expect(drops[0]).toMatchObject({
      elementId: 'one',
      parentId: 'row',
      pointer: { x: 5, y: 20 },
    });
  });
});
