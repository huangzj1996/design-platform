// @vitest-environment jsdom

import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { within } from '@testing-library/react';
import { McpAccess, startMcpServer } from '@design-ai/mcp-server';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { act, createRef } from 'react';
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
import {
  App,
  type AppProps,
  type StartLocalTask,
} from '../src/electron-render/App';
import { createDesignFile as createBlankDesignFile } from '../src/electron-main/create-design-file';
import { readDesignFile } from '../src/electron-main/read-design-file';
import { DesignFileSaver } from '../src/electron-main/save-design-file';
import { startLocalTask } from './start-local-task';
import type {
  CreateDesignFileResult,
  OpenDesignFileResult,
  SaveDesignFileInput,
  SaveDesignFileResult,
  SaveLayerExportResult,
} from '../src/electron-preload/contract';
import {
  editCanvasText,
  findSceneNode,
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
let failWrites: boolean;
let openDesignFile: () => Promise<OpenDesignFileResult>;
let createDesignFile: () => Promise<CreateDesignFileResult>;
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
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-workflow-'));
  container = document.createElement('div');
  document.body.append(container);
  writeLog = [];
  failWrites = false;
  confirmCloseCalls = 0;
  closeListeners = new Set();
  canvas = new TestCanvasRegistry();

  saver = new DesignFileSaver({
    projectDirectory: directory,
    dependencies: {
      writeFile: async (target, contents, options) => {
        if (failWrites) {
          throw new Error('磁盘已满');
        }
        writeLog.push(contents);
        await writeFile(target, contents, options);
      },
    },
  });

  openDesignFile = async () => ({ status: 'cancelled' });
  createDesignFile = async () => {
    const result = await createBlankDesignFile(directory);
    if (result.status === 'created') {
      saver.rememberSaved(result.filePath, result.document);
    }
    return result;
  };
  saveDesignFile = (input) => saver.save(input);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => {
    root.unmount();
  });
  container.remove();
  await rm(directory, { recursive: true, force: true });
});

const rectangleDocument = {
  version: 2,
  children: [
    {
      id: 'box',
      type: 'rectangle',
      x: 10,
      y: 20,
      width: 80,
      height: 40,
      opacity: 0.8,
      fill: [{ type: 'color', color: '#dbeafe' }],
    },
  ],
};

const frameWithText = {
  version: 2,
  children: [
    {
      id: 'main',
      type: 'frame',
      layout: 'vertical',
      width: 400,
      height: 300,
      gap: 8,
      padding: [16, 16, 16, 16],
      fill: [{ type: 'color', color: '#ffffff' }],
      children: [
        {
          id: 'title',
          type: 'text',
          textStyle: { content: '旧标题', fontSize: 24 },
          fill: [{ type: 'color', color: '#111111' }],
        },
        { id: 'caption', type: 'text', textStyle: { content: '说明文字' } },
      ],
    },
  ],
};

async function writeJson(name: string, value: unknown): Promise<string> {
  const filePath = path.join(directory, name);
  await writeFile(filePath, JSON.stringify(value), 'utf8');
  return filePath;
}

async function setOpenFile(filePath: string): Promise<void> {
  const result = await readDesignFile(filePath);
  if (result.status === 'opened') {
    saver.rememberSaved(result.filePath, result.document);
  }
  openDesignFile = async () => result;
}

async function renderApp(
  props: Pick<
    AppProps,
    | 'saveDelayMs'
    | 'renderLayerExport'
    | 'saveLayerExport'
    | 'loadImageAssets'
    | 'taskRef'
    | 'subscribeRenameRequest'
  > = {},
): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root.render(
      <App
        openDesignFile={() => openDesignFile()}
        createDesignFile={() => createDesignFile()}
        saveDesignFile={(input) => saveDesignFile(input)}
        subscribeCloseRequest={(listener) => {
          closeListeners.add(listener);
          return () => closeListeners.delete(listener);
        }}
        confirmClose={() => {
          confirmCloseCalls += 1;
        }}
        {...props}
        createCanvasEngine={canvas.factory}
      />,
    );
  });
}

async function settle(rounds = 25): Promise<void> {
  if (vi.isFakeTimers()) {
    await act(async () => {
      for (let round = 0; round < rounds; round += 1) {
        await Promise.resolve();
      }
    });
    return;
  }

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

async function click(element: HTMLElement | Element): Promise<void> {
  await act(async () => {
    (element as HTMLElement).click();
  });
  await settle(3);
}

async function clickButton(text: string): Promise<void> {
  const button = buttonByText(text);
  const fileMenu = button.closest('details:not([open])');
  const toggle = fileMenu?.querySelector('summary');
  if (toggle) {
    await click(toggle);
  }
  await click(button);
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

function sceneNode(id: string) {
  return findSceneNode(canvas.engine?.scene ?? null, id);
}

function control(testId: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(
    `[data-testid="${testId}"]`,
  );
  if (element === null) {
    throw new Error(`Control "${testId}" not found`);
  }
  return element;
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

async function pressSaveShortcut(
  target: HTMLElement | Window = window,
): Promise<void> {
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 's',
        ctrlKey: true,
        bubbles: true,
      }),
    );
  });
  await settle();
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

async function selectOption(label: string, value: string): Promise<void> {
  const select = propertySelect(label);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(select) as object,
      'value',
    )?.set;
    setter?.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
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

function savedFileAsText(contents: string): unknown {
  return JSON.parse(contents);
}

describe('layer export from the property inspector', () => {
  it('reports a painted image failure through the default export renderer', async () => {
    const filePath = await writeJson('export-with-image.json', {
      version: 2,
      children: [
        {
          id: 'image',
          type: 'rectangle',
          width: 40,
          height: 30,
          fill: [
            { type: 'image', url: 'transparent.png', opacity: 0 },
            { type: 'image', url: 'missing.png' },
          ],
        },
      ],
    });
    await setOpenFile(filePath);
    const loadImageAssets = vi
      .fn<NonNullable<AppProps['loadImageAssets']>>()
      .mockResolvedValue({ assets: [] });
    const saveLayerExport = vi.fn<NonNullable<AppProps['saveLayerExport']>>();
    await renderApp({ loadImageAssets, saveLayerExport });
    await clickButton('打开设计稿');
    await click(layerRow('image'));
    loadImageAssets.mockClear();

    await clickButton('导出图层');
    await vi.waitFor(() =>
      expect(container.textContent).toContain('无法加载图片“missing.png”'),
    );
    expect(loadImageAssets).toHaveBeenCalledExactlyOnceWith({
      filePath,
      urls: ['missing.png'],
    });
    expect(saveLayerExport).not.toHaveBeenCalled();
  });

  it('exports the committed click-time preview as 1× PNG without saving the design', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const filePath = await writeJson('layer-export.json', rectangleDocument);
    await setOpenFile(filePath);
    const exportedPath = path.join(directory, 'box.png');
    const bytes = new Uint8Array([1, 2, 3]);
    const renderLayerExport = vi.fn<NonNullable<AppProps['renderLayerExport']>>(
      async () => ({ bytes, rasterized: false }),
    );
    const saveLayerExport = vi.fn<NonNullable<AppProps['saveLayerExport']>>(
      async () => ({ status: 'exported', filePath: exportedPath }),
    );
    await renderApp({ renderLayerExport, saveLayerExport });
    await clickButton('打开设计稿');
    await click(layerRow('box'));

    await setInput('X', '120');
    expect(buttonByText('撤销').disabled).toBe(true);
    await clickButton('导出图层');

    expect(renderLayerExport).toHaveBeenCalledWith({
      document: expect.objectContaining({
        children: [expect.objectContaining({ id: 'box', x: 120 })],
      }),
      elementId: 'box',
      filePath,
      format: 'png',
      scale: 1,
    });
    expect(saveLayerExport).toHaveBeenCalledWith({
      bytes,
      elementName: 'box',
      filePath,
      format: 'png',
      scale: 1,
    });
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      exportedPath,
    );
    expect(buttonByText('撤销').disabled).toBe(false);
    expect(writeLog).toEqual([]);
  });

  it('prompts for correction when a mouse click on Export would blur an invalid draft', async () => {
    const filePath = await writeJson(
      'invalid-layer-export.json',
      rectangleDocument,
    );
    await setOpenFile(filePath);
    const renderLayerExport =
      vi.fn<NonNullable<AppProps['renderLayerExport']>>();
    await renderApp({ renderLayerExport });
    await clickButton('打开设计稿');
    await click(layerRow('box'));

    const input = propertyInput('不透明度');
    await act(async () => input.focus());
    await setInput('不透明度', '120');
    const exportButton = buttonByText('导出图层');
    await act(async () => {
      const pointerFocusAllowed = exportButton.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
      );
      if (pointerFocusAllowed) exportButton.focus();
      exportButton.click();
    });

    expect(renderLayerExport).not.toHaveBeenCalled();
    expect(control('input-notice').textContent).toContain('不透明度');
    expect(input.value).toBe('120');
    expect(document.activeElement).toBe(input);
  });

  it('keeps format and scale across selections and offers export for a single visible layer', async () => {
    const filePath = await writeJson(
      'layer-export-controls.json',
      frameWithText,
    );
    await setOpenFile(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('main'));

    expect(
      [...propertySelect('导出格式').options].map(({ label }) => label),
    ).toEqual(['PNG', 'JPEG', 'WebP', 'SVG']);
    expect(
      [...propertySelect('导出倍率').options].map(({ label }) => label),
    ).toEqual(['1×', '2×', '3×']);
    await selectOption('导出格式', 'webp');
    await selectOption('导出倍率', '3');

    await act(async () => {
      layerRow('title').dispatchEvent(
        new MouseEvent('click', { bubbles: true, shiftKey: true }),
      );
    });
    expect(
      container.querySelector('[data-testid="export-section"]'),
    ).toBeNull();
    await click(layerRow('title'));
    expect(propertySelect('导出格式').value).toBe('webp');
    expect(propertySelect('导出倍率').value).toBe('3');

    const hideFrame = container.querySelector('button[aria-label="隐藏 main"]');
    if (hideFrame === null) throw new Error('Hide frame button not found');
    await click(hideFrame);
    await click(layerRow('title'));
    expect(buttonByText('导出图层').disabled).toBe(true);
  });

  it('opens one save dialog per export and lets an unsaved imported design retry after cancellation', async () => {
    const sourcePath = await writeJson(
      'layer-export-import.json',
      frameWithText,
    );
    const opened = await readDesignFile(sourcePath);
    if (opened.status !== 'opened') throw new Error('Failed to open fixture');
    openDesignFile = async () => ({
      status: 'imported',
      document: opened.document,
      sourcePath,
      warnings: [],
    });
    const bytes = new Uint8Array([1, 2, 3]);
    const exportedPath = path.join(directory, 'main@2x.svg');
    const pendingDialog = Promise.withResolvers<SaveLayerExportResult>();
    const renderLayerExport = vi.fn<NonNullable<AppProps['renderLayerExport']>>(
      async () => ({ bytes, rasterized: true }),
    );
    const saveLayerExport = vi
      .fn<NonNullable<AppProps['saveLayerExport']>>()
      .mockReturnValueOnce(pendingDialog.promise)
      .mockResolvedValueOnce({ status: 'exported', filePath: exportedPath });
    await renderApp({ renderLayerExport, saveLayerExport });
    await clickButton('打开设计稿');
    await click(layerRow('main'));
    await selectOption('导出格式', 'svg');
    await selectOption('导出倍率', '2');

    const exportButton = buttonByText('导出图层');
    await act(async () => {
      exportButton.click();
      exportButton.click();
    });
    expect(exportButton.disabled).toBe(true);
    expect(saveLayerExport).toHaveBeenCalledExactlyOnceWith({
      bytes,
      elementName: 'main',
      filePath: sourcePath,
      format: 'svg',
      scale: 2,
    });

    await act(async () => pendingDialog.resolve({ status: 'cancelled' }));
    expect(exportButton.disabled).toBe(false);
    expect(container.textContent).not.toContain('无法导出图层');
    expect(container.textContent).not.toContain('已导出图层');

    await click(exportButton);
    expect(container.textContent).toContain(exportedPath);
    expect(container.textContent).toContain('SVG 已整体栅格化');
  });
});

