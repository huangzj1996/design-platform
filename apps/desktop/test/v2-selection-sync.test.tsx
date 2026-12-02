// @vitest-environment jsdom

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
import type {
  OpenDesignFileResult,
  SaveDesignFileInput,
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
let openDesignFile: () => Promise<OpenDesignFileResult>;
let saveCalls: SaveDesignFileInput[];
let canvas: TestCanvasRegistry;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(() => {
  delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;
});

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-selection-'));
  container = document.createElement('div');
  document.body.append(container);
  saveCalls = [];
  canvas = new TestCanvasRegistry();
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  await rm(directory, { recursive: true, force: true });
});

const nestedDocument = {
  version: 2,
  children: [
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
          children: [
            {
              id: 'chip',
              type: 'rectangle',
              x: 10,
              y: 10,
              width: 80,
              height: 40,
            },
          ],
        },
        { id: 'label', type: 'text', textStyle: { content: '标题' } },
      ],
    },
  ],
};

const secondDocument = {
  version: 2,
  children: [
    {
      id: 'second-board',
      type: 'frame',
      width: 200,
      height: 100,
      children: [
        { id: 'second-block', type: 'rectangle', width: 40, height: 20 },
      ],
    },
  ],
};

async function renderApp(): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root.render(
      <App
        openDesignFile={() => openDesignFile()}
        saveDesignFile={async (input) => {
          saveCalls.push(input);
          return {
            status: 'skipped',
            filePath: input.filePath ?? '',
            fingerprint: 'stub',
          };
        }}
        createCanvasEngine={canvas.factory}
      />,
    );
  });
}

async function openDesign(name: string, document: unknown): Promise<void> {
  const filePath = path.join(directory, name);
  await writeFile(filePath, JSON.stringify(document), 'utf8');
  const result = await readDesignFile(filePath);
  openDesignFile = async () => result;
  await clickButton('打开设计稿');
}

async function renderOpenedDesign(): Promise<void> {
  await renderApp();
  await openDesign('nested.json', nestedDocument);
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 10; round += 1) {
      await Promise.resolve();
    }
  });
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

function layerRow(id: string): HTMLElement {
  const row = container.querySelector<HTMLElement>(`[data-layer-id="${id}"]`);
  if (row === null) {
    throw new Error(`Layer row ${id} not found`);
  }
  return row;
}

async function selectLayer(id: string): Promise<void> {
  const row = layerRow(id).querySelector<HTMLElement>('.layer-row');
  if (row === null) {
    throw new Error(`Layer row ${id} is not clickable`);
  }
  await act(async () => {
    row.click();
  });
  await settle();
}

function inspectorLabel(): string | null {
  const panel = container.querySelector('[data-testid="property-panel"]');
  return panel?.querySelector('[title]')?.getAttribute('title') ?? null;
}

function alignmentButtons(axis: string): HTMLButtonElement[] {
  const group = container.querySelector(`[role="group"][aria-label="${axis}"]`);
  return [...(group?.querySelectorAll('button') ?? [])];
}

function inspectorToggle(): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(
    '[data-testid="inspector-toggle"]',
  );
  if (button === null) {
    throw new Error('Inspector toggle not found');
  }
  return button;
}

function inspectorExpanded(): boolean {
  return inspectorToggle().getAttribute('aria-expanded') === 'true';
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

async function clickTool(testId: string): Promise<void> {
  const button = container.querySelector<HTMLButtonElement>(
    `[data-testid="${testId}"]`,
  );
  if (button === null) {
    throw new Error(`Tool ${testId} not found`);
  }
  await act(async () => button.click());
}

async function canvasPointer(
  type: string,
  x: number,
  y: number,
  shiftKey = false,
): Promise<void> {
  const surface = container.querySelector('[data-testid="canvas"]');
  if (surface === null) {
    throw new Error('Canvas not mounted');
  }
  await act(async () => {
    surface.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        button: 0,
        pointerId: 1,
        clientX: x,
        clientY: y,
        shiftKey,
      }),
    );
  });
}

