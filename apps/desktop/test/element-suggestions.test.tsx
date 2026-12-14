// @vitest-environment jsdom
// cspell:ignore unstub

import { spawn, type SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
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
import {
  CANCEL_ELEMENT_SUGGESTIONS_CHANNEL,
  ELEMENT_SUGGESTION_PROGRESS_CHANNEL,
} from '../src/electron-preload/contract';
import { App } from '../src/electron-render/App';
import {
  editCanvasText,
  findSceneNode,
  TestCanvasRegistry,
} from './test-canvas-engine';

const electron = vi.hoisted(
  (): {
    handlers: Map<string, (event: unknown, input: unknown) => unknown>;
    api: DesignAiApi | null;
    cancelFailure?: string;
    cleanupFailure?: string;
  } => {
    const handlers = new Map<
      string,
      (event: unknown, input: unknown) => unknown
    >();
    return { handlers, api: null };
  },
);
const events = new EventEmitter();
const applicationEvents = new EventEmitter();
const quitApp = vi.fn();
function createSender(id: number) {
  let destroyed = false;
  const contents = Object.assign(new EventEmitter(), {
    id,
    isDestroyed: () => destroyed,
    send: (channel: string, value: unknown) => {
      contents.emit(channel, {}, value);
      if (id === 1) events.emit(channel, {}, value);
    },
    destroy: () => {
      destroyed = true;
      contents.emit('destroyed');
    },
  });
  return contents;
}
let sender: ReturnType<typeof createSender>;
const pendingRequests = new Map<string, Promise<unknown>>();

vi.mock('electron', () => ({
  app: {
    requestSingleInstanceLock: () => true,
    getPath: () => appDirectory,
    on: (channel: string, listener: (...args: unknown[]) => void) =>
      applicationEvents.on(channel, listener),
    quit: quitApp,
    whenReady: async () => {},
  },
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
      if (
        channel === CANCEL_ELEMENT_SUGGESTIONS_CHANNEL &&
        electron.cancelFailure
      )
        throw new Error(electron.cancelFailure);
      const result = handler({ sender }, structuredClone(input));
      if (channel === 'design-ai:request-element-suggestions') {
        if (
          typeof input === 'object' &&
          input !== null &&
          'runId' in input &&
          typeof input.runId === 'string'
        ) {
          const runId = input.runId;
          const pending = Promise.resolve(result);
          pendingRequests.set(runId, pending);
          void pending.then(
            () => pendingRequests.delete(runId),
            () => pendingRequests.delete(runId),
          );
        }
        await writeFile(
          path.join(directory, 'identity.json'),
          JSON.stringify(input),
        );
      }
      return result;
    },
    on: (channel: string, listener: (...args: unknown[]) => void) =>
      events.on(channel, listener),
    removeListener: (channel: string, listener: (...args: unknown[]) => void) =>
      events.off(channel, listener),
  },
}));
vi.mock('electron-squirrel-startup', () => ({ default: false }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    rm: async (...args: Parameters<typeof actual.rm>) => {
      await actual.rm(...args);
      if (
        electron.cleanupFailure &&
        typeof args[0] === 'string' &&
        path.basename(args[0]).startsWith('design-ai-suggestion-')
      )
        throw new Error(electron.cleanupFailure);
    },
  };
});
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
let nextOpenFileName: string;
let failSaves: boolean;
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
          id: 'content',
          type: 'frame',
          width: 100,
          height: 30,
          children: [
            {
              id: 'label',
              type: 'text',
              textStyle: { content: '确定', fontSize: 14 },
            },
          ],
        },
      ],
    },
    {
      id: 'outside',
      type: 'text',
      textStyle: { content: '子树外的文字' },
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
  quitApp.mockClear();
  sender = createSender(1);
  nextOpenFileName = 'design.json';
  failSaves = false;
  electron.cancelFailure = undefined;
  electron.cleanupFailure = undefined;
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
          filePath: path.join(appDirectory, nextOpenFileName),
          document: structuredClone(design),
        })}
        createCanvasEngine={canvas.factory}
        saveDelayMs={60_000}
        saveDesignFile={async (input) => {
          if (failSaves)
            return {
              status: 'failed',
              filePath: input.filePath,
              errors: [
                { code: 'file_write_error', path: '$', message: '磁盘已满' },
              ],
            };
          if (!window.designAi) throw new Error('Missing preload API');
          return window.designAi.saveDesignFile(input);
        }}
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
  electron.cancelFailure = undefined;
  electron.cleanupFailure = undefined;
  await writeFile(path.join(directory, 'release'), '');
  await act(async () => {
    root.unmount();
    await Promise.allSettled(pendingRequests.values());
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
async function waitForDom(condition: () => boolean) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (condition()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  expect(condition()).toBe(true);
}
async function waitForText(text: string) {
  await waitForDom(() => container.textContent?.includes(text) === true);
}

async function selectTab(label: string) {
  const tab = [
    ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ].find((item) => item.textContent?.trim() === label);
  if (!tab) throw new Error(`Missing tab: ${label}`);
  await act(async () => {
    tab.click();
  });
}

async function openAnotherDesign(name: string) {
  nextOpenFileName = name;
  const open = [...container.querySelectorAll('button')].find((item) =>
    item.textContent?.includes('打开设计稿'),
  );
  if (!open) throw new Error('Missing open button');
  await act(async () => {
    open.click();
  });
}

async function startSuggestion(requirement: string) {
  await act(async () => {
    canvas.engine?.tap('button');
  });
  await input(requirement);
  await act(async () => {
    button('发送提示词').click();
  });
  await waitForText('Codex 已启动');
  const request = JSON.parse(
    await readFile(path.join(directory, 'request.json'), 'utf8'),
  );
  const identity = JSON.parse(
    await readFile(path.join(directory, 'identity.json'), 'utf8'),
  );
  return {
    ...request,
    identity,
    finished: pendingRequests.get(identity.runId),
  };
}

async function completeSuggestion(
  run: Awaited<ReturnType<typeof startSuggestion>>,
  width: number,
) {
  await writeFile(
    path.join(run.directory, 'reply.json'),
    JSON.stringify({
      suggestions: [
        {
          targetElementId: 'button',
          property: 'width',
          valueJson: JSON.stringify(width),
          reason: '根据本设计稿需求修改宽度',
        },
      ],
    }),
  );
  await act(async () => {
    await writeFile(path.join(run.directory, 'release'), '');
    await run.finished;
  });
}

it('sends the complete subtree through IPC and displays suggestions for the button and nested text without changing the canvas', async () => {
  const before = canvas.engine?.scene;
  const elementBefore = structuredClone(
    findSceneNode(before ?? null, 'button').element,
  );
  await act(async () => {
    canvas.engine?.tap('button');
  });
  await input('把按钮改成蓝色，文字改成提交');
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
        {
          targetElementId: 'label',
          property: 'textStyle',
          valueJson: '{"content":"提交","fontSize":14}',
          reason: '将按钮内部的文字改成提交',
        },
        {
          targetElementId: 'label',
          property: 'fill',
          valueJson: '[{"type":"color","color":"#FFFFFF"}]',
          reason: '使用白色文字以便在蓝色按钮上阅读',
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
  const payload = JSON.parse(request.prompt.trim().split('\n').at(-1));
  expect(payload.requirement).toBe('把按钮改成蓝色，文字改成提交');
  expect(payload.selectedElement).toEqual(design.children[0]);
  expect(payload.variables).toEqual(design.variables);
  expect(request.prompt).not.toContain('子树外的文字');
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
  const suggestions = panel?.querySelectorAll('dl');
  expect(suggestions).toHaveLength(4);
  expect(
    [...(suggestions ?? [])].map(
      (item) => item.querySelector('dd')?.textContent,
    ),
  ).toEqual(['button', 'button', 'label', 'label']);
  expect(suggestions?.[0].textContent).toContain('#0000FF');
  expect(suggestions?.[1].textContent).toContain('根据需求设置圆角');
  expect(suggestions?.[2].textContent).toContain('"content": "提交"');
  expect(suggestions?.[2].textContent).toContain('"fontSize": 14');
  expect(suggestions?.[3].textContent).toContain('#FFFFFF');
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

it('cancels through the panel and IPC, waits for cleanup, discards late output and allows another request', async () => {
  const before = structuredClone(canvas.engine?.scene);
  await act(async () => {
    canvas.engine?.tap('button');
  });
  await input('取消验收：把宽度改成 160');
  await writeFile(
    path.join(directory, 'reply.json'),
    JSON.stringify({
      suggestions: [
        {
          targetElementId: 'button',
          property: 'width',
          valueJson: '160',
          reason: '根据需求修改宽度',
        },
      ],
    }),
  );
  await act(async () => {
    button('发送提示词').click();
  });
  await waitForText('正在校验修改建议');
  const request = JSON.parse(
    await readFile(path.join(directory, 'request.json'), 'utf8'),
  );
  const identity = JSON.parse(
    await readFile(path.join(directory, 'identity.json'), 'utf8'),
  );
  expect(process.kill(request.pid, 0)).toBe(true);
  await act(async () => {
    button('取消任务').click();
  });
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '正在取消',
  );
  expect(button('取消任务').disabled).toBe(true);
  expect(button('发送提示词').disabled).toBe(true);
  await expect(
    window.designAi?.requestElementSuggestions({
      ...identity,
      runId: 'duplicate-during-cancellation',
    }),
  ).resolves.toMatchObject({
    status: 'failed',
    message: expect.stringContaining('已有任务正在执行'),
  });
  await act(async () => {
    button('发送提示词').click();
  });
  await waitForText('已取消');
  expect(() => process.kill(request.pid, 0)).toThrow();
  await expect(stat(request.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
  const output =
    request.args[request.args.indexOf('--output-last-message') + 1];
  await expect(stat(path.dirname(output))).rejects.toMatchObject({
    code: 'ENOENT',
  });
  expect(
    container.querySelector('[aria-label="Codex 运行记录"] dl'),
  ).toBeNull();
  expect(button('发送提示词').disabled).toBe(false);
  const progress = { projectId: identity.projectId, runId: identity.runId };
  await act(async () => {
    events.emit(
      ELEMENT_SUGGESTION_PROGRESS_CHANNEL,
      {},
      { ...progress, message: '迟到的旧任务进度' },
    );
  });
  expect(container.textContent).not.toContain('迟到的旧任务进度');
  await input('把宽度改成 160');
  await act(async () => {
    button('发送提示词').click();
  });
  await waitForText('Codex 已启动');
  await act(async () => {
    events.emit(
      ELEMENT_SUGGESTION_PROGRESS_CHANNEL,
      {},
      { ...progress, message: '迟到的旧任务进度' },
    );
  });
  expect(container.textContent).not.toContain('迟到的旧任务进度');
  await writeFile(path.join(directory, 'release'), '');
  await waitForText('已成功');
  expect(
    container.querySelector('[aria-label="Codex 运行记录"] dl')?.textContent,
  ).toContain('160');
  expect(canvas.engine?.scene).toEqual(before);
  expect(
    (await readFile(path.join(directory, 'requests.jsonl'), 'utf8'))
      .trim()
      .split('\n'),
  ).toHaveLength(2);
}, 15_000);

it('stops a task and releases its subscription only after the design tab actually closes', async () => {
  await act(async () => {
    canvas.engine?.tap('button');
  });
  await input('关闭设计稿时停止任务');
  await act(async () => {
    button('发送提示词').click();
  });
  await waitForText('Codex 已启动');
  const request = JSON.parse(
    await readFile(path.join(directory, 'request.json'), 'utf8'),
  );
  const identity = JSON.parse(
    await readFile(path.join(directory, 'identity.json'), 'utf8'),
  );
  await act(async () => {
    button('关闭 design.json').click();
  });
  expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
  await act(async () => {
    await vi.waitFor(
      () => expect(() => process.kill(request.pid, 0)).toThrow(),
      { timeout: 5000 },
    );
    await Promise.all(pendingRequests.values());
  });
  expect(events.listenerCount(ELEMENT_SUGGESTION_PROGRESS_CHANNEL)).toBe(0);
  await expect(stat(request.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
  const open = [...container.querySelectorAll('button')].find((item) =>
    item.textContent?.includes('打开设计稿'),
  );
  if (!open) throw new Error('Missing open button');
  await act(async () => {
    open.click();
  });
  await act(async () => {
    events.emit(
      ELEMENT_SUGGESTION_PROGRESS_CHANNEL,
      {},
      { ...identity, message: '关闭后迟到的进度' },
    );
  });
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '尚未执行',
  );
  expect(container.textContent).not.toContain('关闭后迟到的进度');
  expect(container.textContent).not.toContain('关闭设计稿时停止任务');
}, 15_000);

it('stops the owning window task and cleans its resources when its web contents are destroyed', async () => {
  vi.stubEnv('DESIGN_AI_FAKE_CODEX_ISOLATE', '1');
  const request = await startSuggestion('窗口销毁时停止任务');
  const other = createSender(2);
  const handler = electron.handlers.get(
    'design-ai:request-element-suggestions',
  );
  if (!handler) throw new Error('Missing request handler');
  const started = new Promise<void>((resolve) =>
    other.once(ELEMENT_SUGGESTION_PROGRESS_CHANNEL, () => resolve()),
  );
  const otherFinished = Promise.resolve(
    handler({ sender: other }, request.identity),
  );
  await started;
  const otherRequest = JSON.parse(
    await readFile(path.join(directory, 'request.json'), 'utf8'),
  );
  sender.destroy();
  await act(async () => {
    await request.finished;
  });
  expect(() => process.kill(request.pid, 0)).toThrow();
  await expect(stat(request.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(sender.listenerCount('destroyed')).toBe(0);
  expect(process.kill(otherRequest.pid, 0)).toBe(true);
  await completeSuggestion(
    { ...otherRequest, identity: request.identity, finished: otherFinished },
    180,
  );
  await expect(otherFinished).resolves.toMatchObject({ status: 'succeeded' });
  other.destroy();
}, 15_000);

it.skipIf(process.platform === 'darwin')(
  'waits for running tasks and cleanup before quitting after the last window closes',
  async () => {
    const run = await startSuggestion('最后一个窗口关闭时清理任务');
    const shutdown = Promise.all(
      applicationEvents
        .listeners('window-all-closed')
        .map((listener) => listener()),
    );
    expect(quitApp).not.toHaveBeenCalled();
    await act(async () => {
      await shutdown;
      await run.finished;
    });
    expect(() => process.kill(run.pid, 0)).toThrow();
    await expect(stat(run.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(events.listenerCount(ELEMENT_SUGGESTION_PROGRESS_CHANNEL)).toBe(0);
    expect(quitApp).toHaveBeenCalledOnce();
  },
  15_000,
);

it('keeps simultaneous design records isolated across switching and closing a background design', async () => {
  vi.stubEnv('DESIGN_AI_FAKE_CODEX_ISOLATE', '1');
  const first = await startSuggestion('第一份需求');
  await openAnotherDesign('second.json');
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '尚未执行',
  );
  expect(
    container.querySelector('[aria-label="Codex 运行记录"]')?.textContent,
  ).not.toContain('第一份需求');
  const second = await startSuggestion('第二份需求');
  expect(first.identity.projectId).not.toBe(second.identity.projectId);
  expect(events.listenerCount(ELEMENT_SUGGESTION_PROGRESS_CHANNEL)).toBe(2);
  await selectTab('design.json');
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '执行中',
  );
  expect(
    container.querySelector('[aria-label="Codex 运行记录"]')?.textContent,
  ).toContain('第一份需求');
  await completeSuggestion(second, 180);
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '执行中',
  );
  expect(events.listenerCount(ELEMENT_SUGGESTION_PROGRESS_CHANNEL)).toBe(1);
  await selectTab('second.json');
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '已成功',
  );
  expect(
    container.querySelector('[aria-label="Codex 运行记录"]')?.textContent,
  ).toContain('180');
  expect(
    container.querySelector('[aria-label="Codex 运行记录"]')?.textContent,
  ).not.toContain('第一份需求');
  const replacement = await startSuggestion('第二份新需求');
  expect(
    container.querySelector('[aria-label="Codex 运行记录"]')?.textContent,
  ).not.toContain('第二份需求');
  await selectTab('design.json');
  await act(async () => {
    button('关闭 second.json').click();
  });
  await waitForDom(
    () => container.querySelectorAll('[role="tab"]').length === 2,
  );
  await act(async () => {
    await replacement.finished;
  });
  expect(() => process.kill(replacement.pid, 0)).toThrow();
  expect(process.kill(first.pid, 0)).toBe(true);
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '执行中',
  );
  expect(events.listenerCount(ELEMENT_SUGGESTION_PROGRESS_CHANNEL)).toBe(1);
  await completeSuggestion(first, 160);
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '已成功',
  );
  expect(
    container.querySelector('[aria-label="Codex 运行记录"]')?.textContent,
  ).toContain('160');
  expect(events.listenerCount(ELEMENT_SUGGESTION_PROGRESS_CHANNEL)).toBe(0);
  await openAnotherDesign('second.json');
  await act(async () => {
    events.emit(
      ELEMENT_SUGGESTION_PROGRESS_CHANNEL,
      {},
      { ...replacement.identity, message: '已关闭设计稿的迟到事件' },
    );
  });
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '尚未执行',
  );
  expect(container.textContent).not.toContain('已关闭设计稿的迟到事件');
}, 20_000);

it('retains the task and record when saving prevents a close, then stops it when a retry closes the tab', async () => {
  const run = await startSuggestion('保存失败时保留任务');
  failSaves = true;
  await act(async () => {
    canvas.engine?.tap('label');
  });
  await editCanvasText(canvas, container, 'label', '未保存的修改');
  await act(async () => {
    button('关闭 design.json').click();
  });
  expect(container.querySelectorAll('[role="tab"]')).toHaveLength(2);
  expect(container.textContent).toContain('磁盘已满');
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '执行中',
  );
  expect(process.kill(run.pid, 0)).toBe(true);
  expect(events.listenerCount(ELEMENT_SUGGESTION_PROGRESS_CHANNEL)).toBe(1);
  failSaves = false;
  await act(async () => {
    button('关闭 design.json').click();
  });
  await waitForDom(
    () => container.querySelectorAll('[role="tab"]').length === 1,
  );
  await act(async () => {
    await run.finished;
  });
  expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
  expect(() => process.kill(run.pid, 0)).toThrow();
  expect(events.listenerCount(ELEMENT_SUGGESTION_PROGRESS_CHANNEL)).toBe(0);
}, 15_000);

it('keeps a running design attached to its session when its file is renamed from home', async () => {
  await writeFile(
    path.join(appDirectory, 'design.json'),
    JSON.stringify(design),
  );
  const run = await startSuggestion('重命名后仍属于原会话的需求');
  await selectTab('主页');
  await act(async () => {
    button('更多操作 design.json').click();
  });
  await act(async () => {
    button('重命名 design.json').click();
  });
  const fileName = container.querySelector<HTMLInputElement>(
    'input[aria-label="文件名"]',
  );
  if (!fileName) throw new Error('Missing file name input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set?.call(fileName, 'renamed');
    fileName.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const save = [
    ...container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
  ].find((item) => item.textContent?.trim() === '保存');
  if (!save) throw new Error('Missing rename save button');
  await act(async () => {
    save.click();
  });
  await waitForText('renamed.json');
  await selectTab('renamed.json');
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '执行中',
  );
  expect(
    container.querySelector('[aria-label="Codex 运行记录"]')?.textContent,
  ).toContain('重命名后仍属于原会话的需求');
  expect(process.kill(run.pid, 0)).toBe(true);
  await completeSuggestion(run, 160);
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '已成功',
  );
});

it('ignores cancellation for another window, project or execution and accepts repeated stale cancellation', async () => {
  await act(async () => {
    canvas.engine?.tap('button');
  });
  await input('把宽度改成 160');
  await writeFile(
    path.join(directory, 'reply.json'),
    JSON.stringify({
      suggestions: [
        {
          targetElementId: 'button',
          property: 'width',
          valueJson: '160',
          reason: '增加宽度',
        },
      ],
    }),
  );
  await act(async () => {
    button('发送提示词').click();
  });
  await waitForText('Codex 已启动');
  const { projectId, runId } = JSON.parse(
    await readFile(path.join(directory, 'identity.json'), 'utf8'),
  );
  await window.designAi?.cancelElementSuggestions({
    projectId: `${projectId}-other`,
    runId,
  });
  await window.designAi?.cancelElementSuggestions({
    projectId,
    runId: `${runId}-old`,
  });
  const cancelHandler = electron.handlers.get(
    CANCEL_ELEMENT_SUGGESTIONS_CHANNEL,
  );
  if (!cancelHandler) throw new Error('Missing cancel IPC handler');
  await cancelHandler({ sender: { ...sender, id: 2 } }, { projectId, runId });
  await writeFile(path.join(directory, 'release'), '');
  await waitForText('已成功');
  await window.designAi?.cancelElementSuggestions({ projectId, runId });
  await window.designAi?.cancelElementSuggestions({ projectId, runId });
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '已成功',
  );
});

it('shows a failed cancellation request while keeping the task locked and allows cancellation to be retried', async () => {
  await act(async () => {
    canvas.engine?.tap('button');
  });
  await input('取消验收：把宽度改成 160');
  await writeFile(
    path.join(directory, 'reply.json'),
    JSON.stringify({
      suggestions: [
        {
          targetElementId: 'button',
          property: 'width',
          valueJson: '160',
          reason: '增加宽度',
        },
      ],
    }),
  );
  await act(async () => {
    button('发送提示词').click();
  });
  await waitForText('正在校验修改建议');
  electron.cancelFailure = '取消 IPC 不可用';
  await act(async () => {
    button('取消任务').click();
  });
  expect(
    container.querySelector('[aria-label="Codex 运行记录"]')?.textContent,
  ).toContain('取消任务失败：取消 IPC 不可用');
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '执行中',
  );
  expect(button('发送提示词').disabled).toBe(true);
  expect(button('取消任务').disabled).toBe(false);
  electron.cancelFailure = undefined;
  await act(async () => {
    button('取消任务').click();
  });
  await waitForText('已取消');
}, 15_000);