describe('local JSON tasks in the desktop editor', () => {
  const card = {
    type: 'insert',
    ref: 'card',
    parentId: null,
    element: {
      type: 'frame',
      name: '登录卡片',
      width: 360,
      height: 180,
      layout: 'vertical',
      padding: 24,
    },
  };
  const title = {
    type: 'insert',
    ref: 'title',
    parentId: '@card',
    element: {
      type: 'text',
      name: '标题',
      textStyle: { content: '欢迎回来', fontSize: 24 },
    },
  };

  it('MCP 改名后保留选区和运行中的写入任务，整轮撤销、重做和保存重开仍使用新路径', async () => {
    const source = await writeJson('login.json', frameWithText);
    const destination = path.join(directory, '登录.json');
    await setOpenFile(source);
    const taskRef = createRef<StartLocalTask>();
    let receive!: Parameters<
      NonNullable<AppProps['subscribeRenameRequest']>
    >[0];
    await renderApp({
      taskRef,
      saveDelayMs: 60_000,
      subscribeRenameRequest: (listener) => {
        receive = listener;
        return () => {};
      },
    });
    await clickButton('打开设计稿');
    await click(layerRow('title'));
    const target = taskRef.current!.targetFor(source)!;
    const task = await startLocalTask(taskRef, {
      taskId: 'rename',
      targets: 'document',
    });
    const update = (id: string, name: string) =>
      act(async () =>
        task.submit({
          operations: [{ type: 'update', id, properties: { name } }],
        }),
      );
    expect(await update('title', '新标题')).toMatchObject({
      success: true,
      revision: 1,
    });
    const access = new McpAccess();
    access.setEnabled(true);
    const { id, token } = access.createClient('改名');
    access.grant(id, directory, 'read-write');
    const service = await startMcpServer({
      preferredPort: 0,
      access,
      withRename: (previousPath, filePath, commit) =>
        receive({ ...target, previousPath, filePath }, commit),
    });
    const client = new Client({ name: 'rename', version: '1' });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(service.address), {
          requestInit: {
            headers: { Authorization: 'Bearer ' + token },
          },
        }),
      );
      const search = await client.callTool({
        name: 'search_documents',
        arguments: {},
      });
      const [{ documentId }] = (
        search.structuredContent as { documents: { documentId: string }[] }
      ).documents;
      const result = await act(async () =>
        client.callTool({
          name: 'rename_document',
          arguments: { documentId, newName: '登录' },
        }),
      );
      expect(result.structuredContent).toMatchObject({
        documentId,
        name: '登录',
      });
    } finally {
      await client.close();
      await service.close();
    }
    expect(taskRef.current!.targetFor(destination)).toEqual(target);
    expect(canvas.engine?.selection?.id).toBe('title');
    expect(await update('caption', '新说明')).toMatchObject({
      success: true,
      revision: 2,
    });
    await act(async () => task.complete());
    await clickButton('撤销');
    expect(layerRow('title').textContent).toContain('旧标题');
    expect(layerRow('caption').textContent).toContain('说明文字');
    await clickButton('重做');
    await pressSaveShortcut();
    expect(await readdir(directory)).toEqual(['登录.json']);
    await act(async () => root.unmount());
    await setOpenFile(destination);
    await renderApp();
    await clickButton('打开设计稿');
    expect(layerRow('title').textContent).toContain('新标题');
    expect(layerRow('caption').textContent).toContain('新说明');
  });

  it('keeps identities and selection across edits, then limits the next task to the selected copy', async () => {
    await setOpenFile(await writeJson('login.json', frameWithText));
    const taskRef = createRef<StartLocalTask>();
    await renderApp({ taskRef, saveDelayMs: 60_000 });
    await clickButton('打开设计稿');
    await click(layerRow('title'));
    const task = await startLocalTask(taskRef, {
      taskId: 'duplicate',
      targets: 'document',
    });
    const first = await act(async () =>
      task.submit({
        operations: [
          {
            type: 'update',
            id: 'title',
            properties: {
              name: '新标题',
              textStyle: { content: '登录', fontSize: 30 },
            },
          },
          {
            type: 'copy',
            id: 'main',
            parentId: null,
            ref: 'copy',
            overrides: { name: '副本' },
          },
        ],
      }),
    );
    if (!first.success) throw new Error(first.error.message);
    const { copy } = first.references;
    const roots = () => canvas.engine?.scene?.roots.map((node) => node.id);
    expect(roots()).toEqual(['main', copy]);
    const copyTitle = sceneNode(copy).children[0].id;
    expect(copyTitle).not.toBe('title');
    expect(sceneNode(copyTitle).text).toBe('登录');
    expect(layerRow('title').textContent).toContain('新标题');
    expect(canvas.engine?.selection?.id).toBe('title');
    expect(propertyInput('字号').value).toBe('30');
    await click(layerRow(copyTitle));
    const next = await act(async () =>
      task.submit({
        operations: [
          { type: 'move', id: copy, parentId: null, index: 0 },
          { type: 'replace', id: copyTitle, element: title.element },
          { type: 'delete', id: 'caption' },
        ],
      }),
    );
    expect(next.success).toBe(true);
    expect(roots()).toEqual([copy, 'main']);
    expect(sceneNode(copy).children[0].id).toBe(copyTitle);
    expect(sceneNode(copyTitle).text).toBe('欢迎回来');
    expect(layerRow(copyTitle).getAttribute('aria-pressed')).toBe('true');
    expect(canvas.engine?.selection?.id).toBe(copyTitle);
    expect(propertyInput('字号').value).toBe('24');
    expect(container.querySelector('[data-layer-id="caption"]')).toBeNull();
    expect(sceneNode('main').children.map((child) => child.id)).toEqual([
      'title',
    ]);
    await act(async () => task.complete());
    await clickButton('撤销');
    expect(roots()).toEqual(['main']);
    expect(sceneNode('title').text).toBe('旧标题');
    expect(sceneNode('caption').text).toBe('说明文字');
    await clickButton('重做');
    expect(roots()).toEqual([copy, 'main']);
    expect(sceneNode(copyTitle).text).toBe('欢迎回来');

    await click(layerRow(copyTitle));
    await editCanvasText(canvas, container, copyTitle, '手动输入');
    await click(layerRow(copy));
    const local = await startLocalTask(taskRef, {
      taskId: 'local',
      referenceIds: ['main'],
    });
    await click(layerRow('title'));
    const update = {
      type: 'update',
      id: copyTitle,
      properties: { textStyle: { content: '下一轮' } },
    };
    expect(buttonByText('撤销').disabled).toBe(true);
    expect(buttonByText('重做').disabled).toBe(true);
    for (const [id, width, code] of [
      ['main', 420, 'OUT_OF_EDIT_SCOPE'],
      [copy, '$missing', 'INVALID_DOCUMENT'],
    ] as const) {
      const rejected = await act(async () =>
        local.submit({
          operations: [update, { type: 'update', id, properties: { width } }],
        }),
      );
      expect(rejected).toMatchObject({
        success: false,
        revision: local.startRevision,
        error: { code },
      });
      expect(sceneNode(copyTitle).text).toBe('手动输入');
      expect(sceneNode('main').box.width).toBe(400);
      expect(layerRow('title').getAttribute('aria-pressed')).toBe('true');
      expect(propertyInput('字号').value).toBe('30');
    }
    const corrected = await act(async () =>
      local.submit({
        operations: [
          update,
          { type: 'copy', id: 'title', parentId: copy, ref: 'reference' },
        ],
      }),
    );
    if (!corrected.success) throw new Error(corrected.error.message);
    expect(sceneNode(corrected.references.reference).text).toBe('登录');
    expect(sceneNode(copyTitle).text).toBe('下一轮');
    expect(sceneNode('title').text).toBe('登录');
    await act(async () => local.fail());
    await clickButton('撤销');
    expect(sceneNode(copyTitle).text).toBe('手动输入');
  });

  it('retries a failed autosave and reopens the committed tree with hidden layers and bindings', async () => {
    const variables = { greeting: { type: 'string', value: '欢迎回来' } };
    const filePath = await writeJson('retry.json', {
      ...frameWithText,
      variables,
    });
    await setOpenFile(filePath);
    const taskRef = createRef<StartLocalTask>();
    await renderApp({ taskRef, saveDelayMs: 0 });
    await clickButton('打开设计稿');
    const task = await startLocalTask(taskRef, {
      taskId: 'save',
      targets: 'document',
    });
    failWrites = true;
    const result = await act(async () =>
      task.submit({
        operations: [
          { type: 'update', id: 'title', properties: { enabled: false } },
          {
            type: 'update',
            id: 'caption',
            properties: { textStyle: { content: '$greeting', fontSize: 18 } },
          },
        ],
      }),
    );
    expect(result).toMatchObject({ success: true, revision: 1 });
    await settle();
    expect(control('save-error').textContent).toContain('磁盘已满');
    expect(await readFile(filePath, 'utf8')).toContain('说明文字');
    const checkLayout = () => {
      expect(sceneNode('main').children.map((child) => child.id)).toEqual([
        'caption',
      ]);
      expect(sceneNode('caption')).toMatchObject({
        text: '欢迎回来',
        box: { x: 16, y: 16 },
      });
      expect(layerRow('title').textContent).toContain('旧标题');
    };
    checkLayout();
    await requestClose();
    expect(confirmCloseCalls).toBe(0);
    expect(await task.submit({ operations: [card] })).toMatchObject({
      error: { code: 'TASK_INACTIVE' },
    });
    failWrites = false;
    await clickButton('重试保存');
    expect(confirmCloseCalls).toBe(1);
    expect(writeLog.map(savedFileAsText)).toMatchObject([
      {
        variables,
        children: [
          {
            id: 'main',
            layout: 'vertical',
            gap: 8,
            children: [
              { id: 'title', enabled: false, textStyle: { content: '旧标题' } },
              {
                id: 'caption',
                textStyle: { content: '$greeting', fontSize: 18 },
              },
            ],
          },
        ],
      },
    ]);
    await act(async () => root.unmount());
    await setOpenFile(filePath);
    await renderApp({ taskRef });
    await clickButton('打开设计稿');
    checkLayout();
    await click(layerRow('caption'));
    expect(propertyInput('字号').value).toBe('18');
    await setInput('字号', '20');
    await pressKey('字号', 'Enter');
    expect(sceneNode('caption').node).toMatchObject({ fontSize: 20 });
    await pressSaveShortcut();
    expect(savedFileAsText(await readFile(filePath, 'utf8'))).toMatchObject({
      variables,
      children: [
        {
          children: [
            { enabled: false },
            { textStyle: { content: '$greeting', fontSize: 20 } },
          ],
        },
      ],
    });
  });

  it('leaves a blank design clean for missing references, no changes and a stop before publish', async () => {
    const saves: SaveDesignFileInput[] = [];
    saveDesignFile = (input) => {
      saves.push(input);
      return saver.save(input);
    };
    const taskRef = createRef<StartLocalTask>();
    const paused = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await renderApp({ taskRef, saveDelayMs: 0 });
    await clickButton('新建设计稿');
    const task = await startLocalTask(
      taskRef,
      { taskId: 'new', targets: 'document' },
      async () => {
        paused.resolve();
        await release.promise;
      },
    );
    expect(
      taskRef.current!({ taskId: 'other', targets: 'document' }),
    ).toMatchObject({
      error: { code: 'DOCUMENT_BUSY' },
    });
    expect(
      await task.submit({
        operations: [card, { ...title, parentId: '@missing' }],
      }),
    ).toMatchObject({
      success: false,
      revision: 0,
      error: { code: 'INVALID_REFERENCE' },
    });
    const pending = task.submit({ operations: [card, title] });
    await paused.promise;
    expect(control('canvas').textContent).toContain('空白设计稿');
    expect(control('layer-tree').textContent).toContain('还没有元素');
    await act(async () => task.stop());
    release.resolve();
    expect(await pending).toMatchObject({ error: { code: 'TASK_INACTIVE' } });
    const next = await startLocalTask(taskRef, {
      taskId: 'unchanged',
      targets: 'document',
    });
    const result = await act(async () =>
      next.submit({ operations: [card, { type: 'delete', id: '@card' }] }),
    );
    expect(result).toMatchObject({ success: true, revision: 0 });
    await act(async () => next.complete());
    await settle();
    expect(buttonByText('撤销').disabled).toBe(true);
    expect(control('canvas').textContent).toContain('空白设计稿');
    expect(saves).toEqual([]);
  });

  it('shows and saves only the first batch after a rejected move and stop', async () => {
    const taskRef = createRef<StartLocalTask>();
    await renderApp({ taskRef, saveDelayMs: 60_000 });
    await clickButton('新建设计稿');
    const task = await startLocalTask(taskRef, {
      taskId: 'login',
      targets: 'document',
    });
    const first = await act(async () =>
      task.submit({ operations: [card, title] }),
    );
    if (!first.success) throw new Error(first.error.message);
    const { card: frame, title: id } = first.references;
    expect(layerRow(frame).textContent).toContain('登录卡片');
    await click(layerRow(id));
    const assertTitle = () => {
      expect(sceneNode(frame).children.map((child) => child.id)).toEqual([id]);
      expect(sceneNode(id).text).toBe('欢迎回来');
      expect(canvas.engine?.selection?.id).toBe(id);
      expect(layerRow(id).textContent).toContain('标题');
      expect(layerRow(id).getAttribute('aria-pressed')).toBe('true');
      expect(propertyInput('字号').value).toBe('24');
    };
    assertTitle();
    expect(
      await act(async () =>
        task.submit({
          operations: [
            {
              type: 'update',
              id,
              properties: { textStyle: { content: '登录' } },
            },
            { type: 'move', id: frame, parentId: frame },
          ],
        }),
      ),
    ).toMatchObject({
      success: false,
      revision: first.revision,
      error: {
        code: 'INVALID_PARENT',
        operationIndex: 1,
        path: '$.operations[1].parentId',
      },
    });
    await act(async () => task.stop());
    assertTitle();
    await pressSaveShortcut();
    expect(writeLog.map(savedFileAsText)).toMatchObject([
      {
        children: [
          { id: frame, children: [{ id, textStyle: title.element.textStyle }] },
        ],
      },
    ]);
    await clickButton('撤销');
    expect(control('canvas').textContent).toContain('空白设计稿');
    expect(control('layer-tree').textContent).toContain('还没有元素');
    await clickButton('重做');
    await click(layerRow(id));
    assertTitle();
  });
});

