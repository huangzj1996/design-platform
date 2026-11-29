// @vitest-environment jsdom

import { validateDesignDocument } from '@design-ai/design-schema';
import {
  applyCanvasPlacement,
  resolveCanvasPlacement,
} from '@design-ai/editor-core';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CanvasDrop,
  CanvasEngine,
} from '../src/electron-render/canvas-engine';
import {
  buildCanvasScene,
  CANVAS_STAGE_PADDING,
  findSceneNodeBox,
} from '../src/electron-render/canvas-scene';
import {
  applyCanvasPlacementInState,
  applyOpenResult,
  documentOf,
  initialEditorState,
  undoInState,
  type EditorState,
} from '../src/electron-render/editor-state';

/**
 * jsdom has no 2D canvas, so the real LeaferJS renderer draws into a no-op
 * context. The scene graph, interaction, drag events and coordinate math are
 * the installed leafer-ui implementation, not a test double.
 */
function installLeaferPlatform(): void {
  const noop = () => {};
  const gradient = { addColorStop: noop };
  const contextSettings: Record<string, unknown> = {
    measureText: () => ({ width: 10 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createConicGradient: () => gradient,
    createPattern: () => ({}),
    getImageData: () => ({
      data: new Uint8ClampedArray(4),
      width: 1,
      height: 1,
    }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    getLineDash: () => [],
    isPointInPath: () => false,
    isPointInStroke: () => false,
  };
  const context = new Proxy(contextSettings, {
    get: (target, key) => (key in target ? target[key as string] : noop),
    set: (target, key, value) => {
      target[key as string] = value;
      return true;
    },
  });

  HTMLCanvasElement.prototype.getContext = function () {
    return context as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  // Leafer measures the canvas and the host to convert pointer coordinates.
  HTMLCanvasElement.prototype.getBoundingClientRect = function () {
    return domRect(800, 600);
  };

  Object.assign(globalThis, {
    CanvasRenderingContext2D:
      globalThis.CanvasRenderingContext2D ?? class CanvasRenderingContext2D {},
    Path2D: globalThis.Path2D ?? class Path2D {},
    DragEvent: globalThis.DragEvent ?? class DragEvent {},
    ResizeObserver: class ResizeObserver {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
    requestAnimationFrame: (callback: FrameRequestCallback) =>
      setTimeout(() => callback(Date.now()), 0) as unknown as number,
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    devicePixelRatio: 1,
  });
}

function domRect(width: number, height: number): DOMRect {
  return {
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

installLeaferPlatform();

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
      id: 'row',
      type: 'frame',
      layout: 'horizontal',
      width: 300,
      height: 100,
      padding: [10, 10, 10, 10],
      gap: 10,
      children: [
        { id: 'one', type: 'rectangle', width: 40, height: 20 },
        { id: 'two', type: 'rectangle', width: 40, height: 20 },
        { id: 'three', type: 'rectangle', width: 40, height: 20 },
      ],
    },
    {
      id: 'column',
      type: 'frame',
      layout: 'vertical',
      x: 400,
      y: 0,
      width: 100,
      height: 300,
      padding: [10, 10, 10, 10],
      gap: 10,
      children: [
        { id: 'a', type: 'rectangle', width: 20, height: 20 },
        { id: 'b', type: 'rectangle', width: 20, height: 20 },
      ],
    },
    {
      id: 'board',
      type: 'frame',
      layout: 'none',
      x: 0,
      y: 200,
      width: 200,
      height: 150,
      padding: [10, 10, 10, 10],
      children: [],
    },
    { id: 'free', type: 'rectangle', x: 500, y: 400, width: 20, height: 20 },
  ],
});

interface RealLeaf {
  data?: { elementId?: unknown; dropInsertion?: unknown };
  children?: RealLeaf[];
  x: number;
  y: number;
  tag?: string;
  draggable?: unknown;
}

interface RealLeafer extends RealLeaf {
  scale: number;
  running?: boolean;
  canvas: { bounds: { width: number; height: number } };
  /** Runs Leafer's pending layout now, so hit tests see the new viewport. */
  unlockLayout(): void;
}

interface Harness {
  engine: CanvasEngine;
  host: HTMLDivElement;
  canvas: HTMLCanvasElement;
  leafer: RealLeafer;
  drops: CanvasDrop[];
  state(): EditorState;
}

const engines: Harness['engine'][] = [];

afterEach(() => {
  for (const engine of engines.splice(0)) {
    engine.destroy();
  }
  document.body.innerHTML = '';
});

async function flush(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** Waits for Leafer's deferred start and layout before pointer input. */
async function waitUntilReady(leafer: RealLeafer): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (
      leafer.running === true &&
      leafer.children !== undefined &&
      leafer.children.length > 0 &&
      leafer.canvas.bounds.width > 1
    ) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Leafer did not become ready');
}

async function createHarness(): Promise<Harness> {
  const { createLeaferEngine } =
    await import('../src/electron-render/leafer-canvas');
  const { Leafer } = (await import('leafer-ui')) as unknown as {
    Leafer: { list: { list: RealLeafer[] } };
  };

  let state = applyOpenResult(initialEditorState, {
    status: 'opened',
    filePath: '/tmp/design.design',
    document: designDocument,
  });
  const drops: CanvasDrop[] = [];

  const host = document.createElement('div');
  Object.defineProperty(host, 'clientWidth', { value: 800 });
  Object.defineProperty(host, 'clientHeight', { value: 600 });
  host.getBoundingClientRect = () => domRect(800, 600);
  document.body.appendChild(host);

  const engine = await createLeaferEngine(host, {
    onSelect: () => {},
    onDropElement: (drop) => {
      drops.push(drop);
      const document = documentOf(state);
      if (document === null) {
        return false;
      }
      const placement = resolveCanvasPlacement(
        document,
        drop.elementId,
        drop.parentId,
        drop.position,
        drop.pointer,
      );
      if (placement === null) {
        return false;
      }
      // The same synchronous no-change check the editor uses before it
      // schedules a commit, so an unchanged landing restores the preview.
      if (
        applyCanvasPlacement(document, drop.elementId, placement) === document
      ) {
        return false;
      }
      state = applyCanvasPlacementInState(state, drop.elementId, placement);
      return true;
    },
  });
  engines.push(engine);
  engine.setScene(buildCanvasScene(designDocument), null);

  const leafer = Leafer.list.list.at(-1);
  const canvas = host.querySelector('canvas');
  if (leafer === undefined || canvas === null) {
    throw new Error('Leafer did not mount');
  }
  await waitUntilReady(leafer);
  await flush();
  return {
    engine,
    host,
    canvas,
    leafer,
    drops,
    state: () => state,
  };
}

/** Applies a viewport and settles Leafer's layout for the next hit test. */
async function setViewport(
  harness: Harness,
  viewport: { scale: number; x: number; y: number },
): Promise<void> {
  harness.engine.setViewport(viewport);
  harness.leafer.unlockLayout();
  await flush();
}

/** Client point of a scene coordinate under the active zoom and pan. */
function clientPoint(
  leafer: RealLeafer,
  sceneX: number,
  sceneY: number,
): { x: number; y: number } {
  return {
    x: leafer.x + (CANVAS_STAGE_PADDING + sceneX) * leafer.scale,
    y: leafer.y + (CANVAS_STAGE_PADDING + sceneY) * leafer.scale,
  };
}

function pointerEvent(
  type: string,
  point: { x: number; y: number },
  buttons: number,
): PointerEvent {
  return new PointerEvent(type, {
    clientX: point.x,
    clientY: point.y,
    button: 0,
    buttons,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    bubbles: true,
    cancelable: true,
  });
}

/** Drives the real Leafer interaction with a complete pointer gesture. */
async function dragPointer(
  harness: Harness,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  const start = clientPoint(harness.leafer, from.x, from.y);
  const end = clientPoint(harness.leafer, to.x, to.y);
  harness.canvas.dispatchEvent(pointerEvent('pointerdown', start, 1));
  await flush();
  document.dispatchEvent(pointerEvent('pointermove', end, 1));
  await flush();
  document.dispatchEvent(pointerEvent('pointerup', end, 0));
  await flush();
}

function findLeaf(
  roots: readonly RealLeaf[] | undefined,
  elementId: string,
): RealLeaf | null {
  for (const leaf of roots ?? []) {
    if (leaf.data?.elementId === elementId) {
      return leaf;
    }
    const nested = findLeaf(leaf.children, elementId);
    if (nested !== null) {
      return nested;
    }
  }
  return null;
}

function insertionLine(leafer: RealLeafer): RealLeaf | undefined {
  return (leafer.children ?? []).find(
    (child) => child.data?.dropInsertion === true,
  );
}

function rootIds(state: EditorState): string[] {
  return (documentOf(state)?.children ?? []).map((element) => element.id);
}

function childrenOf(state: EditorState, parentId: string): string[] {
  const visit = (
    elements: NonNullable<ReturnType<typeof documentOf>>['children'],
  ): string[] | null => {
    for (const element of elements) {
      if (element.id === parentId && element.type === 'frame') {
        return (element.children ?? []).map((child) => child.id);
      }
      if (element.type === 'frame') {
        const nested = visit(element.children ?? []);
        if (nested !== null) {
          return nested;
        }
      }
    }
    return null;
  };
  return visit(documentOf(state)?.children ?? []) ?? [];
}

function elementOf(state: EditorState, id: string) {
  const find = (
    elements: NonNullable<ReturnType<typeof documentOf>>['children'],
  ): (typeof elements)[number] | undefined => {
    for (const element of elements) {
      if (element.id === id) {
        return element;
      }
      if (element.type === 'frame') {
        const nested = find(element.children ?? []);
        if (nested !== undefined) {
          return nested;
        }
      }
    }
    return undefined;
  };
  return find(documentOf(state)?.children ?? []);
}

/** Absolute layout box the committed document produces for one element. */
function layoutOf(state: EditorState, elementId: string) {
  const document = documentOf(state);
  if (document === null) {
    return null;
  }
  const located = findSceneNodeBox(buildCanvasScene(document), elementId);
  return located === null ? null : located.box;
}

describe('real LeaferJS canvas drag', () => {
  it('reorders a horizontal auto-layout child under zoom and pan', async () => {
    const harness = await createHarness();
    // Pan far enough that the zoomed row stays inside the viewport.
    await setViewport(harness, { scale: 2, x: 300, y: 250 });
    // The engine applied the viewport to the real Leafer instance.
    expect(harness.leafer.scale).toBe(2);

    const start = clientPoint(harness.leafer, 30, 20);
    const end = clientPoint(harness.leafer, 95, 20);
    harness.canvas.dispatchEvent(pointerEvent('pointerdown', start, 1));
    await flush();
    document.dispatchEvent(pointerEvent('pointermove', end, 1));
    await flush();

    // Leafer's own drag move follows the pointer in scene coordinates.
    expect(findLeaf(harness.leafer.children, 'one')).toMatchObject({
      x: 75,
      y: 10,
    });
    // The engine previews the insertion boundary between two and three.
    expect(insertionLine(harness.leafer)).toMatchObject({
      x: CANVAS_STAGE_PADDING + 105,
      y: CANVAS_STAGE_PADDING + 6,
      width: 2,
      height: 88,
    });

    document.dispatchEvent(pointerEvent('pointerup', end, 0));
    await flush();

    // getPagePoint() reports the pointer in scene space despite the viewport.
    expect(harness.drops).toEqual([
      {
        elementId: 'one',
        parentId: 'row',
        position: { x: 75, y: 10 },
        pointer: { x: 95, y: 20 },
      },
    ]);
    const state = harness.state();
    expect(childrenOf(state, 'row')).toEqual(['two', 'one', 'three']);
    expect(layoutOf(state, 'one')).toEqual({
      x: 60,
      y: 10,
      width: 40,
      height: 20,
    });
    expect(undoInState(state).snapshot?.document.children).toEqual(
      designDocument.children,
    );
  });

  it('inserts an auto-layout child into a vertical auto layout at the pointer', async () => {
    const harness = await createHarness();
    // Cross-container hit testing also runs under the viewport transform.
    await setViewport(harness, { scale: 2, x: 70, y: 150 });

    await dragPointer(harness, { x: 30, y: 20 }, { x: 420, y: 35 });

    expect(harness.drops).toEqual([
      {
        elementId: 'one',
        parentId: 'column',
        position: { x: 400, y: 25 },
        pointer: { x: 420, y: 35 },
      },
    ]);
    const state = harness.state();
    expect(childrenOf(state, 'row')).toEqual(['two', 'three']);
    expect(childrenOf(state, 'column')).toEqual(['a', 'one', 'b']);
    // The column's vertical rules put one between a and b.
    expect(layoutOf(state, 'one')).toEqual({
      x: 410,
      y: 40,
      width: 40,
      height: 20,
    });
  });

  it('keeps the release point when dragging out to the root and a free frame', async () => {
    const harness = await createHarness();

    await dragPointer(harness, { x: 30, y: 20 }, { x: 600, y: 450 });

    expect(harness.drops[0]).toMatchObject({
      elementId: 'one',
      parentId: null,
      position: { x: 580, y: 440 },
      pointer: { x: 600, y: 450 },
    });
    let state = harness.state();
    expect(rootIds(state)).toContain('one');
    expect(elementOf(state, 'one')).toMatchObject({ x: 580, y: 440 });

    // Rebuild the mounted scene from the committed document, then drag two
    // into the free-layout board at its release point.
    harness.engine.setScene(buildCanvasScene(documentOf(state)!), null);
    await flush();
    expect(findLeaf(harness.leafer.children, 'one')).toMatchObject({
      x: 580,
      y: 440,
    });

    await dragPointer(harness, { x: 30, y: 20 }, { x: 50, y: 250 });

    // The drop carries the scene landing; the editor converts it into the
    // board's content box when it commits.
    expect(harness.drops[1]).toMatchObject({
      elementId: 'two',
      parentId: 'board',
      position: { x: 30, y: 240 },
      pointer: { x: 50, y: 250 },
    });
    state = harness.state();
    expect(childrenOf(state, 'row')).toEqual(['three']);
    expect(childrenOf(state, 'board')).toEqual(['two']);
    expect(elementOf(state, 'two')).toMatchObject({ x: 20, y: 30 });
    expect(layoutOf(state, 'two')).toEqual({
      x: 30,
      y: 240,
      width: 40,
      height: 20,
    });
  });
});