function canvasTextInput(): HTMLTextAreaElement | null {
  return container.querySelector('[data-testid="canvas-text-input"]');
}

async function keyDown(target: EventTarget, key: string, ctrlKey = false) {
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        ctrlKey,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

describe('canvas creation tools', () => {
  it('creates fixed-width text only after dragging and submitting its content', async () => {
    await renderOpenedDesign();
    await clickTool('tool-text');
    await canvasPointer('pointerdown', 55, 60);
    await canvasPointer('pointerup', 55, 60);
    expect(canvasTextInput()).toBeNull();
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'text-1')).toBe(false);

    await canvasPointer('pointerdown', 155, 60);
    await canvasPointer('pointermove', 55, 90);
    await canvasPointer('pointerup', 55, 90);
    const input = canvasTextInput()!;
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('');
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'text-1')).toBe(false);

    input.value = '  第一行\n第二行  ';
    await keyDown(input, 'Enter', true);
    const text = findSceneNode(canvas.engine?.scene ?? null, 'text-1');
    expect(text.element).toMatchObject({
      x: 35,
      y: 40,
      textStyle: {
        content: '  第一行\n第二行  ',
        textGrowth: 'fixed-width',
        width: 100,
      },
    });
    expect(canvas.engine?.selection?.id).toBe('text-1');
    expectPointerSelected('text');
    expect(layerRow('text-1')).toBeTruthy();

    await keyDown(document.body, 'z', true);
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'text-1')).toBe(false);
    await keyDown(document.body, 'y', true);
    expect(findSceneNode(canvas.engine?.scene ?? null, 'text-1').text).toBe(
      '  第一行\n第二行  ',
    );
  });

  it('discards a whitespace-only or cancelled text draft in a blank design', async () => {
    await renderApp();
    await openDesign('blank.json', { version: 2, children: [] });

    for (const [value, escape] of [
      [' \n  ', false],
      ['未提交', true],
    ] as const) {
      await clickTool('tool-text');
      await canvasPointer('pointerdown', 30, 40);
      await canvasPointer('pointermove', 120, 70);
      await canvasPointer('pointerup', 120, 70);
      const input = canvasTextInput()!;
      input.value = value;
      if (escape) {
        await keyDown(input, 'Escape');
      } else {
        await act(async () => input.blur());
      }
      expect(canvasTextInput()).toBeNull();
      expect(container.querySelector('[data-layer-id]')).toBeNull();
      expect(
        container
          .querySelector('[data-testid="tool-pointer"]')
          ?.getAttribute('aria-pressed'),
      ).toBe('true');
    }
  });

  it('edits selected text in place and retains the element after clearing its content', async () => {
    await renderOpenedDesign();
    const doubleClick = () =>
      act(async () => canvas.engine?.doubleClickText('label'));
    await doubleClick();
    expect(canvasTextInput()).toBeNull();

    await selectLayer('label');
    await doubleClick();
    const input = canvasTextInput()!;
    expect(input.value).toBe('标题');
    input.value = '暂存';
    await keyDown(input, 'Escape');
    expect(findSceneNode(canvas.engine?.scene ?? null, 'label').text).toBe(
      '标题',
    );

    await doubleClick();
    const empty = canvasTextInput()!;
    empty.value = '';
    await act(async () => empty.blur());
    expect(findSceneNode(canvas.engine?.scene ?? null, 'label').text).toBe('');
    expect(canvas.engine?.selection?.id).toBe('label');
    expect(layerRow('label')).toBeTruthy();
    expect(
      container.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="文案"]',
      )?.value,
    ).toBe('');

    await doubleClick();
    expect(canvasTextInput()?.value).toBe('');
    await keyDown(canvasTextInput()!, 'Escape');
    await keyDown(document.body, 'z', true);
    expect(findSceneNode(canvas.engine?.scene ?? null, 'label').text).toBe(
      '标题',
    );
  });

  async function chooseShape(type: string): Promise<void> {
    await clickTool('tool-expand');
    await clickTool(`shape-${type}`);
  }

  function expectPointerSelected(shape: string): void {
    expect(
      container
        .querySelector('[data-testid="tool-pointer"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      container
        .querySelector(`[data-testid="tool-${shape}"]`)
        ?.getAttribute('aria-pressed'),
    ).toBe('false');
  }

  it('draws a constrained rectangle from the start point into the innermost free container', async () => {
    await renderOpenedDesign();
    await clickTool('tool-rectangle');
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'rectangle-1')).toBe(
      false,
    );

    await canvasPointer('pointerdown', 150, 90);
    await canvasPointer('pointermove', 130, 60, true);
    expect(canvas.engine?.creationPreview).toEqual({
      type: 'rectangle',
      bounds: { x: 120, y: 60, width: 30, height: 30 },
    });
    await canvasPointer('pointerup', 130, 60, true);

    const card = findSceneNode(canvas.engine?.scene ?? null, 'card');
    expect(card.children.at(-1)?.element).toMatchObject({
      id: 'rectangle-1',
      x: 100,
      y: 40,
      width: 30,
      height: 30,
    });
    expect(canvas.engine?.selection?.id).toBe('rectangle-1');
    expect(canvas.engine?.creationPreview).toBeNull();
    expectPointerSelected('rectangle');
  });

  it('starts from a blank design and creates the default icon at the dashed preview bounds', async () => {
    await renderApp();
    await openDesign('blank.json', { version: 2, children: [] });
    expect(canvas.engine).toBeNull();
    await chooseShape('icon');
    await canvasPointer('pointermove', 30, 40);
    expect(canvas.engine?.creationPreview).toEqual({
      type: 'icon',
      bounds: { x: 25, y: 35, width: 10, height: 10 },
    });
    await canvasPointer('pointerdown', 30, 40);
    await canvasPointer('pointerup', 30, 40);

    const icon = findSceneNode(canvas.engine?.scene ?? null, 'icon-1');
    expect(icon.element).toMatchObject({
      type: 'icon',
      icon: 'star',
      x: 25,
      y: 35,
      width: 10,
      height: 10,
    });
    expect(canvas.engine?.selection?.id).toBe('icon-1');
    expectPointerSelected('icon');
  });

  it('cancels a drag with Escape, inserts an ellipse by click, and creates an editable polygon', async () => {
    await renderApp();
    await openDesign('auto.json', secondDocument);
    await chooseShape('ellipse');
    await canvasPointer('pointerdown', 10, 20);
    await canvasPointer('pointermove', 70, 80);
    await act(async () => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    await canvasPointer('pointerup', 70, 80);
    expect(hasSceneNode(canvas.engine?.scene ?? null, 'ellipse-1')).toBe(false);
    expect(canvas.engine?.creationPreview).toBeNull();
    expectPointerSelected('ellipse');

    await clickTool('tool-ellipse');
    await canvasPointer('pointerdown', 10, 20);
    await canvasPointer('pointerup', 10, 20);
    const board = findSceneNode(canvas.engine?.scene ?? null, 'second-board');
    expect(board.children.map((child) => child.id)).toEqual([
      'ellipse-1',
      'second-block',
    ]);
    expect(board.children[0]?.element).toMatchObject({ width: 80, height: 80 });
    expectPointerSelected('ellipse');

    await chooseShape('polygon');
    await canvasPointer('pointerdown', 250, 100);
    await canvasPointer('pointermove', 285, 145);
    await canvasPointer('pointerup', 285, 145);
    const polygon = findSceneNode(canvas.engine?.scene ?? null, 'polygon-1');
    expect(polygon.element).toMatchObject({
      type: 'polygon',
      sides: 3,
      width: 35,
      height: 45,
    });
    const sides = container.querySelector<HTMLInputElement>(
      'input[aria-label="边数"]',
    );
    expect(sides?.value).toBe('3');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(sides, '6');
      sides?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      sides?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 's',
          ctrlKey: true,
          bubbles: true,
        }),
      );
    });
    expect(
      findSceneNode(canvas.engine?.scene ?? null, 'polygon-1').element,
    ).toMatchObject({ sides: 6 });
    expect(saveCalls.at(-1)?.document.children.at(-1)).toMatchObject({
      type: 'polygon',
      sides: 6,
    });
    expectPointerSelected('polygon');
  });
});

