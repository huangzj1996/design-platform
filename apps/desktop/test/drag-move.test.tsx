// @vitest-environment jsdom

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { App } from '../src/electron-render/App';
import { findSceneNodeBox } from '../src/electron-render/canvas-scene';
import { readDesignFile } from '../src/electron-main/read-design-file';
import { DesignFileSaver } from '../src/electron-main/save-design-file';
import type {
  OpenDesignFileResult,
  SaveDesignFileInput,
  SaveDesignFileResult,
} from '../src/electron-preload/contract';
import { findSceneNode, TestCanvasRegistry } from './test-canvas-engine';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let container: HTMLDivElement;
let root: Root;
let directory: string;
let saver: DesignFileSaver;
let writeLog: string[];
let openDesignFile: () => Promise<OpenDesignFileResult>;
let saveDesignFile: (
  input: SaveDesignFileInput,
) => Promise<SaveDesignFileResult>;
let closeListeners: Set<() => void>;
let canvas: TestCanvasRegistry;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(() => {
  delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;
});

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-drag-'));
  container = document.createElement('div');
  document.body.append(container);
  writeLog = [];
  closeListeners = new Set();
  canvas = new TestCanvasRegistry();

  saver = new DesignFileSaver({
    projectDirectory: directory,
    dependencies: {
      writeFile: async (target, contents, options) => {
        writeLog.push(contents);
        await writeFile(target, contents, options);
      },
    },
  });
  openDesignFile = async () => ({ status: 'cancelled' });
  saveDesignFile = (input) => saver.save(input);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  await rm(directory, { recursive: true, force: true });
});

const dragDocument = {
  version: 2,
  variables: {
    'chip-x': { type: 'number', value: 12 },
    'chip-y': { type: 'number', value: 18 },
  },
  children: [
    {
      id: 'top',
      type: 'rectangle',
      x: 10,
      y: 20,
      width: 40,
      height: 30,
      fill: [{ type: 'color', color: '#dbeafe' }],
    },
    {
      id: 'board',
      type: 'frame',
      layout: 'none',
      width: 400,
      height: 300,
      children: [
        {
          id: 'card',
          type: 'frame',
          layout: 'none',
          x: 20,
          y: 20,
          width: 200,
          height: 120,
          padding: [10, 10, 10, 10],
          children: [
            {
              id: 'chip',
              type: 'rectangle',
              x: '$chip-x',
              y: '$chip-y',
              width: 80,
              height: 40,
            },
          ],
        },
      ],
    },
  ],
};

async function writeJson(name: string, value: unknown): Promise<string> {
  const filePath = path.join(directory, name);
  await writeFile(filePath, JSON.stringify(value), 'utf8');
  return filePath;
}

async function openJson(filePath: string): Promise<void> {
  const result = await readDesignFile(filePath);
  if (result.status === 'opened') {
    saver.rememberSaved(result.filePath, result.document);
  }
  openDesignFile = async () => result;
}

async function renderApp(): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root.render(
      <App
        openDesignFile={() => openDesignFile()}
        saveDesignFile={(input) => saveDesignFile(input)}
        subscribeCloseRequest={(listener) => {
          closeListeners.add(listener);
          return () => closeListeners.delete(listener);
        }}
        createCanvasEngine={canvas.factory}
      />,
    );
  });
}

