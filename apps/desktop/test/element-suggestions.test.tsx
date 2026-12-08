// @vitest-environment jsdom
// cspell:ignore unstub

import { spawn, type SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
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
  expect,
  it,
  vi,
} from 'vitest';
import type { DesignDocument } from '@design-ai/design-schema';
import type { DesignAiApi } from '../src/electron-preload/contract';
import { App } from '../src/electron-render/App';
import { findSceneNode, TestCanvasRegistry } from './test-canvas-engine';

const electron = vi.hoisted(
  (): {
    handlers: Map<string, (event: unknown, input: unknown) => unknown>;
    api: DesignAiApi | null;
  } => {
    const handlers = new Map<
      string,
      (event: unknown, input: unknown) => unknown
    >();
    return { handlers, api: null };
  },
);
const events = new EventEmitter();
const sender = {
  id: 1,
  isDestroyed: () => false,
  send: (channel: string, value: unknown) => events.emit(channel, {}, value),
};

vi.mock('electron', () => ({
  app: { getPath: () => appDirectory, on: vi.fn(), whenReady: async () => {} },
  BrowserWindow: function () {
    return {
      on: vi.fn(),
      loadURL: vi.fn(),
      webContents: { openDevTools: vi.fn() },
    };
  },
  dialog: {},
  shell: {},
  ipcMain: {
    handle: (
      channel: string,
      handler: (event: unknown, input: unknown) => unknown,
    ) => electron.handlers.set(channel, handler),
    on: vi.fn(),
  },
  contextBridge: {
    exposeInMainWorld: (_name: string, api: DesignAiApi) => {
      electron.api = api;
    },
  },
  ipcRenderer: {
    invoke: async (channel: string, input: unknown) => {
      const handler = electron.handlers.get(channel);
      if (!handler) throw new Error(`Missing IPC handler: ${channel}`);
      return handler({ sender }, structuredClone(input));
    },
    on: (channel: string, listener: (...args: unknown[]) => void) =>
      events.on(channel, listener),
    removeListener: (channel: string, listener: (...args: unknown[]) => void) =>
      events.off(channel, listener),
  },
}));
vi.mock('electron-squirrel-startup', () => ({ default: false }));
vi.mock('cross-spawn', () => ({
  default: (_command: string, args: string[], options: SpawnOptions) =>
    spawn(
      process.execPath,
      [
        path.resolve('apps/desktop/test/fixtures/codex-suggestions.mjs'),
        ...args,
      ],
      options,
    ),
}));

let appDirectory: string;
let directory: string;
let container: HTMLDivElement;
let root: Root;
let canvas: TestCanvasRegistry;
const design: DesignDocument = {
  version: 2,
  variables: { 'button-color': { type: 'color', value: '#FF0000' } },
  children: [
    {
      id: 'button',
      type: 'frame',
      name: '提交按钮',
      width: 120,
      height: 40,
      fill: [{ type: 'color', color: '$button-color' }],
      children: [
        {
          id: 'label',
          type: 'text',
          textStyle: { content: '确定', fontSize: 14 },
        },
      ],
    },
  ],
};

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  appDirectory = await mkdtemp(
    path.join(tmpdir(), 'design-ai-suggestions-app-'),
  );
  vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', 'http://localhost');
  await import('../src/electron-main/main');
  await import('../src/electron-preload/preload');
});
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-suggestions-cli-'));
  vi.stubEnv('DESIGN_AI_FAKE_CODEX_DIRECTORY', directory);
  if (!electron.api) throw new Error('Missing preload API');
  window.designAi = electron.api;
  canvas = new TestCanvasRegistry();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <App
        openDesignFile={async () => ({
          status: 'opened',
          filePath: path.join(appDirectory, 'design.json'),
          document: structuredClone(design),
        })}
        createCanvasEngine={canvas.factory}
      />,
    );
  });
  const open = [...container.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('打开设计稿'),
  );
  if (!open) throw new Error('Missing open button');
  await act(async () => {
    open.click();
  });
});
afterEach(async () => {
  await writeFile(path.join(directory, 'release'), '');
  await act(async () => {
    root.unmount();
  });
  container.remove();
  delete window.designAi;
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await rm(appDirectory, { recursive: true, force: true });
});

