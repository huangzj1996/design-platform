// @vitest-environment jsdom

import { validateDesignDocument } from '@design-ai/design-schema';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import { App } from '../src/electron-render/App';
import { TestCanvasRegistry } from './test-canvas-engine';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let container: HTMLDivElement;
let root: Root;
let canvasRegistry: TestCanvasRegistry;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(() => {
  delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;
});

function designWith(children: unknown) {
  const design = validateDesignDocument({
    version: 2,
    children,
  });
  if (!design.ok) {
    throw new Error(JSON.stringify(design.errors));
  }
  return design.document;
}

beforeEach(async () => {
  canvasRegistry = new TestCanvasRegistry();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root.render(
      <App
        openDesignFile={async () => ({
          status: 'opened',
          filePath: '/viewport.json',
          document: designWith([
            { id: 'box', type: 'rectangle', width: 100, height: 80 },
          ]),
        })}
        createDesignFile={async () => ({
          status: 'created',
          filePath: '/blank.json',
          document: designWith([]),
        })}
        createCanvasEngine={canvasRegistry.factory}
      />,
    );
  });
  const open = [...container.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === '打开设计稿',
  );
  if (open === undefined) {
    throw new Error('Open button not found');
  }
  await act(async () => open.click());
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

function byTestId(id: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (element === null) {
    throw new Error(`Element "${id}" not found`);
  }
  return element;
}

function zoom(): string | null {
  return byTestId('zoom-percentage').textContent;
}

async function press(
  key: string,
  init: KeyboardEventInit = {},
): Promise<boolean> {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key,
    ...init,
  });
  await act(async () =>
    (document.activeElement ?? window).dispatchEvent(event),
  );
  return event.defaultPrevented;
}

it('zooms through the canvas control stops with plus, equals and minus', async () => {
  expect(zoom()).toBe('100%');
  expect(await press('+', { shiftKey: true })).toBe(true);
  expect(zoom()).toBe('125%');
  expect(await press('=')).toBe(true);
  expect(zoom()).toBe('150%');
  expect(await press('-')).toBe(true);
  expect(zoom()).toBe('125%');

  for (let step = 0; step < 10; step += 1) {
    await press('=');
  }
  expect(zoom()).toBe('400%');
  for (let step = 0; step < 10; step += 1) {
    await press('-');
  }
  expect(zoom()).toBe('10%');
});

function pan(): number[] {
  const { panX, panY } = byTestId('canvas').dataset;
  return [Number(panX), Number(panY)];
}

async function roll(
  element: HTMLElement,
  init: WheelEventInit,
): Promise<boolean> {
  const event = new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  await act(async () => element.dispatchEvent(event));
  return event.defaultPrevented;
}

it('keeps the canvas point under the mouse while zooming with Ctrl and the wheel', async () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(20, 40, 800, 600),
  );
  const canvas = byTestId('canvas-stage');
  const location = { clientX: 620, clientY: 420, ctrlKey: true };

  expect(await roll(canvas, { ...location, deltaY: -100 })).toBe(true);
  expect(zoom()).toBe('125%');
  expect(pan()).toEqual([-50, -20]);

  expect(await roll(canvas, { ...location, deltaY: 100 })).toBe(true);
  expect(zoom()).toBe('100%');
  expect(pan()).toEqual([0, 0]);
});

it('pans left and right only while using Shift and the wheel over the canvas', async () => {
  const canvas = byTestId('canvas-stage');
  expect(await roll(canvas, { deltaY: -80 })).toBe(false);
  expect(
    await roll(byTestId('layer-sidebar'), { deltaY: -80, shiftKey: true }),
  ).toBe(false);
  expect(
    await roll(byTestId('layer-sidebar'), { deltaY: -80, ctrlKey: true }),
  ).toBe(false);
  expect(pan()).toEqual([0, 0]);

  expect(await roll(canvas, { deltaY: -80, shiftKey: true })).toBe(true);
  expect(pan()).toEqual([80, 0]);
  expect(await roll(canvas, { deltaY: 100, shiftKey: true })).toBe(true);
  expect(pan()).toEqual([-20, 0]);
  expect(zoom()).toBe('100%');
});

async function dispatchWindowEvent(event: Event): Promise<void> {
  await act(async () => window.dispatchEvent(event));
}

