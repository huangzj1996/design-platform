// @vitest-environment jsdom

import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fireEvent, screen, waitFor } from '@testing-library/react';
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
  vi,
} from 'vitest';
import type { ResolvedShaderUniforms } from '@design-ai/editor-core';
import { App, type AppProps } from '../src/electron-render/App';
import {
  copyImageAsset,
  loadImageAssets,
} from '../src/electron-main/image-assets';
import { loadShaderAssets } from '../src/electron-main/shader-assets';
import { readDesignFile } from '../src/electron-main/read-design-file';
import { DesignFileSaver } from '../src/electron-main/save-design-file';
import type {
  OpenDesignFileResult,
  SaveDesignFileInput,
  SaveDesignFileResult,
} from '../src/electron-preload/contract';
import {
  editCanvasText,
  findSceneNode,
  hasSceneNode,
  openCanvasTextEditor,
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

const needsScrollIntoView =
  typeof HTMLElement.prototype.scrollIntoView !== 'function';

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  if (needsScrollIntoView) {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: () => {},
    });
  }
});

afterAll(() => {
  delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;
  if (needsScrollIntoView) {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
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
      padding: [16, 12, 16, 12],
      gap: 8,
      children: [
        {
          id: 'auto-item',
          type: 'rectangle',
          x: 100,
          y: 200,
          width: 80,
          height: 40,
        },
        { id: 'auto-next', type: 'rectangle', width: 20, height: 20 },
      ],
    },
  ],
};

const layoutDocument = {
  version: 2,
  children: [
    {
      id: 'board',
      type: 'frame',
      layout: 'vertical',
      width: 300,
      height: 200,
      padding: [10, 20, 30, 40],
      gap: 8,
      children: [
        { id: 'auto-item', type: 'rectangle', width: 80, height: 40 },
        {
          id: 'auto-fill',
          type: 'rectangle',
          width: 'fill_container',
          height: 20,
        },
      ],
    },
    {
      id: 'empty',
      type: 'frame',
      layout: 'vertical',
      x: 0,
      y: 240,
      width: 50,
      height: 50,
    },
  ],
};

const sizeModeDocument = {
  version: 2,
  children: [
    {
      id: 'hug',
      type: 'frame',
      layout: 'vertical',
      width: 100,
      height: 80,
      children: [{ id: 'hug-child', type: 'rectangle', width: 30, height: 20 }],
    },
    {
      id: 'fill-parent',
      type: 'frame',
      x: 200,
      layout: 'vertical',
      width: 120,
      height: 80,
      children: [
        { id: 'fill-child', type: 'rectangle', width: 10, height: 10 },
      ],
    },
  ],
};

const textDimensionDocument = {
  version: 2,
  children: [
    {
      id: 'fixed-title',
      type: 'text',
      textStyle: {
        content: '标题',
        textGrowth: 'fixed-width',
        width: 100,
        height: 90,
        fontSize: 16,
      },
    },
    {
      id: 'auto-title',
      type: 'text',
      x: 0,
      y: 50,
      textStyle: { content: '自动', fontSize: 16 },
    },
  ],
};

const textTypographyDocument = {
  version: 2,
  children: [
    {
      id: 'title',
      type: 'text',
      textStyle: {
        content: '标题',
        fontFamily: 'Georgia',
        fontSize: 20,
        fontWeight: 600,
        lineHeight: 1.5,
        textAlign: 'center',
        textGrowth: 'fixed-width',
        width: 120,
      },
    },
    {
      id: 'plain',
      type: 'text',
      x: 0,
      y: 40,
      textStyle: { content: '纯文本' },
    },
    { id: 'box', type: 'rectangle', x: 200, width: 20, height: 20 },
  ],
};

const autoGrowthDocument = {
  version: 2,
  children: [
    {
      id: 'grow',
      type: 'text',
      textStyle: { content: '自适应标题', fontSize: 16 },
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

interface RenderOptions {
  saveDelayMs?: number;
  chooseImageAsset?: AppProps['chooseImageAsset'];
  loadImageAssets?: AppProps['loadImageAssets'];
  loadShaderAssets?: AppProps['loadShaderAssets'];
  renderShaderFill?: AppProps['renderShaderFill'];
}

async function renderApp({
  saveDelayMs,
  chooseImageAsset,
  loadImageAssets,
  loadShaderAssets,
  renderShaderFill,
}: RenderOptions = {}): Promise<void> {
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
        chooseImageAsset={chooseImageAsset}
        loadImageAssets={loadImageAssets}
        loadShaderAssets={loadShaderAssets}
        renderShaderFill={renderShaderFill}
      />,
    );
  });
}

async function startWithDocument(
  name: string,
  document: unknown,
  options: RenderOptions = {},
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
  const input =
    container.querySelector<HTMLInputElement>(
      `[data-testid="property-panel"] input[aria-label="${label}"]`,
    ) ??
    document.body.querySelector<HTMLInputElement>(
      `:is([data-testid="fill-picker"], [data-testid="shadow-settings"], [data-testid="blur-settings"], [aria-label="外阴影颜色选择器"]) input[aria-label="${label}"]`,
    );
  if (input === null) {
    throw new Error(`Property input "${label}" not found`);
  }
  return input;
}

function propertySelect(label: string): HTMLSelectElement {
  const select = container.querySelector<HTMLSelectElement>(
    `[data-testid="property-panel"] select[aria-label="${label}"]`,
  );
  if (select === null) {
    throw new Error(`Property select "${label}" not found`);
  }
  return select;
}

/** Sets a controlled input or select value through React's native setter. */
async function setNativeValue(
  element: HTMLInputElement | HTMLSelectElement,
  value: string,
  eventType: 'input' | 'change',
): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(element) as object,
      'value',
    )?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event(eventType, { bubbles: true }));
  });
  await settle(3);
}

async function selectOption(label: string, value: string): Promise<void> {
  await setNativeValue(propertySelect(label), value, 'change');
}

function propertyControl(testId: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

async function setInput(label: string, value: string): Promise<void> {
  await setNativeValue(propertyInput(label), value, 'input');
}

/** Dispatches a cancelable keydown on a property field and returns it. */
async function pressKey(
  label: string,
  key: string,
  options: KeyboardEventInit = {},
): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  await act(async () => {
    propertyInput(label).dispatchEvent(event);
  });
  await settle(3);
  return event;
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

async function reopenAfterClose(filePath: string, options: RenderOptions = {}) {
  expect(confirmCloseCalls).toBe(1);
  await act(async () => root.unmount());
  await openJson(filePath);
  await renderApp(options);
  await clickButton('打开设计稿');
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

describe('effects inspector', () => {
  it('opens shared shadow settings from the add menu', async () => {
    await startWithDocument('effects.json', propertyDocument);
    await selectLayer('item');

    const add = propertyControl('effects-add')!;
    expect(propertyControl('effect-row-0')).toBeNull();
    await click(add);
    const menu = document.body.querySelector('[aria-label="添加效果类型"]')!;
    const menuItems = Array.from(menu.querySelectorAll('button'));
    expect(menuItems.map((button) => button.textContent)).toEqual([
      '外阴影',
      '内阴影',
      '图层模糊',
      '背景模糊',
      '着色器',
    ]);
    await click(menuItems[0]);
    expect(propertyControl('effect-row-0')?.textContent).toBe('外阴影');
    expect(
      document.body.querySelector('[aria-label="外阴影设置"]'),
    ).not.toBeNull();
    expect(sceneNode('item').node.shadow).toEqual([
      { color: '#00000040', x: 0, y: 4, blur: 4 },
    ]);

    await click(add);
    await click(
      document.body.querySelector('[aria-label="添加效果类型"]')!.children[1],
    );
    expect(
      document.body.querySelector('[aria-label="内阴影设置"]'),
    ).not.toBeNull();
    expect(propertyControl('effect-row-0')?.textContent).toBe('内阴影');
    await click(propertyControl('effect-row-1')!.querySelector('button')!);
    expect(document.body.querySelector('[aria-label="内阴影设置"]')).toBeNull();
    expect(
      document.body.querySelector('[aria-label="外阴影设置"]'),
    ).not.toBeNull();
  });

  it('edits both blur radii, undoes removal, and reopens the saved effects', async () => {
    const filePath = await startWithDocument(
      'blur-effects.json',
      propertyDocument,
    );
    await selectLayer('item');

    const blurTypes = [
      { name: '图层模糊', type: 'layer_blur', radius: 16 },
      { name: '背景模糊', type: 'background_blur', radius: 22.5 },
    ] as const;
    for (const { name, type, radius } of blurTypes) {
      const label = `${name}半径`;
      await click(propertyControl('effects-add')!);
      const menu = document.body.querySelector('[aria-label="添加效果类型"]')!;
      await click(
        Array.from(menu.querySelectorAll('button')).find(
          (button) => button.textContent === name,
        )!,
      );
      expect(propertyInput(label).value).toBe('10');

      await setInput(label, '14');
      expect(sceneNode('item').element.effect).toContainEqual({
        type,
        radius: 14,
      });
      await pressKey(label, 'Escape');
      expect(propertyInput(label).value).toBe('10');

      await setInput(label, String(radius));
      await pressKey(label, 'Enter');
      await click(propertyControl('effect-row-0')!.querySelector('button')!);
    }

    await click(document.body.querySelector('[aria-label="删除背景模糊"]')!);
    expect(sceneNode('item').element.effect).toEqual([
      { type: 'layer_blur', radius: 16 },
    ]);
    await clickButton('撤销');
    await requestClose();

    const savedEffects = blurTypes.map(({ type, radius }) => ({
      type,
      radius,
    }));
    expect(savedItem(await readSaved(filePath))).toMatchObject({
      effect: savedEffects,
    });
    await pageReload(filePath, 'item');
    expect(sceneNode('item').element.effect).toEqual(savedEffects);
    for (const [index, { name, radius }] of [...blurTypes]
      .reverse()
      .entries()) {
      const row = propertyControl(`effect-row-${index}`)!;
      expect(row.textContent).toBe(name);
      await click(row.querySelector('button')!);
      expect(propertyInput(`${name}半径`).value).toBe(String(radius));
      await click(row.querySelector('button')!);
    }
  });

  it('reorders effect rows by dragging, saves the paint order and undoes the move', async () => {
    const bottom = { type: 'layer_blur', radius: 7 };
    const top = {
      type: 'drop_shadow',
      color: '#112233',
      offsetX: 0,
      offsetY: 4,
      blurRadius: 8,
    };
    const filePath = await startWithDocument('effect-order.json', {
      ...propertyDocument,
      children: [{ ...propertyDocument.children[0], effect: [bottom, top] }],
    });
    await selectLayer('item');

    const first = propertyControl('effect-row-0')!;
    const second = propertyControl('effect-row-1')!;
    expect(first.textContent).toBe('外阴影');
    expect(second.textContent).toBe('图层模糊');
    const dataTransfer = {
      effectAllowed: 'none',
      dropEffect: 'none',
      setData: vi.fn(),
    };
    vi.spyOn(second, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 100, 210, 32),
    );
    const drag = async (target: HTMLElement, type: string, clientY: number) => {
      await act(async () => {
        const event = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          clientY,
        });
        Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
        target.dispatchEvent(event);
      });
    };

    const grip = propertyControl('effect-grip-0')!;
    await drag(grip, 'dragstart', 76);
    await drag(second, 'dragover', 104);
    expect(propertyControl('effect-drop-before')).not.toBeNull();
    await drag(second, 'drop', 104);
    expect(buttonByText('撤销').disabled).toBe(true);

    await drag(grip, 'dragstart', 76);
    await drag(second, 'dragover', 124);
    expect(propertyControl('effect-drop-after')).not.toBeNull();
    await drag(second, 'drop', 124);
    expect(propertyControl('effect-drop-after')).toBeNull();
    expect(propertyControl('effect-row-0')?.textContent).toBe('图层模糊');
    expect(sceneNode('item').element.effect).toEqual([top, bottom]);

    await clickButton('撤销');
    expect(sceneNode('item').element.effect).toEqual([bottom, top]);
    await clickButton('重做');
    await requestClose();
    expect(savedItem(await readSaved(filePath))).toMatchObject({
      effect: [top, bottom],
    });
  });

  it('replaces a row with defaults and prevents duplicate blur types in both menus', async () => {
    const layer = { type: 'layer_blur', radius: 24 };
    const background = { type: 'background_blur', radius: 32 };
    await startWithDocument('effect-types.json', {
      ...propertyDocument,
      children: [
        { ...propertyDocument.children[0], effect: [layer, background] },
      ],
    });
    await selectLayer('item');

    const option = (menuLabel: string, name: string) =>
      Array.from(
        document.body.querySelectorAll<HTMLButtonElement>(
          `[aria-label="${menuLabel}"] button`,
        ),
      ).find((button) => button.textContent === name)!;
    const add = propertyControl('effects-add')!;
    const first = propertyControl('effect-row-0')!;
    await click(add);
    expect(option('添加效果类型', '图层模糊').disabled).toBe(true);
    expect(option('添加效果类型', '背景模糊').disabled).toBe(true);
    await click(add);

    await click(first.querySelector('button')!);
    await click(
      document.body.querySelector('[aria-label="切换背景模糊类型"]')!,
    );
    expect(option('切换效果类型', '图层模糊').disabled).toBe(true);
    await click(option('切换效果类型', '内阴影'));
    const shadow = {
      type: 'inner_shadow',
      color: '#00000040',
      offsetX: 0,
      offsetY: 4,
      blurRadius: 4,
    };
    expect(sceneNode('item').element.effect).toEqual([layer, shadow]);
    expect(propertyInput('阴影模糊').value).toBe('4');

    await click(document.body.querySelector('[aria-label="切换内阴影类型"]')!);
    await click(option('切换效果类型', '背景模糊'));
    expect(sceneNode('item').element.effect).toEqual([
      layer,
      { ...background, radius: 10 },
    ]);
    expect(propertyInput('背景模糊半径').value).toBe('10');
    await clickButton('撤销');
    expect(sceneNode('item').element.effect).toEqual([layer, shadow]);
    await clickButton('撤销');
    expect(sceneNode('item').element.effect).toEqual([layer, background]);
  });

  it('links outer shadow opacity between the color picker and the settings', async () => {
    await startWithDocument('outer-shadow-picker.json', propertyDocument);
    await selectLayer('item');
    await click(propertyControl('effects-add')!);
    await click(
      document.body.querySelector('[aria-label="添加效果类型"] button')!,
    );
    const swatch = document.body.querySelector(
      'button[aria-label="选择外阴影颜色"]',
    )!;
    await click(swatch);

    const sliderLabel = '阴影颜色透明度滑块';
    const opacityLabel = '阴影不透明度';
    expect(propertyInput(sliderLabel).value).toBe('25');

    await act(async () => propertyInput(opacityLabel).focus());
    await setInput(opacityLabel, '60');
    expect(propertyInput(sliderLabel).value).toBe('60');
    expect(propertyInput('颜色透明度').value).toBe('0.6');
    await pressKey(opacityLabel, 'Enter');

    await setInput(sliderLabel, '40');
    expect(propertyInput(opacityLabel).value).toBe('40');
    expect(sceneNode('item').node.shadow).toMatchObject([
      { color: '#00000066' },
    ]);
    await act(async () => {
      propertyInput(sliderLabel).dispatchEvent(
        new Event('change', { bubbles: true }),
      );
    });

    await setInput('颜色透明度', '0.8');
    expect(propertyInput(opacityLabel).value).toBe('80');
    await pressKey('颜色透明度', 'Escape');
    expect(propertyInput(opacityLabel).value).toBe('40');

    await setInput('红色通道', '64');
    expect(propertyInput('阴影颜色').value).toBe('400000');
    await pressKey('红色通道', 'Enter');
    expect(sceneNode('item').node.shadow).toMatchObject([
      { color: '#40000066' },
    ]);
    await clickButton('撤销');
    await clickButton('撤销');
    expect(propertyInput(opacityLabel).value).toBe('60');
    expect(propertyInput(sliderLabel).value).toBe('60');

    await setInput(opacityLabel, '20');
    expect(propertyInput(sliderLabel).value).toBe('20');
    await pressKey(opacityLabel, 'Escape');
    expect(propertyInput(sliderLabel).value).toBe('60');

    await click(swatch);
    expect(
      document.body.querySelector('[aria-label="外阴影颜色选择器"]'),
    ).toBeNull();
    await click(
      document.body.querySelector('button[aria-label="打开外阴影颜色选择器"]')!,
    );
    expect(propertyInput(sliderLabel).value).toBe('60');
  });

  it('previews and saves inner shadow edits, and undoes visibility and removal', async () => {
    const filePath = await startWithDocument('shadow-edit.json', {
      ...propertyDocument,
      children: [
        {
          ...propertyDocument.children[0],
          effect: [{ type: 'layer_blur', radius: 7 }],
        },
      ],
    });
    await selectLayer('item');
    await click(propertyControl('effects-add')!);
    await click(
      document.body.querySelector('[aria-label="添加效果类型"]')!.children[1],
    );
    const row = propertyControl('effect-row-0')!;
    const settings = document.body.querySelector('[aria-label="内阴影设置"]')!;
    expect(settings).not.toBeNull();

    await setInput('阴影 X 偏移', '-8');
    expect(sceneNode('item').node.innerShadow).toEqual([
      { color: '#00000040', x: -8, y: 4, blur: 4 },
    ]);
    await pressKey('阴影 X 偏移', 'Escape');
    expect(propertyInput('阴影 X 偏移').value).toBe('0');

    for (const [label, value] of [
      ['阴影颜色', '224466'],
      ['阴影不透明度', '60'],
      ['阴影 X 偏移', '-5'],
      ['阴影 Y 偏移', '9'],
      ['阴影模糊', '12'],
    ]) {
      await setInput(label, value);
      await pressKey(label, 'Enter');
    }
    const paint = { color: '#22446699', x: -5, y: 9, blur: 12 };
    expect(sceneNode('item').node.innerShadow).toEqual([paint]);
    await click(row.querySelector('button')!);

    await click(row.querySelector('[aria-label="隐藏内阴影"]')!);
    expect(sceneNode('item').node.innerShadow).toBeUndefined();
    await clickButton('撤销');
    expect(sceneNode('item').node.innerShadow).toEqual([paint]);
    await click(row.querySelector('[aria-label="删除内阴影"]')!);
    expect(propertyControl('effect-row-1')).toBeNull();
    await clickButton('撤销');
    expect(sceneNode('item').node.innerShadow).toEqual([paint]);
    await click(
      propertyControl('effect-row-0')!.querySelector(
        '[aria-label="隐藏内阴影"]',
      )!,
    );
    await requestClose();

    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      effect: [
        { type: 'layer_blur', radius: 7 },
        {
          type: 'inner_shadow',
          enabled: false,
          color: '#22446699',
          offsetX: -5,
          offsetY: 9,
          blurRadius: 12,
        },
      ],
    });
    await pageReload(filePath, 'item');
    expect(sceneNode('item').node.innerShadow).toBeUndefined();
    const restored = propertyControl('effect-row-0')!;
    await click(restored.querySelector('[aria-label="显示内阴影"]')!);
    expect(sceneNode('item').node.innerShadow).toEqual([paint]);
    await click(restored.querySelector('button')!);
    expect(propertyInput('阴影模糊').value).toBe('12');
  });
});