async function settle(rounds = 25): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function clickButton(text: string): Promise<void> {
  const button = [...container.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  if (!button) {
    throw new Error(`Button "${text}" not found`);
  }
  await act(async () => {
    button.closest('details')?.querySelector('summary')?.click();
    button.click();
  });
  await settle();
}

function propertyInput(label: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(
    `[data-testid="property-panel"] [aria-label="${label}"]`,
  );
  if (input === null) {
    throw new Error(`Property input "${label}" not found`);
  }
  return input;
}

async function drag(
  id: string,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<boolean> {
  let accepted = false;
  await act(async () => {
    accepted = canvas.engine?.drag(id, from, to) ?? false;
  });
  await settle(3);
  return accepted;
}

async function requestClose(): Promise<void> {
  await act(async () => {
    for (const listener of closeListeners) {
      listener();
    }
  });
  await settle();
}

type SavedNode = Record<string, unknown> & {
  id: string;
  x?: number | string;
  y?: number | string;
  children?: SavedNode[];
};

type SavedRectangle = SavedNode;

interface SavedDocument {
  version: number;
  filePath: string;
  variables: unknown;
  children: SavedNode[];
}

async function readSaved(filePath: string): Promise<SavedDocument> {
  return JSON.parse(await readFile(filePath, 'utf8')) as SavedDocument;
}

function childIds(node: SavedNode | undefined): string[] {
  return (node?.children ?? []).map((child) => child.id);
}

describe('dragging free-positioned elements', () => {
  it('previews and commits top-level and nested landings, then saves and reopens them', async () => {
    const filePath = await writeJson('drag.json', dragDocument);
    await openJson(filePath);
    await renderApp();
    await clickButton('打开设计稿');

    // The landing is over blank canvas outside the board, so it stays at the
    // document root instead of being adopted by the frame.
    expect(await drag('top', { x: 10, y: 20 }, { x: 430, y: 20 })).toBe(true);
    expect(propertyInput('X').value).toBe('430');
    expect(propertyInput('Y').value).toBe('20');

    // Card padding insets the declaration by 10 on each axis; y is unchanged
    // and keeps its variable reference.
    expect(await drag('chip', { x: 22, y: 28 }, { x: 30, y: 28 })).toBe(true);
    expect(propertyInput('X').value).toBe('20');
    expect(propertyInput('Y').value).toBe('18');

    await requestClose();

    expect(writeLog).toHaveLength(1);
    const saved = await readSaved(filePath);
    expect(saved.version).toBe(2);
    expect(saved.filePath).toBe(filePath);
    expect(saved.variables).toEqual(dragDocument.variables);
    expect(saved.children.map((child) => child.id)).toEqual(['top', 'board']);
    expect(saved.children[0] as SavedRectangle).toMatchObject({
      id: 'top',
      type: 'rectangle',
      x: 430,
      y: 20,
      width: 40,
      height: 30,
      fill: [{ type: 'color', color: '#dbeafe' }],
    });

    const board = saved.children[1];
    const card =
      board?.type === 'frame'
        ? (board.children as Array<Record<string, unknown>>)[0]
        : undefined;
    const chip =
      card?.type === 'frame'
        ? (card.children as Array<Record<string, unknown>>)[0]
        : undefined;
    expect(board?.children).toHaveLength(1);
    expect(card).toMatchObject({
      id: 'card',
      type: 'frame',
      layout: 'none',
      x: 20,
      y: 20,
      width: 200,
      height: 120,
      padding: [10, 10, 10, 10],
    });
    expect(card?.children).toHaveLength(1);
    expect(chip as SavedRectangle).toMatchObject({
      id: 'chip',
      type: 'rectangle',
      x: 20,
      y: '$chip-y',
      width: 80,
      height: 40,
    });

    await openJson(filePath);
    await clickButton('打开设计稿');
    const scene = canvas.engine?.scene;
    expect(findSceneNode(scene ?? null, 'top').box).toMatchObject({
      x: 430,
      y: 20,
    });
    expect(findSceneNode(scene ?? null, 'chip').box).toMatchObject({
      x: 30,
      y: 28,
    });
  });

  it('reports invalid landings and keeps the last valid document', async () => {
    const filePath = await writeJson('invalid-drag.json', dragDocument);
    await openJson(filePath);
    await renderApp();
    await clickButton('打开设计稿');

    expect(await drag('top', { x: 10, y: 20 }, { x: Number.NaN, y: 20 })).toBe(
      true,
    );
    expect(container.textContent).toContain('无法移动元素');
    expect(propertyInput('X').value).toBe('10');

    await requestClose();
    expect(writeLog).toHaveLength(0);
    const saved = await readSaved(filePath);
    expect(saved.children[0] as SavedRectangle).toMatchObject({
      id: 'top',
      x: 10,
      y: 20,
    });
  });

  it('reports a landing that changes nothing as rejected', async () => {
    const filePath = await writeJson('noop-drag.json', dragDocument);
    await openJson(filePath);
    await renderApp();
    await clickButton('打开设计稿');

    expect(await drag('chip', { x: 22, y: 28 }, { x: 22, y: 28 })).toBe(false);
    expect(propertyInput('X').value).toBe('12');

    await requestClose();
    expect(writeLog).toHaveLength(0);
  });
});

const autoDragDocument = {
  version: 2,
  variables: {
    'free-x': { type: 'number', value: 10 },
    'free-y': { type: 'number', value: 20 },
    'two-x': { type: 'number', value: 12 },
    'two-y': { type: 'number', value: 18 },
  },
  children: [
    {
      id: 'free',
      type: 'rectangle',
      x: '$free-x',
      y: '$free-y',
      width: 40,
      height: 30,
      fill: [{ type: 'color', color: '#dbeafe' }],
    },
    {
      id: 'row',
      type: 'frame',
      layout: 'horizontal',
      x: 0,
      y: 100,
      width: 300,
      height: 80,
      padding: [10, 10, 10, 10],
      gap: 10,
      children: [
        { id: 'one', type: 'rectangle', width: 40, height: 20 },
        {
          id: 'two',
          type: 'rectangle',
          x: '$two-x',
          y: '$two-y',
          width: 40,
          height: 20,
        },
        { id: 'three', type: 'rectangle', width: 40, height: 20 },
      ],
    },
    {
      id: 'column',
      type: 'frame',
      layout: 'vertical',
      x: 0,
      y: 300,
      width: 100,
      height: 200,
      padding: [10, 10, 10, 10],
      gap: 10,
      children: [
        { id: 'top', type: 'rectangle', width: 20, height: 20 },
        { id: 'bottom', type: 'rectangle', width: 20, height: 20 },
      ],
    },
    {
      id: 'board',
      type: 'frame',
      layout: 'none',
      x: 400,
      y: 0,
      width: 200,
      height: 200,
      padding: [8, 8, 8, 8],
      children: [
        {
          id: 'board-child',
          type: 'rectangle',
          x: 5,
          y: 6,
          width: 20,
          height: 20,
        },
      ],
    },
  ],
};

async function startWithDocument(
  name: string,
  value: unknown,
): Promise<string> {
  const filePath = await writeJson(name, value);
  await openJson(filePath);
  await renderApp();
  await clickButton('打开设计稿');
  return filePath;
}

async function dragTo(
  id: string,
  pointer: { x: number; y: number },
  landing: { x: number; y: number },
): Promise<boolean> {
  let accepted = false;
  await act(async () => {
    accepted = canvas.engine?.dragTo(id, pointer, landing) ?? false;
  });
  await settle(3);
  return accepted;
}

function sceneBox(id: string) {
  const scene = canvas.engine?.scene;
  if (scene === null || scene === undefined) {
    throw new Error('Canvas scene not rendered');
  }
  return findSceneNodeBox(scene, id)?.box;
}

describe('dragging auto-layout elements', () => {
  it('drops a root layer into a horizontal auto layout by pointer and reopens it', async () => {
    const filePath = await startWithDocument(
      'auto-canvas-inside.json',
      autoDragDocument,
    );

    // The pointer sits between one and two inside the row.
    expect(await dragTo('free', { x: 70, y: 110 }, { x: 70, y: 110 })).toBe(
      true,
    );
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'row').children.map(
        (node) => node.id,
      ),
    ).toEqual(['one', 'free', 'two', 'three']);
    expect(sceneBox('free')).toMatchObject({ x: 60, y: 110 });

    await clickButton('撤销');
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'row').children.map(
        (node) => node.id,
      ),
    ).toEqual(['one', 'two', 'three']);
    await clickButton('重做');
    expect(sceneBox('free')).toMatchObject({ x: 60, y: 110 });

    await requestClose();
    const saved = await readSaved(filePath);
    const row = saved.children.find((child) => child.id === 'row');
    expect(childIds(row)).toEqual(['one', 'free', 'two', 'three']);
    // Auto layout arranges the element; its declarations stay untouched.
    expect(row?.children?.[1]).toMatchObject({
      id: 'free',
      x: '$free-x',
      y: '$free-y',
    });
    expect(saved.variables).toEqual(autoDragDocument.variables);

    await openJson(filePath);
    await clickButton('打开设计稿');
    expect(sceneBox('free')).toMatchObject({ x: 60, y: 110 });
  });

  it('reorders a child inside its auto layout by the pointer position', async () => {
    await startWithDocument('auto-canvas-reorder.json', autoDragDocument);

    // Between two and three: one moves to the middle.
    expect(await dragTo('one', { x: 90, y: 110 }, { x: 90, y: 110 })).toBe(
      true,
    );
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'row').children.map(
        (node) => node.id,
      ),
    ).toEqual(['two', 'one', 'three']);
    expect(sceneBox('two')).toMatchObject({ x: 10, y: 110 });
    expect(sceneBox('one')).toMatchObject({ x: 60, y: 110 });
    expect(sceneBox('three')).toMatchObject({ x: 110, y: 110 });

    // A drop around its own slot keeps the order and commits nothing.
    expect(await dragTo('one', { x: 70, y: 110 }, { x: 70, y: 110 })).toBe(
      false,
    );
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'row').children.map(
        (node) => node.id,
      ),
    ).toEqual(['two', 'one', 'three']);
  });

  it('drags an auto-layout child out to the root at the canvas landing', async () => {
    await startWithDocument('auto-canvas-out.json', autoDragDocument);

    expect(await dragTo('two', { x: 400, y: 400 }, { x: 300, y: 400 })).toBe(
      true,
    );
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'two').box,
    ).toMatchObject({ x: 300, y: 400 });
    expect((canvas.engine?.scene?.roots ?? []).map((node) => node.id)).toEqual([
      'free',
      'row',
      'column',
      'board',
      'two',
    ]);

    await clickButton('撤销');
    expect(sceneBox('two')).toMatchObject({ x: 60, y: 110 });
    await clickButton('重做');
    expect(sceneBox('two')).toMatchObject({ x: 300, y: 400 });
  });

  it('drags an auto-layout child into a free-layout container at the landing', async () => {
    await startWithDocument('auto-canvas-to-free.json', autoDragDocument);

    // Board content starts at (408, 8), so the landing declares (42, 92).
    expect(await dragTo('three', { x: 450, y: 100 }, { x: 450, y: 100 })).toBe(
      true,
    );
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'board').children.map(
        (node) => node.id,
      ),
    ).toEqual(['board-child', 'three']);
    expect(sceneBox('three')).toMatchObject({ x: 450, y: 100 });
  });

  it('moves an auto-layout child between auto-layout containers', async () => {
    await startWithDocument('auto-canvas-between.json', autoDragDocument);

    // Between top and bottom inside the column.
    expect(await dragTo('one', { x: 20, y: 335 }, { x: 20, y: 335 })).toBe(
      true,
    );
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'row').children.map(
        (node) => node.id,
      ),
    ).toEqual(['two', 'three']);
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'column').children.map(
        (node) => node.id,
      ),
    ).toEqual(['top', 'one', 'bottom']);
    expect(sceneBox('one')).toMatchObject({ x: 10, y: 340 });

    await clickButton('撤销');
    expect(sceneBox('one')).toMatchObject({ x: 10, y: 110 });
  });

  it('drags a whole container into an auto layout with its subtree intact', async () => {
    await startWithDocument('auto-canvas-container.json', autoDragDocument);

    // Between top and bottom inside the column.
    expect(await dragTo('row', { x: 20, y: 335 }, { x: 20, y: 335 })).toBe(
      true,
    );
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'column').children.map(
        (node) => node.id,
      ),
    ).toEqual(['top', 'row', 'bottom']);
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'row').children.map(
        (node) => node.id,
      ),
    ).toEqual(['one', 'two', 'three']);
    expect(sceneBox('row')).toMatchObject({ x: 10, y: 340 });
    expect(sceneBox('one')).toMatchObject({ x: 20, y: 350 });

    await clickButton('撤销');
    expect(sceneBox('row')).toMatchObject({ x: 0, y: 100 });
  });

  it('drops a free-layout child into an auto layout by pointer', async () => {
    const filePath = await startWithDocument(
      'auto-canvas-from-free.json',
      autoDragDocument,
    );

    // Board content starts at (408, 8); the child sits at absolute (413, 14).
    expect(
      await dragTo('board-child', { x: 70, y: 110 }, { x: 70, y: 110 }),
    ).toBe(true);
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'row').children.map(
        (node) => node.id,
      ),
    ).toEqual(['one', 'board-child', 'two', 'three']);
    expect(sceneBox('board-child')).toMatchObject({ x: 60, y: 110 });

    await requestClose();
    const saved = await readSaved(filePath);
    const row = saved.children.find((child) => child.id === 'row');
    expect(childIds(row)).toEqual(['one', 'board-child', 'two', 'three']);
    // Auto layout arranges the child; its free declaration stays.
    expect(row?.children?.[1]).toMatchObject({
      id: 'board-child',
      x: 5,
      y: 6,
    });
  });

  it('drops a root layer into a vertical auto layout by pointer', async () => {
    const filePath = await startWithDocument(
      'auto-canvas-vertical.json',
      autoDragDocument,
    );

    // Between top and bottom inside the column.
    expect(await dragTo('free', { x: 20, y: 335 }, { x: 20, y: 335 })).toBe(
      true,
    );
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'column').children.map(
        (node) => node.id,
      ),
    ).toEqual(['top', 'free', 'bottom']);
    expect(sceneBox('free')).toMatchObject({ x: 10, y: 340 });

    await requestClose();
    const saved = await readSaved(filePath);
    const column = saved.children.find((child) => child.id === 'column');
    expect(childIds(column)).toEqual(['top', 'free', 'bottom']);
  });
});

