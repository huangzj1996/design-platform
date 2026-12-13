// @vitest-environment jsdom

import { validateDesignDocument } from '@design-ai/design-schema';
import {
  applyCanvasPlacement,
  findElement,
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

let recordedFillColors: string[] | undefined;
let recordedEffectPaints: string[] | undefined;
let recordedBlurDraws:
  | { filter: string; source: unknown; target: HTMLCanvasElement; x: number }[]
  | undefined;

/**
 * jsdom has no 2D canvas, so the real LeaferJS renderer draws into a no-op
 * context. The scene graph, interaction, drag events and coordinate math are
 * the installed leafer-ui implementation, not a test double.
 */
function installLeaferPlatform(): void {
  const noop = () => {};
  const gradient = { addColorStop: noop };
  const contextSettings: Record<PropertyKey, unknown> = {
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
  const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    let context = contexts.get(this);
    if (context === undefined) {
      const saved: unknown[] = [];
      const state = {
        ...contextSettings,
        fill: () => {
          const color = state.fillStyle;
          if (typeof color === 'string') recordedFillColors?.push(color);
        },
        fillStyle: undefined as unknown,
        filter: undefined as unknown,
        save: () => saved.push(state.filter),
        restore: () => {
          state.filter = saved.pop();
        },
        drawImage: (source: unknown, x: number) => {
          if (
            typeof state.filter === 'string' &&
            state.filter.startsWith('blur(')
          ) {
            recordedEffectPaints?.push(state.filter);
            recordedBlurDraws?.push({
              filter: state.filter,
              source,
              target: this,
              x,
            });
          }
        },
      };
      context = new Proxy<Record<PropertyKey, unknown>>(state, {
        get: (target, key) => (key in target ? target[key] : noop),
        set: (target, key, value) => {
          if (key === 'shadowColor' && typeof value === 'string') {
            recordedEffectPaints?.push(value);
          }
          return Reflect.set(target, key, value);
        },
      }) as unknown as CanvasRenderingContext2D;
      contexts.set(this, context);
    }
    return context;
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
    {
      id: 'nested',
      type: 'frame',
      layout: 'none',
      x: 290,
      y: 210,
      width: 120,
      height: 120,
      children: [
        {
          id: 'inner',
          type: 'frame',
          layout: 'none',
          x: 10,
          y: 10,
          width: 80,
          height: 80,
          children: [
            {
              id: 'leaf',
              type: 'rectangle',
              x: 10,
              y: 10,
              width: 20,
              height: 20,
            },
          ],
        },
      ],
    },
  ],
});

interface RealLeaf {
  data?: {
    elementId?: unknown;
    dropInsertion?: unknown;
    hoveredFrameId?: string;
    outlinedElementId?: string;
    selectionId?: string;
    selectionMarquee?: boolean;
    selectionFrame?: boolean;
    selectionCorner?: boolean;
    creationPreview?: string;
  };
  children?: RealLeaf[];
  x: number;
  y: number;
  width: number;
  text?: string;
  getPath(curve?: boolean, pathForRender?: boolean): number[];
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
  canvas: HTMLCanvasElement;
  leafer: RealLeafer;
  drops: CanvasDrop[];
  textEdits: string[];
  selection(): readonly string[];
  refreshScene(ids: readonly string[]): void;
  state(): EditorState;
}

const engines: CanvasEngine[] = [];

afterEach(() => {
  recordedFillColors = undefined;
  recordedEffectPaints = undefined;
  recordedBlurDraws = undefined;
  for (const engine of engines.splice(0)) {
    engine.destroy();
  }
  document.body.innerHTML = '';
});

/** Yields repeatedly so Leafer's deferred start, layout and input settle. */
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