describe('config-driven property inspector', () => {
  it('edits individual corners in canvas order and undoes the edit', async () => {
    await startWithDocument('corners.json', propertyDocument);
    await selectLayer('item');

    const toggle = propertyControl('property-cornerRadius-toggle')!;
    await act(async () => toggle.focus());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      '单独编辑各角',
    );
    await click(toggle);
    expect(propertyInput('左下圆角').value).toBe('6');

    await setInput('左下圆角', '12');
    expect(sceneNode('item').node.cornerRadius).toEqual([6, 6, 6, 12]);
    await pressKey('左下圆角', 'Enter');
    expect(propertyInput('圆角').placeholder).toBe('混合');

    await click(toggle);
    expect(propertyControl('property-cornerRadius-bottomLeft')).toBeNull();
    expect(propertyInput('圆角').placeholder).toBe('混合');
    await clickButton('撤销');
    expect(propertyInput('圆角').value).toBe('6');
    expect(sceneNode('item').node.cornerRadius).toBe(6);
  });

  it('toggles clipping and saves hidden elements without leaving a gap in auto layout', async () => {
    const filePath = await startWithDocument('visibility.json', {
      version: 2,
      children: [
        {
          id: 'board',
          type: 'frame',
          layout: 'vertical',
          width: 300,
          height: 200,
          padding: 16,
          gap: 8,
          children: [
            { id: 'auto-item', type: 'rectangle', width: 80, height: 40 },
            { id: 'auto-next', type: 'rectangle', width: 20, height: 20 },
          ],
        },
      ],
    });
    await selectLayer('board');
    await click(propertyInput('裁剪内容'));
    expect(sceneNode('board')).toMatchObject({ clips: true });

    await selectLayer('auto-item');
    expect(sceneNode('auto-next').box.y).toBe(64);
    await click(propertyControl('property-enabled')!);
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'auto-item')).toBe(false);
    expect(sceneNode('auto-next').box.y).toBe(16);
    expect(layerRow('auto-item')).toBeDefined();
    expect(
      propertyControl('property-enabled')?.getAttribute('aria-label'),
    ).toBe('显示元素');

    await requestClose();
    expect(savedItem(await readSaved(filePath))).toMatchObject({
      clip: true,
      children: [{ id: 'auto-item', enabled: false }, { id: 'auto-next' }],
    });
    await openJson(filePath);
    await selectLayer('auto-item');
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'auto-item')).toBe(false);
    await click(propertyControl('property-enabled')!);
    expect(sceneNode('auto-next').box.y).toBe(64);
    await clickButton('撤销');
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'auto-item')).toBe(false);
  });

  it('switches between polygon sides and editable ellipse arcs', async () => {
    const filePath = await startWithDocument('shape-appearance.json', {
      version: 2,
      children: [
        { id: 'polygon', type: 'polygon', width: 60, height: 40 },
        { id: 'ellipse', type: 'ellipse', width: 60, height: 40 },
        {
          id: 'icon',
          type: 'icon',
          width: 20,
          height: 20,
          library: 'lucide',
          icon: 'star',
        },
      ],
    });
    await selectLayer('polygon');
    const sides = propertyInput('边数');
    expect(sides.closest('[data-property-group="appearance"]')).not.toBeNull();
    await setInput('边数', '5');
    await pressKey('边数', 'Enter');
    expect(sceneNode('polygon').node).toMatchObject({ sides: 5 });
    expect(propertyControl('property-startAngle')).toBeNull();

    await selectLayer('ellipse');
    expect(propertyControl('property-sides')).toBeNull();
    expect(propertyControl('property-clip')).toBeNull();
    expect(propertyControl('property-cornerRadius-toggle')).toBeNull();
    expect(propertyInput('起始角').value).toBe('0');
    expect(propertyInput('结束角').value).toBe('360');

    await setInput('起始角', '40');
    await pressKey('起始角', 'Enter');
    await setInput('结束角', '286');
    await pressKey('结束角', 'Enter');
    await setInput('内半径', '24');
    expect(sceneNode('ellipse').node).toMatchObject({
      startAngle: 40,
      endAngle: 286,
      innerRadius: 0.24,
    });
    await pressKey('内半径', 'Enter');

    await requestClose();
    expect((await readSaved(filePath)).children).toMatchObject([
      { id: 'polygon', sides: 5 },
      { id: 'ellipse', startAngle: 40, endAngle: 286, innerRadius: 0.24 },
      { id: 'icon' },
    ]);
    await clickButton('撤销');
    expect(propertyInput('内半径').value).toBe('0');

    await selectLayer('icon');
    expect(propertyControl('property-cornerRadius')).toBeNull();
    expect(propertyControl('property-startAngle')).toBeNull();
  });

  it('shows defaults with units without writing or adding history', async () => {
    await startWithDocument('defaults.json', defaultsDocument);
    await selectLayer('default-item');

    expect(propertyInput('X').value).toBe('0');
    expect(propertyInput('Y').value).toBe('0');
    expect(propertyInput('旋转').value).toBe('0');
    expect(propertyInput('不透明度').value).toBe('100');
    expect(propertyInput('圆角').value).toBe('0');
    expect(propertyControl('appearance-section')?.textContent).not.toContain(
      '默认',
    );
    expect(propertyControl('position-section')?.textContent).not.toContain(
      '默认',
    );
    for (const axis of ['X', 'Y']) {
      const field = propertyInput(axis);
      await act(async () => field.focus());
      expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
        `${axis}（px）`,
      );
      await act(async () => field.blur());
    }
    expect(propertyControl('position-section')?.textContent).toContain('0°');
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

  it('restores an invalid draft on blur, prompts and saves nothing', async () => {
    const filePath = await startWithDocument(
      'invalid-blur.json',
      propertyDocument,
    );
    await selectLayer('item');

    await setInput('不透明度', '120');
    expect(propertyControl('property-opacity-invalid')).not.toBeNull();

    await blur('不透明度');

    expect(propertyInput('不透明度').value).toBe('80');
    expect(propertyControl('property-opacity-invalid')).toBeNull();
    expect(
      container.querySelector('[data-testid="input-notice"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain('输入无效');
    expect(buttonByText('撤销').disabled).toBe(true);

    await requestClose();
    expect(writeLog).toHaveLength(0);
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({ opacity: 0.8 });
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

  it('edits auto-layout coordinates and restores them across undo and reopening', async () => {
    const filePath = await startWithDocument(
      'auto-layout.json',
      autoLayoutDocument,
    );
    await selectLayer('auto-item');

    for (const [axis, value] of [
      ['X', '12'],
      ['Y', '16'],
    ]) {
      const input = propertyInput(axis);
      expect(input.disabled).toBe(false);
      expect(input.value).toBe(value);
      expect(
        propertyControl(`property-${axis.toLowerCase()}-disabled-reason`),
      ).toBeNull();
    }

    await setInput('X', '12');
    await pressKey('X', 'Enter');
    expect(buttonByText('撤销').disabled).toBe(true);

    await setInput('X', '-5');
    expect(sceneNode('auto-item').box).toMatchObject({ x: -5, y: 16 });
    expect(sceneNode('auto-next').box).toMatchObject({ x: 12, y: 64 });
    await pressKey('X', 'Enter');
    await setInput('Y', '30');
    expect(sceneNode('auto-item').box).toMatchObject({ x: -5, y: 30 });
    await pressKey('Y', 'Escape');
    expect(sceneNode('auto-item').box).toMatchObject({ x: -5, y: 16 });
    await setInput('Y', '30');
    await pressKey('Y', 'Enter');
    await clickButton('撤销');
    expect(propertyInput('Y').value).toBe('16');
    await clickButton('重做');
    expect(propertyInput('Y').value).toBe('30');

    await setInput('Y', '');
    await pressKey('Y', 'Enter');
    expect(sceneNode('auto-item').box).toMatchObject({ x: -5, y: 16 });
    await clickButton('撤销');

    await requestClose();
    const saved = await readSaved(filePath);
    expect(saved.children).toMatchObject([
      {
        children: [
          { id: 'auto-item', x: 100, y: 200, layoutOffset: { x: -17, y: 14 } },
          { id: 'auto-next' },
        ],
      },
    ]);

    await openJson(filePath);
    await clickButton('打开设计稿');
    await selectLayer('auto-item');
    expect(propertyInput('X').value).toBe('-5');
    expect(propertyInput('Y').value).toBe('30');
    expect(sceneNode('auto-item').box).toMatchObject({ x: -5, y: 30 });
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
    const saving = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    saveDesignFile = async (input) => {
      saving.resolve();
      await resume.promise;
      return saver.save(input);
    };

    const filePath = await startWithDocument(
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
    await editCanvasText(canvas, container, 'caption', '已提交文案');
    // Keep the text save in flight until X is previewed.
    await act(async () => saving.promise);
    await selectLayer('item');
    await setInput('X', '120');

    resume.resolve();
    await waitFor(() => expect(writeLog.length).toBeGreaterThan(0));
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
    await waitFor(async () => {
      expect(savedItem(await readSaved(filePath))).toMatchObject({
        id: 'item',
        x: 120,
      });
    });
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

describe('stroke inspector', () => {
  function strokeButton(label: string): HTMLButtonElement {
    const button = propertyControl(
      'stroke-section',
    )?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    if (!button) throw new Error(`Stroke control "${label}" not found`);
    return button;
  }

  async function chooseStrokeOption(
    label: string,
    value: string,
    choices?: string[],
  ): Promise<void> {
    const trigger = strokeButton(label);
    const keydown = (key: string) =>
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    await act(async () => {
      trigger.focus();
      trigger.dispatchEvent(keydown('ArrowDown'));
    });
    const listbox = document.getElementById(
      trigger.getAttribute('aria-controls') ?? '',
    );
    const options = Array.from(
      listbox?.querySelectorAll<HTMLElement>('[role="option"]') ?? [],
    );
    if (choices !== undefined) {
      expect(options.map((option) => option.textContent?.trim())).toEqual(
        choices,
      );
    }
    const option = options.find(
      (option) => option.textContent?.trim() === value,
    );
    if (!option) throw new Error(`Stroke option "${value}" not found`);
    await act(async () => {
      option.focus();
      option.dispatchEvent(keydown('Enter'));
    });
    await settle(3);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  }

  it('adds, edits, hides and removes a stroke with reversible canvas changes', async () => {
    await startWithDocument('stroke.json', propertyDocument);
    await selectLayer('item');
    expect(propertyControl('stroke-section')?.textContent).toBe('描边');

    await click(strokeButton('添加描边'));
    expect(propertyInput('描边颜色').value).toBe('E6E6E6');
    expect(strokeButton('描边位置').textContent).toBe('内部');
    expect(sceneNode('item').node.stroke).toBe('#e6e6e6');

    await setInput('描边颜色', '123456');
    expect(sceneNode('item').node.stroke).toBe('#123456');
    await pressKey('描边颜色', 'Enter');
    await setInput('描边粗细', '3');
    await pressKey('描边粗细', 'Enter');
    await chooseStrokeOption('描边位置', '外部', ['居中', '内部', '外部']);
    await chooseStrokeOption('描边连接', '斜角');
    await chooseStrokeOption('描边端点', '方头');
    await setInput('描边不透明度', '50');
    await pressKey('描边不透明度', 'Enter');
    expect(sceneNode('item').node).toMatchObject({
      fill: '#dbeafe',
      stroke: { opacity: 0.5 },
      strokeWidth: 3,
      strokeAlign: 'outside',
      strokeJoin: 'bevel',
      strokeCap: 'square',
    });

    await click(strokeButton('隐藏描边'));
    expect(sceneNode('item').node.stroke).toBeUndefined();
    expect(propertyInput('描边颜色').value).toBe('123456');
    await click(strokeButton('显示描边'));
    expect(sceneNode('item').node.stroke).toMatchObject({ opacity: 0.5 });
    await click(strokeButton('移除描边'));
    expect(sceneNode('item').node.stroke).toBeUndefined();
    await clickButton('撤销');
    expect(sceneNode('item').node.stroke).toMatchObject({ opacity: 0.5 });
    expect(propertyInput('描边粗细').value).toBe('3');
  });

  it('opens the stroke picker and commits a color change as one undo step', async () => {
    await startWithDocument('stroke-color-picker.json', propertyDocument);
    await selectLayer('item');
    await click(strokeButton('添加描边'));

    const swatch = strokeButton('选择描边颜色');
    await click(swatch);
    const picker = document.body.querySelector(
      '[role="dialog"][aria-label="描边颜色选择器"]',
    );
    const red = picker?.querySelector<HTMLInputElement>(
      'input[aria-label="红色通道"]',
    );
    expect(red?.value).toBe('230');
    await act(async () => red!.focus());

    await setNativeValue(red!, '18', 'input');
    expect(sceneNode('item').node.stroke).toBe('#12e6e6');
    expect(propertyInput('描边颜色').value).toBe('12E6E6');
    await act(async () => {
      red!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await click(swatch);
    expect(
      document.body.querySelector(
        '[role="dialog"][aria-label="描边颜色选择器"]',
      ),
    ).toBeNull();
    await clickButton('撤销');
    expect(sceneNode('item').node.stroke).toBe('#e6e6e6');
    expect(propertyInput('描边颜色').value).toBe('E6E6E6');
  });

  it('links the picker transparency and stroke opacity in both directions', async () => {
    await startWithDocument('stroke-opacity-picker.json', propertyDocument);
    await selectLayer('item');
    await click(strokeButton('添加描边'));

    await setInput('描边不透明度', '65.5');
    await pressKey('描边不透明度', 'Enter');
    await click(strokeButton('选择描边颜色'));
    const picker = document.body.querySelector(
      '[role="dialog"][aria-label="描边颜色选择器"]',
    );
    const slider = picker?.querySelector<HTMLInputElement>(
      'input[aria-label="描边颜色透明度滑块"]',
    );
    const alpha = picker?.querySelector<HTMLInputElement>(
      'input[aria-label="颜色透明度"]',
    );
    expect(slider?.value).toBe('65.5');
    expect(alpha?.value).toBe('0.655');

    await setNativeValue(slider!, '35', 'input');
    expect(propertyInput('描边不透明度').value).toBe('35');
    expect(alpha?.value).toBe('0.35');
    expect(sceneNode('item').node.stroke).toMatchObject({ opacity: 0.35 });
    await act(async () =>
      slider!.dispatchEvent(new Event('change', { bubbles: true })),
    );

    await setNativeValue(alpha!, '0.42', 'input');
    expect(propertyInput('描边不透明度').value).toBe('42');
    expect(slider?.value).toBe('42');
    await act(async () => {
      alpha!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await click(strokeButton('选择描边颜色'));
    await clickButton('撤销');
    expect(propertyInput('描边不透明度').value).toBe('35');
    await clickButton('撤销');
    expect(propertyInput('描边不透明度').value).toBe('65.5');
    expect(sceneNode('item').node.stroke).toMatchObject({ opacity: 0.655 });
  });

  it('reads old solid color alpha and stores a picker opacity edit only once', async () => {
    const filePath = await startWithDocument('stroke-legacy-alpha.json', {
      version: 2,
      children: [
        {
          ...propertyDocument.children[0],
          stroke: {
            fill: [{ type: 'color', color: '#11223333' }],
            opacity: 0.5,
          },
        },
      ],
    });
    await selectLayer('item');
    expect(propertyInput('描边不透明度').value).toBe('10');
    await click(strokeButton('选择描边颜色'));
    const picker = document.body.querySelector(
      '[role="dialog"][aria-label="描边颜色选择器"]',
    );
    const format = picker?.querySelector<HTMLSelectElement>(
      'select[aria-label="颜色格式"]',
    );
    await setNativeValue(format!, 'HEX', 'change');
    const hex = picker?.querySelector<HTMLInputElement>(
      'input[aria-label="HEX 颜色"]',
    );
    await setNativeValue(hex!, '#44668866', 'input');
    expect(propertyInput('描边不透明度').value).toBe('40');
    expect(sceneNode('item').node.stroke).toMatchObject({
      color: { r: 68, g: 102, b: 136 },
      opacity: 0.4,
    });
    await act(async () => {
      hex!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await click(strokeButton('选择描边颜色'));
    await requestClose();
    expect(savedItem(await readSaved(filePath))).toHaveProperty('stroke', {
      fill: [{ type: 'color', color: '#446688' }],
      opacity: 0.4,
    });
  });

  it('shows the selected line style fields and saves custom segments across reopening', async () => {
    const filePath = await startWithDocument(
      'stroke-pattern.json',
      propertyDocument,
    );
    await selectLayer('item');
    await click(strokeButton('添加描边'));
    expect(sceneNode('item').node.dashPattern).toBeUndefined();

    await chooseStrokeOption('描边样式', '虚线', ['实线', '虚线', '自定义']);
    expect(propertyInput('描边线段').value).toBe('4');
    expect(propertyInput('描边间隔').value).toBe('2');
    await setInput('描边间隔', '7');
    await pressKey('描边间隔', 'Enter');
    expect(sceneNode('item').node.dashPattern).toEqual([4, 7]);

    await chooseStrokeOption('描边样式', '自定义');
    expect(propertyInput('线段和间隔').value).toBe('4, 2, 1, 2');
    await setInput('线段和间隔', '6, 3, 0, 2');
    expect(sceneNode('item').node.dashPattern).toEqual([6, 3, 0, 2]);
    await setInput('线段和间隔', '6, 3,');
    expect(sceneNode('item').node.dashPattern).toEqual([4, 2, 1, 2]);
    await setInput('线段和间隔', '6, 3, 0, 2');
    await pressKey('线段和间隔', 'Enter');
    await clickButton('撤销');
    expect(sceneNode('item').node.dashPattern).toEqual([4, 2, 1, 2]);
    await setInput('线段和间隔', '6, 3, 0, 2');
    await pressKey('线段和间隔', 'Enter');

    await requestClose();
    await pageReload(filePath);
    expect(strokeButton('描边样式').textContent).toBe('自定义');
    expect(propertyInput('线段和间隔').value).toBe('6, 3, 0, 2');
    expect(sceneNode('item').node.dashPattern).toEqual([6, 3, 0, 2]);
    await chooseStrokeOption('描边样式', '虚线');
    expect(sceneNode('item').node.dashPattern).toEqual([4, 7]);

    await chooseStrokeOption('描边样式', '自定义');
    await setInput('线段和间隔', '0.0000001, 2');
    await pressKey('线段和间隔', 'Enter');
    expect(propertyInput('线段和间隔').value).toBe('1e-7, 2');
    await setInput('线段和间隔', '1e-7, 3');
    await pressKey('线段和间隔', 'Enter');
    expect(sceneNode('item').node.dashPattern).toEqual([1e-7, 3]);
  });

  it('shows mixed values and updates a partial stroke selection atomically', async () => {
    await startWithDocument('mixed-strokes.json', {
      version: 2,
      children: [
        ...propertyDocument.children,
        { id: 'other', type: 'rectangle', width: 30, height: 30 },
      ],
    });
    await selectLayer('item');
    await click(strokeButton('添加描边'));
    await act(async () => {
      layerRow('other').dispatchEvent(
        new MouseEvent('click', { bubbles: true, ctrlKey: true }),
      );
    });
    await settle();
    expect(propertyInput('描边粗细').placeholder).toBe('混合');
    expect(strokeButton('描边位置').textContent).toBe('混合');

    await setInput('描边粗细', '3');
    await pressKey('描边粗细', 'Enter');
    expect(sceneNode('item').node.strokeWidth).toBe(3);
    expect(sceneNode('other').node.stroke).toBe('#e6e6e6');
    expect(sceneNode('other').node.strokeWidth).toBe(3);
    await clickButton('撤销');
    expect(sceneNode('item').node.strokeWidth).toBe(1);
    expect(sceneNode('other').node.stroke).toBeUndefined();
  });
});

describe('layout inspector', () => {
  it('shows editable sizes and omits child arrangement controls for a leaf', async () => {
    await startWithDocument('layout-capabilities.json', propertyDocument);
    await selectLayer('item');

    expect(propertyControl('property-group-layout')).not.toBeNull();
    expect(propertyInput('宽度').value).toBe('80');
    expect(propertyInput('高度').value).toBe('40');
    for (const label of ['填充宽度', '填充高度']) {
      expect(propertyInput(label).disabled).toBe(false);
      await click(propertyInput(label));
      expect(propertyInput(label).checked).toBe(false);
    }
    expect(sceneNode('item').box).toMatchObject({ width: 80, height: 40 });
    expect(buttonByText('撤销').disabled).toBe(true);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(propertyInput('宽度').disabled).toBe(false);
    expect(propertyInput('高度').disabled).toBe(false);

    expect(propertyControl('property-gap')).toBeNull();
    expect(propertyControl('property-padding-field')).toBeNull();
    expect(
      propertyInput('裁剪内容')
        .closest('[data-property-group]')
        ?.getAttribute('data-property-group'),
    ).toBe('appearance');
    expect(propertyControl('property-layout')).toBeNull();
  });

  it('previews fixed sizes and saves them across reopening', async () => {
    const filePath = await startWithDocument(
      'fixed-size.json',
      propertyDocument,
    );
    await selectLayer('item');

    await setInput('宽度', '120');
    expect(sceneNode('item').box).toMatchObject({ width: 120 });
    expect(buttonByText('撤销').disabled).toBe(true);

    await pressKey('宽度', 'Enter');
    expect(buttonByText('撤销').disabled).toBe(false);
    await setInput('高度', '60');
    await pressKey('高度', 'Enter');
    expect(sceneNode('item').box).toMatchObject({ width: 120, height: 60 });

    await clickButton('撤销');
    expect(propertyInput('高度').value).toBe('40');
    await clickButton('重做');
    expect(propertyInput('高度').value).toBe('60');

    await requestClose();
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      id: 'item',
      width: 120,
      height: 60,
    });

    await openJson(filePath);
    await clickButton('打开设计稿');
    await selectLayer('item');
    expect(sceneNode('item').box).toMatchObject({ width: 120, height: 60 });
  });

  it('switches between fit-content and fill-parent modes', async () => {
    const filePath = await startWithDocument(
      'dimension-modes.json',
      sizeModeDocument,
    );
    await selectLayer('hug');
    expect(sceneNode('hug').box.width).toBe(100);

    await click(propertyInput('适应内容宽度'));
    expect(sceneNode('hug').box.width).toBe(30);
    expect(buttonByText('撤销').disabled).toBe(false);
    await click(propertyInput('填充宽度'));
    expect(propertyInput('填充宽度').checked).toBe(false);
    expect(propertyInput('适应内容宽度').checked).toBe(true);

    await click(propertyControl('property-layout-none')!);
    expect(propertyInput('宽度').value).toBe('30');
    expect(propertyInput('宽度').disabled).toBe(false);
    await clickButton('撤销');
    expect(propertyInput('适应内容宽度').checked).toBe(true);

    await selectLayer('fill-child');
    expect(propertyInput('填充宽度').checked).toBe(false);
    await click(propertyInput('填充宽度'));
    expect(sceneNode('fill-child').box.width).toBe(120);

    await clickButton('撤销');
    expect(sceneNode('fill-child').box.width).toBe(10);
    await clickButton('重做');
    expect(sceneNode('fill-child').box.width).toBe(120);

    await requestClose();
    const saved = await readSaved(filePath);
    expect(saved.children as Array<Record<string, unknown>>).toMatchObject([
      { id: 'hug', width: 'fit_content' },
      {
        id: 'fill-parent',
        children: [{ id: 'fill-child', width: 'fill_container' }],
      },
    ]);

    await openJson(filePath);
    await clickButton('打开设计稿');
    await selectLayer('hug');
    expect(propertyInput('适应内容宽度').checked).toBe(true);
    expect(sceneNode('hug').box.width).toBe(30);
    await selectLayer('fill-child');
    expect(sceneNode('fill-child').box.width).toBe(120);
  });

  it('writes text dimensions into the text style', async () => {
    const filePath = await startWithDocument(
      'text-dimensions.json',
      textDimensionDocument,
    );
    await selectLayer('fixed-title');

    expect(propertyInput('宽度').value).toBe('100');
    expect(propertyInput('宽度').disabled).toBe(false);
    expect(propertyInput('高度').disabled).toBe(true);
    expect(propertyInput('适应内容高度').checked).toBe(true);
    expect(Number(propertyInput('高度').value)).toBe(
      sceneNode('fixed-title').box.height,
    );
    expect(propertyControl('property-height-disabled-reason')).toBeNull();

    await setInput('宽度', '140');
    expect(sceneNode('fixed-title').box.width).toBe(140);
    await pressKey('宽度', 'Enter');

    await selectLayer('auto-title');
    expect(propertyInput('宽度').disabled).toBe(true);
    expect(propertyInput('高度').disabled).toBe(true);
    expect(propertyInput('填充宽度').disabled).toBe(false);
    expect(propertyControl('property-width-disabled-reason')).toBeNull();
    expect(propertyControl('property-height-disabled-reason')).toBeNull();

    await requestClose();
    const saved = await readSaved(filePath);
    const children = saved.children as Array<Record<string, unknown>>;
    expect(children[0]).toMatchObject({
      id: 'fixed-title',
      textStyle: { content: '标题', width: 140 },
    });
    expect(children[1]).toMatchObject({
      id: 'auto-title',
      textStyle: { content: '自动' },
    });
    const autoStyle = (children[1] as { textStyle: Record<string, unknown> })
      .textStyle;
    expect(autoStyle.width).toBeUndefined();

    await openJson(filePath);
    await clickButton('打开设计稿');
    await selectLayer('fixed-title');
    expect(propertyInput('宽度').value).toBe('140');
    expect(sceneNode('fixed-title').box.width).toBe(140);
  });

  it('switches a nested text between fill and fit independently on each axis', async () => {
    await startWithDocument('text-fill-modes.json', {
      version: 2,
      children: [
        {
          id: 'parent',
          type: 'frame',
          layout: 'none',
          width: 120,
          height: 80,
          children: [
            { id: 'title', type: 'text', textStyle: { content: '标题' } },
          ],
        },
      ],
    });
    await selectLayer('title');
    const intrinsicSize = sceneNode('title').box;
    expect(propertyInput('填充宽度').disabled).toBe(false);
    expect(propertyInput('填充高度').disabled).toBe(false);

    await click(propertyInput('填充宽度'));
    expect(propertyInput('填充宽度').checked).toBe(true);
    expect(propertyInput('适应内容宽度').checked).toBe(false);
    expect(propertyInput('适应内容高度').checked).toBe(true);
    expect(sceneNode('title').box.width).toBe(120);
    await clickButton('撤销');

    await click(propertyInput('填充高度'));
    expect(propertyInput('填充高度').checked).toBe(true);
    expect(propertyInput('适应内容高度').checked).toBe(false);
    expect(propertyInput('适应内容宽度').checked).toBe(true);
    expect(sceneNode('title').box).toMatchObject({
      width: intrinsicSize.width,
      height: 80,
    });

    await click(propertyInput('填充宽度'));
    expect(sceneNode('title').box).toMatchObject({ width: 120, height: 80 });
    expect(propertyControl('property-width-disabled-reason')).toBeNull();
    expect(propertyControl('property-height-disabled-reason')).toBeNull();
    expect(propertyInput('宽度').disabled).toBe(true);
    expect(propertyInput('高度').disabled).toBe(true);
    await click(propertyInput('适应内容宽度'));
    expect(propertyInput('填充宽度').checked).toBe(false);
    expect(propertyInput('适应内容宽度').checked).toBe(true);
    expect(propertyInput('填充高度').checked).toBe(true);

    await click(propertyInput('适应内容高度'));
    expect(propertyInput('填充高度').checked).toBe(false);
    expect(propertyInput('适应内容高度').checked).toBe(true);
    expect(sceneNode('title').box).toEqual(intrinsicSize);
  });

  it('rearranges the same frame through all three layout directions and undoes the change', async () => {
    await startWithDocument('frame-directions.json', layoutDocument);
    await selectLayer('board');

    expect(
      propertyControl('property-layout-vertical')?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(sceneNode('auto-fill').box.y).toBe(58);

    await click(propertyControl('property-layout-horizontal')!);
    expect(
      propertyControl('property-layout-horizontal')?.getAttribute(
        'aria-pressed',
      ),
    ).toBe('true');
    expect(sceneNode('auto-fill').box).toMatchObject({
      x: 128,
      y: 10,
      width: 152,
    });

    await click(propertyControl('property-layout-none')!);
    expect(
      propertyControl('property-layout-none')?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(propertyControl('property-gap')).toBeNull();
    expect(sceneNode('auto-fill').box).toMatchObject({
      x: 40,
      y: 10,
      width: 240,
    });

    await clickButton('撤销');
    expect(
      propertyControl('property-layout-horizontal')?.getAttribute(
        'aria-pressed',
      ),
    ).toBe('true');
    expect(sceneNode('auto-fill').box).toMatchObject({ x: 128, y: 10 });
    await clickButton('撤销');
    expect(
      propertyControl('property-layout-vertical')?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(sceneNode('auto-fill').box.y).toBe(58);
  });

  it('edits grid alignment and undoes spacing mode changes separately', async () => {
    const filePath = await startWithDocument(
      'frame-layout.json',
      layoutDocument,
    );
    await selectLayer('board');
    expect(propertyInput('间距').value).toBe('8');
    expect(
      propertyControl('property-align-0-0')?.getAttribute('aria-pressed'),
    ).toBe('true');

    await setInput('间距', '12');
    await pressKey('间距', 'Enter');
    expect(sceneNode('auto-fill').box.y).toBe(62);

    await click(propertyControl('property-align-2-1')!);
    expect(sceneNode('auto-item').box).toMatchObject({ x: 200, y: 54 });
    await click(propertyInput('两端对齐'));
    expect(propertyInput('间距').disabled).toBe(true);
    expect(sceneNode('auto-fill').box.y).toBe(150);
    await click(propertyInput('环绕均分'));
    expect(sceneNode('auto-item').box.y).toBe(32);
    await clickButton('撤销');
    expect(propertyInput('两端对齐').checked).toBe(true);
    expect(sceneNode('auto-item').box.y).toBe(10);

    await click(propertyInput('固定间距'));
    expect(propertyInput('间距').disabled).toBe(false);
    expect(propertyInput('间距').value).toBe('12');
    await clickButton('撤销');

    await selectLayer('empty');
    expect(propertyInput('间距').disabled).toBe(true);
    expect(
      propertyControl('property-gap-disabled-reason')?.textContent,
    ).toContain('没有子节点');

    await requestClose();
    const saved = await readSaved(filePath);
    expect((saved.children as Array<Record<string, unknown>>)[0]).toMatchObject(
      {
        id: 'board',
        layout: 'vertical',
        gap: 12,
        justifyContent: 'space_between',
        alignItems: 'end',
      },
    );
    await openJson(filePath);
    await clickButton('打开设计稿');
    await selectLayer('board');
    expect(propertyInput('两端对齐').checked).toBe(true);
    expect(propertyInput('间距').value).toBe('12');
  });

  it('keeps an implicitly stretched child sized when changing its frame layout', async () => {
    await startWithDocument('stretched-child.json', {
      version: 2,
      children: [
        {
          id: 'board',
          type: 'frame',
          layout: 'horizontal',
          alignItems: 'stretch',
          width: 120,
          height: 80,
          children: [{ id: 'child', type: 'rectangle', width: 20 }],
        },
      ],
    });
    await selectLayer('board');
    expect(sceneNode('child').box).toMatchObject({ x: 0, height: 80 });

    await click(propertyControl('property-align-1-1')!);
    expect(sceneNode('child').box).toMatchObject({ x: 50, height: 80 });
    await clickButton('撤销');
    expect(sceneNode('child').box).toMatchObject({ x: 0, height: 80 });

    await click(propertyControl('property-layout-none')!);
    expect(
      propertyControl('property-layout-none')?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(sceneNode('child').box).toMatchObject({ x: 0, height: 80 });

    await clickButton('撤销');
    await selectLayer('child');
    await click(propertyControl('property-enabled')!);
    await selectLayer('board');
    await click(propertyControl('property-layout-none')!);
    expect(
      propertyControl('property-layout-none')?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'child')).toBe(false);

    await selectLayer('child');
    await click(propertyControl('property-enabled')!);
    expect(sceneNode('child').box).toMatchObject({ height: 80 });
  });

  it('uses the new axis to measure content when possible and keeps a size that loses its basis', async () => {
    await startWithDocument('layout-size-bases.json', {
      version: 2,
      children: [
        {
          id: 'stretch',
          type: 'frame',
          alignItems: 'stretch',
          width: 120,
          height: 80,
          children: [
            {
              id: 'hug-child',
              type: 'frame',
              children: [
                { id: 'item', type: 'rectangle', width: 20, height: 10 },
              ],
            },
          ],
        },
        {
          id: 'hug',
          type: 'frame',
          y: 90,
          width: 120,
          height: 'fit_content',
          children: [
            { id: 'fixed-child', type: 'rectangle', width: 10, height: 20 },
            {
              id: 'fill-child',
              type: 'rectangle',
              width: 10,
              height: 'fill_container',
            },
          ],
        },
        {
          id: 'stretch-and-hug',
          type: 'frame',
          alignItems: 'stretch',
          y: 130,
          width: 120,
          height: 'fit_content',
          children: [
            { id: 'stretch-basis', type: 'rectangle', width: 10, height: 20 },
            { id: 'implicit-stretch', type: 'rectangle', width: 10 },
          ],
        },
      ],
    });
    await selectLayer('stretch');
    expect(sceneNode('hug-child').box).toMatchObject({ width: 20, height: 80 });
    await click(propertyControl('property-layout-vertical')!);
    expect(sceneNode('hug-child').box).toMatchObject({
      width: 120,
      height: 10,
    });

    await selectLayer('hug');
    expect(propertyInput('适应内容高度').checked).toBe(true);
    await click(propertyControl('property-layout-vertical')!);
    expect(propertyInput('适应内容高度').checked).toBe(false);
    expect(sceneNode('hug').box.height).toBe(20);
    expect(sceneNode('fill-child').box.y).toBe(20);

    await clickButton('撤销');
    expect(propertyInput('适应内容高度').checked).toBe(true);
    expect(sceneNode('fill-child').box.x).toBe(10);

    await selectLayer('stretch-and-hug');
    expect(sceneNode('implicit-stretch').box.height).toBe(20);
    await click(propertyControl('property-layout-vertical')!);
    expect(propertyInput('适应内容高度').checked).toBe(true);
    expect(sceneNode('stretch-and-hug').box.height).toBe(40);
    expect(sceneNode('implicit-stretch').box.y).toBe(20);
  });

  it('disables a fill size computed by the parent auto layout', async () => {
    await startWithDocument('parent-fill.json', layoutDocument);
    await selectLayer('auto-fill');

    expect(propertyInput('填充宽度').checked).toBe(true);
    expect(propertyInput('宽度').disabled).toBe(true);
    expect(propertyControl('property-width-disabled-reason')).toBeNull();
    expect(propertyInput('填充宽度').disabled).toBe(false);
    expect(sceneNode('auto-fill').box.width).toBe(240);

    await click(propertyInput('填充宽度'));
    expect(propertyInput('宽度').disabled).toBe(false);
    expect(propertyInput('宽度').value).toBe('240');
    await clickButton('撤销');
    expect(propertyInput('填充宽度').checked).toBe(true);
  });

  it('shows paired padding by default and edits each pair or side independently', async () => {
    const filePath = await startWithDocument('padding.json', layoutDocument);
    await selectLayer('board');

    const toggle = propertyControl('property-padding-sides-toggle')!;
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(propertyControl('property-padding-top')).toBeNull();
    expect(propertyInput('上下内边距').placeholder).toBe('混合');
    expect(propertyInput('左右内边距').placeholder).toBe('混合');

    await click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(propertyControl('property-padding-vertical')).toBeNull();
    expect(propertyInput('上内边距').value).toBe('10');
    expect(propertyInput('右内边距').value).toBe('20');
    expect(propertyInput('下内边距').value).toBe('30');
    expect(propertyInput('左内边距').value).toBe('40');

    await setInput('上内边距', '12');
    await pressKey('上内边距', 'Enter');
    expect(propertyInput('左内边距').value).toBe('40');
    expect(sceneNode('auto-item').box).toMatchObject({ x: 40, y: 12 });
    expect(buttonByText('撤销').disabled).toBe(false);

    await clickButton('撤销');
    expect(propertyInput('上内边距').value).toBe('10');
    expect(propertyInput('左内边距').value).toBe('40');
    await clickButton('重做');
    expect(propertyInput('上内边距').value).toBe('12');

    await requestClose();
    const saved = await readSaved(filePath);
    expect((saved.children as Array<Record<string, unknown>>)[0]).toMatchObject(
      { id: 'board', padding: [12, 20, 30, 40] },
    );

    await reopenAfterClose(filePath);
    await selectLayer('board');

    expect(propertyControl('property-padding-top')).toBeNull();
    await setInput('上下内边距', '5');
    await pressKey('上下内边距', 'Enter');
    expect(propertyInput('左右内边距').placeholder).toBe('混合');
    expect(sceneNode('auto-item').box).toMatchObject({ x: 40, y: 5 });

    await setInput('左右内边距', '7');
    await pressKey('左右内边距', 'Enter');
    await click(propertyControl('property-padding-sides-toggle')!);
    expect(propertyInput('上内边距').value).toBe('5');
    expect(propertyInput('右内边距').value).toBe('7');
    expect(propertyInput('下内边距').value).toBe('5');
    expect(propertyInput('左内边距').value).toBe('7');
    expect(sceneNode('auto-item').box).toMatchObject({ x: 7, y: 5 });

    await click(propertyControl('property-padding-sides-toggle')!);
    expect(propertyInput('上下内边距').value).toBe('5');
    expect(propertyInput('左右内边距').value).toBe('7');
    await clickButton('撤销');
    expect(propertyInput('上下内边距').value).toBe('5');
    expect(propertyInput('左右内边距').placeholder).toBe('混合');
    expect(sceneNode('auto-item').box).toMatchObject({ x: 40, y: 5 });
    await clickButton('重做');

    await requestClose();
    const paired = await readSaved(filePath);
    expect(
      (paired.children as Array<Record<string, unknown>>)[0],
    ).toMatchObject({ id: 'board', padding: [5, 7, 5, 7] });
  });

  it('keeps variable-bound padding when editing a different axis or side', async () => {
    const filePath = await startWithDocument('bound-padding.json', {
      version: 2,
      variables: { inset: { type: 'number', value: 24 } },
      children: [
        {
          id: 'board',
          type: 'frame',
          layout: 'vertical',
          width: 100,
          height: 100,
          padding: ['$inset', 10],
          children: [{ id: 'child', type: 'rectangle', width: 10, height: 10 }],
        },
      ],
    });
    await selectLayer('board');
    expect(propertyInput('上下内边距').value).toBe('24');
    expect(propertyInput('左右内边距').value).toBe('10');
    await setInput('左右内边距', '15');
    await pressKey('左右内边距', 'Enter');

    await click(propertyControl('property-padding-sides-toggle')!);
    expect(propertyInput('上内边距').value).toBe('24');
    expect(propertyInput('右内边距').value).toBe('15');
    expect(propertyInput('下内边距').value).toBe('24');
    await setInput('下内边距', '15');
    await pressKey('下内边距', 'Enter');

    expect(propertyInput('上内边距').value).toBe('24');
    expect(propertyInput('右内边距').value).toBe('15');
    expect(sceneNode('child').box).toMatchObject({ x: 15, y: 24 });

    await requestClose();
    const saved = await readSaved(filePath);
    expect((saved.children as Array<Record<string, unknown>>)[0]).toMatchObject(
      { id: 'board', padding: ['$inset', 15, 15, 15] },
    );
  });
});

describe('text typography inspector', () => {
  function textAlignmentButton(label: string): HTMLButtonElement {
    return propertyControl(
      'property-group-text',
    )!.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  }

  it('shows the text group only for text elements', async () => {
    await startWithDocument('text-group.json', textTypographyDocument);
    await selectLayer('title');

    expect(propertyControl('property-group-text')).not.toBeNull();
    expect(propertyControl('property-content')).toBeNull();
    expect(propertyControl('property-textGrowth')).toBeNull();
    expect(propertySelect('字体').value).toBe('Georgia');
    expect(propertyInput('字号').value).toBe('20');
    expect(propertySelect('字重').value).toBe('600');
    expect(propertyInput('行高').value).toBe('1.5');
    expect(textAlignmentButton('水平居中').getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(propertyInput('字号').getAttribute('aria-description')).toContain(
      'px',
    );
    expect(propertyInput('行高').getAttribute('aria-description')).toContain(
      '倍',
    );
    expect(propertyInput('字间距').disabled).toBe(false);
    expect(textAlignmentButton('顶部对齐').disabled).toBe(false);

    await selectLayer('box');
    expect(propertyControl('property-group-text')).toBeNull();
  });

  it('shows text typography defaults without writing them', async () => {
    const filePath = await startWithDocument('text-defaults.json', {
      version: 2,
      children: [
        { id: 'default-text', type: 'text', textStyle: { content: '默认' } },
      ],
    });
    await selectLayer('default-text');

    expect(propertySelect('字体').selectedOptions[0]?.textContent).toContain(
      'sans-serif',
    );
    expect(propertyInput('字号').value).toBe('16');
    expect(propertySelect('字重').selectedOptions[0]?.textContent).toContain(
      '常规',
    );
    expect(propertyInput('行高').value).toBe('');
    expect(propertyInput('行高').placeholder).toBe('Auto');
    expect(propertyInput('字间距').value).toBe('0');
    expect(textAlignmentButton('左对齐').getAttribute('aria-pressed')).toBe(
      'true',
    );

    await click(textAlignmentButton('左对齐'));
    await click(textAlignmentButton('顶部对齐'));
    expect(buttonByText('撤销').disabled).toBe(true);

    await requestClose();
    expect(writeLog).toHaveLength(0);
    const saved = await readSaved(filePath);
    const textStyle = (
      savedItem(saved) as { textStyle: Record<string, unknown> }
    ).textStyle;
    expect(textStyle).toEqual({ content: '默认' });
  });

  it('previews letter spacing and saves vertical alignment across reopening', async () => {
    const filePath = await startWithDocument('text-spacing.json', {
      version: 2,
      children: [
        {
          id: 'auto',
          type: 'text',
          textStyle: { content: 'ABC', fontSize: 10 },
        },
        {
          id: 'fixed',
          type: 'text',
          textStyle: {
            content: 'ABC',
            textGrowth: 'fixed-width-height',
            width: 100,
            height: 48,
          },
        },
      ],
    });
    await selectLayer('auto');
    await setInput('字间距', '2.5');
    expect(sceneNode('auto').node).toMatchObject({ letterSpacing: 2.5 });
    expect(sceneNode('auto').box.width).toBe(20);
    expect(buttonByText('撤销').disabled).toBe(true);
    await pressKey('字间距', 'Escape');
    expect(sceneNode('auto').box.width).toBe(15);

    await setInput('字间距', '-2');
    await pressKey('字间距', 'Enter');
    expect(sceneNode('auto').box.width).toBe(11);
    await clickButton('撤销');
    expect(propertyInput('字间距').value).toBe('0');
    await clickButton('重做');
    expect(propertyInput('字间距').value).toBe('-2');

    await selectLayer('fixed');
    await click(textAlignmentButton('垂直居中'));
    expect(sceneNode('fixed').node).toMatchObject({ verticalAlign: 'middle' });
    await click(textAlignmentButton('底部对齐'));
    expect(sceneNode('fixed').node).toMatchObject({ verticalAlign: 'bottom' });
    await clickButton('撤销');
    expect(textAlignmentButton('垂直居中').getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(sceneNode('fixed').box).toMatchObject({ width: 100, height: 48 });

    await requestClose();
    expect((await readSaved(filePath)).children).toMatchObject([
      { id: 'auto', textStyle: { letterSpacing: -2 } },
      { id: 'fixed', textStyle: { verticalAlign: 'middle', height: 48 } },
    ]);
    await openJson(filePath);
    await clickButton('打开设计稿');
    await selectLayer('fixed');
    expect(textAlignmentButton('垂直居中').getAttribute('aria-pressed')).toBe(
      'true',
    );
    await selectLayer('auto');
    expect(propertyInput('字间距').value).toBe('-2');
  });

  it('previews typography edits and commits one undo step per field', async () => {
    const filePath = await startWithDocument(
      'text-typography.json',
      textTypographyDocument,
    );
    await selectLayer('title');

    // Several keystrokes stay one draft and one history step.
    await setInput('字号', '2');
    await setInput('字号', '28');
    expect(sceneNode('title').node).toMatchObject({ fontSize: 28 });
    expect(sceneNode('title').box.height).toBe(42);
    expect(buttonByText('撤销').disabled).toBe(true);
    await pressKey('字号', 'Enter');
    expect(buttonByText('撤销').disabled).toBe(false);

    await setInput('行高', '2');
    expect(sceneNode('title').node).toMatchObject({
      lineHeight: { type: 'percent', value: 2 },
    });
    expect(sceneNode('title').box.height).toBe(56);
    await pressKey('行高', 'Enter');

    await selectOption('字体', 'Inter');
    expect(sceneNode('title').node).toMatchObject({ fontFamily: 'Inter' });

    await selectOption('字重', '700');
    expect(sceneNode('title').node).toMatchObject({ fontWeight: 700 });

    await click(textAlignmentButton('右对齐'));
    expect(sceneNode('title').node).toMatchObject({ textAlign: 'right' });

    // Each completed field restores separately.
    await clickButton('撤销');
    expect(textAlignmentButton('水平居中').getAttribute('aria-pressed')).toBe(
      'true',
    );
    await clickButton('撤销');
    expect(propertySelect('字重').value).toBe('600');
    await clickButton('撤销');
    expect(propertySelect('字体').value).toBe('Georgia');
    await clickButton('撤销');
    expect(propertyInput('行高').value).toBe('1.5');
    expect(sceneNode('title').box.height).toBe(42);
    await clickButton('撤销');
    expect(propertyInput('字号').value).toBe('20');
    expect(sceneNode('title').box.height).toBe(30);
    expect(buttonByText('撤销').disabled).toBe(true);

    for (let step = 0; step < 5; step += 1) {
      await clickButton('重做');
    }
    expect(propertyInput('字号').value).toBe('28');
    expect(propertySelect('字体').value).toBe('Inter');

    await requestClose();
    const saved = await readSaved(filePath);
    const textStyle = (
      savedItem(saved) as { textStyle: Record<string, unknown> }
    ).textStyle;
    expect(textStyle).toMatchObject({
      content: '标题',
      fontFamily: 'Inter',
      fontSize: 28,
      fontWeight: 700,
      lineHeight: 2,
      textAlign: 'right',
      textGrowth: 'fixed-width',
      width: 120,
    });

    await reopenAfterClose(filePath);
    await selectLayer('title');
    expect(propertySelect('字体').value).toBe('Inter');
    expect(propertyInput('字号').value).toBe('28');
    expect(propertySelect('字重').value).toBe('700');
    expect(propertyInput('行高').value).toBe('2');
    expect(textAlignmentButton('右对齐').getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(sceneNode('title').node).toMatchObject({
      fontFamily: 'Inter',
      fontSize: 28,
      fontWeight: 700,
      lineHeight: { type: 'percent', value: 2 },
      textAlign: 'right',
    });

    await click(textAlignmentButton('左对齐'));
    expect(textAlignmentButton('左对齐').getAttribute('aria-pressed')).toBe(
      'true',
    );
    await requestClose();
    const withDefaultAlignment = savedItem(await readSaved(filePath)) as {
      textStyle: Record<string, unknown>;
    };
    expect(withDefaultAlignment.textStyle).not.toHaveProperty('textAlign');
  });

  it('previews custom typography and restores it on cancel or undo', async () => {
    await startWithDocument('custom-typography.json', textTypographyDocument);
    await selectLayer('title');

    await selectOption('字体', 'custom');
    await setInput('自定义字体', 'Microsoft YaHei');
    expect(sceneNode('title').node).toMatchObject({
      fontFamily: 'Microsoft YaHei',
    });
    await pressKey('自定义字体', 'Escape');
    expect(propertySelect('字体').value).toBe('Georgia');
    expect(sceneNode('title').node).toMatchObject({ fontFamily: 'Georgia' });

    await selectOption('字重', 'custom');
    await setInput('自定义字重', '625');
    expect(sceneNode('title').node).toMatchObject({ fontWeight: 625 });
    expect(buttonByText('撤销').disabled).toBe(true);
    await pressKey('自定义字重', 'Enter');
    expect(propertySelect('字重').value).toBe('625');
    await clickButton('撤销');
    expect(propertySelect('字重').value).toBe('600');

    await selectOption('字重', 'default');
    expect(propertySelect('字重').value).toBe('default');
    await clickButton('撤销');
    expect(propertySelect('字重').value).toBe('600');

    await setInput('行高', '');
    await pressKey('行高', 'Enter');
    expect(propertyInput('行高').placeholder).toBe('Auto');
    expect(sceneNode('title').node).toMatchObject({
      lineHeight: { type: 'percent', value: 1.2 },
    });
    await clickButton('撤销');
    expect(propertyInput('行高').value).toBe('1.5');
  });

  it('keeps multiline canvas text drafts until blur and saves the history result', async () => {
    const filePath = await startWithDocument(
      'text-multiline.json',
      textTypographyDocument,
    );
    await selectLayer('title');

    const input = await openCanvasTextEditor(canvas, container, 'title');
    input.value = '第一行\n第二行';
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      input.dispatchEvent(enter);
    });
    expect(enter.defaultPrevented).toBe(false);
    expect(sceneNode('title').text).toBe('标题');
    expect(buttonByText('撤销').disabled).toBe(true);

    await act(async () => input.blur());
    expect(sceneNode('title').text).toBe('第一行\n第二行');
    await clickButton('撤销');
    expect(sceneNode('title').text).toBe('标题');
    await clickButton('重做');
    expect(sceneNode('title').text).toBe('第一行\n第二行');

    await requestClose();
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      textStyle: { content: '第一行\n第二行' },
    });
    await openJson(filePath);
    await clickButton('打开设计稿');
    expect(sceneNode('title').text).toBe('第一行\n第二行');
  });

  it('recomputes automatic dimensions from the edited canvas text', async () => {
    const filePath = await startWithDocument(
      'text-growth.json',
      autoGrowthDocument,
    );
    await selectLayer('grow');

    expect(propertyInput('宽度').disabled).toBe(true);
    expect(propertyInput('高度').disabled).toBe(true);
    expect(propertyControl('property-width-disabled-reason')).toBeNull();
    expect(propertyControl('property-height-disabled-reason')).toBeNull();
    expect(sceneNode('grow').box).toMatchObject({ width: 80, height: 19.2 });

    await editCanvasText(canvas, container, 'grow', '第一行\n第二行');
    expect(propertyInput('宽度').value).toBe('48');
    expect(propertyInput('高度').value).toBe('38.4');
    expect(sceneNode('grow').box).toMatchObject({ width: 48, height: 38.4 });

    await requestClose();
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      textStyle: { content: '第一行\n第二行', fontSize: 16 },
    });
    const { textStyle } = savedItem(saved) as {
      textStyle: Record<string, unknown>;
    };
    expect(textStyle).not.toHaveProperty('textGrowth');
    expect(textStyle).not.toHaveProperty('width');
    expect(textStyle).not.toHaveProperty('height');

    await openJson(filePath);
    await clickButton('打开设计稿');
    await selectLayer('grow');
    expect(propertyInput('宽度').disabled).toBe(true);
    expect(propertyInput('高度').disabled).toBe(true);
    expect(sceneNode('grow').box).toMatchObject({ width: 48, height: 38.4 });
  });
});

describe('icon inspector', () => {
  function iconSelect(label: string): HTMLButtonElement {
    const trigger = propertyControl(
      'icon-section',
    )?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    if (!trigger) {
      throw new Error(`Icon select "${label}" not found`);
    }
    return trigger;
  }

  async function selectIconLibrary(value: string): Promise<void> {
    const trigger = iconSelect('图标库');
    const keyDown = (key: string) =>
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    await act(async () => {
      trigger.focus();
      trigger.dispatchEvent(keyDown('ArrowDown'));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const listbox = document.getElementById(
      trigger.getAttribute('aria-controls') ?? '',
    );
    const option = [
      ...(listbox?.querySelectorAll<HTMLElement>('[role="option"]') ?? []),
    ].find((item) => item.textContent?.trim() === value);
    if (!option) {
      throw new Error(`Icon option "${value}" not found`);
    }
    await act(async () => {
      option.focus();
      option.dispatchEvent(keyDown('Enter'));
    });
    await settle(3);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  }

  async function selectIcon(): Promise<void> {
    await selectLayer('icon');
    await expect
      .poll(async () => {
        await settle(1);
        return propertyControl('icon-section');
      })
      .not.toBeNull();
  }

  async function reopenIcon(filePath: string): Promise<void> {
    await reopenAfterClose(filePath);
    await selectIcon();
  }

  it('edits the selected icon and preserves the saved choice across reopening', async () => {
    const filePath = await startWithDocument('icon.json', {
      version: 2,
      variables: {
        'icon-name': { type: 'string', value: 'Heart' },
        'icon-library': { type: 'string', value: 'lucide' },
      },
      children: [
        {
          id: 'icon',
          type: 'icon',
          library: '$icon-library',
          icon: '$icon-name',
          width: 24,
          height: 24,
        },
        { id: 'shape', type: 'rectangle', width: 40, height: 40 },
      ],
    });
    await selectIcon();
    expect(iconSelect('图标名称').textContent).toBe('Heart');
    expect(iconSelect('图标库').textContent).toBe('lucide');

    const trigger = iconSelect('图标名称');
    await click(trigger);
    const picker = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="选择图标"]',
    )!;
    const search = picker.querySelector<HTMLInputElement>(
      'input[aria-label="按名称筛选图标"]',
    )!;
    const total = picker.querySelector('[role="status"]')!;
    expect(document.activeElement).toBe(search);
    expect(total.textContent).toMatch(/^共 [\d,]+ 个$/);
    const originalTotal = total.textContent?.slice(2);
    expect(
      picker
        .querySelector('button[aria-label="heart"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');

    await setNativeValue(search, '不存在的图标', 'input');
    expect(picker.textContent).toContain('没有匹配的图标');
    expect(total.textContent).toBe(`0 / ${originalTotal}`);

    await setNativeValue(search, '  ARROW RIGHT  ', 'input');
    expect(picker.querySelector('button[aria-label="heart"]')).toBeNull();
    const preview = picker.querySelector<HTMLButtonElement>(
      'button[aria-label="arrow-right"]',
    )!;
    expect(preview.getAttribute('aria-pressed')).toBe('false');
    await expect
      .poll(async () => {
        await settle(1);
        return preview.querySelector('svg path')?.getAttribute('d');
      })
      .toBe('M5 12h14');
    await click(preview);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.textContent).toBe('arrow-right');
    expect(sceneNode('icon').icon?.icon).toBe('arrow-right');
    await expect
      .poll(async () => {
        await settle(1);
        return sceneNode('icon').node.children?.map(
          (child) => (child as { path?: string }).path,
        );
      })
      .toEqual(['M5 12h14', 'm12 5 7 7-7 7']);

    await clickButton('撤销');
    expect(iconSelect('图标名称').textContent).toBe('Heart');
    expect(sceneNode('icon').element).toMatchObject({ icon: '$icon-name' });
    await clickButton('重做');
    expect(iconSelect('图标名称').textContent).toBe('arrow-right');

    await selectLayer('shape');
    expect(propertyControl('icon-section')).toBeNull();
    await requestClose();
    expect(savedItem(await readSaved(filePath))).toMatchObject({
      library: '$icon-library',
      icon: 'arrow-right',
    });

    await reopenIcon(filePath);
    expect(iconSelect('图标名称').textContent).toBe('arrow-right');
    expect(iconSelect('图标库').textContent).toBe('lucide');
    await click(iconSelect('图标名称'));
    expect(
      document
        .querySelector('button[aria-label="arrow-right"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('replaces an unavailable icon when switching its library in one undo step', async () => {
    const filePath = await startWithDocument('icon-library.json', {
      version: 2,
      children: [
        {
          id: 'icon',
          type: 'icon',
          library: 'other',
          icon: 'old-icon',
          width: 24,
          height: 24,
        },
      ],
    });
    await selectIcon();
    expect(iconSelect('图标名称').textContent).toBe('old-icon');
    expect(iconSelect('图标名称').disabled).toBe(true);
    expect(iconSelect('图标库').textContent).toBe('other');

    await selectIconLibrary('lucide');
    expect(iconSelect('图标名称').textContent).toBe('star');
    expect(iconSelect('图标名称').disabled).toBe(false);
    await expect
      .poll(async () => {
        await settle(1);
        return sceneNode('icon').node.children?.map((child) => child.tag);
      })
      .toEqual(['Path']);

    await clickButton('撤销');
    expect(iconSelect('图标库').textContent).toBe('other');
    expect(iconSelect('图标名称').textContent).toBe('old-icon');
    expect(buttonByText('撤销').disabled).toBe(true);

    await clickButton('重做');
    await requestClose();
    expect(savedItem(await readSaved(filePath))).toMatchObject({
      library: 'lucide',
      icon: 'star',
    });
    await reopenIcon(filePath);
    expect(iconSelect('图标库').textContent).toBe('lucide');
    expect(iconSelect('图标名称').textContent).toBe('star');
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

async function switchSolidFillType(label: '渐变' | '图片' | '着色器') {
  await click(propertyControl('fill-color-1')!);
  const tab = document.body.querySelector(
    '[data-testid="fill-picker"] button[aria-label="' + label + '"]',
  );
  if (tab === null) throw new Error('Fill type "' + label + '" not found');
  await click(tab);
}

async function openGradientPicker() {
  if (
    document.body.querySelector(
      '[data-testid="fill-picker"] [data-testid="fill-gradient-type-1"]',
    )
  )
    return;
  await click(propertyControl('fill-gradient-1')!);
}

async function chooseGradientType(label: string) {
  const trigger = gradientTypeTrigger();
  const keyDown = (key: string) =>
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(keyDown('ArrowDown'));
  });
  const listbox = document.getElementById(
    trigger.getAttribute('aria-controls') ?? '',
  );
  const options = [
    ...(listbox?.querySelectorAll<HTMLElement>('[role="option"]') ?? []),
  ];
  expect(options.map((option) => option.textContent)).toEqual([
    '线性',
    '径向',
    '角度',
    '网格',
  ]);
  const option = options.find((option) => option.textContent === label);
  if (!option) throw new Error(`Gradient type "${label}" not found`);
  await act(async () => {
    option.focus();
    option.dispatchEvent(keyDown('Enter'));
  });
  await settle(3);
}

function gradientTypeTrigger(): HTMLButtonElement {
  const trigger = document.body.querySelector<HTMLButtonElement>(
    '[data-testid="fill-picker"] [aria-label="第 1 层渐变类型"]',
  );
  if (!trigger) throw new Error('Gradient type trigger not found');
  return trigger;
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
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe'.slice(1));
    expect(propertyInput('第 2 层 HEX').value).toBe('112233');
    expect(propertyInput('第 1 层不透明度').value).toBe('50');
    expect(propertyInput('第 2 层不透明度').value).toBe('100');
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 219, g: 234, b: 254 }, opacity: 0.5 },
    ]);

    await selectLayer('caption');
    expect(propertyControl('fill-add')).not.toBeNull();
    await click(propertyControl('fill-add')!);
    expect(propertyInput('第 1 层不透明度').value).toBe('100');
    expect(sceneFill('caption')).toBe('#f3f4f6');

    await selectLayer('star');
    expect(propertyControl('property-group-shape')).toBeNull();
    expect(propertyControl('fill-add')).toBeNull();
  });

  it('adds successive 20% overlays at the top with one undo step per layer', async () => {
    const filePath = await startWithDocument(
      'fill-add.json',
      multiFillDocument,
    );
    await selectLayer('shape');

    await click(propertyControl('fill-add')!);
    await click(propertyControl('fill-add')!);

    expect(propertyInput('第 1 层不透明度').value).toBe('20');
    expect(propertyInput('第 2 层不透明度').value).toBe('20');
    expect(propertyInput('第 3 层不透明度').value).toBe('50');
    expect(propertyInput('第 4 层不透明度').value).toBe('100');
    await clickButton('撤销');
    expect(propertyControl('fill-layer-4')).toBeNull();

    expect(propertyInput('第 1 层 HEX').value).toBe('f3f4f6');
    expect(propertyInput('第 2 层 HEX').value).toBe('#dbeafe'.slice(1));
    expect(propertyInput('第 3 层 HEX').value).toBe('112233');
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 219, g: 234, b: 254 }, opacity: 0.5 },
      { type: 'solid', color: { r: 243, g: 244, b: 246 }, opacity: 0.2 },
    ]);
    expect(buttonByText('撤销').disabled).toBe(false);

    await clickButton('撤销');
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe'.slice(1));
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 219, g: 234, b: 254 }, opacity: 0.5 },
    ]);

    await clickButton('重做');
    expect(propertyInput('第 1 层 HEX').value).toBe('f3f4f6');

    await requestClose();
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      fill: [
        { type: 'color', color: '#112233' },
        { type: 'color', color: '#dbeafe', opacity: 0.5 },
        { type: 'color', color: '#f3f4f6', opacity: 0.2 },
      ],
    });

    await pageReload(filePath, 'shape');
    expect(propertyInput('第 1 层 HEX').value).toBe('f3f4f6');
    expect(propertyInput('第 3 层 HEX').value).toBe('112233');
  });

  it('previews a HEX color and commits it as one undo step', async () => {
    await startWithDocument('fill-hex.json', multiFillDocument);
    await selectLayer('shape');

    await setInput('第 1 层 HEX', '#ff0000');
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 255, g: 0, b: 0 }, opacity: 0.5 },
    ]);
    expect(buttonByText('撤销').disabled).toBe(true);

    await pressKey('第 1 层 HEX', 'Enter');
    expect(buttonByText('撤销').disabled).toBe(false);

    await clickButton('撤销');
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe'.slice(1));
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 219, g: 234, b: 254 }, opacity: 0.5 },
    ]);
  });

  it('opens the solid picker and commits one channel edit as one undo step', async () => {
    const filePath = await startWithDocument(
      'fill-picker.json',
      multiFillDocument,
    );
    await selectLayer('shape');
    await click(propertyControl('fill-color-1')!);

    expect(
      document.body.querySelector('[data-testid="fill-picker"]'),
    ).not.toBeNull();
    await setInput('红色通道', '0');
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 0, g: 234, b: 254 }, opacity: 0.5 },
    ]);
    expect(buttonByText('撤销').disabled).toBe(true);

    await pressKey('红色通道', 'Enter');
    expect(buttonByText('撤销').disabled).toBe(false);
    const format = document.body.querySelector<HTMLSelectElement>(
      '[data-testid="fill-picker"] select[aria-label="颜色格式"]',
    );
    expect(format?.value).toBe('RGBA');
    await setNativeValue(format!, 'HEX', 'change');
    expect(propertyInput('HEX 颜色').value).toBe('#00eafe');

    await clickButton('撤销');
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 219, g: 234, b: 254 }, opacity: 0.5 },
    ]);
    await clickButton('重做');
    await requestClose();
    expect(savedItem(await readSaved(filePath))).toMatchObject({
      fill: [
        { type: 'color', color: '#112233' },
        { type: 'color', color: '#00eafe', opacity: 0.5 },
      ],
    });
  });

  it('closes the solid picker without discarding another fill’s resource draft', async () => {
    await startWithDocument('fill-picker-cancel.json', multiFillDocument);
    await selectLayer('shape');
    await switchSolidFillType('图片');
    await click(propertyControl('fill-color-2')!);
    const picker = document.body.querySelector('[data-testid="fill-picker"]');
    expect(picker).not.toBeNull();
    await act(async () => {
      picker!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    expect(
      document.body.querySelector('[data-testid="fill-picker"]'),
    ).toBeNull();
    await click(propertyControl('fill-image-1')!);
    expect(propertyInput('第 1 层图片地址').value).toBe('');
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 219, g: 234, b: 254 }, opacity: 0.5 },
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

    await click(propertyControl('fill-color-1')!);
    const alpha = propertyInput('第 1 层颜色透明度');
    await setNativeValue(alpha, '50', 'input');
    expect(sceneFill('shape')).toBe('#dbeafe80');
    expect(buttonByText('撤销').disabled).toBe(true);

    await act(async () => {
      alpha.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await clickButton('撤销');
    expect(sceneFill('shape')).toBe('#dbeafe');
    await clickButton('重做');
    expect(sceneFill('shape')).toBe('#dbeafe80');
    await setInput('第 1 层不透明度', '40');
    await pressKey('第 1 层不透明度', 'Enter');

    expect(sceneFill('shape')).toEqual({
      type: 'solid',
      color: { r: 219, g: 234, b: 254, a: 128 / 255 },
      opacity: 0.4,
    });
    await requestClose();

    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      fill: [{ type: 'color', color: '#dbeafe80', opacity: 0.4 }],
    });

    await pageReload(filePath, 'shape');
    expect(propertyInput('第 1 层 HEX').value).toBe('dbeafe80');
    await click(propertyControl('fill-color-1')!);
    expect(propertyInput('第 1 层颜色透明度').value).toBe('50');
    expect(propertyInput('第 1 层不透明度').value).toBe('40');
    expect(sceneFill('shape')).toEqual({
      type: 'solid',
      color: { r: 219, g: 234, b: 254, a: 128 / 255 },
      opacity: 0.4,
    });
  });

  it('reorders layers, saves the stored order and undoes the move', async () => {
    const filePath = await startWithDocument(
      'fill-reorder.json',
      multiFillDocument,
    );
    await selectLayer('shape');

    const grip = propertyControl('fill-grip-1')!;
    const target = propertyControl('fill-layer-2')!;
    const dataTransfer = {
      effectAllowed: 'none',
      dropEffect: 'none',
      setData: vi.fn(),
    };
    const targetRow = target.querySelector<HTMLElement>('[data-fill-row]')!;
    vi.spyOn(targetRow, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 100, 240, 34),
    );
    async function drag(element: HTMLElement, type: string, clientY: number) {
      await act(async () => {
        const event = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          clientY,
        });
        Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
        element.dispatchEvent(event);
      });
    }

    await drag(grip, 'dragstart', 80);
    await drag(target, 'dragover', 105);
    expect(
      target.querySelector('[data-testid="fill-drop-before"]'),
    ).not.toBeNull();
    await drag(target, 'drop', 105);
    expect(propertyControl('fill-drop-before')).toBeNull();
    expect(buttonByText('撤销').disabled).toBe(true);

    await drag(grip, 'dragstart', 80);
    await drag(target, 'dragover', 125);
    expect(
      target.querySelector('[data-testid="fill-drop-after"]'),
    ).not.toBeNull();
    await drag(grip, 'dragend', 125);
    expect(propertyControl('fill-drop-after')).toBeNull();

    await drag(grip, 'dragstart', 80);
    await drag(target, 'dragover', 125);
    await drag(target, 'drop', 125);
    expect(propertyControl('fill-drop-after')).toBeNull();
    await settle(3);
    expect(propertyInput('第 1 层 HEX').value).toBe('112233');
    expect(propertyInput('第 2 层 HEX').value).toBe('#dbeafe'.slice(1));
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: { r: 219, g: 234, b: 254 }, opacity: 0.5 },
      { type: 'solid', color: '#112233' },
    ]);

    await clickButton('撤销');
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe'.slice(1));
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 219, g: 234, b: 254 }, opacity: 0.5 },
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
    expect(propertyInput('第 1 层 HEX').value).toBe('112233');
    expect(propertyInput('第 2 层 HEX').value).toBe('#dbeafe'.slice(1));
  });

  it('deletes one layer and keeps the remaining order', async () => {
    await startWithDocument('fill-delete-layer.json', multiFillDocument);
    await selectLayer('shape');

    await click(propertyControl('fill-remove-1')!);
    expect(propertyControl('fill-layer-2')).toBeNull();
    expect(propertyInput('第 1 层 HEX').value).toBe('112233');
    expect(sceneFill('shape')).toBe('#112233');

    await clickButton('撤销');
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe'.slice(1));
    expect(propertyInput('第 2 层 HEX').value).toBe('112233');
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 219, g: 234, b: 254 }, opacity: 0.5 },
    ]);
  });

  it('cancels a fill preview with Escape without leaving a stale draft', async () => {
    await startWithDocument('fill-escape.json', multiFillDocument);
    await selectLayer('shape');

    await setInput('第 1 层 HEX', '#ff0000');
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 255, g: 0, b: 0 }, opacity: 0.5 },
    ]);

    await pressKey('第 1 层 HEX', 'Escape');
    expect(propertyInput('第 1 层 HEX').value).toBe('#dbeafe'.slice(1));
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 219, g: 234, b: 254 }, opacity: 0.5 },
    ]);
    expect(buttonByText('撤销').disabled).toBe(true);

    await click(propertyControl('fill-add')!);
    expect(propertyInput('第 1 层 HEX').value).toBe('f3f4f6');
    expect(propertyInput('第 2 层 HEX').value).toBe('#dbeafe'.slice(1));
    expect(propertyInput('第 3 层 HEX').value).toBe('112233');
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
    expect(propertyInput('第 1 层 HEX').value).toBe('112233');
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
    expect(propertyInput('第 1 层 HEX').value).toBe('112233');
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