describe('dragging between containers', () => {
  it('moves a nested element into its grandparent, undo restores it, and reopen keeps the move', async () => {
    const filePath = await writeJson('reparent.json', dragDocument);
    await openJson(filePath);
    await renderApp();
    await clickButton('打开设计稿');

    // Landing on blank board space outside the card reparents the chip.
    expect(await drag('chip', { x: 22, y: 28 }, { x: 290, y: 190 })).toBe(true);
    expect(propertyInput('X').value).toBe('310');
    expect(propertyInput('Y').value).toBe('210');
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'board').children.map(
        (node) => node.id,
      ),
    ).toEqual(['card', 'chip']);

    // One undo restores the whole landing: parent, coordinates and order.
    await clickButton('撤销');
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'board').children.map(
        (node) => node.id,
      ),
    ).toEqual(['card']);
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'chip').box,
    ).toMatchObject({ x: 22, y: 28 });

    await clickButton('重做');
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'board').children.map(
        (node) => node.id,
      ),
    ).toEqual(['card', 'chip']);

    await requestClose();
    const saved = await readSaved(filePath);
    const board = saved.children.find((child) => child.id === 'board');
    expect(board?.children?.map((child) => child.id)).toEqual(['card', 'chip']);
    expect(board?.children?.[1]).toMatchObject({
      id: 'chip',
      x: 310,
      y: 210,
    });
    const card = board?.children?.[0];
    expect(card?.children).toEqual([]);

    // Reopening mounts the chip at the same canvas position under the board.
    await openJson(filePath);
    await clickButton('打开设计稿');
    const scene = canvas.engine?.scene ?? null;
    expect(
      findSceneNode(scene, 'board').children.map((node) => node.id),
    ).toEqual(['card', 'chip']);
    expect(findSceneNode(scene, 'chip').box).toMatchObject({ x: 310, y: 210 });
  });

  it('adopts a root element into a nested free-layout container', async () => {
    const filePath = await writeJson('adopt.json', dragDocument);
    await openJson(filePath);
    await renderApp();
    await clickButton('打开设计稿');

    // The pointer is inside the card, so the card becomes the new parent.
    expect(await drag('top', { x: 10, y: 20 }, { x: 100, y: 100 })).toBe(true);
    expect(canvas.engine?.scene?.roots.map((node) => node.id)).toEqual([
      'board',
    ]);
    const card = findSceneNode(canvas.engine?.scene ?? null, 'card');
    expect(card.children.map((node) => node.id)).toEqual(['chip', 'top']);
    // The scene box is relative to the card border, so it includes padding.
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'top').box,
    ).toMatchObject({ x: 80, y: 80 });

    await requestClose();
    const saved = await readSaved(filePath);
    const board = saved.children.find((child) => child.id === 'board');
    const savedCard = board?.children?.[0];
    expect(savedCard?.children?.map((child) => child.id)).toEqual([
      'chip',
      'top',
    ]);
    // The card content box starts at 30,30, so the declaration is 70,70.
    expect(savedCard?.children?.[1]).toMatchObject({ id: 'top', x: 70, y: 70 });
    expect(saved.children.map((child) => child.id)).toEqual(['board']);
  });
});
