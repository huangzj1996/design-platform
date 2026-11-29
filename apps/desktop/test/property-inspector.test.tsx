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
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-property-'));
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

const propertyDocument = {
  version: 2,
  children: [
    {
      id: 'item',
      type: 'rectangle',
      x: 10,
      y: 20,
      width: 80,
      height: 40,
      opacity: 0.8,
      rotation: 15,
      cornerRadius: 6,
      fill: [{ type: 'color', color: '#dbeafe' }],
    },
  ],
};

const defaultsDocument = {
  version: 2,
  children: [
    {
      id: 'default-item',
      type: 'rectangle',
      width: 80,
      height: 40,
    },
  ],
};

const autoLayoutDocument = {
  version: 2,
  children: [
    {
      id: 'board',
      type: 'frame',
      layout: 'vertical',
      width: 300,
      height: 200,
      padding: [16, 16, 16, 16],
      gap: 8,
      children: [
        {
          id: 'auto-item',
          type: 'rectangle',
          width: 80,
          height: 40,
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

async function renderApp({
  saveDelayMs,
}: { saveDelayMs?: number } = {}): Promise<void> {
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
        saveDelayMs={saveDelayMs}
        createCanvasEngine={canvas.factory}
      />,
    );
  });
}

async function startWithDocument(
  name: string,
  document: unknown,
  options: { saveDelayMs?: number } = {},
): Promise<string> {
  const filePath = await writeJson(name, document);
  await openJson(filePath);
  await renderApp(options);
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

async function click(element: HTMLElement | Element): Promise<void> {
  await act(async () => {
    (element as HTMLElement).click();
  });
  await settle(3);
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

function propertyControl(testId: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

async function setInput(label: string, value: string): Promise<void> {
  const input = propertyInput(label);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(input) as object,
      'value',
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle(3);
}

async function pressKey(
  label: string,
  key: string,
  options: KeyboardEventInit = {},
): Promise<void> {
  await act(async () => {
    propertyInput(label).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, ...options }),
    );
  });
  await settle(3);
}

async function blur(label: string): Promise<void> {
  const input = propertyInput(label);
  await act(async () => {
    input.focus();
    input.blur();
  });
  await settle(3);
}

async function requestClose(): Promise<void> {
  await act(async () => {
    for (const listener of closeListeners) {
      listener();
    }
  });
  await settle();
}

function sceneNode(id: string) {
  return findSceneNode(canvas.engine?.scene ?? null, id);
}

async function readSaved(filePath: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(filePath, 'utf8')) as Record<
    string,
    unknown
  >;
}

function savedItem(saved: Record<string, unknown>): unknown {
  return (saved.children as Array<Record<string, unknown>>)[0];
}

describe('config-driven property inspector', () => {
  it('shows defaults with units without writing or adding history', async () => {
    await startWithDocument('defaults.json', defaultsDocument);
    await selectLayer('default-item');

    expect(propertyInput('X').value).toBe('0');
    expect(propertyInput('Y').value).toBe('0');
    expect(propertyInput('旋转').value).toBe('0');
    expect(propertyInput('不透明度').value).toBe('100');
    expect(propertyInput('圆角').value).toBe('0');
    for (const id of ['x', 'y', 'rotation', 'opacity', 'cornerRadius']) {
      expect(propertyControl(`property-${id}-default`)).not.toBeNull();
    }
    expect(container.textContent).toContain('px');
    expect(container.textContent).toContain('°');
    expect(container.textContent).toContain('%');
    expect(buttonByText('撤销').disabled).toBe(true);

    await requestClose();
    expect(confirmCloseCalls).toBe(1);
    expect(writeLog).toHaveLength(0);
  });

  it('previews position immediately and commits one undo step on Enter', async () => {
    const filePath = await startWithDocument('position.json', propertyDocument);
    await selectLayer('item');
    expect(propertyInput('X').value).toBe('10');

    await setInput('X', '120');
    expect(sceneNode('item').box).toMatchObject({ x: 120, y: 20 });
    expect(buttonByText('撤销').disabled).toBe(true);

    await pressKey('X', 'Enter');
    expect(propertyInput('X').value).toBe('120');
    expect(buttonByText('撤销').disabled).toBe(false);

    await clickButton('撤销');
    expect(propertyInput('X').value).toBe('10');
    expect(sceneNode('item').box).toMatchObject({ x: 10, y: 20 });
    expect(buttonByText('重做').disabled).toBe(false);

    await clickButton('重做');
    expect(propertyInput('X').value).toBe('120');
    await requestClose();

    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({ id: 'item', x: 120, y: 20 });
    const reopened = await readDesignFile(filePath);
    expect(reopened.status).toBe('opened');
    if (reopened.status !== 'opened') {
      return;
    }
    await pageReload(filePath);
    expect(sceneNode('item').box).toMatchObject({ x: 120, y: 20 });
  });

  it('commits a numeric edit on blur', async () => {
    await startWithDocument('blur.json', propertyDocument);
    await selectLayer('item');

    await setInput('旋转', '45');
    await blur('旋转');

    expect(buttonByText('撤销').disabled).toBe(false);
    expect(sceneNode('item').node).toMatchObject({ rotation: 45 });
    await clickButton('撤销');
    expect(propertyInput('旋转').value).toBe('15');
    expect(sceneNode('item').node).toMatchObject({ rotation: 15 });
  });

  it('restores the committed value on Escape without history', async () => {
    const filePath = await startWithDocument('escape.json', propertyDocument);
    await selectLayer('item');

    await setInput('X', '120');
    expect(sceneNode('item').box).toMatchObject({ x: 120 });
    await pressKey('X', 'Escape');

    expect(propertyInput('X').value).toBe('10');
    expect(sceneNode('item').box).toMatchObject({ x: 10 });
    expect(buttonByText('撤销').disabled).toBe(true);

    await requestClose();
    expect(writeLog).toHaveLength(0);
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({ x: 10 });
  });

  it('stores opacity as a fraction and clears it back to the default', async () => {
    const filePath = await startWithDocument('opacity.json', propertyDocument);
    await selectLayer('item');
    expect(propertyInput('不透明度').value).toBe('80');

    await setInput('不透明度', '40');
    await pressKey('不透明度', 'Enter');
    await requestClose();
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({ opacity: 0.4 });

    await setInput('不透明度', '');
    await pressKey('不透明度', 'Enter');
    expect(propertyInput('不透明度').value).toBe('100');
    expect(propertyControl('property-opacity-default')).not.toBeNull();
    expect(buttonByText('撤销').disabled).toBe(false);

    // Clearing is one history step, so the first undo restores 40% and the
    // second restores the originally saved 80%.
    await clickButton('撤销');
    expect(propertyInput('不透明度').value).toBe('40');
    await clickButton('撤销');
    expect(propertyInput('不透明度').value).toBe('80');
    expect(propertyInput('X').value).toBe('10');
  });

  it('keeps values unchanged when an edit completes with no change', async () => {
    await startWithDocument('unchanged.json', propertyDocument);
    await selectLayer('item');

    await setInput('X', '10');
    await pressKey('X', 'Enter');

    expect(buttonByText('撤销').disabled).toBe(true);
    expect(propertyInput('X').value).toBe('10');
  });

  it('disables auto-layout coordinates and explains why', async () => {
    await startWithDocument('auto-layout.json', autoLayoutDocument);
    await selectLayer('auto-item');

    expect(propertyInput('X').disabled).toBe(true);
    expect(propertyInput('Y').disabled).toBe(true);
    expect(
      propertyControl('property-x-disabled-reason')?.textContent,
    ).toContain('自动布局');
    expect(propertyInput('不透明度').disabled).toBe(false);
    expect(propertyInput('圆角').disabled).toBe(false);
  });

  it('commits a pending draft before switching selection', async () => {
    await startWithDocument('switch.json', {
      version: 2,
      children: [
        ...propertyDocument.children,
        {
          id: 'other',
          type: 'rectangle',
          x: 1,
          y: 2,
          width: 10,
          height: 10,
        },
      ],
    });
    await selectLayer('item');

    await setInput('X', '120');
    await selectLayer('other');
    expect(buttonByText('撤销').disabled).toBe(false);

    await selectLayer('item');
    expect(propertyInput('X').value).toBe('120');
    await clickButton('撤销');
    expect(propertyInput('X').value).toBe('10');
  });

  it('commits a pending draft before closing and saving', async () => {
    const filePath = await startWithDocument(
      'close-draft.json',
      propertyDocument,
    );
    await selectLayer('item');

    await setInput('X', '120');
    await requestClose();

    expect(confirmCloseCalls).toBe(1);
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({ x: 120 });
  });

  it('keeps an uncommitted draft out of an in-flight autosave', async () => {
    await startWithDocument(
      'draft-autosave.json',
      {
        version: 2,
        children: [
          ...propertyDocument.children,
          { id: 'caption', type: 'text', textStyle: { content: '原标题' } },
        ],
      },
      { saveDelayMs: 10 },
    );
    await selectLayer('caption');
    await setInput('文案', '已提交文案');
    await selectLayer('item');
    await setInput('X', '120');

    // The committed text edit triggers autosave while X is only a preview.
    await settle(120);
    expect(writeLog.length).toBeGreaterThan(0);
    const autosaved = JSON.parse(writeLog[0] ?? '{}') as {
      children: Array<Record<string, unknown>>;
    };
    expect(autosaved.children[0]).toMatchObject({ id: 'item', x: 10 });
    expect(autosaved.children[1]).toMatchObject({
      id: 'caption',
      textStyle: { content: '已提交文案' },
    });
    expect(sceneNode('item').box).toMatchObject({ x: 120 });

    await pressKey('X', 'Enter');
    await settle(120);
    const committed = JSON.parse(writeLog.at(-1) ?? '{}') as {
      children: Array<Record<string, unknown>>;
    };
    expect(committed.children[0]).toMatchObject({ id: 'item', x: 120 });
  });

  it('collapses a property group and restores it on the second click', async () => {
    await startWithDocument('collapse.json', propertyDocument);
    await selectLayer('item');
    const toggle = propertyControl('property-group-position-toggle');
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');

    await click(toggle!);
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(
      container.querySelector(
        '[data-testid="property-panel"] [aria-label="X"]',
      ),
    ).toBeNull();

    await click(toggle!);
    expect(propertyInput('X').value).toBe('10');
  });
});

const multiFillDocument = {
  version: 2,
  children: [
    {
      id: 'shape',
      type: 'rectangle',
      width: 80,
      height: 40,
      fill: [
        { type: 'color', color: '#112233' },
        { type: 'color', color: '#dbeafe', opacity: 0.5 },
      ],
    },
    {
      id: 'caption',
      type: 'text',
      textStyle: { content: '标题', fontSize: 20 },
    },
    {
      id: 'star',
      type: 'icon',
      library: 'lucide',
      icon: 'star',
      width: 24,
      height: 24,
    },
  ],
};

function colorPicker(testId: string): HTMLInputElement {
  const input = propertyControl(testId);
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`Color picker "${testId}" not found`);
  }
  return input;
}