const linearGradientDocument = {
  version: 2,
  children: [
    {
      id: 'shape',
      type: 'rectangle',
      width: 100,
      height: 50,
      fill: [
        { type: 'color', color: '#112233' },
        {
          type: 'gradient',
          gradientType: 'linear',
          start: { x: 0, y: 0 },
          end: { x: 1, y: 1 },
          stops: [
            { offset: 0, color: '#ffffff' },
            { offset: 1, color: '#000000' },
          ],
          opacity: 0.5,
        },
      ],
    },
  ],
};

function gradientPaint(id: string, index = 1): Record<string, unknown> {
  const fill = sceneFill(id);
  if (!Array.isArray(fill)) {
    throw new Error(`Expected stacked fill paints for ${id}`);
  }
  return fill[index] as Record<string, unknown>;
}

/** Decoded SVG markup of the mesh gradient image painted for an element. */
function meshSvgMarkup(id: string): string {
  const { url } = sceneFill(id) as { url: string };
  return decodeURIComponent(url.slice('data:image/svg+xml,'.length));
}

describe('gradient fills', () => {
  it('shows the selected gradient type in the fill row', async () => {
    await startWithDocument('gradient-label.json', linearGradientDocument);
    await selectLayer('shape');
    expect(propertyControl('fill-gradient-1')?.textContent).toBe('线性渐变');

    await openGradientPicker();
    for (const type of ['径向', '角度', '网格', '线性']) {
      await chooseGradientType(type);
      const row = propertyControl('fill-gradient-1');
      expect(row?.textContent).toBe(`${type}渐变`);
      expect(row?.ariaLabel).toBe(`第 1 层${type}渐变`);
    }
  });

  it('saves linear stop edits while preserving the original endpoints', async () => {
    const design = structuredClone(linearGradientDocument);
    const start = { x: 0.25, y: 0.1 };
    const end = { x: 0.8, y: 0.9 };
    Object.assign(design.children[0].fill[1], { start, end });
    const filePath = await startWithDocument('gradient-linear.json', design);
    await selectLayer('shape');

    await openGradientPicker();
    expect(gradientTypeTrigger().textContent).toBe('线性');
    expect(propertyInput('第 1 层色标 1 位置').value).toBe('0');
    expect(propertyInput('第 1 层色标 1 HEX').value).toBe('ffffff');
    expect(propertyInput('第 1 层色标 2 HEX').value).toBe('000000');
    expect(gradientPaint('shape')).toMatchObject({
      type: 'linear',
      from: { type: 'percent', ...start },
      to: { type: 'percent', ...end },
      opacity: 0.5,
    });

    await setInput('第 1 层色标 1 位置', '25');
    await pressKey('第 1 层色标 1 位置', 'Enter');
    expect(gradientPaint('shape')).toMatchObject({
      stops: [
        { offset: 0.25, color: '#ffffff' },
        { offset: 1, color: '#000000' },
      ],
    });

    await setInput('第 1 层色标 2 HEX', '#ff0000');
    await pressKey('第 1 层色标 2 HEX', 'Enter');
    await setInput('第 1 层色标 2 透明度', '50');
    expect(gradientPaint('shape')).toMatchObject({
      stops: [
        { offset: 0.25, color: '#ffffff' },
        { offset: 1, color: '#ff000080' },
      ],
    });
    await pressKey('第 1 层色标 2 透明度', 'Enter');

    await setInput('第 1 层色标 2 HEX', '#ff000040');
    expect(gradientPaint('shape')).toMatchObject({
      stops: [{ offset: 0.25 }, { offset: 1, color: '#ff000040' }],
    });
    await setInput('第 1 层色标 2 HEX', '#ff0000');
    await pressKey('第 1 层色标 2 HEX', 'Enter');
    expect(gradientPaint('shape')).toMatchObject({
      stops: [{ offset: 0.25 }, { offset: 1, color: '#ff000080' }],
    });

    await clickButton('撤销');
    expect(gradientPaint('shape')).toMatchObject({
      stops: [
        { offset: 0.25, color: '#ffffff' },
        { offset: 1, color: '#ff0000' },
      ],
    });
    await clickButton('重做');

    await requestClose();
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      fill: [
        { type: 'color', color: '#112233' },
        {
          type: 'gradient',
          gradientType: 'linear',
          start,
          end,
          stops: [
            { offset: 0.25, color: '#ffffff' },
            { offset: 1, color: '#ff000080' },
          ],
          opacity: 0.5,
        },
      ],
    });

    await pageReload(filePath, 'shape');
    await openGradientPicker();
    expect(gradientPaint('shape')).toMatchObject({
      from: { type: 'percent', ...start },
      to: { type: 'percent', ...end },
    });
    expect(propertyInput('第 1 层色标 1 位置').value).toBe('25');
    expect(propertyInput('第 1 层色标 2 HEX').value).toBe('ff0000');
    expect(propertyInput('第 1 层色标 2 透明度').value).toBe('50');
  });

  it('adds and removes a gradient stop through the picker with undo', async () => {
    await startWithDocument('gradient-stops.json', linearGradientDocument);
    await selectLayer('shape');
    await openGradientPicker();

    const remove = (number: number) =>
      document.body.querySelector<HTMLButtonElement>(
        `[data-testid="fill-picker"] button[aria-label="删除第 1 层色标 ${number}"]`,
      )!;
    const add = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="fill-picker"] button[aria-label="添加色标"]',
    )!;
    expect(remove(1).disabled).toBe(true);
    await click(add);
    const stops = [
      { offset: 0, color: '#ffffff' },
      { offset: 0.5, color: '#808080' },
      { offset: 1, color: '#000000' },
    ];
    expect(gradientPaint('shape')).toMatchObject({ stops });

    await click(remove(2));
    expect(gradientPaint('shape')).toMatchObject({
      stops: [stops[0], stops[2]],
    });
    await clickButton('撤销');
    expect(gradientPaint('shape')).toMatchObject({ stops });
  });

  it('rejects a stop offset that would overtake the next stop', async () => {
    await startWithDocument('gradient-stop-order.json', {
      version: 2,
      children: [
        {
          id: 'shape',
          type: 'rectangle',
          width: 100,
          height: 50,
          fill: [
            {
              type: 'gradient',
              gradientType: 'linear',
              start: { x: 0, y: 0 },
              end: { x: 1, y: 1 },
              stops: [
                { offset: 0, color: '#ffffff' },
                { offset: 0.5, color: '#000000' },
              ],
            },
          ],
        },
      ],
    });
    await selectLayer('shape');

    await openGradientPicker();
    await setInput('第 1 层色标 1 位置', '60');
    expect(
      propertyInput('第 1 层色标 1 位置').getAttribute('aria-invalid'),
    ).toBe('true');
    expect(sceneFill('shape')).toMatchObject({
      stops: [
        { offset: 0, color: '#ffffff' },
        { offset: 0.5, color: '#000000' },
      ],
    });

    await blur('第 1 层色标 1 位置');
    expect(propertyInput('第 1 层色标 1 位置').value).toBe('0');
    expect(buttonByText('撤销').disabled).toBe(true);
  });

  it('switches a solid layer to gradients and back with one undo step', async () => {
    const filePath = await startWithDocument('gradient-switch.json', {
      version: 2,
      children: [
        {
          id: 'shape',
          type: 'rectangle',
          width: 100,
          height: 50,
          fill: [{ type: 'color', color: '#112233', opacity: 0.4 }],
        },
      ],
    });
    await selectLayer('shape');

    expect(propertyControl('fill-color-1')).not.toBeNull();
    expect(propertyControl('fill-gradient-1')).toBeNull();
    await switchSolidFillType('渐变');

    expect(gradientTypeTrigger().textContent).toBe('线性');
    const inlineInputs =
      propertyControl('fill-layer-1')!.querySelectorAll('input');
    expect(Array.from(inlineInputs, (input) => input.ariaLabel)).toEqual([
      '第 1 层不透明度',
    ]);
    expect(propertyInput('第 1 层不透明度').value).toBe('40');
    expect(sceneFill('shape')).toMatchObject({
      type: 'linear',
      from: { type: 'percent', x: 0, y: 0.5 },
      to: { type: 'percent', x: 1, y: 0.5 },
      opacity: 0.4,
    });

    await clickButton('撤销');
    expect(propertyControl('fill-color-1')).not.toBeNull();
    expect(propertyControl('fill-gradient-1')).toBeNull();
    expect(sceneFill('shape')).toEqual({
      type: 'solid',
      color: { r: 17, g: 34, b: 51 },
      opacity: 0.4,
    });

    await clickButton('重做');
    await openGradientPicker();
    await chooseGradientType('径向');
    expect(sceneFill('shape')).toMatchObject({
      type: 'radial',
      from: { type: 'percent', x: 0.5, y: 0.5 },
      to: { type: 'percent', x: 1, y: 0.5 },
      opacity: 0.4,
    });

    await clickButton('撤销');
    expect(gradientTypeTrigger().textContent).toBe('线性');
    expect(sceneFill('shape')).toMatchObject({
      type: 'linear',
      from: { type: 'percent', x: 0, y: 0.5 },
      to: { type: 'percent', x: 1, y: 0.5 },
      opacity: 0.4,
    });
    await clickButton('重做');

    await requestClose();
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      fill: [
        {
          type: 'gradient',
          gradientType: 'radial',
          center: { x: 0.5, y: 0.5 },
          radius: 0.5,
          opacity: 0.4,
        },
      ],
    });

    await pageReload(filePath, 'shape');
    await openGradientPicker();
    expect(gradientTypeTrigger().textContent).toBe('径向');
    expect(propertyInput('第 1 层不透明度').value).toBe('40');
  });

  it('switches a gradient back to a solid without keeping stale geometry', async () => {
    const filePath = await startWithDocument(
      'gradient-to-solid.json',
      linearGradientDocument,
    );
    await selectLayer('shape');

    await openGradientPicker();
    await click(
      document.body.querySelector(
        '[data-testid="fill-picker"] button[aria-label="纯色"]',
      )!,
    );
    expect(propertyControl('fill-gradient-1')).toBeNull();
    expect(sceneFill('shape')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 243, g: 244, b: 246 }, opacity: 0.5 },
    ]);

    await requestClose();
    const saved = await readSaved(filePath);
    const fill = (savedItem(saved) as { fill: Array<Record<string, unknown>> })
      .fill;
    expect(fill[1]).toEqual({ type: 'color', color: '#f3f4f6', opacity: 0.5 });
  });

  it.each([
    {
      geometry: {
        gradientType: 'radial',
        center: { x: 0.25, y: 0.5 },
        radius: 0.75,
      },
      paint: {
        type: 'radial',
        from: { type: 'percent', x: 0.25, y: 0.5 },
        to: { type: 'percent', x: 1, y: 0.5 },
      },
    },
    {
      geometry: {
        gradientType: 'angular',
        center: { x: 0.5, y: 0.5 },
        rotation: 45,
      },
      paint: {
        type: 'angular',
        from: { type: 'percent', x: 0.5, y: 0.5 },
        rotation: 45,
      },
    },
  ])(
    'renders saved $geometry.gradientType geometry without inline geometry inputs',
    async ({ geometry, paint }) => {
      await startWithDocument('gradient-geometry.json', {
        version: 2,
        children: [
          {
            id: 'shape',
            type: 'rectangle',
            width: 100,
            height: 50,
            fill: [
              {
                type: 'gradient',
                ...geometry,
                stops: [
                  { offset: 0, color: '#ffffff' },
                  { offset: 1, color: '#000000' },
                ],
              },
            ],
          },
        ],
      });
      await selectLayer('shape');

      expect(sceneFill('shape')).toMatchObject(paint);
      const inlineInputs =
        propertyControl('fill-layer-1')!.querySelectorAll('input');
      expect(Array.from(inlineInputs, (input) => input.ariaLabel)).toEqual([
        '第 1 层不透明度',
      ]);
    },
  );

  it('saves a mesh point color edited through the shared picker', async () => {
    const filePath = await startWithDocument('gradient-mesh.json', {
      version: 2,
      children: [
        {
          id: 'shape',
          type: 'rectangle',
          width: 100,
          height: 50,
          fill: [
            {
              type: 'gradient',
              gradientType: 'mesh',
              points: [
                [
                  { x: 0, y: 0, color: '#ff0000' },
                  { x: 1, y: 0, color: '#00ff00' },
                ],
                [
                  { x: 0, y: 1, color: '#0000ff' },
                  { x: 1, y: 1, color: '#ffffff80' },
                ],
              ],
            },
          ],
        },
      ],
    });
    await selectLayer('shape');

    await openGradientPicker();
    expect(gradientTypeTrigger().textContent).toBe('网格');
    expect(propertyInput('第 1 层网格点 1-1 X').value).toBe('0');
    expect(propertyInput('第 1 层网格点 2-2 HEX').value).toBe('ffffff');
    expect(propertyInput('第 1 层网格点 2-2 透明度').value).toBe('50');
    expect(sceneFill('shape')).toMatchObject({ type: 'image' });

    await setInput('第 1 层网格点 1-1 X', '50');
    await pressKey('第 1 层网格点 1-1 X', 'Enter');
    const positioned = meshSvgMarkup('shape');
    expect(positioned).toContain('points="50.00,0.00');

    await click(
      document.body.querySelector(
        '[data-testid="fill-picker"] button[aria-label="第 1 层网格点 2-2 颜色"]',
      )!,
    );
    const picker = document.body.querySelector(
      '[role="dialog"][aria-label="第 1 层网格点 2-2 颜色"]',
    )!;
    const red = picker.querySelector<HTMLInputElement>(
      'input[aria-label="红色通道"]',
    )!;
    expect(red.value).toBe('255');
    await setNativeValue(red, '0', 'input');
    expect(propertyInput('第 1 层网格点 2-2 HEX').value).toBe('00ffff');
    expect(meshSvgMarkup('shape')).not.toBe(positioned);
    await act(async () => {
      red.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    });

    await clickButton('撤销');
    expect(meshSvgMarkup('shape')).toBe(positioned);
    await clickButton('重做');

    await requestClose();
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      fill: [
        {
          type: 'gradient',
          gradientType: 'mesh',
          points: [
            [
              { x: 0.5, y: 0, color: '#ff0000' },
              { x: 1, y: 0, color: '#00ff00' },
            ],
            [
              { x: 0, y: 1, color: '#0000ff' },
              { x: 1, y: 1, color: '#00ffff80' },
            ],
          ],
        },
      ],
    });

    await pageReload(filePath, 'shape');
    await openGradientPicker();
    expect(propertyInput('第 1 层网格点 1-1 X').value).toBe('50');
    expect(propertyInput('第 1 层网格点 2-2 HEX').value).toBe('00ffff');
    expect(propertyInput('第 1 层网格点 2-2 透明度').value).toBe('50');
  });
});

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_DATA_URL = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;

