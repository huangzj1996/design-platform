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
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-multi-property-'));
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

const multiDocument = {
  version: 2,
  children: [
    {
      id: 'card-a',
      type: 'rectangle',
      x: 10,
      y: 20,
      width: 80,
      height: 40,
      rotation: 15,
      opacity: 0.8,
      cornerRadius: 4,
      fill: [{ type: 'color', color: '#dbeafe' }],
    },
    {
      id: 'card-b',
      type: 'ellipse',
      x: 40,
      y: 60,
      width: 30,
      height: 30,
      opacity: 0.4,
      fill: [{ type: 'color', color: '#bfdbfe' }],
    },
    {
      id: 'caption',
      type: 'text',
      textStyle: {
        content: '原标题',
        fontSize: 14,
        fontWeight: 500,
      },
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
          id: 'auto-a',
          type: 'rectangle',
          width: 80,
          height: 40,
          opacity: 0.8,
        },
        {
          id: 'auto-b',
          type: 'ellipse',
          width: 40,
          height: 40,
          opacity: 0.5,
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

function layerItem(id: string): HTMLElement {
  const item = container.querySelector<HTMLElement>(`[data-layer-id="${id}"]`);
  if (item === null) {
    throw new Error(`Layer item ${id} not found`);
  }
  return item;
}

async function selectLayer(id: string, additive = false): Promise<void> {
  await act(async () => {
    layerRow(id).dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        ctrlKey: additive,
      }),
    );
  });
  await settle();
}

