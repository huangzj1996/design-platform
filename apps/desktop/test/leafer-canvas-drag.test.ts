// @vitest-environment jsdom

import { validateDesignDocument } from '@design-ai/design-schema';
import { describe, expect, it, vi } from 'vitest';
import type {
  CanvasDrop,
  CanvasEngineOptions,
} from '../src/electron-render/canvas-engine';
import { buildCanvasScene } from '../src/electron-render/canvas-scene';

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
    },
  };
});

vi.mock('leafer-ui', () => ({
  Leafer: fakeLeafer.FakeLeafer,
  Box: fakeLeafer.FakeNode,
  Text: fakeLeafer.FakeNode,
  Group: fakeLeafer.FakeNode,
  Rect: fakeLeafer.FakeNode,
  DragEvent: fakeLeafer.DragEvent,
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

const stagePadding = 48;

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
  engine.setScene(buildCanvasScene(designDocument), null);
  const leafer = fakeLeafer.instances.current;
  const content = leafer?.children[0];
  const board = content?.children[0];
  const rect = board?.children[0];
  const card = board?.children[1];
  const path = { list: [rect, board, content, leafer] };
  return { engine, leafer, content, board, rect, card, path };
}

function dropOutline(
  leafer: InstanceType<typeof fakeLeafer.FakeLeafer> | null,
) {
  return leafer?.children.find(
    (child) => child.stroke === '#4592FF' && !child.destroyed,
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
    engine.setScene(buildCanvasScene(designDocument), null);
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
    });
  });

  it('ignores drags that start outside a movable element', async () => {
    const drops = vi.fn();
    const { leafer, content } = await engineWith({ onDropElement: drops });

    leafer?.emit(fakeLeafer.DragEvent.START, { path: { list: [content] } });
    leafer?.emit(fakeLeafer.DragEvent.END, { path: { list: [content] } });

    expect(drops).not.toHaveBeenCalled();
  });
});