const solidShapeDocument = {
  version: 2,
  children: [
    {
      id: 'shape',
      type: 'rectangle',
      width: 100,
      height: 50,
      fill: [{ type: 'color', color: '#112233', opacity: 0.4 }],
    },
  ],
};

async function writeImage(name: string): Promise<string> {
  const filePath = path.join(directory, name);
  await writeFile(filePath, PNG_BYTES);
  return filePath;
}

describe('image fills', () => {
  it('chooses and reopens a local image from the shared fill picker', async () => {
    const source = await writeImage('source-photo.png');
    const options: RenderOptions = {
      chooseImageAsset: (input) =>
        copyImageAsset(source, input.filePath, directory),
      loadImageAssets: (input) => loadImageAssets(input, directory),
    };
    const filePath = await startWithDocument(
      'image-local.json',
      solidShapeDocument,
      options,
    );
    await selectLayer('shape');

    await switchSolidFillType('图片');
    const address = propertyInput('第 1 层图片地址');
    expect(address.closest('[aria-label="取色器"]')).not.toBeNull();
    expect(address.placeholder).toBe('图片路径或 URL');
    expect(buttonByText('撤销').disabled).toBe(true);

    // The picker commits the relative path before the canvas loads its data URL.
    const expectLoadedImage = () => {
      expect(propertyInput('第 1 层图片地址').value).toBe(
        'assets/source-photo.png',
      );
      expect(sceneFill('shape')).toEqual({
        type: 'image',
        url: PNG_DATA_URL,
        mode: 'cover',
        opacity: 0.4,
      });
    };

    fireEvent.click(
      screen.getByRole('button', { name: '第 1 层选择本地图片' }),
    );
    await waitFor(expectLoadedImage);
    expect(await readdir(path.join(directory, 'assets'))).toEqual([
      'source-photo.png',
    ]);

    await requestClose();
    await reopenAfterClose(filePath, options);
    await selectLayer('shape');
    await click(propertyControl('fill-image-1')!);
    await waitFor(expectLoadedImage);
  });

  it('loads a typed image path through the existing validation and retries a failed resource', async () => {
    const filePath = await startWithDocument(
      'image-retry.json',
      solidShapeDocument,
      {
        loadImageAssets: (input) => loadImageAssets(input, directory),
      },
    );
    await selectLayer('shape');
    await switchSolidFillType('图片');

    await setInput('第 1 层图片地址', '  assets/missing.png  ');
    await pressKey('第 1 层图片地址', 'Enter');
    expect(propertyInput('第 1 层图片地址').value).toBe('assets/missing.png');
    expect(propertyControl('fill-image-error-1')?.textContent).toContain(
      '无法加载图片',
    );

    await mkdir(path.join(directory, 'assets'), { recursive: true });
    await writeFile(path.join(directory, 'assets', 'missing.png'), PNG_BYTES);
    await click(propertyControl('fill-image-retry-1')!);
    expect(propertyControl('fill-image-error-1')).toBeNull();
    expect(sceneFill('shape')).toMatchObject({
      type: 'image',
      url: PNG_DATA_URL,
    });

    await requestClose();
    expect(savedItem(await readSaved(filePath))).toMatchObject({
      fill: [
        {
          type: 'image',
          url: 'assets/missing.png',
          mode: 'cover',
          opacity: 0.4,
        },
      ],
    });
  });
});