describe('desktop editing workflow', () => {
  it('starts a targeted task in the background and saves and undoes the whole round there', async () => {
    const background = await writeJson('background.json', frameWithText);
    const foreground = await writeJson('foreground.json', frameWithText);
    const taskRef = createRef<StartLocalTask>();
    await renderApp({ taskRef, saveDelayMs: 0 });
    await setOpenFile(background);
    await clickButton('打开设计稿');
    await click(layerRow('main'));
    await setOpenFile(foreground);
    await clickButton('打开设计稿');
    await click(layerRow('title'));

    const target = taskRef.current!.targetFor(background);
    const task = await startLocalTask(taskRef, { taskId: 'round', target });
    expect(taskRef.current!({ taskId: 'second', target })).toMatchObject({
      error: { code: 'DOCUMENT_BUSY' },
    });
    await editCanvasText(canvas, container, 'title', '前台编辑');
    await act(async () => {
      for (const id of ['title', 'caption']) {
        const result = await task.submit({
          operations: [
            {
              type: 'update',
              id,
              properties: { textStyle: { content: '后台编辑' } },
            },
          ],
        });
        expect(result.success).toBe(true);
      }
      task.complete();
    });
    await settle();
    expect(sceneNode('title').text).toBe('前台编辑');
    expect(await readFile(background, 'utf8')).toContain('后台编辑');
    expect(await readFile(foreground, 'utf8')).toContain('前台编辑');
    await click(
      within(container).getByRole('tab', { name: 'background.json' }),
    );
    await settle();
    expect(sceneNode('title').text).toBe('后台编辑');
    expect(sceneNode('caption').text).toBe('后台编辑');
    await clickButton('撤销');
    expect(sceneNode('title').text).toBe('旧标题');
    expect(sceneNode('caption').text).toBe('说明文字');
  });

  it('rejects a targeted task for a missing design, another window or a replaced session', async () => {
    const filePath = await writeJson('reloaded.json', frameWithText);
    const taskRef = createRef<StartLocalTask>();
    await setOpenFile(filePath);
    await renderApp({ taskRef });
    await clickButton('打开设计稿');
    const previous = taskRef.current!.targetFor(filePath)!;
    await clickButton('打开设计稿');
    const current = taskRef.current!.targetFor(filePath)!;
    expect(current.documentId).toBe(previous.documentId);
    for (const target of [
      previous,
      taskRef.current!.targetFor('missing.json'),
      { ...current, windowId: 'other' },
      { ...current, documentId: 'other' },
    ]) {
      expect(
        taskRef.current!({ taskId: 'late', target, targets: 'document' }),
      ).toMatchObject({
        ok: false,
        error: { code: 'TASK_INACTIVE' },
      });
    }
    const task = await startLocalTask(taskRef, {
      taskId: 'current',
      targets: 'document',
    });
    await act(async () => task.stop());
  });

  it('rejects a targeted task during and after close without blocking the foreground design', async () => {
    const background = await writeJson('background.json', frameWithText);
    const foreground = await writeJson('foreground.json', frameWithText);
    const taskRef = createRef<StartLocalTask>();
    await renderApp({ taskRef, saveDelayMs: 60_000 });
    for (const filePath of [background, foreground]) {
      await setOpenFile(filePath);
      await clickButton('打开设计稿');
    }
    const target = taskRef.current!.targetFor(background);
    const task = await startLocalTask(taskRef, {
      taskId: 'background',
      target,
      targets: 'document',
    });
    await act(async () => {
      const result = await task.submit({
        operations: [{ type: 'delete', id: 'caption' }],
      });
      expect(result.success).toBe(true);
    });
    const saving = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    saveDesignFile = async (input) => {
      saving.resolve();
      await release.promise;
      return saver.save(input);
    };
    await click(
      within(container).getByRole('button', { name: '关闭 background.json' }),
    );
    await saving.promise;
    const late = () =>
      taskRef.current!({ taskId: 'late', target, targets: 'document' });
    const inactive = { ok: false, error: { code: 'TASK_INACTIVE' } };
    expect(late()).toMatchObject(inactive);
    const other = await startLocalTask(taskRef, {
      taskId: 'foreground',
      targets: 'document',
    });
    await act(async () => other.complete());
    release.resolve();
    await settle();
    expect(taskRef.current!.targetFor(background)).toBeUndefined();
    expect(late()).toMatchObject(inactive);
    expect(
      await task.submit({ operations: [{ type: 'delete', id: 'title' }] }),
    ).toMatchObject({
      error: { code: 'TASK_INACTIVE' },
    });
    expect(sceneNode('caption').text).toBe('说明文字');
  });

  it('keeps the background task, retry and history when its file is opened again', async () => {
    const first = await writeJson('first.json', frameWithText);
    const taskRef = createRef<StartLocalTask>();
    await setOpenFile(first);
    await renderApp({ taskRef, saveDelayMs: 0 });
    await clickButton('打开设计稿');
    const task = await startLocalTask(taskRef, {
      taskId: 'a',
      targets: 'document',
    });
    await setOpenFile(await writeJson('second.json', frameWithText));
    await clickButton('打开设计稿');
    failWrites = true;
    await act(async () =>
      task.submit({ operations: [{ type: 'delete', id: 'caption' }] }),
    );
    await settle();
    await setOpenFile(first);
    await clickButton('打开设计稿');
    expect(container.querySelector('[data-layer-id="caption"]')).toBeNull();
    expect(control('save-error').textContent).toContain('磁盘已满');
    expect(
      taskRef.current!({ taskId: 'other', targets: 'document' }),
    ).toMatchObject({
      error: { code: 'DOCUMENT_BUSY' },
    });
    failWrites = false;
    await clickButton('重试保存');
    expect(await readFile(first, 'utf8')).not.toContain('说明文字');
    await act(async () => task.stop());
    await clickButton('撤销');
    expect(sceneNode('caption').text).toBe('说明文字');
  });

  it('revokes both tasks before window close and retries the unsaved background design', async () => {
    const first = await writeJson('first.json', frameWithText);
    const second = await writeJson('second.json', frameWithText);
    const taskRef = createRef<StartLocalTask>();
    await setOpenFile(first);
    await renderApp({ taskRef, saveDelayMs: 60_000 });
    await clickButton('打开设计稿');
    const background = await startLocalTask(taskRef, {
      taskId: 'a',
      targets: 'document',
    });
    await setOpenFile(second);
    await clickButton('打开设计稿');
    const foreground = await startLocalTask(taskRef, {
      taskId: 'b',
      targets: 'document',
    });
    const request = {
      operations: [
        { type: 'update', id: 'title', properties: { name: '保留标题' } },
      ],
    };
    await act(async () => {
      await background.submit(request);
    });
    failWrites = true;
    await requestClose();
    expect(confirmCloseCalls).toBe(0);
    for (const task of [foreground, background]) {
      expect(await task.submit(request)).toMatchObject({
        error: { code: 'TASK_INACTIVE' },
      });
    }
    failWrites = false;
    await clickButton('重试保存');
    expect(confirmCloseCalls).toBe(1);
    expect(
      await act(async () =>
        taskRef.current!({ taskId: 'during-teardown', targets: 'document' }),
      ),
    ).toMatchObject({ ok: false, error: { code: 'TASK_INACTIVE' } });
    expect(await readFile(first, 'utf8')).toContain('保留标题');
    expect(await readFile(second, 'utf8')).not.toContain('保留标题');
  });

  it('stops the background design before saving, retries its close and ignores its late batch', async () => {
    const first = await writeJson('background.json', frameWithText);
    const second = await writeJson('foreground.json', frameWithText);
    await setOpenFile(first);
    const taskRef = createRef<StartLocalTask>();
    await renderApp({ taskRef, saveDelayMs: 60_000 });
    await clickButton('打开设计稿');
    const paused = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let stopping = false;
    let count = 0;
    const task = await startLocalTask(
      taskRef,
      { taskId: 'round', targets: 'document' },
      async (signal) => {
        if (++count === 1) return;
        signal.addEventListener('abort', () => {
          stopping = true;
        });
        paused.resolve();
        await release.promise;
      },
    );
    await setOpenFile(second);
    await clickButton('打开设计稿');
    await click(layerRow('title'));
    await editCanvasText(canvas, container, 'title', '手动编辑');
    const other = await startLocalTask(taskRef, {
      taskId: 'round',
      targets: 'document',
    });
    const title = (content: string) => ({
      operations: [
        { type: 'update', id: 'title', properties: { textStyle: { content } } },
      ],
    });
    await act(async () => {
      expect((await task.submit(title('后台提交'))).success).toBe(true);
      expect((await other.submit(title('前台提交'))).success).toBe(true);
    });
    expect(sceneNode('title').text).toBe('前台提交');
    const pending = task.submit(title('迟到提交'));
    await paused.promise;
    failWrites = true;
    await click(
      container.querySelector('[aria-label="关闭 background.json"]')!,
    );
    await settle();
    expect(stopping).toBe(true);
    expect(container.textContent).toContain('保存失败');
    expect(sceneNode('title').text).toBe('后台提交');
    failWrites = false;
    await clickButton('重试保存');
    expect(
      container.querySelector('[aria-label="关闭 background.json"]'),
    ).toBeNull();
    expect(await readFile(first, 'utf8')).toContain('后台提交');
    release.resolve();
    expect(await pending).toMatchObject({
      success: false,
      error: { code: 'TASK_INACTIVE' },
    });
    expect(sceneNode('title').text).toBe('前台提交');
    await act(async () => other.complete());
    await clickButton('撤销');
    expect(sceneNode('title').text).toBe('手动编辑');
  });

  it('a targeted task leaves invalid input and a valid preview in another design untouched', async () => {
    const background = await writeJson('background.json', frameWithText);
    const foreground = await writeJson('foreground.json', frameWithText);
    const taskRef = createRef<StartLocalTask>();
    await renderApp({ taskRef });
    for (const filePath of [background, foreground]) {
      await setOpenFile(filePath);
      await clickButton('打开设计稿');
    }
    await click(layerRow('title'));
    const input = propertyInput('不透明度');
    await act(async () => input.focus());
    await setInput('不透明度', '120');
    const target = taskRef.current!.targetFor(background);
    const task = await startLocalTask(taskRef, {
      taskId: 'first',
      target,
      targets: 'document',
    });
    expect(input.value).toBe('120');
    expect(document.activeElement).toBe(input);
    await act(async () => task.complete());
    const active = taskRef.current!.targetFor(foreground);
    expect(
      await act(async () =>
        taskRef.current!({ taskId: 'invalid', target: active }),
      ),
    ).toMatchObject({
      error: { code: 'INVALID_OPERATION' },
    });
    expect(container.textContent).toContain('输入无效');
    await setInput('不透明度', '60');
    const next = await startLocalTask(taskRef, {
      taskId: 'second',
      target,
      targets: 'document',
    });
    expect(document.activeElement).toBe(input);
    expect(next.startRevision).toBe(0);
    await act(async () => next.complete());
    const corrected = await startLocalTask(taskRef, {
      taskId: 'corrected',
      target: active,
    });
    expect(corrected.startRevision).toBe(1);
    await act(async () => corrected.complete());
  });

  it('keeps invalid input and commits corrected input before locking the design', async () => {
    const filePath = await writeJson('draft.json', frameWithText);
    await setOpenFile(filePath);
    const taskRef = createRef<StartLocalTask>();
    await renderApp({ taskRef });
    await clickButton('打开设计稿');
    await click(layerRow('title'));
    await setInput('不透明度', '120');
    await act(async () => {
      expect(taskRef.current!({ taskId: 'invalid' })).toMatchObject({
        ok: false,
      });
    });
    expect(propertyInput('不透明度').value).toBe('120');
    expect(container.textContent).toContain('输入无效');
    await setInput('不透明度', '60');
    const task = await startLocalTask(taskRef, { taskId: 'style' });
    expect(task.startRevision).toBe(1);
    expect(propertyInput('不透明度').matches(':disabled')).toBe(true);
    await act(async () => canvas.engine?.doubleClickText('title'));
    expect(
      container.querySelector('[data-testid="canvas-text-input"]'),
    ).toBeNull();
    expect(
      layerRow('title')
        .parentElement?.querySelector('button[aria-label^="隐藏"]')
        ?.matches(':disabled'),
    ).toBe(true);
    await click(control('tool-frame'));
    expect(control('tool-frame').getAttribute('aria-pressed')).not.toBe('true');
    await click(control('tool-hand'));
    expect(control('tool-hand').getAttribute('aria-pressed')).toBe('true');
    await click(control('tool-pointer'));
    await click(layerRow('caption'));
    expect(propertyInput('不透明度').matches(':disabled')).toBe(true);
    await act(async () => {
      const response = await task.submit({
        operations: [
          { type: 'update', id: 'title', properties: { name: '已绑定标题' } },
        ],
      });
      expect(response.success).toBe(true);
      task.stop();
    });
    await click(layerRow('title'));
    expect(propertyInput('不透明度').matches(':disabled')).toBe(false);
    expect(propertyInput('不透明度').value).toBe('60');
    expect(layerRow('title').textContent).toContain('已绑定标题');
  });

  it('creates a blank file immediately and assigns distinct default names', async () => {
    await renderApp();

    await clickButton('新建设计稿');

    expect(container.textContent).toContain('未命名.json');
    const first = JSON.parse(
      await readFile(path.join(directory, '未命名.json'), 'utf8'),
    ) as { version: number; children: unknown[]; filePath: string };
    expect(first.version).toBe(2);
    expect(first.children).toEqual([]);
    expect(first.filePath).toBe(path.join(directory, '未命名.json'));

    await clickButton('新建设计稿');
    expect(container.textContent).toContain('未命名-2.json');

    const names = (await readdir(directory)).sort();
    expect(names).toContain('未命名.json');
    expect(names).toContain('未命名-2.json');
    const second = JSON.parse(
      await readFile(path.join(directory, '未命名-2.json'), 'utf8'),
    ) as { filePath: string };
    expect(second.filePath).toBe(path.join(directory, '未命名-2.json'));
  });

  it('starts the two-second save timer after the last change', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const filePath = await writeJson('debounce.json', frameWithText);
    await setOpenFile(filePath);
    const saveCalls: SaveDesignFileInput[] = [];
    saveDesignFile = async (input) => {
      saveCalls.push(input);
      return {
        status: 'skipped',
        filePath: input.filePath ?? filePath,
        fingerprint: 'stub',
      };
    };
    await renderApp({ saveDelayMs: 2000 });

    await clickButton('打开设计稿');
    await click(layerRow('title'));
    await editCanvasText(canvas, container, 'title', '第一次编辑');
    await act(async () => {
      vi.advanceTimersByTime(1500);
      await Promise.resolve();
    });
    expect(saveCalls).toHaveLength(0);

    await editCanvasText(canvas, container, 'title', '最后一次编辑');
    await act(async () => {
      vi.advanceTimersByTime(1999);
      await Promise.resolve();
    });
    expect(saveCalls).toHaveLength(0);

    await act(async () => {
      vi.advanceTimersByTime(1);
      for (let round = 0; round < 10; round += 1) {
        await Promise.resolve();
      }
    });
    expect(saveCalls).toHaveLength(1);
    expect(
      saveCalls[0]?.document.children[0]?.type === 'frame'
        ? saveCalls[0].document.children[0].children?.[0]
        : undefined,
    ).toMatchObject({ textStyle: { content: '最后一次编辑' } });
  });

  it('pauses autosave while a property preview is open and restarts after commit', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const filePath = await writeJson('preview-pause.json', rectangleDocument);
    await setOpenFile(filePath);
    const saveCalls: SaveDesignFileInput[] = [];
    saveDesignFile = async (input) => {
      saveCalls.push(input);
      return {
        status: 'skipped',
        filePath: input.filePath ?? filePath,
        fingerprint: 'stub',
      };
    };
    await renderApp({ saveDelayMs: 2000 });
    await clickButton('打开设计稿');
    await click(layerRow('box'));

    // A completed edit starts the delayed save.
    await setInput('不透明度', '40');
    await pressKey('不透明度', 'Enter');
    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(saveCalls).toHaveLength(0);

    // Starting another edit pauses the timer; stopping on a preview never saves.
    await setInput('X', '120');
    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });
    expect(saveCalls).toHaveLength(0);

    // Completing the edit restarts the full delay.
    await pressKey('X', 'Enter');
    await act(async () => {
      vi.advanceTimersByTime(1999);
      await Promise.resolve();
    });
    expect(saveCalls).toHaveLength(0);
    await act(async () => {
      vi.advanceTimersByTime(1);
      for (let round = 0; round < 10; round += 1) {
        await Promise.resolve();
      }
    });
    expect(saveCalls).toHaveLength(1);
    expect(saveCalls[0]?.document.children[0]).toMatchObject({
      id: 'box',
      x: 120,
      opacity: 0.4,
    });
  });

  it('pauses autosave while an invalid draft is open and resumes when it ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const filePath = await writeJson('invalid-pause.json', rectangleDocument);
    await setOpenFile(filePath);
    const saveCalls: SaveDesignFileInput[] = [];
    saveDesignFile = async (input) => {
      saveCalls.push(input);
      return {
        status: 'skipped',
        filePath: input.filePath ?? filePath,
        fingerprint: 'stub',
      };
    };
    await renderApp({ saveDelayMs: 2000 });
    await clickButton('打开设计稿');
    await click(layerRow('box'));

    await setInput('不透明度', '40');
    await pressKey('不透明度', 'Enter');
    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(saveCalls).toHaveLength(0);

    await setInput('不透明度', '120');
    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });
    expect(saveCalls).toHaveLength(0);

    // Escape ends the edit, so the committed change saves after the delay.
    await pressKey('不透明度', 'Escape');
    await act(async () => {
      vi.advanceTimersByTime(2000);
      for (let round = 0; round < 10; round += 1) {
        await Promise.resolve();
      }
    });
    expect(saveCalls).toHaveLength(1);
    expect(saveCalls[0]?.document.children[0]).toMatchObject({
      id: 'box',
      opacity: 0.4,
    });
  });

  it('commits the current legal input and saves immediately on Ctrl+S', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const filePath = await writeJson('ctrl-s.json', rectangleDocument);
    await setOpenFile(filePath);
    const saveCalls: SaveDesignFileInput[] = [];
    saveDesignFile = async (input) => {
      saveCalls.push(input);
      return {
        status: 'skipped',
        filePath: input.filePath ?? filePath,
        fingerprint: 'stub',
      };
    };
    await renderApp({ saveDelayMs: 2000 });
    await clickButton('打开设计稿');
    await click(layerRow('box'));

    await setInput('X', '120');
    expect(buttonByText('撤销').disabled).toBe(true);

    await pressSaveShortcut(propertyInput('X'));

    expect(saveCalls).toHaveLength(1);
    expect(saveCalls[0]?.document.children[0]).toMatchObject({
      id: 'box',
      x: 120,
    });
    expect(buttonByText('撤销').disabled).toBe(false);

    // The pending debounce was cancelled, so no second save follows.
    await act(async () => {
      vi.advanceTimersByTime(5000);
      for (let round = 0; round < 10; round += 1) {
        await Promise.resolve();
      }
    });
    expect(saveCalls).toHaveLength(1);

    await clickButton('撤销');
    expect(propertyInput('X').value).toBe('10');
  });

  it('keeps an invalid input and its committed data on Ctrl+S until it is fixed', async () => {
    const filePath = await writeJson('ctrl-s-invalid.json', rectangleDocument);
    await setOpenFile(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('box'));

    await setInput('不透明度', '120');
    expect(
      container.querySelector('[data-testid="property-opacity-invalid"]'),
    ).not.toBeNull();

    await pressSaveShortcut(propertyInput('不透明度'));

    // The draft and the committed document are both kept, and the user is
    // told to correct the value instead of receiving a silent save.
    expect(propertyInput('不透明度').value).toBe('120');
    expect(propertyInput('不透明度').getAttribute('aria-invalid')).toBe('true');
    expect(container.textContent).toContain('输入无效');
    expect(container.textContent).toContain('修正');
    expect(buttonByText('撤销').disabled).toBe(true);
    expect(writeLog).toHaveLength(0);

    await setInput('不透明度', '40');
    expect(
      container.querySelector('[data-testid="property-opacity-invalid"]'),
    ).toBeNull();
    expect(container.querySelector('[data-testid="input-notice"]')).toBeNull();
    await pressSaveShortcut(propertyInput('不透明度'));

    expect(writeLog).toHaveLength(1);
    const saved = JSON.parse(writeLog[0] ?? '{}') as {
      children: Array<Record<string, unknown>>;
    };
    expect(saved.children[0]).toMatchObject({ id: 'box', opacity: 0.4 });
  });

  it('saves committed data on Ctrl+S while an invalid draft stays open', async () => {
    const filePath = await writeJson(
      'ctrl-s-invalid-committed.json',
      rectangleDocument,
    );
    await setOpenFile(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('box'));

    await setInput('不透明度', '40');
    await pressKey('不透明度', 'Enter');
    await setInput('不透明度', '120');
    await pressSaveShortcut(propertyInput('不透明度'));

    // The invalid draft is kept, while the committed 40% is what gets saved.
    expect(propertyInput('不透明度').value).toBe('120');
    expect(
      container.querySelector('[data-testid="input-notice"]'),
    ).not.toBeNull();
    expect(writeLog).toHaveLength(1);
    const saved = JSON.parse(writeLog[0] ?? '{}') as {
      children: Array<Record<string, unknown>>;
    };
    expect(saved.children[0]).toMatchObject({ id: 'box', opacity: 0.4 });
  });

  it('cancels an invalid draft when the selection changes and explains why', async () => {
    const filePath = await writeJson('invalid-switch.json', {
      version: 2,
      children: [
        ...rectangleDocument.children,
        {
          id: 'other',
          type: 'rectangle',
          x: 120,
          y: 160,
          width: 40,
          height: 40,
        },
      ],
    });
    await setOpenFile(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('box'));

    await setInput('不透明度', '120');
    await click(layerRow('other'));

    expect(
      container.querySelector('[data-testid="input-notice"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain('输入无效');
    expect(buttonByText('撤销').disabled).toBe(true);

    // The invalid value is dropped, not committed, when its element returns.
    await click(layerRow('box'));
    expect(propertyInput('不透明度').value).toBe('80');
    expect(
      container.querySelector('[data-testid="property-opacity-invalid"]'),
    ).toBeNull();

    await requestClose();
    expect(writeLog).toHaveLength(0);
    const saved = JSON.parse(await readFile(filePath, 'utf8')) as {
      children: Array<Record<string, unknown>>;
    };
    expect(saved.children[0]).toMatchObject({ id: 'box', opacity: 0.8 });
  });

  it('skips the write when the content is restored to the saved snapshot', async () => {
    const filePath = await writeJson('restore.json', frameWithText);
    await setOpenFile(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('title'));

    await editCanvasText(canvas, container, 'title', '临时修改');
    await editCanvasText(canvas, container, 'title', '旧标题');
    await requestClose();

    expect(confirmCloseCalls).toBe(1);
    expect(writeLog).toHaveLength(0);
  });

  it('flushes a pending save on close and keeps ids, order and styles on reopen', async () => {
    const filePath = await writeJson('close.json', frameWithText);
    await setOpenFile(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('title'));
    await editCanvasText(canvas, container, 'title', '关闭前保存');

    await requestClose();

    expect(confirmCloseCalls).toBe(1);
    const saved = savedFileAsText(await readFile(filePath, 'utf8')) as {
      filePath: string;
      children: Array<{ children: unknown[] }>;
    };
    expect(saved.filePath).toBe(filePath);
    const reopened = await readDesignFile(filePath);
    expect(reopened.status).toBe('opened');
    if (reopened.status === 'opened') {
      expect(
        reopened.document.children[0]?.type === 'frame'
          ? reopened.document.children[0].children?.map((child) => child.id)
          : [],
      ).toEqual(['title', 'caption']);
    }
  });

  it('saves typography and canvas text edits on a fixed-size text element', async () => {
    const frame = frameWithText.children[0]!;
    const filePath = await writeJson('typography.json', {
      ...frameWithText,
      children: [
        {
          ...frame,
          children: [
            frame.children[0],
            {
              id: 'caption',
              type: 'text',
              textStyle: {
                content: '说明文字',
                textGrowth: 'fixed-width-height',
                width: 54,
                height: 64.8,
              },
            },
          ],
        },
      ],
    });
    await setOpenFile(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('caption'));

    await editCanvasText(canvas, container, 'caption', '第一行\n第二行');
    expect(sceneNode('caption').text).toBe('第一行\n第二行');

    await selectOption('字体', 'Inter');
    await setInput('字号', '18');
    await pressKey('字号', 'Enter');
    await selectOption('字重', '700');
    await setInput('行高', '1.8');
    await pressKey('行高', 'Enter');
    const centerText = container.querySelector<HTMLButtonElement>(
      '[data-testid="property-group-text"] button[aria-label="水平居中"]',
    )!;
    await click(centerText);

    expect(sceneNode('caption').node).toMatchObject({
      fontFamily: 'Inter',
      fontSize: 18,
      fontWeight: 700,
      lineHeight: { type: 'percent', value: 1.8 },
      textAlign: 'center',
      textWrap: 'break',
    });
    expect(sceneNode('caption').box).toMatchObject({
      width: 54,
      height: 64.8,
    });

    await requestClose();
    expect(confirmCloseCalls).toBe(1);

    const saved = savedFileAsText(await readFile(filePath, 'utf8')) as {
      children: Array<{ children: Array<Record<string, unknown>> }>;
    };
    const caption = saved.children[0]?.children[1] ?? {};
    expect(caption).toMatchObject({
      id: 'caption',
      type: 'text',
      textStyle: {
        content: '第一行\n第二行',
        fontFamily: 'Inter',
        fontSize: 18,
        fontWeight: 700,
        lineHeight: 1.8,
        textAlign: 'center',
        textGrowth: 'fixed-width-height',
        width: 54,
        height: 64.8,
      },
    });

    await setOpenFile(filePath);
    await clickButton('打开设计稿');
    await click(layerRow('caption'));
    expect(propertyInput('字号').value).toBe('18');
    expect(propertyInput('字体').value).toBe('Inter');
    expect(propertyInput('行高').value).toBe('1.8');
    expect(propertyInput('宽度').disabled).toBe(false);
    expect(propertyInput('高度').disabled).toBe(false);
    expect(sceneNode('caption').text).toBe('第一行\n第二行');
    expect(sceneNode('caption').box).toMatchObject({
      width: 54,
      height: 64.8,
    });
  });

  it('saves the current draft before switching and applies the opened document', async () => {
    const firstPath = await writeJson('first.json', frameWithText);
    const secondPath = await writeJson('second.json', {
      version: 2,
      children: [
        {
          id: 'second-title',
          type: 'text',
          textStyle: { content: '第二份标题' },
        },
      ],
    });
    await setOpenFile(firstPath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('title'));
    await setInput('字号', '32');
    expect(sceneNode('title').node).toMatchObject({ fontSize: 32 });

    const secondResult = await readDesignFile(secondPath);
    openDesignFile = async () => secondResult;
    await clickButton('打开设计稿');

    expect(container.textContent).toContain('第二份标题');
    const reopened = await readDesignFile(firstPath);
    expect(reopened.status).toBe('opened');
    if (reopened.status === 'opened') {
      expect(
        reopened.document.children[0]?.type === 'frame'
          ? reopened.document.children[0].children?.[0]
          : undefined,
      ).toMatchObject({ textStyle: { fontSize: 32 } });
    }
  });

  it('cancels an invalid draft before switching design documents', async () => {
    const firstPath = await writeJson(
      'invalid-switch-first.json',
      frameWithText,
    );
    const secondPath = await writeJson('invalid-switch-second.json', {
      version: 2,
      children: [
        {
          id: 'second-title',
          type: 'text',
          textStyle: { content: '第二份标题' },
        },
      ],
    });
    await setOpenFile(firstPath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('title'));

    await setInput('不透明度', '120');
    const secondResult = await readDesignFile(secondPath);
    openDesignFile = async () => secondResult;
    await clickButton('打开设计稿');

    expect(container.textContent).toContain('第二份标题');
    expect(container.textContent).toContain('输入无效');
    const first = await readDesignFile(firstPath);
    expect(first.status).toBe('opened');
    if (first.status === 'opened') {
      expect(
        first.document.children[0]?.type === 'frame'
          ? first.document.children[0].children?.[0]
          : undefined,
      ).toMatchObject({ textStyle: { content: '旧标题' } });
    }
    expect(writeLog).toHaveLength(0);
  });

  it('keeps edits and the last complete file after a failed close save, then retries', async () => {
    const filePath = await writeJson('failure.json', frameWithText);
    await setOpenFile(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('title'));
    await editCanvasText(canvas, container, 'title', '失败后的编辑');

    failWrites = true;
    await requestClose();

    expect(confirmCloseCalls).toBe(0);
    expect(
      container.querySelector('[data-testid="save-error"]'),
    ).not.toBeNull();
    expect(sceneNode('title').text).toBe('失败后的编辑');
    const onDisk = JSON.parse(await readFile(filePath, 'utf8')) as {
      children: Array<{ children: Array<{ textStyle: { content: string } }> }>;
    };
    expect(onDisk.children[0]?.children[0]?.textStyle.content).toBe('旧标题');

    failWrites = false;
    await clickButton('重试保存');

    expect(confirmCloseCalls).toBe(1);
    expect(container.querySelector('[data-testid="save-error"]')).toBeNull();
    const retried = JSON.parse(await readFile(filePath, 'utf8')) as {
      children: Array<{ children: Array<{ textStyle: { content: string } }> }>;
    };
    expect(retried.children[0]?.children[0]?.textStyle.content).toBe(
      '失败后的编辑',
    );
  });

  it('offers cancel close after a failed close save and keeps the edits', async () => {
    const filePath = await writeJson('close-cancel.json', frameWithText);
    const taskRef = createRef<StartLocalTask>();
    await setOpenFile(filePath);
    await renderApp({ taskRef });
    await clickButton('打开设计稿');
    await click(layerRow('title'));
    await editCanvasText(canvas, container, 'title', '取消关闭前的编辑');

    failWrites = true;
    await requestClose();

    expect(confirmCloseCalls).toBe(0);
    const notice = control('save-error');
    expect(notice.closest('[data-sonner-toast]')).not.toBeNull();
    expect(
      within(notice).getByRole('button', { name: '重试保存' }),
    ).toBeDefined();
    expect(
      within(notice).getByRole('button', { name: '放弃修改并关闭' }),
    ).toBeDefined();
    await clickButton('重试保存');
    expect(confirmCloseCalls).toBe(0);
    expect(
      container.querySelectorAll('[data-testid="save-error"]'),
    ).toHaveLength(1);
    await click(
      within(control('save-error')).getByRole('button', {
        name: /^取消关闭$/,
      }),
    );
    const remaining = within(control('save-error'));
    expect(remaining.getByRole('button', { name: '重试保存' })).toBeDefined();
    expect(remaining.queryByRole('button', { name: '取消关闭' })).toBeNull();
    expect(
      remaining.queryByRole('button', { name: '放弃修改并关闭' }),
    ).toBeNull();

    const resumed = await startLocalTask(taskRef, {
      taskId: 'resumed',
      targets: 'document',
    });
    await act(async () => resumed.stop());
    expect(confirmCloseCalls).toBe(0);
    expect(sceneNode('title').text).toBe('取消关闭前的编辑');
    expect(
      container.querySelector('[data-testid="save-error"]'),
    ).not.toBeNull();

    // Ctrl+S retries the save without closing, so work can continue.
    failWrites = false;
    await pressSaveShortcut();
    expect(container.querySelector('[data-testid="save-error"]')).toBeNull();
    expect(confirmCloseCalls).toBe(0);
    const saved = JSON.parse(await readFile(filePath, 'utf8')) as {
      children: Array<{ children: Array<{ textStyle: { content: string } }> }>;
    };
    expect(saved.children[0]?.children[0]?.textStyle.content).toBe(
      '取消关闭前的编辑',
    );

    await requestClose();
    expect(confirmCloseCalls).toBe(1);
  });

  it('closes without writing when the user discards a failed close save', async () => {
    const filePath = await writeJson('close-discard.json', frameWithText);
    await setOpenFile(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('title'));
    await editCanvasText(canvas, container, 'title', '放弃的编辑');

    failWrites = true;
    await requestClose();
    await clickButton('放弃修改并关闭');

    expect(confirmCloseCalls).toBe(1);
    expect(writeLog).toHaveLength(0);
    expect(container.querySelector('[data-testid="save-error"]')).toBeNull();
    const saved = JSON.parse(await readFile(filePath, 'utf8')) as {
      children: Array<{ children: Array<{ textStyle: { content: string } }> }>;
    };
    expect(saved.children[0]?.children[0]?.textStyle.content).toBe('旧标题');
  });

  it('retries autosave after the next completed edit following a failure', async () => {
    const filePath = await writeJson('autosave-retry.json', frameWithText);
    await setOpenFile(filePath);
    await renderApp({ saveDelayMs: 10 });
    await clickButton('打开设计稿');
    await click(layerRow('title'));

    failWrites = true;
    await editCanvasText(canvas, container, 'title', '第一次失败');
    await settle(120);
    expect(
      container.querySelector('[data-testid="save-error"]'),
    ).not.toBeNull();
    expect(writeLog).toHaveLength(0);

    failWrites = false;
    await editCanvasText(canvas, container, 'title', '下一次合法编辑');
    await settle(120);

    expect(container.querySelector('[data-testid="save-error"]')).toBeNull();
    expect(writeLog).toHaveLength(1);
    const saved = JSON.parse(writeLog[0] ?? '{}') as {
      children: Array<{ children: Array<{ textStyle: { content: string } }> }>;
    };
    expect(saved.children[0]?.children[0]?.textStyle.content).toBe(
      '下一次合法编辑',
    );
  });

  it('waits for a successful retry before switching after a failed save', async () => {
    const firstPath = await writeJson('pending-first.json', frameWithText);
    const secondPath = await writeJson('pending-second.json', {
      version: 2,
      children: [
        {
          id: 'pending-second',
          type: 'text',
          textStyle: { content: '待切换标题' },
        },
      ],
    });
    await setOpenFile(firstPath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('title'));
    await editCanvasText(canvas, container, 'title', '切换前的编辑');

    failWrites = true;
    const secondResult = await readDesignFile(secondPath);
    openDesignFile = async () => secondResult;
    await clickButton('打开设计稿');

    expect(sceneNode('title').text).toBe('切换前的编辑');
    expect(container.textContent).not.toContain('待切换标题');
    expect(
      container.querySelector('[data-testid="save-error"]'),
    ).not.toBeNull();

    failWrites = false;
    await clickButton('重试保存');

    expect(container.textContent).toContain('待切换标题');
    expect(container.textContent).toContain('pending-second.json');
    const savedFirst = await readDesignFile(firstPath);
    expect(savedFirst.status).toBe('opened');
    if (savedFirst.status === 'opened') {
      expect(
        savedFirst.document.children[0]?.type === 'frame'
          ? savedFirst.document.children[0].children?.[0]
          : undefined,
      ).toMatchObject({ textStyle: { content: '切换前的编辑' } });
    }
  });

  it('keeps variables and their bindings when another element is edited', async () => {
    const filePath = await writeJson('variables.json', {
      version: 2,
      variables: {
        'label-title': { type: 'string', value: '变量标题' },
        'color-brand': { type: 'color', value: '#3366ff' },
      },
      children: [
        {
          id: 'variables-frame',
          type: 'frame',
          layout: 'vertical',
          width: 320,
          height: 200,
          gap: 8,
          children: [
            {
              id: 'bound-title',
              type: 'text',
              textStyle: { content: '$label-title' },
              fill: [{ type: 'color', color: '$color-brand' }],
            },
            { id: 'caption', type: 'text', textStyle: { content: '普通说明' } },
          ],
        },
      ],
    });
    await setOpenFile(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    expect(sceneNode('bound-title').text).toBe('变量标题');

    await click(layerRow('caption'));
    await editCanvasText(canvas, container, 'caption', '编辑后的说明');
    await requestClose();

    const reopened = await readDesignFile(filePath);
    expect(reopened.status).toBe('opened');
    if (reopened.status !== 'opened') {
      return;
    }
    expect(reopened.document.variables).toEqual({
      'label-title': { type: 'string', value: '变量标题' },
      'color-brand': { type: 'color', value: '#3366ff' },
    });
    const frame = reopened.document.children[0];
    if (frame?.type !== 'frame') {
      throw new Error('Expected the variables frame');
    }
    expect(frame.children?.[0]).toMatchObject({
      id: 'bound-title',
      textStyle: { content: '$label-title' },
      fill: [{ type: 'color', color: '$color-brand' }],
    });
    expect(frame.children?.[1]).toMatchObject({
      id: 'caption',
      textStyle: { content: '编辑后的说明' },
    });

    expect(sceneNode('bound-title').text).toBe('变量标题');
  });

  it('records the new absolute path when a saved design with variables is moved and reopened', async () => {
    const originalDirectory = path.join(directory, 'original');
    const movedDirectory = path.join(directory, 'moved');
    await mkdir(originalDirectory, { recursive: true });
    await mkdir(movedDirectory, { recursive: true });
    const originalPath = path.join(originalDirectory, 'moved.json');
    const movedPath = path.join(movedDirectory, 'moved.json');
    const savedVariables = {
      'label-title': { type: 'string', value: '变量标题' },
      'color-brand': { type: 'color', value: '#3366ff' },
    };
    await writeFile(
      originalPath,
      JSON.stringify({
        version: 2,
        filePath: originalPath,
        variables: savedVariables,
        children: [
          {
            id: 'moved-frame',
            type: 'frame',
            layout: 'vertical',
            width: 320,
            height: 200,
            gap: 8,
            children: [
              {
                id: 'bound-title',
                type: 'text',
                textStyle: { content: '$label-title' },
                fill: [{ type: 'color', color: '$color-brand' }],
              },
              {
                id: 'caption',
                type: 'text',
                textStyle: { content: '移动前说明' },
              },
            ],
          },
        ],
      }),
      'utf8',
    );
    await rename(originalPath, movedPath);

    const saveCalls: SaveDesignFileInput[] = [];
    const saveThroughSaver = saveDesignFile;
    saveDesignFile = (input) => {
      saveCalls.push(input);
      return saveThroughSaver(input);
    };

    await setOpenFile(movedPath);
    await renderApp();
    await clickButton('打开设计稿');

    // Opening the moved file and changing only the selection skips the write.
    expect(sceneNode('bound-title').text).toBe('变量标题');
    await click(layerRow('caption'));
    expect(writeLog).toHaveLength(0);

    await editCanvasText(canvas, container, 'caption', '移动后说明');
    await requestClose();

    expect(confirmCloseCalls).toBe(1);
    expect(saveCalls).toHaveLength(1);
    expect(saveCalls[0]?.filePath).toBe(movedPath);
    expect(saveCalls[0]?.document.filePath).toBe(movedPath);

    // The written snapshot and its target path agree and keep variables.
    const written = savedFileAsText(await readFile(movedPath, 'utf8')) as {
      filePath: string;
      variables: unknown;
      children: Array<{ children: Array<Record<string, unknown>> }>;
    };
    expect(written.filePath).toBe(movedPath);
    expect(written.variables).toEqual(savedVariables);
    expect(written.children[0]?.children[0]).toMatchObject({
      id: 'bound-title',
      textStyle: { content: '$label-title' },
      fill: [{ type: 'color', color: '$color-brand' }],
    });

    // Reopening the saved file keeps elements and variable references usable.
    await act(async () => root.unmount());
    await renderApp();
    const reopened = await readDesignFile(movedPath);
    expect(reopened.status).toBe('opened');
    if (reopened.status !== 'opened') {
      return;
    }
    expect(reopened.document.filePath).toBe(movedPath);
    expect(reopened.document.variables).toEqual(savedVariables);

    await setOpenFile(movedPath);
    await clickButton('打开设计稿');
    expect(sceneNode('bound-title').text).toBe('变量标题');
    expect(sceneNode('caption').text).toBe('移动后说明');

    // Restoring the reopened document's saved content still skips the write.
    await click(layerRow('caption'));
    await editCanvasText(canvas, container, 'caption', '临时修改');
    await editCanvasText(canvas, container, 'caption', '移动后说明');
    await requestClose();
    expect(confirmCloseCalls).toBe(2);
    expect(writeLog).toHaveLength(1);
  });

  it('flushes before reading when the current file is reopened', async () => {
    const filePath = await writeJson('reopen-same.json', frameWithText);
    await setOpenFile(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('title'));
    await editCanvasText(canvas, container, 'title', '重开前的编辑');

    // Reading on demand means the reopened document sees the flushed write.
    openDesignFile = () => readDesignFile(filePath);
    await clickButton('打开设计稿');

    expect(sceneNode('title').text).toBe('重开前的编辑');
    expect(
      container.querySelector('[data-testid="property-panel"]'),
    ).toBeNull();
  });

  it('saves edits made while a write is in flight before confirming close', async () => {
    const filePath = await writeJson('in-flight.json', frameWithText);
    await setOpenFile(filePath);
    const snapshots: SaveDesignFileInput[] = [];
    let releaseFirstWrite: () => void = () => {};
    let markSaveStarted: () => void = () => {};
    const firstSaveStarted = new Promise<void>((resolve) => {
      markSaveStarted = resolve;
    });
    saveDesignFile = async (input) => {
      snapshots.push(input);
      if (snapshots.length === 1) {
        markSaveStarted();
        await new Promise<void>((resolve) => {
          releaseFirstWrite = resolve;
        });
      }
      return {
        status: 'skipped',
        filePath: input.filePath ?? filePath,
        fingerprint: 'stub',
      };
    };
    await renderApp({ saveDelayMs: 10 });
    await clickButton('打开设计稿');
    await click(layerRow('title'));

    await editCanvasText(canvas, container, 'title', '写入中的第一次编辑');
    await firstSaveStarted;
    await editCanvasText(canvas, container, 'title', '写入期间的新编辑');
    releaseFirstWrite();
    await settle();

    expect(snapshots).toHaveLength(2);
    expect(
      snapshots[0]?.document.children[0]?.type === 'frame'
        ? snapshots[0].document.children[0].children?.[0]
        : undefined,
    ).toMatchObject({ textStyle: { content: '写入中的第一次编辑' } });
    expect(
      snapshots[1]?.document.children[0]?.type === 'frame'
        ? snapshots[1].document.children[0].children?.[0]
        : undefined,
    ).toMatchObject({ textStyle: { content: '写入期间的新编辑' } });

    // With the latest content saved, closing no longer needs another write.
    await requestClose();
    expect(confirmCloseCalls).toBe(1);
    expect(snapshots).toHaveLength(2);
  });

  it.each(['same', 'different'])(
    'saves independent imported drafts from the %s source without overwriting the first design',
    async (source) => {
      const taskRef = createRef<StartLocalTask>();
      await renderApp({ taskRef, saveDelayMs: 60_000 });
      const pen = {
        version: '2.25',
        children: [{ id: 'title', type: 'text', content: '导入文案' }],
      };
      const first = await writeJson('甲.pen', pen);
      const second = source === 'same' ? first : await writeJson('乙.pen', pen);
      for (const [name, filePath] of [
        ['甲', first],
        ['乙', second],
      ] as const) {
        await setOpenFile(filePath);
        await clickButton('打开设计稿');
        const task = await startLocalTask(taskRef, {
          taskId: name,
          targets: 'document',
        });
        await act(async () => {
          await task.submit({
            operations: [{ type: 'update', id: 'title', properties: { name } }],
          });
          task.complete();
        });
        failWrites = true;
        await pressSaveShortcut();
        expect(control('save-error').textContent).toContain('磁盘已满');
        failWrites = false;
        await clickButton('重试保存');
      }
      expect(
        await readFile(path.join(directory, '未命名.json'), 'utf8'),
      ).toContain('甲');
      expect(
        await readFile(path.join(directory, '未命名-2.json'), 'utf8'),
      ).toContain('乙');
    },
  );

  it('assigns a default path when an imported draft is first saved', async () => {
    const penPath = path.join(directory, 'draft.pen');
    await writeFile(
      penPath,
      JSON.stringify({
        version: '2.25',
        children: [{ id: 'imported', type: 'text', content: '导入文案' }],
      }),
      'utf8',
    );
    await setOpenFile(penPath);
    await renderApp();
    await clickButton('打开设计稿');
    expect(container.textContent).toContain('draft.pen');
    expect(container.textContent).toContain('未保存');

    await click(layerRow('imported'));
    await editCanvasText(canvas, container, 'imported', '导入后修改');
    await requestClose();

    expect(confirmCloseCalls).toBe(1);
    const savedPath = path.join(directory, '未命名.json');
    const saved = JSON.parse(await readFile(savedPath, 'utf8')) as {
      filePath: string;
      children: Array<{ id: string; textStyle: { content: string } }>;
    };
    expect(saved.filePath).toBe(savedPath);
    expect(saved.children[0]).toMatchObject({
      id: 'imported',
      textStyle: { content: '导入后修改' },
    });
  });

  it('writes named variable definitions and references when an imported draft first saves', async () => {
    const penPath = path.join(directory, 'variable-draft.pen');
    await writeFile(
      penPath,
      JSON.stringify({
        version: '2.25',
        variables: {
          'board-bg': { type: 'color', value: '#0E0E11' },
          'label.title': { type: 'string', value: '导入变量标题' },
        },
        children: [
          {
            id: 'imported-frame',
            type: 'frame',
            layout: 'vertical',
            width: 320,
            height: 120,
            fill: '$board-bg',
            children: [
              {
                id: 'imported-title',
                type: 'text',
                content: '$label.title',
                fill: '$board-bg',
              },
              { id: 'imported-caption', type: 'text', content: '导入说明' },
            ],
          },
        ],
      }),
      'utf8',
    );
    await setOpenFile(penPath);
    await renderApp();
    await clickButton('打开设计稿');
    expect(sceneNode('imported-title').text).toBe('导入变量标题');

    await click(layerRow('imported-caption'));
    await editCanvasText(canvas, container, 'imported-caption', '导入后说明');
    await requestClose();

    expect(confirmCloseCalls).toBe(1);
    const savedPath = path.join(directory, '未命名.json');
    const saved = JSON.parse(await readFile(savedPath, 'utf8')) as {
      filePath: string;
      variables: unknown;
      children: Array<{ children: Array<Record<string, unknown>> }>;
    };
    expect(saved.filePath).toBe(savedPath);
    expect(saved.variables).toEqual({
      'board-bg': { type: 'color', value: '#0E0E11' },
      'label-title': { type: 'string', value: '导入变量标题' },
    });
    expect(saved.children[0]).toMatchObject({
      fill: [{ type: 'color', color: '$board-bg' }],
    });
    expect(saved.children[0]?.children[0]).toMatchObject({
      id: 'imported-title',
      textStyle: { content: '$label-title' },
      fill: [{ type: 'color', color: '$board-bg' }],
    });
    expect(saved.children[0]?.children[1]).toMatchObject({
      id: 'imported-caption',
      textStyle: { content: '导入后说明' },
    });

    // The assigned path and the variable references survive a reopen.
    await setOpenFile(savedPath);
    await clickButton('打开设计稿');
    expect(sceneNode('imported-title').text).toBe('导入变量标题');
    expect(sceneNode('imported-frame').node.fill).toBe('#0E0E11');
  });

  it('saves frame clipping and fill opacity across reopening', async () => {
    const filePath = await writeJson('clipping.json', {
      version: 2,
      children: [
        {
          id: 'clipper',
          type: 'frame',
          layout: 'none',
          width: 100,
          height: 80,
          fill: [{ type: 'color', color: '#ffffff' }],
          children: [
            {
              id: 'overflow',
              type: 'rectangle',
              x: 10,
              y: 10,
              width: 200,
              height: 30,
              fill: [{ type: 'color', color: '#ff0000' }],
            },
          ],
        },
      ],
    });
    await setOpenFile(filePath);
    await renderApp();
    await clickButton('打开设计稿');
    await click(layerRow('clipper'));

    await click(control('property-clip'));
    await setInput('第 1 层不透明度', '40');
    await setInput('不透明度', '80');
    await setInput('圆角', '12');

    await click(layerRow('overflow'));
    await setInput('第 1 层不透明度', '50');

    await requestClose();
    const reopened = await readDesignFile(filePath);
    expect(reopened.status).toBe('opened');
    if (reopened.status !== 'opened') {
      return;
    }
    const clipper = reopened.document.children[0];
    expect(clipper).toMatchObject({
      clip: true,
      opacity: 0.8,
      cornerRadius: 12,
      fill: [{ type: 'color', color: '#ffffff', opacity: 0.4 }],
    });
    expect(
      clipper?.type === 'frame' ? clipper.children?.[0] : undefined,
    ).toMatchObject({
      fill: [{ type: 'color', color: '#ff0000', opacity: 0.5 }],
    });

    await setOpenFile(filePath);
    await clickButton('打开设计稿');
    expect(sceneNode('clipper').node).toMatchObject({
      overflow: 'hide',
      opacity: 0.8,
      cornerRadius: 12,
    });
    expect(sceneNode('clipper').node.fill).toEqual({
      type: 'solid',
      color: { r: 255, g: 255, b: 255 },
      opacity: 0.4,
    });
  });
});