function button(label: string): HTMLButtonElement {
  const element = container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  );
  if (!element) throw new Error(`Missing button: ${label}`);
  return element;
}
async function input(value: string) {
  const textarea = container.querySelector('textarea');
  if (!textarea) throw new Error('Missing prompt input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set?.call(textarea, value);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function waitForText(text: string) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (container.textContent?.includes(text)) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  expect(container.textContent).toContain(text);
}

it('sends the complete selected element through IPC and displays real property suggestions without changing the canvas', async () => {
  const before = canvas.engine?.scene;
  const elementBefore = structuredClone(
    findSceneNode(before ?? null, 'button').element,
  );
  await act(async () => {
    canvas.engine?.tap('button');
  });
  await input('把按钮改成蓝色，圆角设为 8');
  await writeFile(
    path.join(directory, 'reply.json'),
    JSON.stringify({
      suggestions: [
        {
          targetElementId: 'button',
          property: 'fill',
          valueJson: '[{"type":"color","color":"#0000FF"}]',
          reason: '根据需求使用蓝色填充',
        },
        {
          targetElementId: 'button',
          property: 'cornerRadius',
          valueJson: '8',
          reason: '根据需求设置圆角',
        },
      ],
    }),
  );

  expect(button('发送提示词').disabled).toBe(false);
  await act(async () => {
    button('发送提示词').click();
    button('发送提示词').click();
  });
  await waitForText('执行中');
  await waitForText('Codex 已启动');
  expect(button('发送提示词').disabled).toBe(true);
  const request = JSON.parse(
    await readFile(path.join(directory, 'request.json'), 'utf8'),
  );
  expect(request.prompt).toContain('把按钮改成蓝色，圆角设为 8');
  expect(request.prompt).toContain('确定');
  expect(request.prompt).toContain('button-color');
  expect(request.prompt).toContain('#FF0000');
  expect(
    (await readFile(path.join(directory, 'requests.jsonl'), 'utf8'))
      .trim()
      .split('\n'),
  ).toHaveLength(1);
  await act(async () => {
    canvas.engine?.tap('label');
  });
  await writeFile(path.join(directory, 'release'), '');
  await waitForText('已成功');

  const panel = container.querySelector('[aria-label="Codex 运行记录"]');
  expect(panel?.textContent).toContain('button');
  expect(panel?.textContent).toContain('#0000FF');
  expect(panel?.textContent).toContain('cornerRadius');
  expect(panel?.textContent).toContain('根据需求设置圆角');
  expect(canvas.engine?.scene).toBe(before);
  expect(findSceneNode(canvas.engine?.scene ?? null, 'button').element).toEqual(
    elementBefore,
  );
  expect(button('发送提示词').disabled).toBe(false);
});

it('explains missing selection, empty requirements and multiple selected elements before launching Codex', async () => {
  await input('改成蓝色');
  await act(async () => {
    button('发送提示词').click();
  });
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    '请先选中一个元素',
  );
  await act(async () => {
    canvas.engine?.tap('button');
  });
  await input('   ');
  await act(async () => {
    button('发送提示词').click();
  });
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    '请输入修改需求',
  );
  await act(async () => {
    canvas.engine?.selectMany(['button', 'label']);
  });
  await input('改成蓝色');
  await act(async () => {
    button('发送提示词').click();
  });
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    '请只选中一个元素后再发送',
  );
  await expect(
    readFile(path.join(directory, 'request.json')),
  ).rejects.toMatchObject({ code: 'ENOENT' });
});

it('reports a failed local call and replaces that record with a new successful size suggestion', async () => {
  await act(async () => {
    canvas.engine?.tap('button');
  });
  await input('模拟调用失败');
  await writeFile(path.join(directory, 'release'), '');
  await act(async () => {
    button('发送提示词').click();
  });
  await waitForText('执行失败');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    '本地 Codex 调用失败',
  );

  await input('把宽度改成 160');
  await writeFile(
    path.join(directory, 'reply.json'),
    JSON.stringify({
      suggestions: [
        {
          targetElementId: 'button',
          property: 'width',
          valueJson: '160',
          reason: '为按钮提供更宽的点击区域',
        },
      ],
    }),
  );
  await act(async () => {
    button('发送提示词').click();
  });
  await waitForText('已成功');
  const panel = container.querySelector('[aria-label="Codex 运行记录"]');
  expect(panel?.textContent).toContain('width');
  expect(panel?.textContent).toContain('160');
  expect(panel?.textContent).not.toContain('模拟调用失败');
  expect(findSceneNode(canvas.engine?.scene ?? null, 'button').box.width).toBe(
    120,
  );
});