const SHADER_SOURCE = `precision mediump float;
uniform float strength;
void main() {
  gl_FragColor = vec4(strength, 0.0, 0.0, 1.0);
}`;

async function writeShader(
  name = 'shaders/glow.frag',
  source = SHADER_SOURCE,
): Promise<string> {
  const filePath = path.join(directory, name);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, source, 'utf8');
  return filePath;
}

/** Encodes the render request so tests can see every parameter change. */
const renderShaderForTest: NonNullable<AppProps['renderShaderFill']> = ({
  source,
  uniforms,
  width,
  height,
}) =>
  `data:image/png;base64,${Buffer.from(
    JSON.stringify({ source, uniforms, width, height }),
  ).toString('base64')}`;

function shaderFill(
  uniforms: ResolvedShaderUniforms,
  opacity?: number,
): Record<string, unknown> {
  return {
    type: 'image',
    url: renderShaderForTest({
      source: SHADER_SOURCE,
      uniforms,
      width: 100,
      height: 50,
    }),
    mode: 'stretch',
    ...(opacity === undefined ? {} : { opacity }),
  };
}

const shaderOptions = (): RenderOptions => ({
  loadShaderAssets: (input) => loadShaderAssets(input, directory),
  renderShaderFill: renderShaderForTest,
});

