// @vitest-environment jsdom

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { exportVisibleDesignDocument } from '@design-ai/design-schema';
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
import type { CanvasSceneNode } from '../src/electron-render/canvas-scene';
import { readDesignFile } from '../src/electron-main/read-design-file';
import { DesignFileSaver } from '../src/electron-main/save-design-file';
import type {
  OpenDesignFileResult,
  SaveDesignFileInput,
  SaveDesignFileResult,
} from '../src/electron-preload/contract';
import {
  findSceneNode,
  hasSceneNode,
  TestCanvasRegistry,
} from './test-canvas-engine';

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
let confirmCloseCalls: number;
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
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-history-'));
  container = document.createElement('div');
  document.body.append(container);
  writeLog = [];
  confirmCloseCalls = 0;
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

const historyDocument = {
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
        { id: 'label', type: 'text', textStyle: { content: '说明' } },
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
        confirmClose={() => {
          confirmCloseCalls += 1;
        }}
        createCanvasEngine={canvas.factory}
      />,
    );
  });
}

async function startWithDocument(
  name: string,
  document: unknown,
): Promise<string> {
  const filePath = await writeJson(name, document);
  await openJson(filePath);
  await renderApp();
  await clickButton('打开设计稿');
  return filePath;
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

function layerRow(id: string): HTMLElement {
  const row = container.querySelector<HTMLElement>(
    `[data-layer-id="${id}"] .layer-row`,
  );
  if (row === null) {
    throw new Error(`Layer row ${id} not found`);
  }
  return row;
}

async function selectLayer(id: string, additive = false): Promise<void> {
  await act(async () => {
    layerRow(id).dispatchEvent(
      new MouseEvent('click', { bubbles: true, ctrlKey: additive }),
    );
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

function sceneNode(id: string): CanvasSceneNode {
  return findSceneNode(canvas.engine?.scene ?? null, id);
}

function hasNode(id: string): boolean {
  return hasSceneNode(canvas.engine?.scene ?? null, id);
}

async function drag(
  id: string,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  await act(async () => {
    canvas.engine?.drag(id, from, to);
  });
  await settle(3);
}

async function clickTab(label: string): Promise<void> {
  const tab = [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (tab === undefined) {
    throw new Error(`Tab "${label}" not found`);
  }
  await act(async () => {
    tab.click();
  });
  await settle();
}

async function pressShortcut(key: string, shiftKey = false): Promise<void> {
  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, ctrlKey: true, shiftKey }),
    );
  });
  await settle();
}

function contextInput(): HTMLTextAreaElement | null {
  return container.querySelector('textarea[aria-label="Context"]');
}