describe('alignment in the property inspector', () => {
  it('aligns to the padded parent content area, one axis and undo step at a time', async () => {
    await renderApp();
    await openDesign('alignment.json', {
      version: 2,
      children: [
        {
          id: 'frame',
          type: 'frame',
          layout: 'none',
          width: 240,
          height: 180,
          padding: [10, 20, 30, 40],
          children: [
            {
              id: 'item',
              type: 'rectangle',
              x: 13,
              y: 17,
              width: 40,
              height: 30,
            },
          ],
        },
      ],
    });
    await selectLayer('item');

    const expectPosition = (
      x: number,
      y: number,
      boxX: number,
      boxY: number,
    ) => {
      const node = findSceneNode(canvas.engine?.scene ?? null, 'item');
      expect(node.element).toMatchObject({ x, y });
      expect(node.box).toMatchObject({ x: boxX, y: boxY });
      expect(
        container.querySelector<HTMLInputElement>('input[aria-label="X"]')
          ?.value,
      ).toBe(String(x));
      expect(
        container.querySelector<HTMLInputElement>('input[aria-label="Y"]')
          ?.value,
      ).toBe(String(y));
    };

    const horizontal = alignmentButtons('水平对齐');
    expect(
      horizontal.map((button) => button.getAttribute('aria-label')),
    ).toEqual(['左对齐', '水平居中', '右对齐']);
    for (const [index, [x, boxX]] of [
      [0, 40],
      [70, 110],
      [140, 180],
    ].entries()) {
      await act(async () => horizontal[index].click());
      expectPosition(x, 17, boxX, 27);
      await keyDown(document.body, 'z', true);
      expectPosition(13, 17, 53, 27);
    }

    await selectLayer('frame');
    await act(async () => canvas.engine?.tap('item'));
    const vertical = alignmentButtons('垂直对齐');
    expect(vertical.map((button) => button.getAttribute('aria-label'))).toEqual(
      ['顶部对齐', '垂直居中', '底部对齐'],
    );
    for (const [index, [y, boxY]] of [
      [0, 10],
      [55, 65],
      [110, 120],
    ].entries()) {
      await act(async () => vertical[index].click());
      expectPosition(13, y, 53, boxY);
      await keyDown(document.body, 'z', true);
      expectPosition(13, 17, 53, 27);
    }
  });

  it('disables both groups for root and auto-layout children and hides them for multi-selection', async () => {
    await renderApp();
    await openDesign('auto-layout.json', secondDocument);

    for (const id of ['second-board', 'second-block']) {
      await selectLayer(id);
      for (const axis of ['水平对齐', '垂直对齐']) {
        expect(alignmentButtons(axis).map((button) => button.disabled)).toEqual(
          [true, true, true],
        );
      }
    }

    await act(async () =>
      canvas.engine?.selectMany(['second-board', 'second-block']),
    );
    expect(
      container.querySelector('[data-testid="alignment-section"]'),
    ).toBeNull();
  });
});