describe('shader fill picker', () => {
  it('previews the path in the picker and commits it once for undo and save', async () => {
    await writeShader();
    const filePath = await startWithDocument(
      'shader-picker.json',
      solidShapeDocument,
      shaderOptions(),
    );
    await selectLayer('shape');
    await switchSolidFillType('着色器');

    const address = '第 1 层着色器地址';
    const picker = container.ownerDocument.querySelector(
      '[data-testid="fill-picker"]',
    );
    expect(
      picker
        ?.querySelector('[aria-label="着色器"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(propertyInput(address).placeholder).toBe('着色器路径或 URL');
    expect(sceneFill('shape')).toMatchObject({ type: 'solid' });

    await setInput(address, '  shaders/glow.frag  ');
    await settle(10);
    expect(sceneFill('shape')).toEqual(shaderFill({}, 0.4));
    await pressKey(address, 'Escape');
    expect(sceneFill('shape')).toMatchObject({ type: 'solid' });
    expect(propertyInput(address).value).toBe('');

    await setInput(address, 'shaders/glow.frag');
    await pressKey(address, 'Enter');
    expect(sceneFill('shape')).toEqual(shaderFill({}, 0.4));

    await clickButton('撤销');
    expect(sceneFill('shape')).toMatchObject({ type: 'solid' });
    await clickButton('重做');
    await settle(10);
    expect(sceneFill('shape')).toEqual(shaderFill({}, 0.4));

    await requestClose();
    expect(savedItem(await readSaved(filePath))).toMatchObject({
      fill: [{ type: 'shader', url: 'shaders/glow.frag', opacity: 0.4 }],
    });
  });

  it('retries a missing shader from its address field', async () => {
    await startWithDocument(
      'retry-shader.json',
      solidShapeDocument,
      shaderOptions(),
    );
    await selectLayer('shape');
    await switchSolidFillType('着色器');

    const address = '第 1 层着色器地址';
    await setInput(address, 'shaders/glow.frag');
    await pressKey(address, 'Enter');
    expect(propertyInput(address).getAttribute('aria-invalid')).toBe('true');
    expect(propertyInput(address).title).toContain('无法加载着色器');

    await writeShader();
    await pressKey(address, 'Enter');
    await settle(10);
    expect(propertyInput(address).hasAttribute('aria-invalid')).toBe(false);
    expect(sceneFill('shape')).toEqual(shaderFill({}, 0.4));
  });

  it('cancels a pending upload and reloads a completed upload from the saved design', async () => {
    const filePath = await startWithDocument(
      'uploaded-shader.json',
      solidShapeDocument,
      shaderOptions(),
    );
    await selectLayer('shape');
    await switchSolidFillType('着色器');

    const picker = document.body.querySelector('[data-testid="fill-picker"]');
    const upload = picker?.querySelector<HTMLButtonElement>(
      'button[aria-label="第 1 层上传着色器"]',
    );
    const fileInput =
      picker?.querySelector<HTMLInputElement>('input[type="file"]');
    if (
      upload === null ||
      upload === undefined ||
      fileInput === null ||
      fileInput === undefined
    ) {
      throw new Error('Shader upload controls not found');
    }
    const openFile = vi.spyOn(fileInput, 'click');
    await click(upload);
    expect(openFile).toHaveBeenCalledOnce();

    const file = new File([SHADER_SOURCE], 'glow.frag', { type: 'text/plain' });
    Object.defineProperty(fileInput, 'files', { value: [file] });
    const chooseFile = async () => {
      await act(async () => {
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };

    const readAsDataURL = FileReader.prototype.readAsDataURL;
    let finishReading: (() => void) | undefined;
    const deferRead = vi
      .spyOn(FileReader.prototype, 'readAsDataURL')
      .mockImplementation(function (this: FileReader, blob) {
        finishReading = () => readAsDataURL.call(this, blob);
      });

    await chooseFile();
    await pressKey('第 1 层着色器地址', 'Escape');
    await act(async () => finishReading?.());
    await settle(10);
    expect(sceneFill('shape')).toMatchObject({ type: 'solid' });
    deferRead.mockRestore();

    await chooseFile();
    await settle();
    expect(sceneFill('shape')).toEqual(shaderFill({}, 0.4));

    await requestClose();
    const saved = await readSaved(filePath);
    expect(savedItem(saved)).toMatchObject({
      fill: [
        {
          type: 'shader',
          url: expect.stringMatching(/^data:text[/]plain;base64,/),
          opacity: 0.4,
        },
      ],
    });

    await pageReload(filePath, 'shape');
    expect(sceneFill('shape')).toEqual(shaderFill({}, 0.4));
  });
});