async function setColorPicker(
  testId: string,
  value: string,
  events: readonly ('input' | 'change')[] = ['input', 'change'],
): Promise<void> {
  const input = colorPicker(testId);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(input) as object,
      'value',
    )?.set;
    for (const type of events) {
      setter?.call(input, value);
      input.dispatchEvent(new Event(type, { bubbles: true }));
    }
  });
  await settle(3);
}

function sceneFill(id: string): unknown {
  return sceneNode(id).node.fill;
}

describe('multi-layer solid fills', () => {
  it('shows applicable fill controls and lists layers top first', async () => {
    await startWithDocument('fill-layers.json', multiFillDocument);
    await selectLayer('shape');

    expect(propertyControl('property-group-shape')).not.toBeNull();
    expect(propertyControl('fill-section')).not.toBeNull();
    expect(propertyControl('fill-add')).not.toBeNull();

    // The panel lists the visually top-most layer first, while the document
    // and the canvas keep the bottom-to-top order.
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe');
    expect(propertyInput('第 2 层 HEX').value).toBe('#112233');
    expect(propertyInput('第 1 层不透明度').value).toBe('50');
    expect(propertyInput('第 1 层颜色透明度').value).toBe('100');
    expect(propertyInput('第 2 层不透明度').value).toBe('100');
    expect(sceneFill('shape')).toEqual([
      '#112233',
      { type: 'solid', color: '#dbeafe', opacity: 0.5 },
    ]);

    await selectLayer('caption');
    expect(propertyControl('fill-add')).not.toBeNull();
    await click(propertyControl('fill-add')!);
    expect(sceneFill('caption')).toBe('#f3f4f6');

    await selectLayer('star');
    expect(propertyControl('property-group-shape')).toBeNull();
    expect(propertyControl('fill-add')).toBeNull();
  });

  it('adds a layer at the visual top as one undo step', async () => {
    const filePath = await startWithDocument(
      'fill-add.json',
      multiFillDocument,
    );
    await selectLayer('shape');

    await click(propertyControl('fill-add')!);

    expect(propertyInput('第 1 层 HEX').value).toBe('#f3f4f6');
    expect(propertyInput('第 2 层 HEX').value).toBe('#dbeafe');
    expect(propertyInput('第 3 层 HEX').value).toBe('#112233');
    expect(sceneFill('shape')).toEqual([
      '#112233',
      { type: 'solid', color: '#dbeafe', opacity: 0.5 },
      '#f3f4f6',
    ]);
    expect(buttonByText('撤销').disabled).toBe(false);

    await clickButton('撤销');
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe');
    expect(sceneFill('shape')).toEqual([
      '#112233',
      { type: 'solid', color: '#dbeafe', opacity: 0.5 },
    ]);

    await clickButton('重做');
    expect(propertyInput('第 1 层 HEX').value).toBe('#f3f4f6');

    await requestClose();
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      fill: [
        { type: 'color', color: '#112233' },
        { type: 'color', color: '#dbeafe', opacity: 0.5 },
        { type: 'color', color: '#f3f4f6' },
      ],
    });

    await pageReload(filePath, 'shape');
    expect(propertyInput('第 1 层 HEX').value).toBe('#f3f4f6');
    expect(propertyInput('第 3 层 HEX').value).toBe('#112233');
  });

  it('previews a HEX color and commits it as one undo step', async () => {
    await startWithDocument('fill-hex.json', multiFillDocument);
    await selectLayer('shape');

    await setInput('第 1 层 HEX', '#ff0000');
    expect(sceneFill('shape')).toEqual([
      '#112233',
      { type: 'solid', color: '#ff0000', opacity: 0.5 },
    ]);
    expect(buttonByText('撤销').disabled).toBe(true);

    await pressKey('第 1 层 HEX', 'Enter');
    expect(buttonByText('撤销').disabled).toBe(false);

    await clickButton('撤销');
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe');
    expect(sceneFill('shape')).toEqual([
      '#112233',
      { type: 'solid', color: '#dbeafe', opacity: 0.5 },
    ]);
  });

  it('previews while picking a color and commits when the picker closes', async () => {
    await startWithDocument('fill-picker.json', multiFillDocument);
    await selectLayer('shape');

    await setColorPicker('fill-color-1', '#00ff00', ['input']);
    expect(sceneFill('shape')).toEqual([
      '#112233',
      { type: 'solid', color: '#00ff00', opacity: 0.5 },
    ]);
    expect(buttonByText('撤销').disabled).toBe(true);

    await setColorPicker('fill-color-1', '#00ff00', ['change']);
    expect(buttonByText('撤销').disabled).toBe(false);

    await clickButton('撤销');
    expect(sceneFill('shape')).toEqual([
      '#112233',
      { type: 'solid', color: '#dbeafe', opacity: 0.5 },
    ]);
  });

  it('keeps color transparency and layer opacity independent across reopening', async () => {
    const filePath = await startWithDocument('fill-transparency.json', {
      version: 2,
      children: [
        {
          id: 'shape',
          type: 'rectangle',
          width: 80,
          height: 40,
          fill: [{ type: 'color', color: '#dbeafe' }],
        },
      ],
    });
    await selectLayer('shape');

    await setInput('第 1 层颜色透明度', '50');
    expect(sceneFill('shape')).toBe('#dbeafe80');
    await pressKey('第 1 层颜色透明度', 'Enter');
    await setInput('第 1 层不透明度', '40');
    await pressKey('第 1 层不透明度', 'Enter');

    expect(sceneFill('shape')).toEqual({
      type: 'solid',
      color: '#dbeafe80',
      opacity: 0.4,
    });
    await requestClose();

    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      fill: [{ type: 'color', color: '#dbeafe80', opacity: 0.4 }],
    });

    await pageReload(filePath, 'shape');
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe80');
    expect(propertyInput('第 1 层颜色透明度').value).toBe('50');
    expect(propertyInput('第 1 层不透明度').value).toBe('40');
    expect(sceneFill('shape')).toEqual({
      type: 'solid',
      color: '#dbeafe80',
      opacity: 0.4,
    });
  });

  it('reorders layers, saves the stored order and undoes the move', async () => {
    const filePath = await startWithDocument(
      'fill-reorder.json',
      multiFillDocument,
    );
    await selectLayer('shape');

    await click(propertyControl('fill-move-down-1')!);
    expect(propertyInput('第 1 层 HEX').value).toBe('#112233');
    expect(propertyInput('第 2 层 HEX').value).toBe('#dbeafe');
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#dbeafe', opacity: 0.5 },
      '#112233',
    ]);

    await clickButton('撤销');
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe');
    expect(sceneFill('shape')).toEqual([
      '#112233',
      { type: 'solid', color: '#dbeafe', opacity: 0.5 },
    ]);

    await clickButton('重做');
    await requestClose();
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      fill: [
        { type: 'color', color: '#dbeafe', opacity: 0.5 },
        { type: 'color', color: '#112233' },
      ],
    });

    await pageReload(filePath, 'shape');
    expect(propertyInput('第 1 层 HEX').value).toBe('#112233');
    expect(propertyInput('第 2 层 HEX').value).toBe('#dbeafe');
  });

  it('deletes one layer and keeps the remaining order', async () => {
    await startWithDocument('fill-delete-layer.json', multiFillDocument);
    await selectLayer('shape');

    await click(propertyControl('fill-remove-1')!);
    expect(propertyControl('fill-layer-2')).toBeNull();
    expect(propertyInput('第 1 层 HEX').value).toBe('#112233');
    expect(sceneFill('shape')).toBe('#112233');

    await clickButton('撤销');
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe');
    expect(propertyInput('第 2 层 HEX').value).toBe('#112233');
    expect(sceneFill('shape')).toEqual([
      '#112233',
      { type: 'solid', color: '#dbeafe', opacity: 0.5 },
    ]);
  });

  it('cancels a fill preview with Escape without leaving a stale draft', async () => {
    await startWithDocument('fill-escape.json', multiFillDocument);
    await selectLayer('shape');

    await setInput('第 1 层 HEX', '#ff0000');
    expect(sceneFill('shape')).toEqual([
      '#112233',
      { type: 'solid', color: '#ff0000', opacity: 0.5 },
    ]);

    await pressKey('第 1 层 HEX', 'Escape');
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe');
    expect(sceneFill('shape')).toEqual([
      '#112233',
      { type: 'solid', color: '#dbeafe', opacity: 0.5 },
    ]);
    expect(buttonByText('撤销').disabled).toBe(true);

    await click(propertyControl('fill-add')!);
    expect(propertyInput('第 1 层 HEX').value).toBe('#f3f4f6');
    expect(propertyInput('第 2 层 HEX').value).toBe('#dbeafe');
    expect(propertyInput('第 3 层 HEX').value).toBe('#112233');
  });

  it('keeps an invalid HEX out of the preview, history and saved file', async () => {
    const filePath = await startWithDocument('fill-invalid.json', {
      version: 2,
      children: [
        {
          id: 'shape',
          type: 'rectangle',
          width: 80,
          height: 40,
          fill: [{ type: 'color', color: '#112233' }],
        },
      ],
    });
    await selectLayer('shape');

    await setInput('第 1 层 HEX', 'not-a-color');
    expect(sceneFill('shape')).toBe('#112233');
    expect(buttonByText('撤销').disabled).toBe(true);
    expect(propertyInput('第 1 层 HEX').getAttribute('aria-invalid')).toBe(
      'true',
    );

    await blur('第 1 层 HEX');
    expect(propertyInput('第 1 层 HEX').value).toBe('#112233');
    await requestClose();

    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      fill: [{ type: 'color', color: '#112233' }],
    });
  });

  it('removes the last layer into no fill and restores it with undo', async () => {
    const filePath = await startWithDocument('fill-empty.json', {
      version: 2,
      children: [
        {
          id: 'shape',
          type: 'rectangle',
          width: 80,
          height: 40,
          fill: [{ type: 'color', color: '#112233' }],
        },
      ],
    });
    await selectLayer('shape');

    await click(propertyControl('fill-remove-1')!);
    expect(propertyControl('fill-layer-1')).toBeNull();
    expect(sceneFill('shape')).toBeUndefined();
    expect(buttonByText('撤销').disabled).toBe(false);

    await clickButton('撤销');
    expect(propertyInput('第 1 层 HEX').value).toBe('#112233');
    expect(sceneFill('shape')).toBe('#112233');

    await click(propertyControl('fill-remove-1')!);
    await requestClose();
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).not.toHaveProperty('fill');
  });
});

/** Re-renders the current app after reopening the saved file. */
async function pageReload(filePath: string, elementId = 'item'): Promise<void> {
  await openJson(filePath);
  await clickButton('打开设计稿');
  await selectLayer(elementId);
}