async function typeContext(value: string): Promise<void> {
  const input = contextInput();
  if (input === null) throw new Error('Context textarea is closed');
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value',
  )?.set;
  if (setValue === undefined) throw new Error('Missing textarea value setter');
  await act(async () => {
    input.focus();
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function requestClose(): Promise<void> {
  await act(async () => {
    for (const listener of closeListeners) {
      listener();
    }
  });
  await settle();
}

interface SavedNode {
  id: string;
  type: string;
  children?: SavedNode[];
  x?: number | string;
  y?: number | string;
}

interface SavedDocument {
  version: number;
  children: SavedNode[];
}

async function readSaved(filePath: string): Promise<SavedDocument> {
  return JSON.parse(await readFile(filePath, 'utf8')) as SavedDocument;
}

describe('undo and redo', () => {
  it('undoes and redoes each drag once and saves the restored landing', async () => {
    const filePath = await startWithDocument('history.json', historyDocument);

    expect(buttonByText('撤销').disabled).toBe(true);
    expect(buttonByText('重做').disabled).toBe(true);

    await drag('top', { x: 10, y: 20 }, { x: 430, y: 20 });
    expect(propertyInput('X').value).toBe('430');
    expect(sceneNode('top').box).toMatchObject({ x: 430, y: 20 });
    expect(buttonByText('撤销').disabled).toBe(false);

    await drag('top', { x: 430, y: 20 }, { x: 460, y: 20 });
    expect(propertyInput('X').value).toBe('460');

    await clickButton('撤销');
    expect(propertyInput('X').value).toBe('430');
    expect(sceneNode('top').box).toMatchObject({ x: 430, y: 20 });
    expect(buttonByText('重做').disabled).toBe(false);

    await clickButton('重做');
    expect(propertyInput('X').value).toBe('460');
    expect(sceneNode('top').box).toMatchObject({ x: 460, y: 20 });

    // The restored landing is what autosave persists.
    await clickButton('撤销');
    await requestClose();

    expect(confirmCloseCalls).toBe(1);
    expect(writeLog).toHaveLength(1);
    const saved = await readSaved(filePath);
    expect(saved.version).toBe(2);
    expect(saved.children[0]).toMatchObject({
      id: 'top',
      x: 430,
      y: 20,
    });
  });

  it('undoes and redoes with the standard keyboard shortcuts', async () => {
    await startWithDocument('keyboard.json', historyDocument);
    await drag('top', { x: 10, y: 20 }, { x: 430, y: 20 });
    expect(propertyInput('X').value).toBe('430');

    await pressShortcut('z');
    expect(propertyInput('X').value).toBe('10');

    await pressShortcut('z', true);
    expect(propertyInput('X').value).toBe('430');
  });

  it('deletes the entire selection with Delete and restores it in one undo', async () => {
    await startWithDocument('delete.json', historyDocument);
    await selectLayer('top');
    await selectLayer('card', true);
    await selectLayer('chip', true);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }));
    });
    expect(hasNode('top')).toBe(false);
    expect(hasNode('card')).toBe(false);
    expect(hasNode('chip')).toBe(false);
    expect(hasNode('label')).toBe(true);
    expect(
      container.querySelector('[data-testid="property-panel"]'),
    ).toBeNull();

    await pressShortcut('z');
    expect(hasNode('top')).toBe(true);
    expect(sceneNode('card').children.map((node) => node.id)).toEqual(['chip']);
    expect(sceneNode('board').children.map((node) => node.id)).toEqual([
      'card',
      'label',
    ]);
    expect(buttonByText('撤销').disabled).toBe(true);

    await selectLayer('chip');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }));
    });
    expect(hasNode('chip')).toBe(false);
    expect(hasNode('card')).toBe(true);
  });

  it('edits multiline Context per element and saves the focused draft without exporting it', async () => {
    const filePath = await startWithDocument('context.json', historyDocument);
    await selectLayer('chip');
    expect(contextInput()).toBeNull();
    expect(buttonByText('创建组件').disabled).toBe(true);
    expect(
      container.querySelector('[data-testid="element-actions"]'),
    ).toBeNull();

    await clickButton('Context');
    expect(contextInput()?.value).toBe('');
    expect(document.activeElement).not.toBe(contextInput());
    await typeContext('第一行\n第二行');
    const deleteKey = new KeyboardEvent('keydown', {
      key: 'Delete',
      bubbles: true,
      cancelable: true,
    });
    await act(async () => contextInput()?.dispatchEvent(deleteKey));
    expect(deleteKey.defaultPrevented).toBe(false);
    expect(hasNode('chip')).toBe(true);

    await selectLayer('card');
    expect(contextInput()?.value).toBe('');
    await selectLayer('chip');
    expect(contextInput()?.value).toBe('第一行\n第二行');

    await typeContext('取消这次编辑');
    await act(async () => {
      contextInput()?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(contextInput()?.value).toBe('第一行\n第二行');
    await pressShortcut('z');
    expect(contextInput()?.value).toBe('');
    expect(buttonByText('撤销').disabled).toBe(true);

    await typeContext('$literal');
    await act(async () => {
      contextInput()?.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 's',
          bubbles: true,
          ctrlKey: true,
        }),
      );
    });
    await settle();
    const reopened = await readDesignFile(filePath);
    expect(reopened.status).toBe('opened');
    if (reopened.status !== 'opened')
      throw new Error('Could not reopen design');
    const [, board] = reopened.document.children;
    expect(board).toMatchObject({
      children: [{ children: [{ context: '$literal' }] }, {}],
    });
    expect(
      JSON.stringify(exportVisibleDesignDocument(reopened.document)),
    ).not.toContain('$literal');

    await selectLayer('card', true);
    expect(contextInput()).toBeNull();
    expect(container.querySelector('[data-testid="context-row"]')).toBeNull();
  });

  it('keeps undo history isolated between tabs', async () => {
    await startWithDocument('history-first.json', {
      version: 2,
      children: [
        { id: 'alpha', type: 'rectangle', x: 5, y: 5, width: 20, height: 20 },
      ],
    });
    const secondPath = await writeJson('history-second.json', {
      version: 2,
      children: [
        { id: 'beta', type: 'rectangle', x: 7, y: 7, width: 20, height: 20 },
      ],
    });
    await drag('alpha', { x: 5, y: 5 }, { x: 15, y: 5 });
    expect(propertyInput('X').value).toBe('15');

    await openJson(secondPath);
    await clickButton('打开设计稿');
    await drag('beta', { x: 7, y: 7 }, { x: 17, y: 7 });
    expect(propertyInput('X').value).toBe('17');

    await clickButton('撤销');
    expect(propertyInput('X').value).toBe('7');

    await clickTab('history-first.json');
    expect(propertyInput('X').value).toBe('15');
    await clickButton('撤销');
    expect(propertyInput('X').value).toBe('5');
    expect(buttonByText('撤销').disabled).toBe(true);

    await clickTab('history-second.json');
    expect(propertyInput('X').value).toBe('7');
    expect(buttonByText('重做').disabled).toBe(false);
  });

  it('does not add history or save for selection and inspector changes', async () => {
    await startWithDocument('view-only.json', historyDocument);
    await selectLayer('chip');

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="inspector-toggle"]')
        ?.click();
    });
    await settle();

    expect(buttonByText('撤销').disabled).toBe(true);
    expect(buttonByText('重做').disabled).toBe(true);

    await requestClose();
    expect(confirmCloseCalls).toBe(1);
    expect(writeLog).toHaveLength(0);
  });
});
