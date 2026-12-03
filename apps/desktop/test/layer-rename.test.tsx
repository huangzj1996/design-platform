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
import { readDesignFile } from '../src/electron-main/read-design-file';
import { exportPageDescription } from '../src/electron-main/export-page-description';
import { DesignFileSaver } from '../src/electron-main/save-design-file';
import type {
  OpenDesignFileResult,
  SaveDesignFileInput,
  SaveDesignFileResult,
} from '../src/electron-preload/contract';
import { hasSceneNode, TestCanvasRegistry } from './test-canvas-engine';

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
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-rename-'));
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

const renameDocument = {
  version: 2,
  children: [
    {
      id: 'top',
      type: 'rectangle',
      name: '旧名称',
      x: 10,
      y: 20,
      width: 40,
      height: 30,
      fill: [{ type: 'color', color: '#dbeafe' }],
    },
    { id: 'label', type: 'text', textStyle: { content: '说明' } },
    {
      id: 'board',
      type: 'frame',
      layout: 'none',
      width: 400,
      height: 300,
      children: [{ id: 'chip', type: 'rectangle', width: 80, height: 40 }],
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
        exportPageDescription={(input) =>
          exportPageDescription(input, directory)
        }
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

function layerItem(id: string): HTMLElement {
  const item = container.querySelector<HTMLElement>(`[data-layer-id="${id}"]`);
  if (item === null) {
    throw new Error(`Layer item ${id} not found`);
  }
  return item;
}

function layerLabel(id: string): HTMLElement {
  const label = layerItem(id).querySelector<HTMLElement>('.layer-label');
  if (label === null) {
    throw new Error(`Layer label ${id} not found`);
  }
  return label;
}

function nameInput(): HTMLInputElement | null {
  return container.querySelector<HTMLInputElement>(
    '[data-testid="layer-name-input"]',
  );
}

async function doubleClickLabel(id: string): Promise<HTMLInputElement> {
  const label = layerLabel(id);
  await act(async () => {
    label.dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true, cancelable: true }),
    );
  });
  await settle();
  const input = nameInput();
  if (input === null) {
    throw new Error(`Layer ${id} did not enter inline editing`);
  }
  return input;
}

function setInputValue(
  descriptor: PropertyDescriptor | undefined,
  input: HTMLInputElement,
  value: string,
): void {
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  );
  await act(async () => {
    setInputValue(descriptor, input, value);
  });
  await settle();
}

async function pressKey(input: HTMLInputElement, key: string): Promise<void> {
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await settle();
}