it('reports cleanup failure after cancelling rather than claiming the task was cancelled', async () => {
  await act(async () => {
    canvas.engine?.tap('button');
  });
  await input('取消验收：把宽度改成 160');
  await writeFile(
    path.join(directory, 'reply.json'),
    JSON.stringify({
      suggestions: [
        {
          targetElementId: 'button',
          property: 'width',
          valueJson: '160',
          reason: '增加宽度',
        },
      ],
    }),
  );
  await act(async () => {
    button('发送提示词').click();
  });
  await waitForText('正在校验修改建议');
  electron.cleanupFailure = '临时目录清理失败';
  await act(async () => {
    button('取消任务').click();
  });
  await waitForText('执行失败');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    '临时目录清理失败',
  );
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    '执行失败',
  );
  expect(
    container.querySelector('[aria-label="Codex 运行记录"] dl'),
  ).toBeNull();
  expect(button('发送提示词').disabled).toBe(false);
}, 15_000);

it('keeps a text suggestion bound to the send-time snapshot after the user edits the text and selects another element', async () => {
  await act(async () => {
    canvas.engine?.tap('label');
  });
  await input('把文字改成提交');
  await writeFile(
    path.join(directory, 'reply.json'),
    JSON.stringify({
      suggestions: [
        {
          targetElementId: 'label',
          property: 'textStyle',
          valueJson: '{"content":"提交","fontSize":14}',
          reason: '根据发送时的需求修改文字',
        },
      ],
    }),
  );
  await act(async () => {
    button('发送提示词').click();
  });
  await waitForText('Codex 已启动');
  const request = JSON.parse(
    await readFile(path.join(directory, 'request.json'), 'utf8'),
  );
  const payload = JSON.parse(request.prompt.trim().split('\n').at(-1));
  expect(payload.selectedElement).toMatchObject({
    id: 'label',
    textStyle: { content: '确定', fontSize: 14 },
  });
  expect(payload.variables).toEqual(design.variables);
  expect(
    payload.ancestors.map((element: { id: string }) => element.id),
  ).toEqual(['button', 'content']);
  expect(payload.ancestors[0]).not.toHaveProperty('children');
  await editCanvasText(canvas, container, 'label', '发送后手动修改');
  await act(async () => {
    canvas.engine?.tap('outside');
  });
  await writeFile(path.join(directory, 'release'), '');
  await waitForText('已成功');
  expect(
    container.querySelector('[aria-label="Codex 运行记录"] dl')?.textContent,
  ).toContain('"content": "提交"');
  expect(
    findSceneNode(canvas.engine?.scene ?? null, 'label').element,
  ).toMatchObject({
    textStyle: { content: '发送后手动修改', fontSize: 14 },
  });
});