describe('v2 opened design selection', () => {
  it('highlights the nested rectangle from the layer tree on the canvas and inspector', async () => {
    await renderOpenedDesign();

    expect(
      canvas.engine?.scene?.roots[0]?.children.map((node) => node.id),
    ).toEqual(['card', 'label']);

    await selectLayer('chip');

    expect(canvas.engine?.selection?.id).toBe('chip');
    expect(layerRow('chip').getAttribute('data-selected')).toBe('true');
    expect(layerRow('card').getAttribute('data-selected')).toBe('false');
    expect(inspectorLabel()).toBe('chip');
  });

  it('updates the layer tree and inspector from a canvas tap', async () => {
    await renderOpenedDesign();

    await act(async () => {
      canvas.engine?.tap('label');
    });
    await settle();

    expect(canvas.engine?.selection?.id).toBe('label');
    expect(layerRow('label').getAttribute('data-selected')).toBe('true');
    expect(inspectorLabel()).toBe('标题');

    await act(async () => {
      canvas.engine?.tap(null);
    });
    await settle();

    expect(canvas.engine?.selection).toBeNull();
    expect(layerRow('label').getAttribute('data-selected')).toBe('false');
    expect(
      container.querySelector('[data-testid="property-panel"]'),
    ).toBeNull();
  });

  it('syncs all marquee selections to the layer tree and inspector', async () => {
    await renderOpenedDesign();
    await selectLayer('board');

    await act(async () => {
      canvas.engine?.selectMany(['chip', 'label']);
    });

    expect(canvas.engine?.selections.map(({ id }) => id)).toEqual([
      'chip',
      'label',
    ]);
    expect(layerRow('board').getAttribute('data-selected')).toBe('false');
    expect(layerRow('chip').getAttribute('data-selected')).toBe('true');
    expect(layerRow('label').getAttribute('data-selected')).toBe('true');
    expect(inspectorLabel()).toContain('2');
  });

  it('selects an icon from the canvas into the layer tree and inspector', async () => {
    await renderApp();
    await openDesign('icon.json', {
      version: 2,
      children: [
        {
          id: 'icon-board',
          type: 'frame',
          width: 200,
          height: 100,
          children: [
            {
              id: 'star-icon',
              type: 'icon',
              name: '星标',
              library: 'lucide',
              icon: 'star',
              width: 24,
              height: 24,
              x: 8,
              y: 8,
            },
          ],
        },
      ],
    });

    expect(hasSceneNode(canvas.engine?.scene ?? null, 'star-icon')).toBe(true);

    await act(async () => {
      canvas.engine?.tap('star-icon');
    });
    await settle();

    expect(canvas.engine?.selection?.id).toBe('star-icon');
    expect(layerRow('star-icon').getAttribute('data-selected')).toBe('true');
    expect(inspectorLabel()).toBe('星标');
  });

  it('keeps each tab selection in its own session', async () => {
    await renderApp();
    await openDesign('first.json', nestedDocument);
    await selectLayer('chip');

    await openDesign('second.json', secondDocument);
    await selectLayer('second-block');
    expect(canvas.engine?.selection?.id).toBe('second-block');

    await clickTab('first.json');
    expect(canvas.engine?.selection?.id).toBe('chip');
    expect(layerRow('chip').getAttribute('data-selected')).toBe('true');

    await clickTab('second.json');
    expect(canvas.engine?.selection?.id).toBe('second-block');
    expect(layerRow('second-block').getAttribute('data-selected')).toBe('true');
  });

  it('keeps each tab inspector state and selection without saving', async () => {
    await renderApp();
    await openDesign('first-state.json', nestedDocument);
    await selectLayer('chip');
    expect(inspectorExpanded()).toBe(true);

    await act(async () => {
      inspectorToggle().click();
    });
    await settle();
    expect(inspectorExpanded()).toBe(false);
    expect(inspectorLabel()).toBe('chip');

    await openDesign('second-state.json', secondDocument);
    await selectLayer('second-block');
    // A fresh tab starts with an expanded inspector of its own.
    expect(inspectorExpanded()).toBe(true);

    await clickTab('first-state.json');
    expect(inspectorExpanded()).toBe(false);
    expect(inspectorLabel()).toBe('chip');
    expect(canvas.engine?.selection?.id).toBe('chip');

    await clickTab('second-state.json');
    expect(inspectorExpanded()).toBe(true);
    expect(inspectorLabel()).toBe('second-block');
    expect(canvas.engine?.selection?.id).toBe('second-block');

    // Selection and inspector state never persist the design document.
    expect(saveCalls).toHaveLength(0);
  });
});