async function pointer(type: string, x: number, y: number): Promise<void> {
  await act(async () =>
    byTestId('canvas').dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        button: 0,
        pointerId: 1,
        clientX: x,
        clientY: y,
      }),
    ),
  );
}

it('releases a temporary hand drag and restores the selected shape when Space is released', async () => {
  const tool = byTestId('tool-rectangle');
  await act(async () => tool.focus());
  expect(await press(' ', { code: 'Space' })).toBe(false);
  await act(async () =>
    tool.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })),
  );
  expect(tool.getAttribute('aria-pressed')).toBe('true');
  expect(await press(' ', { code: 'Space' })).toBe(true);
  expect(byTestId('tool-hand').getAttribute('aria-pressed')).toBe('true');
  await pointer('pointerdown', 40, 50);
  await pointer('pointermove', 75, 80);
  expect(pan()).toEqual([35, 30]);

  await dispatchWindowEvent(
    new KeyboardEvent('keyup', { key: ' ', code: 'Space' }),
  );
  expect(byTestId('tool-rectangle').getAttribute('aria-pressed')).toBe('true');
  await pointer('pointerup', 90, 95);
  expect(pan()).toEqual([35, 30]);
  expect(canvasRegistry.engine?.scene?.roots).toHaveLength(1);
});

it('restores the chosen tool when the window loses focus during a hand drag', async () => {
  await press(' ', { code: 'Space' });
  await pointer('pointerdown', 40, 50);
  await pointer('pointermove', 65, 75);
  expect(pan()).toEqual([25, 25]);

  await dispatchWindowEvent(new FocusEvent('blur'));
  expect(byTestId('tool-pointer').getAttribute('aria-pressed')).toBe('true');
  await pointer('pointermove', 85, 105);
  expect(pan()).toEqual([25, 25]);
});

it('keeps keyboard input and composition in form fields and the canvas text input', async () => {
  const prompt = container.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="设计提示词"]',
  );
  prompt?.focus();
  expect(document.activeElement).toBe(prompt);
  for (const key of ['+', '=', '-', ' ']) {
    expect(await press(key)).toBe(false);
  }
  prompt?.blur();
  expect(await press('+', { isComposing: true })).toBe(false);
  expect(await press(' ', { isComposing: true })).toBe(false);
  expect(zoom()).toBe('100%');
  expect(byTestId('tool-pointer').getAttribute('aria-pressed')).toBe('true');

  await act(async () => byTestId('tool-text').click());
  expect(await press(' ', { code: 'Space' })).toBe(true);
  await pointer('pointerdown', 90, 100);
  await pointer('pointermove', 110, 120);
  await pointer('pointerup', 110, 120);
  await dispatchWindowEvent(new KeyboardEvent('keyup', { key: ' ' }));
  expect(pan()).toEqual([20, 20]);
  expect(byTestId('tool-text').getAttribute('aria-pressed')).toBe('true');

  await pointer('pointerdown', 90, 100);
  await pointer('pointermove', 160, 125);
  await pointer('pointerup', 160, 125);
  const input = byTestId('canvas-text-input');
  expect(document.activeElement).toBe(input);
  for (const key of ['+', '=', '-', ' ']) {
    expect(await press(key)).toBe(false);
  }
  expect(await roll(input, { deltaY: -80, ctrlKey: true })).toBe(false);
  expect(await press('Enter', { ctrlKey: true, isComposing: true })).toBe(
    false,
  );
  expect(await press('Escape', { isComposing: true })).toBe(false);
  expect(byTestId('canvas-text-input')).toBe(input);
  expect(zoom()).toBe('100%');
});

it('pans a blank design while Space is held', async () => {
  const create = [...container.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === '新建设计稿',
  );
  if (create === undefined) {
    throw new Error('New design button not found');
  }
  await act(async () => create.click());

  await press(' ', { code: 'Space' });
  await pointer('pointerdown', 40, 50);
  await pointer('pointermove', 70, 90);
  await pointer('pointerup', 70, 90);
  await dispatchWindowEvent(new KeyboardEvent('keyup', { key: ' ' }));
  expect(pan()).toEqual([30, 40]);
  expect(byTestId('canvas').textContent).toBe('空白设计稿');
});