it.each([
  ['nonexistent target', 'button', 'missing', 'width', '160'],
  ['target outside the subtree', 'button', 'outside', 'width', '160'],
  ['ancestor of the selected element', 'content', 'button', 'width', '160'],
  [
    'text property on a frame',
    'button',
    'button',
    'textStyle',
    '{"content":"提交"}',
  ],
  [
    'frame property on nested text',
    'button',
    'label',
    'layout',
    '{"axis":"horizontal"}',
  ],
  [
    'invalid nested text value',
    'button',
    'label',
    'textStyle',
    '{"content":42}',
  ],
  ['invalid nested text JSON', 'button', 'label', 'textStyle', 'not JSON'],
  ['changed identity', 'button', 'label', 'id', '"new-label"'],
  ['changed type', 'button', 'label', 'type', '"frame"'],
  ['changed subtree', 'button', 'content', 'children', '[]'],
])(
  'rejects a suggestion with %s through the existing business path',
  async (_case, selectedId, targetElementId, property, valueJson) => {
    const before = structuredClone(canvas.engine?.scene);
    await act(async () => {
      canvas.engine?.tap(selectedId);
    });
    await input('修改选中的元素及其内部元素');
    await writeFile(
      path.join(directory, 'reply.json'),
      JSON.stringify({
        suggestions: [
          { targetElementId, property, valueJson, reason: '根据需求修改' },
        ],
      }),
    );
    await writeFile(path.join(directory, 'release'), '');
    await act(async () => {
      button('发送提示词').click();
    });
    await waitForText('执行失败');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Codex 建议生成失败',
    );
    expect(
      container
        .querySelector('[aria-label="Codex 运行记录"]')
        ?.querySelector('dl'),
    ).toBeNull();
    expect(canvas.engine?.scene).toEqual(before);
  },
);

it('rejects conflicting suggestions for the same property on the same nested target', async () => {
  await act(async () => {
    canvas.engine?.tap('button');
  });
  await input('修改内部文字');
  await writeFile(
    path.join(directory, 'reply.json'),
    JSON.stringify({
      suggestions: ['提交', '取消'].map((content) => ({
        targetElementId: 'label',
        property: 'textStyle',
        valueJson: JSON.stringify({ content }),
        reason: '根据需求修改文字',
      })),
    }),
  );
  await writeFile(path.join(directory, 'release'), '');
  await act(async () => {
    button('发送提示词').click();
  });
  await waitForText('执行失败');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    '同一目标的同一属性',
  );
  expect(
    findSceneNode(canvas.engine?.scene ?? null, 'label').element,
  ).toMatchObject({
    textStyle: { content: '确定', fontSize: 14 },
  });
});
