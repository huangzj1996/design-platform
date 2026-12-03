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
import { validateDesignDocument } from '@design-ai/design-schema';
import { App } from '../src/electron-render/App';
import { findSceneNodeBox } from '../src/electron-render/canvas-scene';
import {
  resolveLayerDrop,
  type LayerDropZone,
} from '../src/electron-render/layer-drop';
import { readDesignFile } from '../src/electron-main/read-design-file';
import { DesignFileSaver } from '../src/electron-main/save-design-file';
import type {
  OpenDesignFileResult,
  SaveDesignFileInput,
  SaveDesignFileResult,
} from '../src/electron-preload/contract';
import { TestCanvasRegistry } from './test-canvas-engine';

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
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-layer-drag-'));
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

const layerDocument = {
  version: 2,
  variables: {
    'chip-x': { type: 'number', value: 12 },
    'chip-y': { type: 'number', value: 18 },
  },
  children: [
    {
      id: 'alpha',
      type: 'rectangle',
      x: 10,
      y: 20,
      width: 40,
      height: 30,
      fill: [{ type: 'color', color: '#dbeafe' }],
    },
    {
      id: 'beta',
      type: 'rectangle',
      x: 60,
      y: 20,
      width: 40,
      height: 30,
      fill: [{ type: 'color', color: '#fde68a' }],
    },
    {
      id: 'board',
      type: 'frame',
      layout: 'none',
      x: 100,
      y: 50,
      width: 400,
      height: 300,
      padding: [16, 16, 16, 16],
      children: [
        {
          id: 'chip',
          type: 'rectangle',
          x: '$chip-x',
          y: '$chip-y',
          width: 80,
          height: 40,
          fill: [{ type: 'color', color: '#bfdbfe' }],
        },
        {
          id: 'stack',
          type: 'frame',
          layout: 'none',
          x: 40,
          y: 60,
          width: 100,
          height: 100,
          padding: [8, 8, 8, 8],
          children: [
            {
              id: 'nested',
              type: 'rectangle',
              x: 4,
              y: 6,
              width: 10,
              height: 10,
            },
          ],
        },
      ],
    },
    {
      id: 'column',
      type: 'frame',
      layout: 'vertical',
      width: 100,
      height: 100,
      children: [
        { id: 'column-child', type: 'rectangle', width: 20, height: 20 },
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
        confirmClose={() => undefined}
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

function buttonByText(text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  if (!button) {
    throw new Error(`Button "${text}" not found`);
  }
  return button;
}

async function clickButton(text: string): Promise<void> {
  const button = buttonByText(text);
  await act(async () => {
    button.closest('details')?.querySelector('summary')?.click();
    button.click();
  });
  await settle();
}

async function startWithDocument(
  name: string,
  documentValue: unknown,
): Promise<string> {
  const filePath = await writeJson(name, documentValue);
  await openJson(filePath);
  await renderApp();
  await clickButton('打开设计稿');
  return filePath;
}

function layerItem(id: string): HTMLElement {
  const item = container.querySelector<HTMLElement>(`[data-layer-id="${id}"]`);
  if (item === null) {
    throw new Error(`Layer item ${id} not found`);
  }
  return item;
}

function layerRow(id: string): HTMLElement {
  const row = layerItem(id).querySelector<HTMLElement>('.layer-row');
  if (row === null) {
    throw new Error(`Layer row ${id} not found`);
  }
  return row;
}

/** Rows render in element-tree order; give each row band a distinct top. */
function stubRowRects(): void {
  const rows = [...container.querySelectorAll<HTMLElement>('[data-layer-id]')];
  rows.forEach((item, index) => {
    const row = item.querySelector<HTMLElement>('.layer-row') ?? item;
    const top = index * 28;
    row.getBoundingClientRect = () =>
      ({
        x: 0,
        y: top,
        top,
        left: 0,
        right: 240,
        bottom: top + 28,
        width: 240,
        height: 28,
        toJSON: () => ({}),
      }) as DOMRect;
  });
}

function layerIds(): string[] {
  return [...container.querySelectorAll<HTMLElement>('[data-layer-id]')].map(
    (row) => row.dataset.layerId ?? '',
  );
}

function sceneRootIds(): string[] {
  return (canvas.engine?.scene?.roots ?? []).map((node) => node.id);
}

function sceneBox(id: string) {
  const scene = canvas.engine?.scene;
  if (scene === null || scene === undefined) {
    throw new Error('Canvas scene not rendered');
  }
  return findSceneNodeBox(scene, id)?.box;
}

async function pointerDown(id: string): Promise<void> {
  stubRowRects();
  const row = layerRow(id);
  await act(async () => {
    row.dispatchEvent(
      new MouseEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: 1,
        clientX: 20,
        clientY: 5,
      }),
    );
  });
}

async function pointerMoveAt(
  target: HTMLElement,
  clientY: number,
): Promise<void> {
  await act(async () => {
    target.dispatchEvent(
      new MouseEvent('pointermove', {
        bubbles: true,
        cancelable: true,
        buttons: 1,
        clientX: 40,
        clientY,
      }),
    );
  });
  await settle(2);
}

async function pointerMoveRow(
  rowId: string,
  zone: LayerDropZone,
): Promise<void> {
  const row = layerRow(rowId);
  const rect = row.getBoundingClientRect();
  const y =
    zone === 'before'
      ? rect.top + 2
      : zone === 'after'
        ? rect.top + rect.height - 2
        : rect.top + rect.height / 2;
  await pointerMoveAt(row, y);
}

function rootDropZone(): HTMLElement {
  const zone = container.querySelector<HTMLElement>(
    '[data-testid="layer-root-drop"]',
  );
  if (zone === null) {
    throw new Error('Root drop zone not rendered');
  }
  return zone;
}

async function pointerUp(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(
      new MouseEvent('pointerup', {
        bubbles: true,
        cancelable: true,
        clientX: 40,
        clientY: 200,
      }),
    );
  });
  await settle(3);
}

