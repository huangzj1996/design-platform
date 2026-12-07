// @vitest-environment jsdom

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
import type { ResolvedShaderUniforms } from '@design-ai/editor-core';
import { App, type AppProps } from '../src/electron-render/App';
import { readDesignFile } from '../src/electron-main/read-design-file';
import { DesignFileSaver } from '../src/electron-main/save-design-file';
import { loadShaderAssets } from '../src/electron-main/shader-assets';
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
let openDesignFile: () => Promise<OpenDesignFileResult>;
let saveDesignFile: (
  input: SaveDesignFileInput,
) => Promise<SaveDesignFileResult>;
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
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-multi-fill-'));
  container = document.createElement('div');
  document.body.append(container);
  closeListeners = new Set();
  canvas = new TestCanvasRegistry();

  saver = new DesignFileSaver({ projectDirectory: directory });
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

const mixedStructureDocument = {
  version: 2,
  children: [
    {
      id: 'shape-a',
      type: 'rectangle',
      x: 10,
      y: 20,
      width: 80,
      height: 40,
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
    {
      id: 'shape-b',
      type: 'ellipse',
      x: 40,
      y: 60,
      width: 60,
      height: 30,
      fill: [
        { type: 'color', color: '#445566', opacity: 0.25 },
        {
          type: 'gradient',
          gradientType: 'linear',
          start: { x: 0, y: 0.5 },
          end: { x: 1, y: 0.5 },
          stops: [
            { offset: 0, color: '#ff0000' },
            { offset: 1, color: '#00ff00' },
          ],
          opacity: 0.7,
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

async function renderApp(options: Partial<AppProps> = {}): Promise<void> {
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
        {...options}
      />,
    );
  });
}

async function startWithDocument(
  name: string,
  document: unknown,
  options: Partial<AppProps> = {},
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

async function selectLayer(id: string, additive = false): Promise<void> {
  await act(async () => {
    layerRow(id).dispatchEvent(
      new MouseEvent('click', { bubbles: true, ctrlKey: additive }),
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
  const input =
    container.querySelector<HTMLInputElement>(
      `[data-testid="property-panel"] [aria-label="${label}"]`,
    ) ??
    document.body.querySelector<HTMLInputElement>(
      `[data-testid="fill-picker"] input[aria-label="${label}"]`,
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

function propertyControl(testId: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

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

async function setInput(label: string, value: string): Promise<void> {
  await setNativeValue(propertyInput(label), value, 'input');
}

async function selectOption(label: string, value: string): Promise<void> {
  await setNativeValue(propertySelect(label), value, 'change');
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

function sceneFill(id: string): unknown {
  return findSceneNode(canvas.engine?.scene ?? null, id).node.fill;
}

async function readSaved(filePath: string): Promise<{
  children: Array<Record<string, unknown>>;
}> {
  return JSON.parse(await readFile(filePath, 'utf8')) as {
    children: Array<Record<string, unknown>>;
  };
}

/** Echoes remote references as their own loadable source. */
const echoImageAssets: NonNullable<AppProps['loadImageAssets']> = async ({
  urls,
}) => ({ assets: urls.map((url) => ({ url, source: url })) });

/** Encodes the shader render request so tests can inspect every parameter. */
const renderShaderForTest: NonNullable<AppProps['renderShaderFill']> = ({
  source,
  uniforms,
  width,
  height,
}) =>
  `data:image/png;base64,${Buffer.from(
    JSON.stringify({ source, uniforms, width, height }),
  ).toString('base64')}`;

interface ShaderRequest {
  source: string;
  uniforms: ResolvedShaderUniforms;
  width: number;
  height: number;
}

/** Decodes the request behind one rendered shader fill image. */
function shaderRequest(id: string, index = 1): ShaderRequest {
  const fill = sceneFill(id);
  if (!Array.isArray(fill)) {
    throw new Error(`Expected stacked fill paints for ${id}`);
  }
  const paint = fill[index] as { url?: string };
  if (paint.url === undefined) {
    throw new Error(`No shader paint for ${id}`);
  }
  return JSON.parse(
    Buffer.from(paint.url.slice(paint.url.indexOf(',') + 1), 'base64').toString(
      'utf8',
    ),
  ) as ShaderRequest;
}

describe('multi-selection fill editing', () => {
  it('edits one layer field on matching structures and keeps each element other values', async () => {
    await startWithDocument('multi-fill-color.json', mixedStructureDocument);
    await selectLayers('shape-a', 'shape-b');

    expect(propertyControl('fill-section')).not.toBeNull();
    // Both stacks share [color, linear gradient], but their values differ.
    expect(propertyInput('第 2 层 HEX').value).toBe('');
    expect(propertyInput('第 2 层 HEX').placeholder).toBe('混合');
    expect(propertyInput('第 2 层不透明度').value).toBe('');
    expect(propertyInput('第 2 层不透明度').placeholder).toBe('混合');
    const gradientPicker = propertyControl('fill-gradient-1')!;
    await click(gradientPicker);
    expect(propertyInput('第 1 层色标 1 HEX').placeholder).toBe('混合');
    await click(gradientPicker);

    await setInput('第 2 层 HEX', '#ff0000');
    expect(sceneFill('shape-a')).toMatchObject([
      { type: 'solid', color: '#ff0000' },
      {
        type: 'linear',
        from: { type: 'percent', x: 0, y: 0 },
        to: { type: 'percent', x: 1, y: 1 },
        opacity: 0.5,
      },
    ]);
    // shape-b keeps its own layer opacity and gradient geometry.
    expect(sceneFill('shape-b')).toMatchObject([
      { type: 'solid', color: { r: 255, g: 0, b: 0 }, opacity: 0.25 },
      {
        type: 'linear',
        from: { type: 'percent', x: 0, y: 0.5 },
        to: { type: 'percent', x: 1, y: 0.5 },
        opacity: 0.7,
      },
    ]);
    expect(buttonByText('撤销').disabled).toBe(true);

    await pressKey('第 2 层 HEX', 'Enter');
    expect(buttonByText('撤销').disabled).toBe(false);

    await clickButton('撤销');
    expect(sceneFill('shape-a')).toMatchObject([
      { type: 'solid', color: '#112233' },
      { type: 'linear', opacity: 0.5 },
    ]);
    expect(sceneFill('shape-b')).toMatchObject([
      { type: 'solid', color: { r: 68, g: 85, b: 102 }, opacity: 0.25 },
      { type: 'linear', opacity: 0.7 },
    ]);

    // A mixed layer opacity applies to the same layer on every element while
    // their color declarations stay untouched.
    await setInput('第 2 层不透明度', '60');
    await pressKey('第 2 层不透明度', 'Enter');
    expect(sceneFill('shape-a')).toMatchObject([
      { type: 'solid', color: { r: 17, g: 34, b: 51 }, opacity: 0.6 },
      { type: 'linear', opacity: 0.5 },
    ]);
    expect(sceneFill('shape-b')).toMatchObject([
      { type: 'solid', color: { r: 68, g: 85, b: 102 }, opacity: 0.6 },
      { type: 'linear', opacity: 0.7 },
    ]);

    await clickButton('撤销');
    expect(sceneFill('shape-a')).toMatchObject([
      { type: 'solid', color: '#112233' },
      { type: 'linear', opacity: 0.5 },
    ]);
    expect(sceneFill('shape-b')).toMatchObject([
      { type: 'solid', color: { r: 68, g: 85, b: 102 }, opacity: 0.25 },
      { type: 'linear', opacity: 0.7 },
    ]);
  });

  it('edits a shared color channel and hue while preserving each fill’s other channels', async () => {
    await startWithDocument('multi-fill-picker.json', mixedStructureDocument);
    await selectLayers('shape-a', 'shape-b');
    await click(propertyControl('fill-color-2')!);

    const picker = document.body.querySelector('[data-testid="fill-picker"]');
    const red = picker?.querySelector<HTMLInputElement>(
      '[aria-label="红色通道"]',
    );
    const hue = picker?.querySelector<HTMLInputElement>('[aria-label="色相"]');
    if (!red || !hue) throw new Error('Fill picker controls not found');
    expect(red.placeholder).toBe('混合');

    await setNativeValue(red, '0', 'input');
    expect(sceneFill('shape-a')).toMatchObject([
      { type: 'solid', color: '#002233' },
      { type: 'linear' },
    ]);
    expect(sceneFill('shape-b')).toMatchObject([
      { type: 'solid', color: { r: 0, g: 85, b: 102 }, opacity: 0.25 },
      { type: 'linear' },
    ]);
    await act(async () => {
      red.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    });
    await clickButton('撤销');

    await setNativeValue(hue, '60', 'input');
    expect(sceneFill('shape-a')).toMatchObject([
      { type: 'solid', color: '#331133' },
      { type: 'linear' },
    ]);
    expect(sceneFill('shape-b')).toMatchObject([
      { type: 'solid', color: { r: 102, g: 68, b: 102 }, opacity: 0.25 },
      { type: 'linear' },
    ]);
    await act(async () => {
      hue.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await clickButton('撤销');
    expect(sceneFill('shape-a')).toMatchObject([
      { type: 'solid', color: '#112233' },
      { type: 'linear' },
    ]);
    expect(sceneFill('shape-b')).toMatchObject([
      { type: 'solid', color: { r: 68, g: 85, b: 102 }, opacity: 0.25 },
      { type: 'linear' },
    ]);
  });
});

describe('multi-selection fill structure edits', () => {
  it('uses the shared picker for a gradient stop and preserves each color’s other channels', async () => {
    const design = structuredClone(mixedStructureDocument);
    design.children[0].fill[1].stops![1].color = '#11223380';
    design.children[1].fill[1].stops![1].color = '#22446640';
    await startWithDocument('multi-fill-stop-picker.json', design);
    await selectLayers('shape-a', 'shape-b');
    await click(propertyControl('fill-gradient-1')!);

    const gradientPicker = document.body.querySelector(
      '[data-testid="fill-picker"]',
    )!;
    const swatch = gradientPicker.querySelector(
      'button[aria-label="第 1 层色标 2 颜色"]',
    )!;
    const colorPicker = () =>
      document.body.querySelector<HTMLElement>(
        '[role="dialog"][aria-label="第 1 层色标 2 颜色"]',
      );
    const redChannel = () =>
      colorPicker()!.querySelector<HTMLInputElement>(
        'input[aria-label="红色通道"]',
      )!;
    const expectColors = (first: string, second: string) => {
      expect(sceneFill('shape-a')).toMatchObject([
        {},
        { stops: [{ color: '#ffffff' }, { color: first }] },
      ]);
      expect(sceneFill('shape-b')).toMatchObject([
        {},
        { stops: [{ color: '#ff0000' }, { color: second }] },
      ]);
    };

    await click(swatch);
    expect(redChannel().placeholder).toBe('混合');
    await setNativeValue(redChannel(), '128', 'input');
    expectColors('#80223380', '#80446640');
    expect(buttonByText('撤销').disabled).toBe(true);

    await act(async () => {
      colorPicker()!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(colorPicker()).toBeNull();
    expect(gradientPicker.isConnected).toBe(true);
    expectColors('#11223380', '#22446640');

    await click(swatch);
    await act(async () => redChannel().focus());
    await setNativeValue(redChannel(), '128', 'input');
    await act(async () => propertyInput('第 1 层色标 2 HEX').focus());
    expect(colorPicker()).toBeNull();
    expect(gradientPicker.isConnected).toBe(true);
    expectColors('#80223380', '#80446640');

    await clickButton('撤销');
    expectColors('#11223380', '#22446640');
  });

  it('edits a gradient stop on each element and restores both with one undo', async () => {
    const design = structuredClone(mixedStructureDocument);
    design.children[1].fill[1].stops![1].offset = 0.6;
    await startWithDocument('multi-fill-gradient.json', design);
    await selectLayers('shape-a', 'shape-b');
    await click(propertyControl('fill-gradient-1')!);

    expect(propertyInput('第 1 层色标 2 HEX').value).toBe('');
    expect(propertyInput('第 1 层色标 2 HEX').placeholder).toBe('混合');

    await setInput('第 1 层色标 2 HEX', '#123456');
    await pressKey('第 1 层色标 2 HEX', 'Enter');

    expect(sceneFill('shape-a')).toMatchObject([
      { type: 'solid', color: '#112233' },
      {
        type: 'linear',
        from: { type: 'percent', x: 0, y: 0 },
        to: { type: 'percent', x: 1, y: 1 },
        stops: [
          { offset: 0, color: '#ffffff' },
          { offset: 1, color: '#123456' },
        ],
        opacity: 0.5,
      },
    ]);
    expect(sceneFill('shape-b')).toMatchObject([
      { type: 'solid', color: { r: 68, g: 85, b: 102 }, opacity: 0.25 },
      {
        type: 'linear',
        from: { type: 'percent', x: 0, y: 0.5 },
        to: { type: 'percent', x: 1, y: 0.5 },
        stops: [
          { offset: 0, color: '#ff0000' },
          { offset: 0.6, color: '#123456' },
        ],
        opacity: 0.7,
      },
    ]);

    await clickButton('撤销');
    expect(sceneFill('shape-a')).toMatchObject([
      { type: 'solid', color: '#112233' },
      { stops: [{ color: '#ffffff' }, { color: '#000000' }], opacity: 0.5 },
    ]);
    expect(sceneFill('shape-b')).toMatchObject([
      { type: 'solid', color: { r: 68, g: 85, b: 102 }, opacity: 0.25 },
      { stops: [{ color: '#ff0000' }, { color: '#00ff00' }], opacity: 0.7 },
    ]);

    const handle = document.body.querySelector<HTMLElement>(
      '[role="slider"][aria-label="第 1 层色标 2 滑块"]',
    )!;
    await act(async () => {
      handle.focus();
      for (const type of ['keydown', 'keyup']) {
        handle.dispatchEvent(
          new KeyboardEvent(type, {
            key: 'End',
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    });
    expect(sceneFill('shape-b')).toMatchObject([
      {},
      { stops: [{ offset: 0 }, { offset: 1 }] },
    ]);
    await clickButton('撤销');
    expect(sceneFill('shape-b')).toMatchObject([
      {},
      { stops: [{ offset: 0 }, { offset: 0.6 }] },
    ]);
  });

  it('changes the shared image mode while preserving each resource and other fill layers', async () => {
    const firstUrl = 'https://example.com/a.png';
    const secondUrl = 'https://example.com/b.png';
    const filePath = await startWithDocument(
      'multi-fill-image.json',
      {
        version: 2,
        children: [
          {
            id: 'shape-a',
            type: 'rectangle',
            width: 80,
            height: 40,
            fill: [
              { type: 'color', color: '#112233' },
              { type: 'image', url: firstUrl, mode: 'cover', opacity: 0.4 },
            ],
          },
          {
            id: 'shape-b',
            type: 'ellipse',
            width: 60,
            height: 30,
            fill: [
              { type: 'color', color: '#445566' },
              { type: 'image', url: secondUrl, mode: 'stretch', opacity: 0.7 },
            ],
          },
        ],
      },
      { loadImageAssets: echoImageAssets },
    );
    await selectLayers('shape-a', 'shape-b');
    await click(propertyControl('fill-image-1')!);

    const address = propertyInput('第 1 层图片地址');
    expect(address.placeholder).toBe('混合');
    const trigger = document.body.querySelector<HTMLButtonElement>(
      '[aria-label="第 1 层图片适配"][role="combobox"]',
    )!;
    expect(trigger.textContent).toBe('混合');

    await act(async () => {
      trigger.focus();
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowDown',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    const menu = document.getElementById(
      trigger.getAttribute('aria-controls') ?? '',
    );
    expect(menu?.closest('[aria-label="取色器"]')).not.toBeNull();
    expect(document.body.contains(address)).toBe(false);
    const options = [
      ...(menu?.querySelectorAll<HTMLElement>('[role="option"]') ?? []),
    ];
    expect(options.map((option) => option.textContent)).toEqual([
      '拉伸',
      '填满',
      '适应',
    ]);
    await click(options[2]!);

    expect(trigger.textContent).toBe('适应');
    expect(sceneFill('shape-a')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'image', url: firstUrl, mode: 'fit', opacity: 0.4 },
    ]);
    expect(sceneFill('shape-b')).toEqual([
      { type: 'solid', color: '#445566' },
      { type: 'image', url: secondUrl, mode: 'fit', opacity: 0.7 },
    ]);

    await requestClose();
    const saved = await readSaved(filePath);
    expect(saved.children.map(({ fill }) => fill)).toEqual([
      [
        { type: 'color', color: '#112233' },
        { type: 'image', url: firstUrl, mode: 'contain', opacity: 0.4 },
      ],
      [
        { type: 'color', color: '#445566' },
        { type: 'image', url: secondUrl, mode: 'contain', opacity: 0.7 },
      ],
    ]);

    await openJson(filePath);
    await clickButton('打开设计稿');
    await selectLayers('shape-a', 'shape-b');
    await click(propertyControl('fill-image-1')!);
    expect(
      document.body.querySelector('[aria-label="第 1 层图片适配"]')
        ?.textContent,
    ).toBe('适应');
    expect(propertyInput('第 1 层图片地址').placeholder).toBe('混合');

    const sharedUrl = 'https://example.com/shared.png';
    await setInput('第 1 层图片地址', sharedUrl);
    await pressKey('第 1 层图片地址', 'Enter');
    expect(sceneFill('shape-a')).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'image', url: sharedUrl, mode: 'fit', opacity: 0.4 },
    ]);
    expect(sceneFill('shape-b')).toEqual([
      { type: 'solid', color: '#445566' },
      { type: 'image', url: sharedUrl, mode: 'fit', opacity: 0.7 },
    ]);
  });

  it('edits a shared shader path and one vector component from the picker', async () => {
    const shaderSourceA = 'shader-a';
    const shaderSourceB = 'shader-b';
    const shaderSourceShared = 'shader-shared';
    await mkdir(path.join(directory, 'shaders'), { recursive: true });
    await writeFile(
      path.join(directory, 'shaders/a.frag'),
      shaderSourceA,
      'utf8',
    );
    await writeFile(
      path.join(directory, 'shaders/b.frag'),
      shaderSourceB,
      'utf8',
    );
    await writeFile(
      path.join(directory, 'shaders/shared.frag'),
      shaderSourceShared,
      'utf8',
    );

    const filePath = await startWithDocument(
      'multi-fill-shader.json',
      {
        version: 2,
        variables: { strength: { type: 'number', value: 0.25 } },
        children: [
          {
            id: 'shape-a',
            type: 'rectangle',
            width: 80,
            height: 40,
            fill: [
              { type: 'color', color: '#112233' },
              {
                type: 'shader',
                url: 'shaders/a.frag',
                uniforms: { strength: '$strength', offset: [0, 1] },
              },
            ],
          },
          {
            id: 'shape-b',
            type: 'ellipse',
            width: 60,
            height: 30,
            fill: [
              { type: 'color', color: '#445566' },
              {
                type: 'shader',
                url: 'shaders/b.frag',
                uniforms: { strength: 0.75, offset: [1, 0] },
              },
            ],
          },
        ],
      },
      {
        loadShaderAssets: (input) => loadShaderAssets(input, directory),
        renderShaderFill: renderShaderForTest,
      },
    );
    await selectLayers('shape-a', 'shape-b');
    await click(propertyControl('fill-shader-1')!);

    expect(propertyInput('第 1 层着色器地址').placeholder).toBe('混合');
    expect(propertyInput('第 1 层参数 strength').placeholder).toBe('混合');

    await setInput('第 1 层着色器地址', 'shaders/shared.frag');
    await pressKey('第 1 层着色器地址', 'Enter');
    await settle(10);

    expect(shaderRequest('shape-a').source).toBe(shaderSourceShared);
    expect(shaderRequest('shape-a').uniforms).toEqual({
      strength: 0.25,
      offset: [0, 1],
    });
    expect(shaderRequest('shape-b').uniforms).toEqual({
      strength: 0.75,
      offset: [1, 0],
    });

    expect(propertyInput('第 1 层参数 offset X').placeholder).toBe('混合');
    await setInput('第 1 层参数 offset X', '0.5');
    await settle(10);

    expect(shaderRequest('shape-a').uniforms).toEqual({
      strength: 0.25,
      offset: [0.5, 1],
    });
    expect(shaderRequest('shape-b').uniforms).toEqual({
      strength: 0.75,
      offset: [0.5, 0],
    });

    await pressKey('第 1 层参数 offset X', 'Enter');
    await clickButton('撤销');
    expect(shaderRequest('shape-a').uniforms).toEqual({
      strength: 0.25,
      offset: [0, 1],
    });
    expect(shaderRequest('shape-b').uniforms).toEqual({
      strength: 0.75,
      offset: [1, 0],
    });
    expect(shaderRequest('shape-a').source).toBe(shaderSourceShared);

    await clickButton('重做');
    await requestClose();
    expect(
      (await readSaved(filePath)).children.map((element) => element.fill),
    ).toEqual([
      [
        { type: 'color', color: '#112233' },
        {
          type: 'shader',
          url: 'shaders/shared.frag',
          uniforms: { strength: '$strength', offset: [0.5, 1] },
        },
      ],
      [
        { type: 'color', color: '#445566' },
        {
          type: 'shader',
          url: 'shaders/shared.frag',
          uniforms: { strength: 0.75, offset: [0.5, 0] },
        },
      ],
    ]);
  });
});

describe('explicit fill unification', () => {
  const mismatchDocument = {
    version: 2,
    children: [
      {
        id: 'shape-a',
        type: 'rectangle',
        width: 80,
        height: 40,
        fill: [
          { type: 'color', color: '#112233' },
          { type: 'color', color: '#dbeafe', opacity: 0.5 },
        ],
      },
      {
        id: 'shape-b',
        type: 'ellipse',
        width: 60,
        height: 30,
        fill: [{ type: 'color', color: '#445566', opacity: 0.25 }],
      },
    ],
  };

  it('shows mixed without pairing and cancels an explicit unify unchanged', async () => {
    await startWithDocument('multi-fill-mismatch.json', mismatchDocument);
    await selectLayers('shape-a', 'shape-b');

    expect(propertyControl('fill-structure-mixed')?.textContent).toContain(
      '混合',
    );
    expect(propertyControl('fill-layer-1')).toBeNull();
    expect(propertyControl('fill-unify-start')).not.toBeNull();
    expect(buttonByText('撤销').disabled).toBe(true);

    await click(propertyControl('fill-unify-start')!);
    expect(propertyControl('fill-unify-source')).not.toBeNull();
    await selectOption('统一填充来源', 'shape-b');
    await clickButton('取消');

    expect(propertyControl('fill-unify-source')).toBeNull();
    expect(sceneFill('shape-a')).toMatchObject([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 219, g: 234, b: 254 }, opacity: 0.5 },
    ]);
    expect(sceneFill('shape-b')).toMatchObject({
      type: 'solid',
      color: { r: 68, g: 85, b: 102 },
      opacity: 0.25,
    });
    expect(buttonByText('撤销').disabled).toBe(true);
  });

  it('copies the chosen source fill and restores each element with one undo', async () => {
    await startWithDocument('multi-fill-unify.json', mismatchDocument);
    await selectLayers('shape-a', 'shape-b');

    await click(propertyControl('fill-unify-start')!);
    await selectOption('统一填充来源', 'shape-b');
    await clickButton('确认');

    expect(propertyControl('fill-structure-mixed')).toBeNull();
    expect(sceneFill('shape-a')).toEqual({
      type: 'solid',
      color: { r: 68, g: 85, b: 102 },
      opacity: 0.25,
    });
    expect(sceneFill('shape-b')).toEqual({
      type: 'solid',
      color: { r: 68, g: 85, b: 102 },
      opacity: 0.25,
    });
    expect(buttonByText('撤销').disabled).toBe(false);

    await clickButton('撤销');
    expect(sceneFill('shape-a')).toMatchObject([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: { r: 219, g: 234, b: 254 }, opacity: 0.5 },
    ]);
    expect(sceneFill('shape-b')).toMatchObject({
      type: 'solid',
      color: { r: 68, g: 85, b: 102 },
      opacity: 0.25,
    });
    expect(propertyControl('fill-structure-mixed')).not.toBeNull();
  });
});