async function createHarness(
  initialSelection: readonly string[] = [],
  source = designDocument,
  canDragElement?: () => boolean,
): Promise<Harness> {
  const { createLeaferEngine } =
    await import('../src/electron-render/leafer-canvas');
  const { Leafer } = (await import('leafer-ui')) as unknown as {
    Leafer: { list: { list: RealLeafer[] } };
  };

  let state = applyOpenResult(initialEditorState, {
    status: 'opened',
    filePath: '/tmp/design.design',
    document: source,
  });
  const drops: CanvasDrop[] = [];
  const textEdits: string[] = [];
  let scene = buildCanvasScene(source);
  let selectedIds: readonly string[] = initialSelection;

  const host = document.createElement('div');
  Object.defineProperty(host, 'clientWidth', { value: 800 });
  Object.defineProperty(host, 'clientHeight', { value: 600 });
  host.getBoundingClientRect = () => domRect(800, 600);
  document.body.appendChild(host);

  const engine = await createLeaferEngine(host, {
    canDragElement,
    onSelect: (id) => select(id === null ? [] : [id]),
    onTextEdit: (id) => textEdits.push(id),
    onSelectMany: (ids, additive) =>
      select(additive ? [...new Set([...selectedIds, ...ids])] : ids),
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
  function select(ids: readonly string[]): void {
    selectedIds = ids;
    engine.setScene(scene, ids);
  }
  select(initialSelection);

  // The engine keeps its instance private, so take the live one Leafer
  // registers in its static list when the constructor runs.
  const leafer = Leafer.list.list.at(-1);
  const canvas = host.querySelector('canvas');
  if (leafer === undefined || canvas === null) {
    throw new Error('Leafer did not mount');
  }
  await waitUntilReady(leafer);
  await flush();
  return {
    engine,
    canvas,
    leafer,
    drops,
    textEdits,
    selection: () => selectedIds,
    refreshScene: (ids) => {
      scene = buildCanvasScene(documentOf(state)!);
      select(ids);
    },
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

function selectionOverlay(leafer: RealLeafer): RealLeaf[] {
  return (
    leafer.children?.find((node) => node.data?.selectionId !== undefined)
      ?.children ?? []
  );
}

function pointerEvent(
  type: string,
  point: { x: number; y: number },
  buttons: number,
  shiftKey = false,
): PointerEvent {
  return new PointerEvent(type, {
    clientX: point.x,
    clientY: point.y,
    button: 0,
    buttons,
    shiftKey,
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

function insertionLine(leafer: RealLeafer): RealLeaf | null {
  const line = (leafer.children ?? []).find(
    (child) => child.data?.dropInsertion === true,
  );
  return line ?? null;
}

function rootIds(state: EditorState): string[] {
  return (documentOf(state)?.children ?? []).map((element) => element.id);
}

function elementOf(state: EditorState, id: string) {
  const document = documentOf(state);
  return document === null ? undefined : findElement(document, id);
}

function childrenOf(state: EditorState, parentId: string): string[] {
  const parent = elementOf(state, parentId);
  if (parent === undefined || parent.type !== 'frame') {
    return [];
  }
  return (parent.children ?? []).map((child) => child.id);
}

/** Absolute layout box the committed document produces for one element. */
function layoutOf(state: EditorState, elementId: string) {
  const document = documentOf(state);
  if (document === null) {
    return null;
  }
  return findSceneNodeBox(buildCanvasScene(document), elementId)?.box ?? null;
}

describe('real LeaferJS fill rendering', () => {
  it('draws an opaque base and successive translucent solid overlays', async () => {
    const colors: string[] = [];
    recordedFillColors = colors;
    await createHarness(
      [],
      documentFrom({
        version: 2,
        children: [
          {
            id: 'shape',
            type: 'rectangle',
            width: 80,
            height: 40,
            fill: [
              { type: 'color', color: '#0000ff' },
              { type: 'color', color: '#ff0000', opacity: 0.2 },
              { type: 'color', color: '#00ff0080', opacity: 0.2 },
            ],
          },
        ],
      }),
    );

    await expect
      .poll(() =>
        colors.some(
          (color, index) =>
            color === '#0000ff' &&
            colors[index + 1] === 'rgba(255,0,0,0.2)' &&
            colors[index + 2] === 'rgba(0,255,0,0.10039215686274511)',
        ),
      )
      .toBe(true);
  });
});

it('blurs the layer paint and backdrop on different canvas surfaces', async () => {
  const draws: NonNullable<typeof recordedBlurDraws> = [];
  recordedBlurDraws = draws;
  const { engine, canvas } = await createHarness(
    [],
    documentFrom({
      version: 2,
      variables: { radius: { type: 'number', value: 6 } },
      children: [
        {
          id: 'paint',
          type: 'rectangle',
          width: 80,
          height: 40,
          rotation: 90,
          fill: [{ type: 'color', color: '#0000ff' }],
          effect: [{ type: 'layer_blur', radius: '$radius' }],
        },
        {
          id: 'backdrop',
          type: 'rectangle',
          x: 10,
          width: 70,
          height: 70,
          effect: [{ type: 'background_blur', radius: 12 }],
        },
      ],
    }),
  );

  await expect
    .poll(() =>
      draws.some(
        ({ filter, source, target }) =>
          filter === 'blur(6px)' && target === canvas && source !== canvas,
      ),
    )
    .toBe(true);
  expect(
    draws.some(
      ({ filter, source, target }) =>
        filter === 'blur(12px)' && source === canvas && target !== canvas,
    ),
  ).toBe(true);

  const start = draws.length;
  engine.setViewport({ x: 0, y: 0, scale: 2 });
  await expect
    .poll(() => draws.slice(start).map(({ filter }) => filter))
    .toEqual(expect.arrayContaining(['blur(12px)', 'blur(24px)']));

  const beforePan = draws.length;
  engine.setViewport({ x: -405, y: 0, scale: 1 });
  await expect
    .poll(() =>
      draws
        .slice(beforePan)
        .some(
          ({ filter, x, target }) =>
            filter === 'blur(6px)' && target === canvas && x < 0,
        ),
    )
    .toBe(true);
});

it('paints an outer shadow before or after layer blur in the saved effect order', async () => {
  const shadow = {
    type: 'drop_shadow',
    color: '#123456',
    offsetX: 2,
    offsetY: 4,
    blurRadius: 3,
  };
  const blur = { type: 'layer_blur', radius: 8 };
  const design = (effect: unknown[]) =>
    documentFrom({
      version: 2,
      children: [
        {
          id: 'shape',
          type: 'rectangle',
          width: 80,
          height: 40,
          fill: [{ type: 'color', color: '#ff5555' }],
          effect,
        },
      ],
    });
  const paints: string[] = [];
  recordedEffectPaints = paints;
  const { engine } = await createHarness([], design([shadow, blur]));
  const effectPaints = (start: number) =>
    paints
      .slice(start)
      .filter((paint) => paint === '#123456' || paint === 'blur(8px)');
  await expect
    .poll(() => effectPaints(0).slice(0, 2))
    .toEqual(['#123456', 'blur(8px)']);

  const start = paints.length;
  engine.setScene(buildCanvasScene(design([blur, shadow])), []);
  await expect
    .poll(() => effectPaints(start).slice(0, 2))
    .toEqual(['blur(8px)', '#123456']);
});

describe('real LeaferJS creation preview', () => {
  it('places fixed-height text and its editor at the selected vertical alignment', async () => {
    const { Text } = await import('leafer-ui');
    const alignments = ['top', 'middle', 'bottom'] as const;
    const { engine, leafer } = await createHarness(
      ['middle'],
      documentFrom({
        version: 2,
        variables: { spacing: { type: 'number', value: 4 } },
        children: alignments.map((verticalAlign) => ({
          id: verticalAlign,
          type: 'text',
          fill: [{ type: 'color', color: '#112233', opacity: 0.2 }],
          textStyle: {
            content: 'AB',
            fontSize: 10,
            lineHeight: 2,
            letterSpacing: '$spacing',
            textGrowth: 'fixed-width-height',
            width: 100,
            height: 80,
            verticalAlign,
          },
        })),
      }),
    );
    for (const [index, alignment] of alignments.entries()) {
      const leaf = findLeaf(leafer.children, alignment);
      if (!(leaf instanceof Text))
        throw new Error(`Expected text ${alignment}`);
      expect(leaf.getBounds('content', 'inner').y).toBe(index * 30);
      expect(leaf.textDrawData.rows[0]?.data?.map(({ x }) => x)).toEqual([
        0, 14,
      ]);
    }

    const input = document.createElement('textarea');
    engine.setTextEditor?.({ input, target: { elementId: 'middle' } });
    expect(input.style.letterSpacing).toBe('4px');
    expect(input.style.paddingTop).toBe('30px');
    expect(input.style.color).toBe('rgb(17, 34, 51)');
  });

  it('positions the new text input at the drag preview under zoom and pan', async () => {
    const harness = await createHarness();
    const { engine, leafer } = harness;
    await setViewport(harness, { scale: 2, x: 30, y: 45 });
    const bounds = { x: 30, y: 60, width: 120, height: 50 };
    const input = document.createElement('textarea');
    engine.setTextEditor?.({ input, target: { bounds } });
    const point = clientPoint(leafer, bounds.x, bounds.y);
    expect(input.style.transform).toBe(
      `matrix(2, 0, 0, 2, ${point.x}, ${point.y})`,
    );
    expect(input.style.width).toBe('120px');
    expect(input.style.height).toBe('');

    await setViewport(harness, { scale: 1, x: 20, y: 10 });
    const moved = clientPoint(leafer, bounds.x, bounds.y);
    expect(input.style.transform).toBe(
      `matrix(1, 0, 0, 1, ${moved.x}, ${moved.y})`,
    );
  });

  it('allocates enough height for letter spacing at a wrap boundary', async () => {
    const { Text } = await import('leafer-ui');
    const { leafer } = await createHarness(
      [],
      documentFrom({
        version: 2,
        children: [
          {
            id: 'wrapped',
            type: 'text',
            textStyle: {
              content: 'AB',
              fontSize: 20,
              lineHeight: 1,
              letterSpacing: 2,
              textGrowth: 'fixed-width',
              width: 22,
            },
          },
        ],
      }),
    );
    const leaf = findLeaf(leafer.children, 'wrapped');
    if (!(leaf instanceof Text)) throw new Error('Expected wrapped text');
    expect(leaf.textDrawData.rows).toHaveLength(2);
    expect(leaf.height).toBe(40);
  });

  it('keeps a 10-unit icon preview and its placement aligned under zoom and pan', async () => {
    const harness = await createHarness();
    const { leafer, engine } = harness;
    await setViewport(harness, { scale: 2, x: 30, y: 45 });
    const center = clientPoint(leafer, 430, 260);
    expect(
      engine.scenePoint?.({ clientX: center.x, clientY: center.y }),
    ).toEqual({
      x: 430,
      y: 260,
    });
    const bounds = { x: 425, y: 255, width: 10, height: 10 };
    engine.setCreationPreview?.({ type: 'icon', bounds });
    expect(
      leafer.children?.find((node) => node.data?.creationPreview === 'icon'),
    ).toMatchObject({
      x: 425 + CANVAS_STAGE_PADDING,
      y: 255 + CANVAS_STAGE_PADDING,
      width: 10,
      height: 10,
      dashPattern: [2, 2],
      hittable: false,
    });
    engine.setCreationPreview?.(null);
    engine.setScene(
      buildCanvasScene(
        documentFrom({
          version: 2,
          children: [
            {
              id: 'icon-1',
              type: 'icon',
              library: 'lucide',
              icon: 'star',
              ...bounds,
            },
          ],
        }),
      ),
      ['icon-1'],
      true,
    );
    leafer.unlockLayout();
    await flush();

    expect(clientPoint(leafer, 430, 260)).toEqual(center);
    expect(
      leafer.children?.find((node) => node.data?.creationPreview === 'icon'),
    ).toBeUndefined();
    expect(findLeaf(leafer.children, 'icon-1')).toMatchObject(bounds);
  });
});

describe('real LeaferJS text editing', () => {
  it('opens an already selected empty text element under the double-click', async () => {
    const harness = await createHarness(
      ['label'],
      documentFrom({
        version: 2,
        children: [
          {
            id: 'label',
            type: 'text',
            x: 20,
            y: 25,
            textStyle: { content: '' },
          },
        ],
      }),
    );
    await setViewport(harness, { scale: 2, x: 10, y: 15 });
    const point = clientPoint(harness.leafer, 21, 28);
    for (const detail of [1, 2]) {
      harness.canvas.dispatchEvent(pointerEvent('pointerdown', point, 1));
      harness.canvas.dispatchEvent(
        new MouseEvent('mousedown', {
          detail,
          clientX: point.x,
          clientY: point.y,
          bubbles: true,
        }),
      );
      harness.canvas.dispatchEvent(pointerEvent('pointerup', point, 0));
    }
    harness.canvas.dispatchEvent(
      new MouseEvent('dblclick', {
        detail: 2,
        clientX: point.x,
        clientY: point.y,
        bubbles: true,
      }),
    );
    expect(harness.selection()).toEqual(['label']);
    expect(harness.textEdits).toEqual(['label']);
  });
});

describe('real LeaferJS canvas selection', () => {
  it('highlights only frames on hover and drills down one level per click', async () => {
    const harness = await createHarness();
    const point = clientPoint(harness.leafer, 315, 235);
    const hoveredFrame = () =>
      harness.leafer.children?.find((node) => node.data?.hoveredFrameId);

    harness.canvas.dispatchEvent(pointerEvent('pointermove', point, 0));
    expect(hoveredFrame()).toMatchObject({
      x: CANVAS_STAGE_PADDING + 290,
      y: CANVAS_STAGE_PADDING + 210,
      data: { hoveredFrameId: 'nested' },
    });
    harness.canvas.dispatchEvent(
      pointerEvent('pointermove', clientPoint(harness.leafer, 510, 410), 0),
    );
    expect(hoveredFrame()).toBeUndefined();

    for (const id of ['nested', 'inner', 'leaf', 'leaf']) {
      harness.canvas.dispatchEvent(pointerEvent('pointerdown', point, 1));
      document.dispatchEvent(pointerEvent('pointerup', point, 0));
      await flush();
      expect(harness.selection()).toEqual([id]);
    }

    harness.canvas.dispatchEvent(pointerEvent('pointermove', point, 0));
    expect(hoveredFrame()?.data?.hoveredFrameId).toBe('inner');
    harness.canvas.parentElement?.dispatchEvent(
      new PointerEvent('pointerleave'),
    );
    expect(hoveredFrame()).toBeUndefined();
  });

  it('previews and commits framed elements from blank space under zoom and pan', async () => {
    const harness = await createHarness();
    await setViewport(harness, { scale: 1.25, x: 20, y: 25 });
    const start = clientPoint(harness.leafer, 305, 360);
    const end = clientPoint(harness.leafer, -10, -10);
    harness.canvas.dispatchEvent(pointerEvent('pointerdown', start, 1));
    await flush();
    document.dispatchEvent(pointerEvent('pointermove', end, 1));
    await flush();
    expect(
      harness.leafer.children?.some((node) => node.data?.selectionMarquee),
    ).toBe(true);
    expect(harness.selection()).toEqual([]);
    expect(
      selectionOverlay(harness.leafer).some(
        (node) => node.text === '410 × 350',
      ),
    ).toBe(true);
    document.dispatchEvent(pointerEvent('pointerup', end, 0));
    await flush();

    expect(harness.drops).toEqual([]);
    expect(harness.selection()).toEqual(['row', 'board', 'nested']);
    const overlay = selectionOverlay(harness.leafer);
    const outlines = overlay.filter((node) => node.data?.outlinedElementId);
    expect(outlines.map((node) => node.data?.outlinedElementId)).toEqual([
      'row',
      'board',
      'nested',
    ]);
    for (const outline of outlines) {
      expect(outline).toMatchObject({
        stroke: '#4592FF',
        strokeWidth: 1 / 1.25,
      });
    }
    expect(
      harness.leafer.children?.some((node) => node.data?.selectionMarquee),
    ).toBe(false);

    const left = CANVAS_STAGE_PADDING;
    const top = CANVAS_STAGE_PADDING;
    const right = left + 410;
    const bottom = top + 350;
    expect(overlay.find((node) => node.data?.selectionFrame)).toMatchObject({
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
      stroke: '#4592FF',
      strokeWidth: 1 / 1.25,
      hittable: false,
    });
    const corners = overlay.filter((node) => node.data?.selectionCorner);
    expect(
      corners.map(({ x, y, width }) => [x + width / 2, y + width / 2]),
    ).toEqual([
      [left, top],
      [right, top],
      [right, bottom],
      [left, bottom],
    ]);
    for (const corner of corners) {
      expect(corner).toMatchObject({
        width: 8 / 1.25,
        height: 8 / 1.25,
        fill: '#FFFFFF',
        stroke: '#4592FF',
        hittable: false,
      });
    }
    const tag = overlay.find((node) => node.text === '410 × 350');
    expect(tag).toMatchObject({ fill: '#FFFFFF', hittable: false });
    expect(tag!.x + tag!.width / 2).toBeCloseTo((left + right) / 2);
    expect(tag!.y).toBeCloseTo(bottom + 7 / 1.25);
    expect(overlay).toContainEqual(
      expect.objectContaining({
        x: tag!.x,
        y: tag!.y,
        width: tag!.width,
        fill: '#4592FF',
        hittable: false,
      }),
    );

    await setViewport(harness, { scale: 2, x: 30, y: 15 });
    const zoomed = selectionOverlay(harness.leafer);
    expect(zoomed.find((node) => node.text === '410 × 350')).toMatchObject({
      fontSize: 13 / 2,
    });
    expect(zoomed.find((node) => node.data?.selectionCorner)).toMatchObject({
      width: 8 / 2,
    });
  });

  it('previews a partially overlapped frame as a whole and skips its children', async () => {
    const source = documentFrom({
      version: 2,
      children: [
        {
          id: 'triangle',
          type: 'polygon',
          sides: 3,
          x: 80,
          y: 180,
          width: 100,
          height: 60,
        },
        {
          id: 'frame',
          type: 'frame',
          layout: 'none',
          clip: true,
          x: 140,
          y: 60,
          width: 120,
          height: 90,
          children: [
            {
              id: 'inside',
              type: 'ellipse',
              x: 20,
              y: 20,
              width: 70,
              height: 50,
            },
          ],
        },
        {
          id: 'round',
          type: 'ellipse',
          x: 265,
          y: 70,
          width: 65,
          height: 50,
        },
      ],
    });
    const harness = await createHarness(['triangle'], source);
    const { leafer, canvas } = harness;
    const overlay = () => selectionOverlay(leafer);
    const outlinedIds = () =>
      overlay().flatMap((node) => node.data?.outlinedElementId ?? []);
    const move = async (x: number, y: number) => {
      document.dispatchEvent(
        pointerEvent('pointermove', clientPoint(leafer, x, y), 1),
      );
      await flush();
    };
    canvas.dispatchEvent(
      pointerEvent('pointerdown', clientPoint(leafer, 280, 185), 1),
    );
    await flush();

    await move(260, 150);
    expect(overlay()).toEqual([]);
    expect(harness.selection()).toEqual(['triangle']);

    await move(250, 140);
    expect(outlinedIds()).toEqual(['frame']);
    expect(overlay().find((node) => node.data?.selectionFrame)).toMatchObject({
      x: CANVAS_STAGE_PADDING + 140,
      y: CANVAS_STAGE_PADDING + 60,
      width: 120,
      height: 90,
    });
    expect(overlay().filter((node) => node.data?.selectionCorner)).toHaveLength(
      4,
    );
    expect(overlay().some((node) => node.text === '120 × 90')).toBe(true);

    await move(215, 115);
    expect(outlinedIds()).toEqual(['frame', 'round']);

    // The marquee intersects the triangle's layout box above its sloped edge.
    await move(174, 114);
    expect(outlinedIds()).toEqual(['triangle', 'frame', 'round']);
    expect(overlay().some((node) => node.text === '250 × 180')).toBe(true);
    for (const id of outlinedIds()) {
      expect(
        overlay().find((node) => node.data?.outlinedElementId === id),
      ).toMatchObject({
        tag: 'Path',
        path: findLeaf(leafer.children, id)!.getPath(false, true),
      });
    }

    // The marquee still overlaps the child when released.
    await move(221, 125);
    expect(outlinedIds()).toEqual(['frame']);
    expect(harness.selection()).toEqual(['triangle']);
    document.dispatchEvent(
      pointerEvent('pointerup', clientPoint(leafer, 221, 125), 0),
    );
    await flush();
    expect(harness.selection()).toEqual(['frame']);
    expect(overlay().filter((node) => node.data?.selectionCorner)).toHaveLength(
      4,
    );
    expect(overlay().some((node) => node.text === '120 × 90')).toBe(true);
  });

  it('previews additive hits and restores the starting selection on Escape', async () => {
    const harness = await createHarness(['free']);
    const { leafer, canvas } = harness;
    const start = clientPoint(leafer, 220, 180);
    const surroundsBoard = clientPoint(leafer, -5, 355);
    const missesBoard = clientPoint(leafer, 240, 190);
    const outlinedIds = () =>
      selectionOverlay(leafer).flatMap(
        (node) => node.data?.outlinedElementId ?? [],
      );

    canvas.dispatchEvent(pointerEvent('pointerdown', start, 1, true));
    await flush();
    document.dispatchEvent(
      pointerEvent('pointermove', surroundsBoard, 1, true),
    );
    await flush();
    expect(outlinedIds()).toEqual(['free', 'board']);
    document.dispatchEvent(pointerEvent('pointermove', missesBoard, 1, true));
    await flush();
    expect(outlinedIds()).toEqual(['free']);
    document.dispatchEvent(
      pointerEvent('pointermove', surroundsBoard, 1, true),
    );
    await flush();
    expect(outlinedIds()).toEqual(['free', 'board']);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(outlinedIds()).toEqual(['free']);
    document.dispatchEvent(pointerEvent('pointerup', surroundsBoard, 0, true));
    await flush();
    expect(harness.selection()).toEqual(['free']);
    expect(leafer.children?.some((node) => node.data?.selectionMarquee)).toBe(
      false,
    );
  });

  it('encloses a selected descendant of a rotated frame in canvas coordinates', async () => {
    const source = documentFrom({
      version: 2,
      children: [
        {
          id: 'other',
          type: 'rectangle',
          x: 30,
          y: 100,
          width: 10,
          height: 15,
        },
        {
          id: 'turned',
          type: 'frame',
          layout: 'none',
          rotation: 90,
          x: 100,
          y: 50,
          width: 80,
          height: 60,
          children: [
            {
              id: 'child',
              type: 'rectangle',
              x: 10,
              y: 10,
              width: 20,
              height: 10,
            },
          ],
        },
      ],
    });
    const harness = await createHarness(['other', 'child'], source);
    const overlay = selectionOverlay(harness.leafer);

    expect(overlay.find((node) => node.data?.selectionFrame)).toMatchObject({
      x: CANVAS_STAGE_PADDING + 30,
      y: CANVAS_STAGE_PADDING + 50,
      width: 130,
      height: 65,
    });
    expect(overlay.some((node) => node.text === '130 × 65')).toBe(true);

    harness.refreshScene(['child']);
    const singleSelection = selectionOverlay(harness.leafer);
    expect(
      singleSelection.find((node) => node.data?.selectionFrame),
    ).toMatchObject({
      width: 10,
      height: 20,
    });
    expect(
      singleSelection.filter((node) => node.data?.selectionCorner),
    ).toHaveLength(4);
    expect(singleSelection.some((node) => node.text === '10 × 20')).toBe(true);
  });

  it('drags an outer frame and its descendants when pressed on a child', async () => {
    const harness = await createHarness();
    await dragPointer(harness, { x: 30, y: 20 }, { x: 75, y: 130 });

    expect(harness.selection()).toEqual(['row']);
    expect(harness.drops).toEqual([
      {
        elementId: 'row',
        parentId: null,
        position: { x: 45, y: 110 },
        pointer: { x: 75, y: 130 },
      },
    ]);
    const state = harness.state();
    expect(childrenOf(state, 'row')).toEqual(['one', 'two', 'three']);
    expect(layoutOf(state, 'one')).toMatchObject({ x: 55, y: 120 });
  });
});

describe('real LeaferJS canvas drag', () => {
  it('ignores a drag started while locked even if the task ends before release', async () => {
    let locked = true;
    const harness = await createHarness(['one'], designDocument, () => !locked);
    const start = clientPoint(harness.leafer, 30, 20);
    const end = clientPoint(harness.leafer, 95, 20);
    harness.canvas.dispatchEvent(pointerEvent('pointerdown', start, 1));
    await flush();
    document.dispatchEvent(pointerEvent('pointermove', end, 1));
    await flush();
    expect(findLeaf(harness.leafer.children, 'one')).toMatchObject({
      x: 10,
      y: 10,
    });
    expect(insertionLine(harness.leafer)).toBeNull();
    locked = false;
    document.dispatchEvent(pointerEvent('pointerup', end, 0));
    await flush();
    expect(harness.drops).toEqual([]);
    await dragPointer(harness, { x: 30, y: 20 }, { x: 95, y: 20 });
    expect(childrenOf(harness.state(), 'row')).toEqual(['two', 'one', 'three']);
  });

  it('reorders a horizontal auto-layout child under zoom and pan', async () => {
    const harness = await createHarness(['one']);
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
    const harness = await createHarness(['one']);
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
    const harness = await createHarness(['one']);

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
    harness.refreshScene(['two']);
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