async function selectLayer(id: string): Promise<void> {
  const item = layerItem(id);
  const row = item.querySelector<HTMLElement>('.layer-row');
  if (row === null) {
    throw new Error(`Layer row ${id} not found`);
  }
  await act(async () => {
    row.click();
  });
  await settle();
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

async function requestClose(): Promise<void> {
  await act(async () => {
    for (const listener of closeListeners) {
      listener();
    }
  });
  await settle();
}

interface SavedElement {
  id: string;
  type: string;
  name?: string;
  textStyle?: { content: string };
  children?: SavedElement[];
}

interface SavedDocument {
  version: number;
  children: SavedElement[];
}

function findSaved(
  elements: SavedElement[],
  id: string,
): SavedElement | undefined {
  for (const element of elements) {
    if (element.id === id) {
      return element;
    }
    const nested = element.children
      ? findSaved(element.children, id)
      : undefined;
    if (nested !== undefined) {
      return nested;
    }
  }
  return undefined;
}

async function readSaved(filePath: string): Promise<SavedDocument> {
  return JSON.parse(await readFile(filePath, 'utf8')) as SavedDocument;
}

describe('layer rename', () => {
  it('renames inline with Enter, trims the name and records one undo step', async () => {
    const filePath = await startWithDocument(
      'rename-enter.json',
      renameDocument,
    );
    expect(layerLabel('top').textContent).toBe('旧名称');

    const input = await doubleClickLabel('top');
    expect(input.value).toBe('旧名称');
    await typeInto(input, '  主按钮  ');
    await pressKey(input, 'Enter');

    expect(nameInput()).toBeNull();
    expect(layerLabel('top').textContent).toBe('主按钮');
    expect(buttonByText('撤销').disabled).toBe(false);

    // The blur that follows Enter cannot add a second history step: one undo
    // returns the original name and the history is then empty.
    await clickButton('撤销');
    expect(layerLabel('top').textContent).toBe('旧名称');
    expect(buttonByText('撤销').disabled).toBe(true);

    await clickButton('重做');
    expect(layerLabel('top').textContent).toBe('主按钮');

    // The committed name reaches the saved file and survives reopening.
    await requestClose();
    expect(confirmCloseCalls).toBe(1);
    expect(writeLog).toHaveLength(1);
    const saved = await readSaved(filePath);
    expect(findSaved(saved.children, 'top')).toMatchObject({
      id: 'top',
      name: '主按钮',
    });

    await openJson(filePath);
    await clickButton('打开设计稿');
    expect(layerLabel('top').textContent).toBe('主按钮');
  });

  it('commits on blur and cancels with Escape without submitting again', async () => {
    await startWithDocument('rename-blur.json', renameDocument);

    const input = await doubleClickLabel('top');
    await typeInto(input, '失焦提交');
    await act(async () => {
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    await settle();
    expect(nameInput()).toBeNull();
    expect(layerLabel('top').textContent).toBe('失焦提交');

    const cancelled = await doubleClickLabel('top');
    await typeInto(cancelled, '不要保存');
    await pressKey(cancelled, 'Escape');
    expect(nameInput()).toBeNull();
    expect(layerLabel('top').textContent).toBe('失焦提交');

    // The stray blur after cancel cannot re-submit the discarded draft.
    await act(async () => {
      cancelled.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    await settle();
    expect(layerLabel('top').textContent).toBe('失焦提交');

    // Only the blur commit added history.
    await clickButton('撤销');
    expect(layerLabel('top').textContent).toBe('旧名称');
    expect(buttonByText('撤销').disabled).toBe(true);
  });

  it('keeps the display fallback for a blank submit and saves nothing', async () => {
    const filePath = await startWithDocument(
      'rename-blank.json',
      renameDocument,
    );
    expect(layerLabel('label').textContent).toBe('说明');

    const input = await doubleClickLabel('label');
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('说明');
    await typeInto(input, '   ');
    await pressKey(input, 'Enter');

    expect(layerLabel('label').textContent).toBe('说明');
    expect(buttonByText('撤销').disabled).toBe(true);

    // A blank submission leaves the document clean, so closing writes nothing.
    await requestClose();
    expect(confirmCloseCalls).toBe(1);
    expect(writeLog).toHaveLength(0);
    const saved = await readSaved(filePath);
    expect(findSaved(saved.children, 'label')).not.toHaveProperty('name');
  });

  it('keeps an unchanged name out of history and the save', async () => {
    await startWithDocument('rename-unchanged.json', renameDocument);

    const input = await doubleClickLabel('top');
    expect(input.value).toBe('旧名称');
    await pressKey(input, 'Enter');

    expect(layerLabel('top').textContent).toBe('旧名称');
    expect(buttonByText('撤销').disabled).toBe(true);

    await requestClose();
    expect(writeLog).toHaveLength(0);
  });

  it('keeps single-click selection and changes only the name', async () => {
    const filePath = await startWithDocument(
      'rename-select.json',
      renameDocument,
    );
    await selectLayer('label');
    expect(layerItem('label').getAttribute('data-selected')).toBe('true');

    const input = await doubleClickLabel('label');
    await typeInto(input, '说明文字');
    await pressKey(input, 'Enter');

    expect(layerItem('label').getAttribute('data-selected')).toBe('true');
    expect(layerLabel('label').textContent).toBe('说明文字');

    await requestClose();
    const saved = await readSaved(filePath);
    expect(findSaved(saved.children, 'label')).toMatchObject({
      id: 'label',
      name: '说明文字',
      textStyle: { content: '说明' },
    });
  });

  it('keeps renames and undo isolated between design tabs', async () => {
    await startWithDocument('rename-first.json', {
      version: 2,
      children: [
        { id: 'alpha', type: 'rectangle', name: '甲', width: 20, height: 20 },
      ],
    });
    const firstInput = await doubleClickLabel('alpha');
    await typeInto(firstInput, '甲一');
    await pressKey(firstInput, 'Enter');
    expect(layerLabel('alpha').textContent).toBe('甲一');

    const secondPath = await writeJson('rename-second.json', {
      version: 2,
      children: [
        { id: 'beta', type: 'rectangle', name: '乙', width: 20, height: 20 },
      ],
    });
    await openJson(secondPath);
    await clickButton('打开设计稿');

    const secondInput = await doubleClickLabel('beta');
    await typeInto(secondInput, '乙一');
    await pressKey(secondInput, 'Enter');
    expect(layerLabel('beta').textContent).toBe('乙一');

    await clickButton('撤销');
    expect(layerLabel('beta').textContent).toBe('乙');

    await clickTab('rename-first.json');
    expect(layerLabel('alpha').textContent).toBe('甲一');
    await clickButton('撤销');
    expect(layerLabel('alpha').textContent).toBe('甲');
    expect(buttonByText('撤销').disabled).toBe(true);
  });
});

describe('layer tree controls', () => {
  async function layerAction(id: string, action: string): Promise<void> {
    const button = layerItem(id).querySelector<HTMLButtonElement>(
      `:scope > div > button[aria-label^="${action} "]`,
    );
    expect(button?.hasAttribute('data-variant')).toBe(true);
    await act(async () => button?.click());
    await settle();
  }

  it('keeps a selected child in a collapsed branch without changing the canvas', async () => {
    await startWithDocument('collapse.json', renameDocument);
    await layerAction('board', '折叠');
    expect(container.querySelector('[data-layer-id="chip"]')).toBeNull();
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'chip')).toBe(true);

    await act(async () => canvas.engine?.tap('chip'));
    expect(canvas.engine?.selection?.id).toBe('chip');
    expect(container.querySelector('[data-layer-id="chip"]')).toBeNull();
    expect(buttonByText('撤销').disabled).toBe(true);

    await layerAction('board', '展开');
    expect(layerItem('chip').getAttribute('data-selected')).toBe('true');
  });

  it('keeps hidden layers editable and undoable and saves them only in the design', async () => {
    const filePath = await startWithDocument('visibility.json', renameDocument);
    await selectLayer('chip');
    await layerAction('chip', '隐藏');
    expect(layerItem('chip').getAttribute('data-selected')).toBe('true');
    expect(canvas.engine?.selection).toBeNull();
    await layerAction('board', '隐藏');
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'board')).toBe(false);
    expect(
      layerItem('chip')
        .querySelector('.layer-row')
        ?.classList.contains('text-muted-foreground'),
    ).toBe(true);
    expect(
      layerItem('chip').querySelector('button[aria-label^="显示 "]'),
    ).toBeNull();
    await clickButton('撤销');
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'board')).toBe(true);
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'chip')).toBe(false);
    expect(
      layerItem('chip').querySelector('button[aria-label^="显示 "]'),
    ).not.toBeNull();
    await clickButton('撤销');
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'chip')).toBe(true);
    await clickButton('重做');

    const x = container.querySelector<HTMLInputElement>(
      '[data-testid="property-panel"] [aria-label="X"]',
    );
    if (x === null) {
      throw new Error('Hidden layer is missing its X input');
    }
    await typeInto(x, '25');
    await pressKey(x, 'Enter');

    await clickButton('导出页面 JSON');
    const page = await readSaved(path.join(directory, 'visibility.page.json'));
    expect(findSaved(page.children, 'chip')).toBeUndefined();
    expect(findSaved(page.children, 'board')).toBeDefined();

    await requestClose();
    const saved = await readSaved(filePath);
    expect(findSaved(saved.children, 'chip')).toMatchObject({
      enabled: false,
      x: 25,
    });

    await act(async () => root.unmount());
    await openJson(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'chip')).toBe(false);
    await layerAction('chip', '显示');
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'chip')).toBe(true);
  });
});