async function canvasDragTo(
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

type PanelTarget = { rowId: string; zone: LayerDropZone } | { root: true };

const autoLayerDocument = {
  version: 2,
  variables: {
    'chip-x': { type: 'number', value: 12 },
    'chip-y': { type: 'number', value: 18 },
  },
  children: [
    {
      id: 'free',
      type: 'rectangle',
      x: 10,
      y: 20,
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
          x: '$chip-x',
          y: '$chip-y',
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

async function panelDrag(sourceId: string, target: PanelTarget): Promise<void> {
  await pointerDown(sourceId);
  if ('rowId' in target) {
    await pointerMoveRow(target.rowId, target.zone);
  } else {
    // Activate the drag first; the root target only renders mid-drag.
    await pointerMoveAt(layerRow(sourceId), 30);
    await pointerMoveAt(rootDropZone(), 200);
  }
  await pointerUp();
}

async function pressEscape(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await settle(2);
}

async function selectLayer(id: string): Promise<void> {
  await act(async () => {
    layerRow(id).click();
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

describe('layer panel drag and drop', () => {
  it('inserts before and after a sibling as one undoable edit and reopens it', async () => {
    const filePath = await startWithDocument('panel-order.json', layerDocument);

    await panelDrag('alpha', { rowId: 'beta', zone: 'after' });
    expect(layerIds()).toEqual([
      'beta',
      'alpha',
      'board',
      'chip',
      'stack',
      'nested',
      'column',
      'column-child',
    ]);
    expect(sceneRootIds()).toEqual(['beta', 'alpha', 'board', 'column']);

    // Reordering must not rewrite either element's coordinates.
    await selectLayer('alpha');
    expect(propertyInput('X').value).toBe('10');
    expect(propertyInput('Y').value).toBe('20');

    await clickButton('撤销');
    expect(layerIds().slice(0, 4)).toEqual(['alpha', 'beta', 'board', 'chip']);
    await clickButton('重做');
    expect(layerIds().slice(0, 4)).toEqual(['beta', 'alpha', 'board', 'chip']);

    // A top-edge drop inserts before the target again.
    await panelDrag('alpha', { rowId: 'beta', zone: 'before' });
    expect(layerIds().slice(0, 4)).toEqual(['alpha', 'beta', 'board', 'chip']);

    await requestClose();
    const saved = await readSaved(filePath);
    expect(saved.children.map((child) => child.id)).toEqual([
      'alpha',
      'beta',
      'board',
      'column',
    ]);
    expect(saved.children[0]).toMatchObject({ id: 'alpha', x: 10, y: 20 });
    expect(saved.children[1]).toMatchObject({ id: 'beta', x: 60, y: 20 });

    await openJson(filePath);
    await clickButton('打开设计稿');
    expect(layerIds().slice(0, 4)).toEqual(['alpha', 'beta', 'board', 'chip']);
  });

  it('hit-tests the viewport when capture keeps a touch move on its row', async () => {
    await startWithDocument('panel-capture.json', layerDocument);
    const betaRow = layerRow('beta');
    const doc = globalThis.document as unknown as {
      elementFromPoint?: (x: number, y: number) => Element | null;
    };
    const original = doc.elementFromPoint;

    // Touch and pen keep sending moves to the pressed row; only the hit test
    // knows the pointer is really over beta.
    doc.elementFromPoint = () => betaRow;
    try {
      await pointerDown('alpha');
      await pointerMoveAt(
        layerRow('alpha'),
        betaRow.getBoundingClientRect().bottom - 2,
      );
    } finally {
      if (original === undefined) {
        delete doc.elementFromPoint;
      } else {
        doc.elementFromPoint = original;
      }
    }
    await pointerUp();

    expect(layerIds().slice(0, 2)).toEqual(['beta', 'alpha']);
  });

  it('inserts after a container row using the row band, not its descendants', async () => {
    await startWithDocument('panel-after-container.json', layerDocument);

    await panelDrag('alpha', { rowId: 'board', zone: 'after' });

    expect(sceneRootIds()).toEqual(['beta', 'board', 'alpha', 'column']);
    expect(layerIds()).toEqual([
      'beta',
      'board',
      'chip',
      'stack',
      'nested',
      'alpha',
      'column',
      'column-child',
    ]);
    await selectLayer('alpha');
    expect(propertyInput('X').value).toBe('10');

    await clickButton('撤销');
    expect(sceneRootIds()).toEqual(['alpha', 'beta', 'board', 'column']);
  });

  it('moves a layer into a padded container at the same canvas position', async () => {
    const filePath = await startWithDocument('panel-into.json', layerDocument);
    await selectLayer('beta');

    const disclosure = layerItem('board').querySelector<HTMLButtonElement>(
      'button[aria-expanded="true"]',
    );
    expect(disclosure).not.toBeNull();
    await act(async () => disclosure?.click());
    expect(layerIds()).not.toContain('chip');

    await panelDrag('beta', { rowId: 'board', zone: 'inside' });

    // Appended as the container's front-most child.
    expect(layerIds()).toEqual([
      'alpha',
      'board',
      'chip',
      'stack',
      'nested',
      'beta',
      'column',
      'column-child',
    ]);
    expect(sceneRootIds()).toEqual(['alpha', 'board', 'column']);

    // Board content starts at (116, 66), so the canvas top-left (60, 20)
    // declares as (-56, -46) and the absolute box does not jump.
    expect(sceneBox('beta')).toMatchObject({ x: 60, y: 20 });
    expect(propertyInput('X').value).toBe('-56');
    expect(propertyInput('Y').value).toBe('-46');
    expect(layerItem('beta').getAttribute('data-selected')).toBe('true');

    await requestClose();
    const saved = await readSaved(filePath);
    const board = saved.children.find((child) => child.id === 'board');
    expect(childIds(board)).toEqual(['chip', 'stack', 'beta']);
    expect(saved.children.map((child) => child.id)).toEqual([
      'alpha',
      'board',
      'column',
    ]);
    const movedBeta = board?.children?.[2];
    expect(movedBeta).toMatchObject({ id: 'beta', x: -56, y: -46 });
  });

  it('moves a nested layer out to the root and restores its variable on undo', async () => {
    const filePath = await startWithDocument('panel-out.json', layerDocument);

    // Chip sits at absolute (116 + 12, 66 + 18) = (128, 84).
    await panelDrag('chip', { root: true });
    expect(layerIds()).toEqual([
      'alpha',
      'beta',
      'board',
      'stack',
      'nested',
      'column',
      'column-child',
      'chip',
    ]);
    expect(sceneBox('chip')).toMatchObject({ x: 128, y: 84 });
    await selectLayer('chip');
    expect(propertyInput('X').value).toBe('128');

    await clickButton('撤销');
    await selectLayer('chip');
    expect(propertyInput('X').value).toBe('12');
    expect(propertyInput('Y').value).toBe('18');
    await clickButton('重做');
    expect(propertyInput('X').value).toBe('128');

    await requestClose();
    const saved = await readSaved(filePath);
    expect(saved.children.map((child) => child.id)).toEqual([
      'alpha',
      'beta',
      'board',
      'column',
      'chip',
    ]);
    expect(saved.children[4]).toMatchObject({ id: 'chip', x: 128, y: 84 });
    expect(saved.variables).toEqual(layerDocument.variables);
  });

  it('moves a container with its whole subtree and internal order intact', async () => {
    await startWithDocument('panel-container.json', layerDocument);

    await panelDrag('board', { rowId: 'alpha', zone: 'before' });
    expect(layerIds()).toEqual([
      'board',
      'chip',
      'stack',
      'nested',
      'alpha',
      'beta',
      'column',
      'column-child',
    ]);
    expect(sceneRootIds()).toEqual(['board', 'alpha', 'beta', 'column']);
    expect(sceneBox('nested')).toMatchObject({ x: 168, y: 140 });

    await clickButton('撤销');
    expect(layerIds().slice(0, 4)).toEqual(['alpha', 'beta', 'board', 'chip']);
    await clickButton('重做');
    expect(layerIds().slice(0, 4)).toEqual([
      'board',
      'chip',
      'stack',
      'nested',
    ]);
  });

  it('rejects leaves and the dragged subtree, and Escape cancels without history', async () => {
    await startWithDocument('panel-invalid.json', layerDocument);

    // A container cannot be dropped into itself or one of its descendants.
    await pointerDown('board');
    await pointerMoveRow('board', 'inside');
    expect(layerRow('board').classList.contains('ring-2')).toBe(false);
    await pointerUp();
    expect(buttonByText('撤销').disabled).toBe(true);

    await pointerDown('board');
    await pointerMoveRow('stack', 'inside');
    expect(layerRow('stack').classList.contains('ring-2')).toBe(false);
    await pointerUp();
    expect(layerIds().slice(0, 3)).toEqual(['alpha', 'beta', 'board']);
    expect(buttonByText('撤销').disabled).toBe(true);

    // Escape restores the preview and commits nothing.
    await pointerDown('chip');
    await pointerMoveRow('board', 'inside');
    expect(layerRow('board').classList.contains('ring-2')).toBe(true);
    await pressEscape();
    expect(layerRow('board').classList.contains('ring-2')).toBe(false);
    // The root target only exists while a drag is active.
    expect(
      container.querySelector('[data-testid="layer-root-drop"]'),
    ).toBeNull();
    await pointerUp();
    expect(layerIds().slice(0, 3)).toEqual(['alpha', 'beta', 'board']);
    expect(buttonByText('撤销').disabled).toBe(true);
  });

  it('keeps row selection and double-click naming working after a drag', async () => {
    await startWithDocument('panel-rename.json', layerDocument);

    await panelDrag('alpha', { rowId: 'beta', zone: 'after' });
    await selectLayer('alpha');
    expect(layerItem('alpha').getAttribute('data-selected')).toBe('true');
    expect(buttonByText('撤销').disabled).toBe(false);

    const label = layerItem('alpha').querySelector<HTMLElement>('.layer-label');
    if (label === null) {
      throw new Error('Layer label not found');
    }
    await act(async () => {
      label.dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true, cancelable: true }),
      );
    });
    await settle();
    const input = container.querySelector<HTMLInputElement>(
      '[data-testid="layer-name-input"]',
    );
    if (input === null) {
      throw new Error('Layer name input did not open');
    }
    const descriptor = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    );
    await act(async () => {
      descriptor?.set?.call(input, '  新名称  ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await settle();
    expect(layerItem('alpha').querySelector('.layer-label')?.textContent).toBe(
      '新名称',
    );
  });

  it('keeps panel drag history isolated between design documents', async () => {
    await startWithDocument('panel-first.json', layerDocument);
    const secondPath = await writeJson('panel-second.json', {
      version: 2,
      children: [
        { id: 'one', type: 'rectangle', x: 5, y: 5, width: 20, height: 20 },
        { id: 'two', type: 'rectangle', x: 35, y: 5, width: 20, height: 20 },
      ],
    });

    await panelDrag('alpha', { rowId: 'beta', zone: 'after' });
    expect(layerIds().slice(0, 3)).toEqual(['beta', 'alpha', 'board']);

    await openJson(secondPath);
    await clickButton('打开设计稿');
    expect(layerIds()).toEqual(['one', 'two']);
    await panelDrag('one', { rowId: 'two', zone: 'after' });
    expect(layerIds()).toEqual(['two', 'one']);
    await clickButton('撤销');
    expect(layerIds()).toEqual(['one', 'two']);

    const firstTab = [
      ...container.querySelectorAll<HTMLElement>('[role="tab"]'),
    ].find((tab) => tab.textContent?.trim() === 'panel-first.json');
    await act(async () => {
      firstTab?.click();
    });
    await settle();
    expect(layerIds().slice(0, 3)).toEqual(['beta', 'alpha', 'board']);
    expect(buttonByText('撤销').disabled).toBe(false);
  });
});

describe('layer panel drag and drop in auto layout', () => {
  it('reorders an auto-layout child before and after a sibling', async () => {
    const filePath = await startWithDocument(
      'auto-order.json',
      autoLayerDocument,
    );

    await panelDrag('one', { rowId: 'two', zone: 'after' });
    expect(layerIds().slice(1, 6)).toEqual([
      'row',
      'two',
      'one',
      'three',
      'column',
    ]);
    expect(sceneRootIds()).toEqual(['free', 'row', 'column', 'board']);
    // Column order is the layout order: two now starts the row.
    expect(sceneBox('two')).toMatchObject({ x: 10, y: 110 });
    expect(sceneBox('one')).toMatchObject({ x: 60, y: 110 });
    expect(sceneBox('three')).toMatchObject({ x: 110, y: 110 });

    // The inspector reports the arranged position for the same element id.
    await selectLayer('one');
    expect(propertyInput('X').value).toBe('60');
    expect(propertyInput('X').disabled).toBe(false);

    await clickButton('撤销');
    expect(sceneBox('one')).toMatchObject({ x: 10, y: 110 });
    await clickButton('重做');
    expect(sceneBox('two')).toMatchObject({ x: 10, y: 110 });

    await panelDrag('one', { rowId: 'two', zone: 'before' });
    expect(sceneBox('one')).toMatchObject({ x: 10, y: 110 });

    await requestClose();
    const saved = await readSaved(filePath);
    const row = saved.children.find((child) => child.id === 'row');
    expect(childIds(row)).toEqual(['one', 'two', 'three']);
  });

  it('moves a root layer into an auto-layout container as its last child', async () => {
    const filePath = await startWithDocument(
      'auto-inside.json',
      autoLayerDocument,
    );

    await panelDrag('free', { rowId: 'row', zone: 'inside' });

    expect(layerIds().slice(0, 6)).toEqual([
      'row',
      'one',
      'two',
      'three',
      'free',
      'column',
    ]);
    // The row arranges the fourth child after the others.
    expect(sceneBox('free')).toMatchObject({ x: 160, y: 110 });

    await requestClose();
    const saved = await readSaved(filePath);
    const row = saved.children.find((child) => child.id === 'row');
    expect(childIds(row)).toEqual(['one', 'two', 'three', 'free']);
    // Auto layout writes no coordinates; the original declarations stay.
    expect(row?.children?.[3]).toMatchObject({
      id: 'free',
      x: 10,
      y: 20,
    });
  });

  it('moves an auto-layout child out to the root at its canvas position', async () => {
    const filePath = await startWithDocument(
      'auto-out.json',
      autoLayerDocument,
    );

    await panelDrag('two', { root: true });

    expect(layerIds().at(-1)).toBe('two');
    expect(sceneBox('two')).toMatchObject({ x: 60, y: 110 });
    await selectLayer('two');
    expect(propertyInput('X').value).toBe('60');
    expect(propertyInput('Y').value).toBe('110');

    await clickButton('撤销');
    expect(layerIds().indexOf('two')).toBeLessThan(layerIds().indexOf('three'));
    expect(layerIds().at(-1)).toBe('board-child');
    await clickButton('重做');
    await selectLayer('two');
    expect(propertyInput('X').value).toBe('60');

    // Leave the document at the undone state: saving must restore the
    // variable-bound declaration, not the written landing.
    await clickButton('撤销');
    await requestClose();
    const saved = await readSaved(filePath);
    expect(saved.children.map((child) => child.id)).toEqual([
      'free',
      'row',
      'column',
      'board',
    ]);
    const row = saved.children.find((child) => child.id === 'row');
    expect(childIds(row)).toEqual(['one', 'two', 'three']);
    expect(row?.children?.[1]).toMatchObject({
      id: 'two',
      x: '$chip-x',
      y: '$chip-y',
    });
    expect(saved.variables).toEqual(autoLayerDocument.variables);
  });

  it('moves an auto-layout child into a free container at its canvas position', async () => {
    await startWithDocument('auto-to-free.json', autoLayerDocument);

    await panelDrag('three', { rowId: 'board', zone: 'inside' });

    expect(layerIds().slice(1, 4)).toEqual(['row', 'one', 'two']);
    expect(sceneBox('three')).toMatchObject({ x: 110, y: 110 });
    await selectLayer('three');
    // Board content starts at (408, 8), so the declaration is (110 - 408,
    // 110 - 8).
    expect(propertyInput('X').value).toBe('-298');
    expect(propertyInput('Y').value).toBe('102');
  });

  it('moves an auto-layout child into another auto-layout container', async () => {
    await startWithDocument('auto-between.json', autoLayerDocument);

    await panelDrag('one', { rowId: 'column', zone: 'inside' });

    expect(layerIds().slice(1, 4)).toEqual(['row', 'two', 'three']);
    expect(layerIds().slice(4, 9)).toEqual([
      'column',
      'top',
      'bottom',
      'one',
      'board',
    ]);
    // The column stacks the moved child below its existing children.
    expect(sceneBox('one')).toMatchObject({ x: 10, y: 370 });
    await clickButton('撤销');
    expect(sceneBox('one')).toMatchObject({ x: 10, y: 110 });
  });

  it('moves a container into an auto-layout container with its subtree intact', async () => {
    await startWithDocument('auto-container.json', autoLayerDocument);

    await panelDrag('row', { rowId: 'column', zone: 'inside' });

    expect(layerIds()).toEqual([
      'free',
      'column',
      'top',
      'bottom',
      'row',
      'one',
      'two',
      'three',
      'board',
      'board-child',
    ]);
    // The column stacks the row after its existing children.
    expect(sceneBox('row')).toMatchObject({ x: 10, y: 370 });
    expect(sceneBox('one')).toMatchObject({ x: 20, y: 380 });
    expect(sceneBox('two')).toMatchObject({ x: 70, y: 380 });
    expect(sceneBox('three')).toMatchObject({ x: 120, y: 380 });

    await clickButton('撤销');
    expect(layerIds().slice(0, 3)).toEqual(['free', 'row', 'one']);
    expect(sceneBox('row')).toMatchObject({ x: 0, y: 100 });
  });

  it('alternates panel and canvas entries with one undo step per drag', async () => {
    const filePath = await startWithDocument(
      'auto-alternate.json',
      autoLayerDocument,
    );

    // Panel: out of the row to the root, keeping the pre-drag canvas position.
    await panelDrag('two', { root: true });
    expect(sceneBox('two')).toMatchObject({ x: 60, y: 110 });

    // Canvas: from the root into the column by pointer.
    expect(
      await canvasDragTo('two', { x: 20, y: 335 }, { x: 20, y: 335 }),
    ).toBe(true);
    expect(sceneBox('two')).toMatchObject({ x: 10, y: 340 });

    await clickButton('撤销');
    expect(sceneBox('two')).toMatchObject({ x: 60, y: 110 });
    await clickButton('撤销');
    expect(layerIds().slice(0, 5)).toEqual([
      'free',
      'row',
      'one',
      'two',
      'three',
    ]);
    expect(sceneBox('two')).toMatchObject({ x: 60, y: 110 });
    await clickButton('重做');
    await clickButton('重做');
    expect(sceneBox('two')).toMatchObject({ x: 10, y: 340 });

    await requestClose();
    const saved = await readSaved(filePath);
    const column = saved.children.find((child) => child.id === 'column');
    expect(childIds(column)).toEqual(['top', 'two', 'bottom']);
    const row = saved.children.find((child) => child.id === 'row');
    expect(childIds(row)).toEqual(['one', 'three']);
  });

  it('rejects leaf targets and Escape cancels an auto-layout preview', async () => {
    const validated = validateDesignDocument(autoLayerDocument);
    if (!validated.ok) {
      throw new Error(JSON.stringify(validated.errors));
    }
    // A leaf row cannot receive children as an inside target.
    expect(
      resolveLayerDrop(validated.document, 'one', 'two', 'inside'),
    ).toBeNull();

    await startWithDocument('auto-invalid.json', autoLayerDocument);

    // Escape restores the preview without a history step.
    await pointerDown('one');
    await pointerMoveRow('row', 'inside');
    expect(layerRow('row').classList.contains('ring-2')).toBe(true);
    await pressEscape();
    expect(layerRow('row').classList.contains('ring-2')).toBe(false);
    await pointerUp();
    expect(layerIds().slice(1, 3)).toEqual(['row', 'one']);
    expect(buttonByText('撤销').disabled).toBe(true);
  });
});