async function selectLayers(...ids: string[]): Promise<void> {
  for (const [index, id] of ids.entries()) {
    await selectLayer(id, index > 0);
  }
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

async function readSaved(filePath: string): Promise<{
  children: Array<Record<string, unknown>>;
}> {
  return JSON.parse(await readFile(filePath, 'utf8')) as {
    children: Array<Record<string, unknown>>;
  };
}

describe('multi-selection property inspector', () => {
  it('shows only common fields and marks differing values as mixed', async () => {
    await startWithDocument('mixed.json', multiDocument);
    await selectLayers('card-a', 'card-b');

    expect(layerItem('card-a').getAttribute('data-selected')).toBe('true');
    expect(layerItem('card-b').getAttribute('data-selected')).toBe('true');
    expect(container.textContent).toContain('2 个元素');

    expect(propertyControl('position-section')).not.toBeNull();
    expect(propertyControl('appearance-section')).not.toBeNull();
    expect(propertyControl('dimensions-section')).toBeNull();
    // Both rectangles declare a fill, so the shape group offers it too.
    expect(propertyControl('fill-section')).not.toBeNull();
    expect(propertyControl('text-section')).toBeNull();

    for (const label of ['X', 'Y', '旋转', '不透明度', '圆角']) {
      const input = propertyInput(label);
      expect(input.value).toBe('');
      expect(input.placeholder).toBe('混合');
    }
  });

  it('toggles the canvas selection with a modifier', async () => {
    await startWithDocument('canvas-multi.json', multiDocument);
    await act(async () => {
      canvas.engine?.tap('card-a');
    });
    await settle();
    await act(async () => {
      canvas.engine?.tap('card-b', true);
    });
    await settle();

    expect(layerItem('card-a').getAttribute('data-selected')).toBe('true');
    expect(layerItem('card-b').getAttribute('data-selected')).toBe('true');
    expect(container.textContent).toContain('2 个元素');
    expect(propertyInput('X').placeholder).toBe('混合');

    // A second additive tap on a selected element removes it again.
    await act(async () => {
      canvas.engine?.tap('card-b', true);
    });
    await settle();

    expect(layerItem('card-a').getAttribute('data-selected')).toBe('true');
    expect(layerItem('card-b').getAttribute('data-selected')).toBe('false');
    expect(propertyInput('X').value).toBe('10');
  });

  it('previews and commits one field on every element as one undo step', async () => {
    await startWithDocument('batch.json', multiDocument);
    await selectLayers('card-a', 'card-b');

    await setInput('X', '120');
    expect(sceneNode('card-a').box).toMatchObject({ x: 120, y: 20 });
    expect(sceneNode('card-b').box).toMatchObject({ x: 120, y: 60 });
    expect(buttonByText('撤销').disabled).toBe(true);

    // Every keystroke stays in the same draft, so the batch still commits as
    // exactly one history step.
    await setInput('X', '130');
    expect(sceneNode('card-a').box).toMatchObject({ x: 130 });
    expect(sceneNode('card-b').box).toMatchObject({ x: 130 });
    expect(buttonByText('撤销').disabled).toBe(true);

    await pressKey('X', 'Enter');
    expect(buttonByText('撤销').disabled).toBe(false);
    expect(propertyInput('X').value).toBe('130');
    expect(propertyInput('Y').placeholder).toBe('混合');

    await clickButton('撤销');
    expect(propertyInput('X').placeholder).toBe('混合');
    expect(sceneNode('card-a').box).toMatchObject({ x: 10, y: 20 });
    expect(sceneNode('card-b').box).toMatchObject({ x: 40, y: 60 });

    await clickButton('重做');
    expect(sceneNode('card-a').box).toMatchObject({ x: 130 });
    expect(sceneNode('card-b').box).toMatchObject({ x: 130 });
  });

  it('keeps each element fields and composite subfields after a batch edit', async () => {
    await startWithDocument('preserve.json', multiDocument);
    await selectLayers('card-a', 'caption');
    expect(propertyControl('text-section')).toBeNull();
    expect(propertyControl('icon-section')).toBeNull();

    await setInput('旋转', '45');
    await pressKey('旋转', 'Enter');

    expect(sceneNode('card-a').node).toMatchObject({ rotation: 45 });
    expect(sceneNode('caption').node).toMatchObject({ rotation: 45 });
    expect(propertyInput('X').placeholder).toBe('混合');
    expect(propertyInput('不透明度').placeholder).toBe('混合');
    expect(propertyInput('圆角').placeholder).toBe('混合');

    await requestClose();
    expect(confirmCloseCalls).toBe(1);
    const saved = await readSaved(path.join(directory, 'preserve.json'));
    expect(saved.children[0]).toMatchObject({
      id: 'card-a',
      x: 10,
      y: 20,
      rotation: 45,
      opacity: 0.8,
      cornerRadius: 4,
    });
    expect(saved.children[2]).toMatchObject({
      id: 'caption',
      type: 'text',
      rotation: 45,
      textStyle: { content: '原标题', fontSize: 14, fontWeight: 500 },
    });
    expect(saved.children[2]).not.toHaveProperty('x');
  });

  it('cancels a batch draft on Escape without history', async () => {
    await startWithDocument('batch-escape.json', multiDocument);
    await selectLayers('card-a', 'card-b');

    await setInput('X', '120');
    expect(sceneNode('card-a').box).toMatchObject({ x: 120 });
    await pressKey('X', 'Escape');

    expect(propertyInput('X').placeholder).toBe('混合');
    expect(sceneNode('card-a').box).toMatchObject({ x: 10 });
    expect(sceneNode('card-b').box).toMatchObject({ x: 40 });
    expect(buttonByText('撤销').disabled).toBe(true);
  });

  it('clears an optional field on every selected element and undoes both', async () => {
    await startWithDocument('batch-clear.json', multiDocument);
    await selectLayers('card-a', 'card-b');

    // A mixed field starts empty, so unify it before clearing it.
    await setInput('不透明度', '40');
    await pressKey('不透明度', 'Enter');
    await setInput('不透明度', '');
    await pressKey('不透明度', 'Enter');

    expect(propertyInput('不透明度').value).toBe('100');
    expect(buttonByText('撤销').disabled).toBe(false);

    await clickButton('撤销');
    expect(propertyInput('不透明度').value).toBe('40');
    expect(sceneNode('card-a').node).toMatchObject({ opacity: 0.4 });
    expect(sceneNode('card-b').node).toMatchObject({ opacity: 0.4 });

    await clickButton('撤销');
    expect(propertyInput('不透明度').placeholder).toBe('混合');
    expect(sceneNode('card-a').node).toMatchObject({ opacity: 0.8 });
    expect(sceneNode('card-b').node).toMatchObject({ opacity: 0.4 });
  });

  it('commits a pending batch draft before closing and saving', async () => {
    const filePath = await startWithDocument('batch-close.json', multiDocument);
    await selectLayers('card-a', 'card-b');

    await setInput('X', '120');
    await requestClose();

    expect(confirmCloseCalls).toBe(1);
    const saved = await readSaved(filePath);
    expect(saved.children[0]).toMatchObject({ id: 'card-a', x: 120 });
    expect(saved.children[1]).toMatchObject({ id: 'card-b', x: 120 });
  });

  it('edits common coordinates in one batch across auto-layout children', async () => {
    await startWithDocument('auto-layout-multi.json', autoLayoutDocument);
    await selectLayers('auto-a', 'auto-b');

    expect(propertyInput('X').disabled).toBe(false);
    expect(propertyInput('Y').disabled).toBe(false);
    expect(propertyControl('property-x-disabled-reason')).toBeNull();
    expect(propertyControl('property-y-disabled-reason')).toBeNull();

    await setInput('Y', '30');
    expect(sceneNode('auto-a').box.y).toBe(30);
    expect(sceneNode('auto-b').box.y).toBe(30);
    await pressKey('Y', 'Enter');
    await clickButton('撤销');
    expect(sceneNode('auto-a').box.y).toBe(16);
    expect(sceneNode('auto-b').box.y).toBe(64);
  });

  it('sets a selection with mixed width modes to fixed in one edit', async () => {
    await startWithDocument('mixed-width-modes.json', {
      version: 2,
      children: [
        { id: 'fixed', type: 'rectangle', width: 20.125, height: 10 },
        {
          id: 'parent',
          type: 'frame',
          x: 100,
          layout: 'none',
          width: 120.125,
          height: 80,
          children: [
            {
              id: 'fill',
              type: 'rectangle',
              width: 'fill_container',
              height: 10,
            },
            {
              id: 'hug',
              type: 'frame',
              width: 'fit_content',
              height: 10,
              children: [
                { id: 'item', type: 'rectangle', width: 35, height: 10 },
              ],
            },
          ],
        },
      ],
    });
    await selectLayers('fixed', 'fill', 'hug');
    const fillWidth = propertyInput('填充宽度');
    expect(fillWidth.indeterminate).toBe(true);
    expect(fillWidth.disabled).toBe(false);

    await act(async () => fillWidth.click());
    expect(propertyInput('宽度').disabled).toBe(false);
    expect(propertyInput('宽度').placeholder).toBe('混合');
    expect(sceneNode('fixed').box.width).toBe(20.13);
    expect(sceneNode('fill').box.width).toBe(120.13);
    expect(sceneNode('hug').box.width).toBe(35);
    await selectLayer('fixed');
    expect(propertyInput('宽度').value).toBe('20.125');
    await selectLayers('fixed', 'fill', 'hug');

    await clickButton('撤销');
    expect(propertyInput('填充宽度').indeterminate).toBe(true);
    expect(propertyInput('适应内容宽度').indeterminate).toBe(true);
  });

  it('shows common text typography and batches a field across texts', async () => {
    const filePath = await startWithDocument('text-multi.json', {
      version: 2,
      children: [
        {
          id: 'label-a',
          type: 'text',
          textStyle: {
            content: '甲',
            fontSize: 12,
            fontFamily: 'Arial',
            textAlign: 'left',
            letterSpacing: -1,
            textGrowth: 'fixed-width-height',
            width: 90,
            height: 48,
          },
        },
        {
          id: 'label-b',
          type: 'text',
          textStyle: {
            content: '乙',
            fontSize: 20,
            fontFamily: 'Inter',
            textAlign: 'right',
            letterSpacing: 2,
            verticalAlign: 'bottom',
            textGrowth: 'fixed-width-height',
            width: 90,
            height: 48,
          },
        },
      ],
    });
    await selectLayers('label-a', 'label-b');

    expect(propertyControl('property-group-text')).not.toBeNull();
    expect(propertyInput('字号').placeholder).toBe('混合');
    expect(
      propertyControl('property-fontFamily')?.querySelector('option:checked')
        ?.textContent,
    ).toBe('混合');
    const alignment = propertyControl('property-group-text')!.querySelector(
      '[aria-label="水平对齐"]',
    )!;
    expect(alignment.getAttribute('aria-description')).toBe('混合');
    expect(alignment.querySelector('[aria-pressed="true"]')).toBeNull();
    const center = alignment.querySelector<HTMLButtonElement>(
      'button[aria-label="水平居中"]',
    )!;

    await act(async () => center.click());
    expect(center.getAttribute('aria-pressed')).toBe('true');
    expect(sceneNode('label-a').node).toMatchObject({ textAlign: 'center' });
    expect(sceneNode('label-b').node).toMatchObject({ textAlign: 'center' });
    await clickButton('撤销');
    expect(alignment.getAttribute('aria-description')).toBe('混合');
    expect(sceneNode('label-a').node).toMatchObject({ textAlign: 'left' });
    expect(sceneNode('label-b').node).toMatchObject({ textAlign: 'right' });

    await setInput('字号', '18');
    expect(sceneNode('label-a').node).toMatchObject({ fontSize: 18 });
    expect(sceneNode('label-b').node).toMatchObject({ fontSize: 18 });
    await pressKey('字号', 'Enter');
    expect(buttonByText('撤销').disabled).toBe(false);

    await clickButton('撤销');
    expect(propertyInput('字号').placeholder).toBe('混合');
    expect(sceneNode('label-a').node).toMatchObject({ fontSize: 12 });
    expect(sceneNode('label-b').node).toMatchObject({ fontSize: 20 });

    expect(propertyInput('字间距').placeholder).toBe('混合');
    await setInput('字间距', '1.5');
    expect(sceneNode('label-a').node).toMatchObject({ letterSpacing: 1.5 });
    expect(sceneNode('label-b').node).toMatchObject({ letterSpacing: 1.5 });
    await pressKey('字间距', 'Enter');
    await clickButton('撤销');
    expect(propertyInput('字间距').placeholder).toBe('混合');
    expect(sceneNode('label-a').node).toMatchObject({ letterSpacing: -1 });
    expect(sceneNode('label-b').node).toMatchObject({ letterSpacing: 2 });

    const vertical = propertyControl('property-group-text')!.querySelector(
      '[aria-label="垂直对齐"]',
    )!;
    expect(vertical.getAttribute('aria-description')).toBe('混合');
    const middle = vertical.querySelector<HTMLButtonElement>(
      'button[aria-label="垂直居中"]',
    )!;
    await act(async () => middle.click());
    expect(sceneNode('label-a').node).toMatchObject({
      verticalAlign: 'middle',
    });
    expect(sceneNode('label-b').node).toMatchObject({
      verticalAlign: 'middle',
    });
    await clickButton('撤销');
    expect(vertical.getAttribute('aria-description')).toBe('混合');
    expect(sceneNode('label-a').node).toMatchObject({ verticalAlign: 'top' });
    expect(sceneNode('label-b').node).toMatchObject({
      verticalAlign: 'bottom',
    });

    await requestClose();
    const saved = await readSaved(filePath);
    expect(saved.children).toMatchObject([
      { id: 'label-a', textStyle: { fontSize: 12 } },
      { id: 'label-b', textStyle: { fontSize: 20 } },
    ]);
  });

  it('restores each element original values when undo follows a batch save', async () => {
    const filePath = await startWithDocument('batch-save.json', multiDocument);
    await selectLayers('card-a', 'card-b');

    await setInput('X', '120');
    await pressKey('X', 'Enter');
    await setInput('旋转', '30');
    await pressKey('旋转', 'Enter');
    await requestClose();

    const saved = await readSaved(filePath);
    expect(saved.children[0]).toMatchObject({
      id: 'card-a',
      x: 120,
      rotation: 30,
      y: 20,
      opacity: 0.8,
    });
    expect(saved.children[1]).toMatchObject({
      id: 'card-b',
      x: 120,
      rotation: 30,
      y: 60,
      opacity: 0.4,
    });

    await openJson(filePath);
    await clickButton('打开设计稿');
    await selectLayers('card-a', 'card-b');
    expect(propertyInput('X').value).toBe('120');
    expect(propertyInput('旋转').value).toBe('30');
    expect(propertyInput('Y').placeholder).toBe('混合');
  });
});
