// @vitest-environment jsdom

import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { within } from '@testing-library/react';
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
import { startLocalTask } from './start-local-task';
import { readDesignFile } from '../src/electron-main/read-design-file';
import { DesignFileSaver } from '../src/electron-main/save-design-file';
import { SessionStore } from '../src/electron-main/session-store';
import {
  renameDesignFile,
  trashDesignFile,
} from '../src/electron-main/manage-design-file';
import {
  HOME_SESSION_TAB,
  type AppSession,
  type DeleteDesignFileResult,
  type OpenDesignFileResult,
  type RenameDesignFileInput,
  type RenameDesignFileResult,
  type SaveDesignFileInput,
  type SaveDesignFileResult,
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
let sessionFilePath: string;
let sessionStore: SessionStore;
let saver: DesignFileSaver;
let openDesignFile: () => Promise<OpenDesignFileResult>;
let openAtCalls: string[];
let canvas: TestCanvasRegistry;
let deleteDesignFile: (filePath: string) => Promise<DeleteDesignFileResult>;
let deleteCalls: string[];
let saveCalls: SaveDesignFileInput[];
let renameHandler: (
  input: RenameDesignFileInput,
) => Promise<RenameDesignFileResult>;
let renameCalls: RenameDesignFileInput[];

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(() => {
  delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;
});

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-records-'));
  sessionFilePath = path.join(directory, 'userData', 'design-session.json');
  sessionStore = new SessionStore({ filePath: sessionFilePath });
  saver = new DesignFileSaver({ projectDirectory: directory });
  container = document.createElement('div');
  document.body.append(container);
  openDesignFile = async () => ({ status: 'cancelled' });
  openAtCalls = [];
  canvas = new TestCanvasRegistry();
  deleteCalls = [];
  deleteDesignFile = (filePath) => {
    deleteCalls.push(filePath);
    return trashDesignFile(
      filePath,
      (target) => rename(target, `${target}.trashed`),
      async () => true,
    );
  };
  saveCalls = [];
  renameCalls = [];
  renameHandler = async (input) => {
    renameCalls.push(input);
    return renameDesignFile(input);
  };
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => {
    root.unmount();
  });
  container.remove();
  await rm(directory, { recursive: true, force: true });
});

const frameWithText = {
  version: 2,
  children: [
    {
      id: 'main',
      type: 'frame',
      layout: 'vertical',
      width: 400,
      height: 300,
      children: [
        {
          id: 'title',
          type: 'text',
          textStyle: { content: '旧标题', fontSize: 24 },
          fill: [{ type: 'color', color: '#111111' }],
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

async function renderApp({
  taskRef,
  saveDelayMs = 60_000,
}: Pick<AppProps, 'taskRef' | 'saveDelayMs'> = {}): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root.render(
      <App
        taskRef={taskRef}
        openDesignFile={() => openDesignFile()}
        openDesignFileAt={async (filePath): Promise<OpenDesignFileResult> => {
          openAtCalls.push(filePath);
          return readDesignFile(filePath);
        }}
        saveDesignFile={(
          input: SaveDesignFileInput,
        ): Promise<SaveDesignFileResult> => {
          saveCalls.push(input);
          return saver.save(input);
        }}
        loadSession={() => sessionStore.load()}
        saveSession={(session) => sessionStore.save(session)}
        renameDesignFile={(input) => renameHandler(input)}
        deleteDesignFile={(filePath) => deleteDesignFile(filePath)}
        subscribeCloseRequest={() => () => {}}
        confirmClose={() => {}}
        saveDelayMs={saveDelayMs}
        createCanvasEngine={canvas.factory}
      />,
    );
  });
  await settle();
}

async function restartApp(): Promise<void> {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  container = document.createElement('div');
  document.body.append(container);
  openAtCalls = [];
  canvas = new TestCanvasRegistry();
  await renderApp();
}

async function settle(rounds = 25): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function click(element: Element): Promise<void> {
  await act(async () => {
    (element as HTMLElement).click();
  });
  await settle(3);
}

async function clickButton(text: string): Promise<void> {
  const button = [...container.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  if (!button) {
    throw new Error(`Button "${text}" not found`);
  }
  await click(button);
  await settle();
}

function cards(): HTMLElement[] {
  return [
    ...container.querySelectorAll<HTMLElement>('[data-testid="home-project"]'),
  ];
}

function cardPaths(): (string | undefined)[] {
  return cards().map((card) => card.dataset.filePath);
}

function cardTexts(): string[] {
  return cards().map(
    (card) => card.textContent?.replace(/\s+/g, ' ').trim() ?? '',
  );
}

async function clickCard(filePath: string): Promise<void> {
  const card = cards().find(
    (candidate) => candidate.dataset.filePath === filePath,
  );
  if (card === undefined) {
    throw new Error(`Home record "${filePath}" not found`);
  }
  await click(card);
  await settle();
}

function activeTab(): HTMLButtonElement {
  const active = [
    ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ].find((tab) => tab.getAttribute('aria-selected') === 'true');
  if (active === undefined) {
    throw new Error('No active tab');
  }
  return active;
}

function sceneNode(id: string) {
  return findSceneNode(canvas.engine?.scene ?? null, id);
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

function recent(
  records: { filePath: string; openedAt: string }[],
  active = HOME_SESSION_TAB,
): AppSession {
  return { activeTab: active, projects: [], recent: records };
}

function buttonByLabel(label: string): HTMLButtonElement {
  const button = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.getAttribute('aria-label') === label,
  );
  if (button === undefined) {
    throw new Error(`Button "${label}" not found`);
  }
  return button;
}

async function clickLabel(label: string): Promise<void> {
  await click(buttonByLabel(label));
  await settle();
}

async function changeFileName(value: string): Promise<void> {
  const fileNameSelector = '[aria-label="文件名"]';
  const input = container.querySelector<HTMLInputElement>(fileNameSelector);
  if (input === null) {
    throw new Error('File name input not found');
  }
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function openFileMenu(fileName: string): Promise<void> {
  await clickLabel(`更多操作 ${fileName}`);
}

function menuItemTexts(): string[] {
  return [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(
    (item) => item.textContent?.trim() ?? '',
  );
}

function dialogButton(text: string): HTMLButtonElement {
  const dialog = container.querySelector('[role="dialog"]');
  if (dialog === null) {
    throw new Error('Rename dialog not found');
  }
  const button = [...dialog.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (button === undefined) {
    throw new Error(`Dialog button "${text}" not found`);
  }
  return button;
}

async function seedOpenRecord(filePath: string): Promise<void> {
  const record = { filePath, openedAt: '2026-11-22T10:30:00.000Z' };
  await sessionStore.save({
    activeTab: HOME_SESSION_TAB,
    projects: [record],
    recent: [record],
  });
}

describe('home file records', () => {
  it('serializes a background task save and rename, then writes to the new path', async () => {
    const oldPath = await writeJson('原稿.json', frameWithText);
    const newPath = path.join(directory, '新版.json');
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    saver = new DesignFileSaver({
      projectDirectory: directory,
      dependencies: {
        writeFile: async (target, contents, options) => {
          started.resolve();
          await resume.promise;
          await writeFile(target, contents, options);
        },
      },
    });
    const taskRef = createRef<StartLocalTask>();
    await seedOpenRecord(oldPath);
    await renderApp({ taskRef, saveDelayMs: 0 });
    await clickCard(oldPath);
    const task = await startLocalTask(taskRef, {
      taskId: 'rename',
      targets: 'document',
    });
    await clickButton('主页');
    const update = (name: string) =>
      act(async () =>
        task.submit({
          operations: [{ type: 'update', id: 'title', properties: { name } }],
        }),
      );
    await update('首批');
    await act(async () => started.promise);
    await openFileMenu('原稿.json');
    await clickLabel('重命名 原稿.json');
    await changeFileName('新版');
    await click(dialogButton('保存'));
    resume.resolve();
    await settle();
    await expect(readFile(newPath, 'utf8')).resolves.toContain('首批');
    await update('后续批次');
    await settle();
    await expect(readFile(newPath, 'utf8')).resolves.toContain('后续批次');
    await expect(readFile(oldPath, 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it.each(['grid', 'list'])(
    'renames a file from the %s view, updates its tab and reopens the new path after restart',
    async (view) => {
      const oldPath = await writeJson('原稿.json', frameWithText);
      const newPath = path.join(directory, '新版.json');
      await seedOpenRecord(oldPath);
      await renderApp();
      if (view === 'list') {
        await clickLabel('列表视图');
      }

      expect(
        container.querySelector('[aria-label="重命名 原稿.json"]'),
      ).toBeNull();
      expect(
        container.querySelector('[aria-label="删除 原稿.json"]'),
      ).toBeNull();
      await openFileMenu('原稿.json');
      expect(menuItemTexts()).toEqual(['重命名', '删除']);
      await clickLabel('重命名 原稿.json');

      const dialog = container.querySelector('[role="dialog"]');
      expect(dialog).not.toBeNull();
      expect(dialog?.textContent).toContain('重命名设计稿');
      expect(
        container.querySelector<HTMLInputElement>('[aria-label="文件名"]')
          ?.value,
      ).toBe('原稿.json');
      expect(dialogButton('保存').textContent?.trim()).toBe('保存');
      expect(dialogButton('取消').textContent?.trim()).toBe('取消');
      expect(openAtCalls).toEqual([]);

      await changeFileName('新版');
      await click(dialogButton('保存'));

      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(cardPaths()).toEqual([newPath]);
      expect(
        container.querySelector('[role="tablist"]')?.textContent,
      ).toContain('新版.json');
      await expect(readFile(oldPath, 'utf8')).rejects.toMatchObject({
        code: 'ENOENT',
      });
      await clickCard(newPath);
      await click(layerRow('title'));
      await editCanvasText(canvas, container, 'title', '重命名后继续编辑');
      await clickButton('主页');
      await expect(readFile(newPath, 'utf8')).resolves.toContain(
        '重命名后继续编辑',
      );
      await expect(readFile(oldPath, 'utf8')).rejects.toMatchObject({
        code: 'ENOENT',
      });

      await restartApp();
      expect(cardPaths()).toEqual([newPath]);
      expect(
        container.querySelector('[role="tablist"]')?.textContent,
      ).not.toContain('原稿.json');
      await clickCard(newPath);
      expect(sceneNode('title').text).toBe('重命名后继续编辑');
    },
  );

  it('retains the original card, tab and file when a rename fails and allows cancellation', async () => {
    const oldPath = await writeJson('原稿.json', frameWithText);
    const target = await writeJson('已有.json', { version: 2, children: [] });
    await seedOpenRecord(oldPath);
    await renderApp();
    await openFileMenu('原稿.json');
    await clickLabel('重命名 原稿.json');
    await changeFileName('已有.json');
    await click(dialogButton('保存'));

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '无法重命名设计稿',
    );
    expect(
      container.querySelector('[data-testid="rename-error"]')?.textContent,
    ).toContain('该文件名已被使用');
    expect(container.querySelector('[data-sonner-toast]')).toBeNull();
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="文件名"]')).not.toBeNull();
    expect(container.querySelector('[role="tablist"]')?.textContent).toContain(
      '原稿.json',
    );
    await expect(readFile(oldPath, 'utf8')).resolves.toContain('旧标题');
    await expect(readFile(target, 'utf8')).resolves.not.toContain('旧标题');
    await click(dialogButton('取消'));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(cardPaths()).toEqual([oldPath]);
    expect(openAtCalls).toEqual([]);
  });

  it('closes the rename dialog on cancel without changing the file, card or tab', async () => {
    const oldPath = await writeJson('原稿.json', frameWithText);
    await seedOpenRecord(oldPath);
    await renderApp();
    await openFileMenu('原稿.json');
    await clickLabel('重命名 原稿.json');
    await changeFileName('不会保存');

    await click(dialogButton('取消'));

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(renameCalls).toEqual([]);
    expect(
      container.querySelector<HTMLInputElement>('[aria-label="文件名"]'),
    ).toBeNull();
    expect(cardPaths()).toEqual([oldPath]);
    expect(container.querySelector('[role="tablist"]')?.textContent).toContain(
      '原稿.json',
    );
    await expect(readFile(oldPath, 'utf8')).resolves.toContain('旧标题');
    await expect(
      readFile(path.join(directory, '不会保存.json'), 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('leaves another home record untouched when one design is renamed', async () => {
    const oldPath = await writeJson('原稿.json', frameWithText);
    const otherPath = await writeJson('另一稿.json', {
      version: 2,
      children: [
        {
          id: 'other-title',
          type: 'text',
          textStyle: { content: '另一份标题' },
        },
      ],
    });
    const openedAt = '2026-11-22T10:30:00.000Z';
    await sessionStore.save({
      activeTab: HOME_SESSION_TAB,
      projects: [
        { filePath: oldPath, openedAt },
        { filePath: otherPath, openedAt },
      ],
      recent: [
        { filePath: oldPath, openedAt },
        { filePath: otherPath, openedAt },
      ],
    });
    await renderApp();
    const newPath = path.join(directory, '新版.json');
    await openFileMenu('原稿.json');
    await clickLabel('重命名 原稿.json');
    await changeFileName('新版');
    await click(dialogButton('保存'));

    expect(cardPaths()).toEqual(expect.arrayContaining([newPath, otherPath]));
    expect(cardTexts().some((text) => text.includes('另一稿.json'))).toBe(true);
    await expect(readFile(otherPath, 'utf8')).resolves.toContain('另一份标题');
    expect(container.querySelector('[role="tablist"]')?.textContent).toContain(
      '另一稿.json',
    );
  });

  it('shows an invalid-name error and keeps the original state', async () => {
    const oldPath = await writeJson('原稿.json', frameWithText);
    await seedOpenRecord(oldPath);
    await renderApp();
    await openFileMenu('原稿.json');
    await clickLabel('重命名 原稿.json');
    await changeFileName('非法?.json');
    await click(dialogButton('保存'));

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '无法重命名设计稿',
    );
    expect(
      container.querySelector('[data-testid="rename-error"]')?.textContent,
    ).toContain('文件名不能包含路径、保留名称或无效字符');
    expect(container.querySelector('[data-sonner-toast]')).toBeNull();
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(cardPaths()).toEqual([oldPath]);
    expect(container.querySelector('[role="tablist"]')?.textContent).toContain(
      '原稿.json',
    );
    await expect(readFile(oldPath, 'utf8')).resolves.toContain('旧标题');
  });

  it('keeps the rename dialog open and submits once while the operation is pending', async () => {
    const oldPath = await writeJson('原稿.json', frameWithText);
    const newPath = path.join(directory, '新版.json');
    await seedOpenRecord(oldPath);
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    renameHandler = async (input) => {
      renameCalls.push(input);
      await gate;
      return renameDesignFile(input);
    };
    await renderApp();
    await openFileMenu('原稿.json');
    await clickLabel('重命名 原稿.json');
    await changeFileName('新版');

    await click(dialogButton('保存'));

    expect(renameCalls).toEqual([{ filePath: oldPath, newName: '新版' }]);
    expect(dialogButton('保存').disabled).toBe(true);
    await click(dialogButton('保存'));
    expect(renameCalls).toHaveLength(1);
    release?.();
    await settle();

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(cardPaths()).toEqual([newPath]);
  });

  it('removes a trashed file from its card, tab and persisted session', async () => {
    const filePath = await writeJson('删除稿.json', frameWithText);
    await seedOpenRecord(filePath);
    await renderApp();
    const savesBeforeDelete = saveCalls.length;
    await openFileMenu('删除稿.json');
    await clickLabel('删除 删除稿.json');

    expect(deleteCalls).toEqual([filePath]);
    expect(saveCalls).toHaveLength(savesBeforeDelete);
    expect(cardPaths()).toEqual([]);
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
    expect(await sessionStore.load()).toEqual({
      activeTab: 'home',
      projects: [],
      recent: [],
    });
    await expect(readFile(`${filePath}.trashed`, 'utf8')).resolves.toContain(
      '旧标题',
    );
    await expect(readFile(filePath, 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await restartApp();
    expect(cardPaths()).toEqual([]);
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
  });

  it('keeps another design untouched when one file is trashed', async () => {
    const targetPath = await writeJson('删除稿.json', frameWithText);
    const otherPath = await writeJson('另一稿.json', {
      version: 2,
      children: [
        {
          id: 'other-title',
          type: 'text',
          textStyle: { content: '另一份标题' },
        },
      ],
    });
    const openedAt = '2026-11-22T10:30:00.000Z';
    await sessionStore.save({
      activeTab: HOME_SESSION_TAB,
      projects: [
        { filePath: targetPath, openedAt },
        { filePath: otherPath, openedAt },
      ],
      recent: [
        { filePath: targetPath, openedAt },
        { filePath: otherPath, openedAt },
      ],
    });
    await renderApp();

    await openFileMenu('删除稿.json');
    await clickLabel('删除 删除稿.json');

    expect(cardPaths()).toEqual([otherPath]);
    expect(
      container.querySelector('[role="tablist"]')?.textContent,
    ).not.toContain('删除稿.json');
    expect(container.querySelector('[role="tablist"]')?.textContent).toContain(
      '另一稿.json',
    );
    await expect(readFile(otherPath, 'utf8')).resolves.toContain('另一份标题');
    expect(await sessionStore.load()).toEqual({
      activeTab: 'home',
      projects: [{ filePath: otherPath, openedAt }],
      recent: [{ filePath: otherPath, openedAt }],
    });
  });

  it('leaves the file and workspace intact when deletion is cancelled or fails', async () => {
    const filePath = await writeJson('保留稿.json', frameWithText);
    await seedOpenRecord(filePath);
    await renderApp();
    const savesBeforeDelete = saveCalls.length;
    deleteDesignFile = async (target) => {
      deleteCalls.push(target);
      return { status: 'cancelled' };
    };
    await openFileMenu('保留稿.json');
    await clickLabel('删除 保留稿.json');
    expect(deleteCalls).toEqual([filePath]);
    expect(saveCalls).toHaveLength(savesBeforeDelete);
    expect(cardPaths()).toEqual([filePath]);
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(2);

    deleteDesignFile = async (target) => {
      deleteCalls.push(target);
      throw new Error('回收站不可用');
    };
    await openFileMenu('保留稿.json');
    await clickLabel('删除 保留稿.json');
    expect(deleteCalls).toEqual([filePath, filePath]);
    expect(saveCalls).toHaveLength(savesBeforeDelete);
    const notice = within(container).getByRole('region', { name: /通知/ });
    expect(notice.textContent).toContain('无法删除设计稿');
    expect(notice.textContent).toContain('回收站不可用');
    expect(container.querySelector('.diagnostics')).toBeNull();
    expect(cardPaths()).toEqual([filePath]);
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(2);
    await expect(readFile(filePath, 'utf8')).resolves.toContain('旧标题');
  });

  it('discards unsaved edits when removing the old record of a moved file', async () => {
    const oldPath = await writeJson('原稿.json', frameWithText);
    const movedPath = path.join(directory, '移动后.json');
    const bytes = await readFile(oldPath);
    const taskRef = createRef<StartLocalTask>();
    await seedOpenRecord(oldPath);
    await renderApp({ taskRef });
    await clickCard(oldPath);
    const task = await startLocalTask(taskRef, {
      taskId: 'remove-moved-file',
      targets: 'document',
    });
    await clickButton('主页');
    await rename(oldPath, movedPath);
    await act(async () =>
      task.submit({
        operations: [
          { type: 'update', id: 'title', properties: { name: '未保存' } },
        ],
      }),
    );
    expect(within(container).getByTestId('tab-unsaved')).toBeTruthy();
    const savesBeforeDelete = saveCalls.length;

    await openFileMenu('原稿.json');
    await clickLabel('删除 原稿.json');

    expect(deleteCalls).toEqual([oldPath]);
    expect(saveCalls).toHaveLength(savesBeforeDelete);
    expect(container.querySelector('[data-sonner-toast]')).toBeNull();
    expect(cardPaths()).toEqual([]);
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
    await restartApp();
    expect(cardPaths()).toEqual([]);
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
    expect(saveCalls).toHaveLength(savesBeforeDelete);
    await expect(readFile(oldPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(movedPath)).resolves.toEqual(bytes);
  });

  it('removes an externally deleted file from both views and preserves other designs after restart', async () => {
    const missingPath = await writeJson('缺失稿.json', frameWithText);
    const otherPath = await writeJson('另一稿.json', {
      version: 2,
      children: [
        {
          id: 'other-title',
          type: 'text',
          textStyle: { content: '另一份标题' },
        },
      ],
    });
    const openedAt = '2026-11-22T10:30:00.000Z';
    await sessionStore.save({
      activeTab: HOME_SESSION_TAB,
      projects: [
        { filePath: missingPath, openedAt },
        { filePath: otherPath, openedAt },
      ],
      recent: [
        { filePath: missingPath, openedAt },
        { filePath: otherPath, openedAt },
      ],
    });
    await rm(missingPath);
    await renderApp();
    const savesBeforeDelete = saveCalls.length;

    await openFileMenu('缺失稿.json');
    await clickLabel('删除 缺失稿.json');

    expect(deleteCalls).toEqual([missingPath]);
    expect(saveCalls).toHaveLength(savesBeforeDelete);
    expect(container.querySelector('[data-sonner-toast]')).toBeNull();
    expect(cardPaths()).toEqual([otherPath]);
    expect(
      container.querySelector('[role="tablist"]')?.textContent,
    ).not.toContain('缺失稿.json');
    expect(container.querySelector('[role="tablist"]')?.textContent).toContain(
      '另一稿.json',
    );
    await clickButton('文件');
    await clickLabel('列表视图');
    expect(cardPaths()).toEqual([otherPath]);
    expect(await sessionStore.load()).toEqual({
      activeTab: HOME_SESSION_TAB,
      projects: [{ filePath: otherPath, openedAt }],
      recent: [{ filePath: otherPath, openedAt }],
    });
    await restartApp();
    expect(cardPaths()).toEqual([otherPath]);
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(2);
    await expect(readFile(missingPath)).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(readFile(otherPath, 'utf8')).resolves.toContain('另一份标题');
  });

  it('reports a permission error and keeps the record, tab and other designs', async () => {
    const filePath = await writeJson('受保护.json', frameWithText);
    const otherPath = await writeJson('另一稿.json', frameWithText);
    const records = [filePath, otherPath].map((filePath) => ({
      filePath,
      openedAt: '2026-11-22T10:30:00.000Z',
    }));
    await sessionStore.save({
      activeTab: HOME_SESSION_TAB,
      projects: records,
      recent: records,
    });
    deleteDesignFile = (target) => {
      deleteCalls.push(target);
      return trashDesignFile(
        target,
        async (file) => {
          throw new Error(`EACCES: permission denied, trash '${file}'`);
        },
        async () => true,
      );
    };
    await renderApp();
    const savesBeforeDelete = saveCalls.length;

    await openFileMenu('受保护.json');
    await clickLabel('删除 受保护.json');

    expect(deleteCalls).toEqual([filePath]);
    expect(saveCalls).toHaveLength(savesBeforeDelete);
    const notice = within(container).getByRole('region', { name: /通知/ });
    expect(notice.textContent).toContain('无法删除设计稿');
    expect(notice.textContent).toContain(
      '无法访问该文件，请检查文件权限后重试。',
    );
    const details = notice.querySelector('details');
    expect(details?.open).toBe(false);
    expect(details?.textContent).toContain('EACCES');
    expect(details?.textContent).toContain(filePath);
    expect(container.querySelector('.diagnostics')).toBeNull();
    expect(cardPaths()).toEqual(expect.arrayContaining([filePath, otherPath]));
    expect(container.querySelector('[role="tablist"]')?.textContent).toContain(
      '受保护.json',
    );
    expect(container.querySelector('[role="tablist"]')?.textContent).toContain(
      '另一稿.json',
    );
    await expect(readFile(filePath, 'utf8')).resolves.toContain('旧标题');
    await expect(readFile(otherPath, 'utf8')).resolves.toContain('旧标题');
  });

  it('sends only one delete request when the action is fired twice', async () => {
    const filePath = await writeJson('删除稿.json', frameWithText);
    await seedOpenRecord(filePath);
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    deleteDesignFile = async (target) => {
      deleteCalls.push(target);
      await gate;
      return { status: 'cancelled' };
    };
    await renderApp();
    await openFileMenu('删除稿.json');
    const deleteButton = buttonByLabel('删除 删除稿.json');

    await act(async () => {
      deleteButton.click();
      deleteButton.click();
      await Promise.resolve();
    });

    expect(deleteCalls).toEqual([filePath]);
    release?.();
    await settle();
    expect(cardPaths()).toEqual([filePath]);
  });

  it('persists a closed tab without removing its recent file card', async () => {
    const filePath = await writeJson('保留记录.json', frameWithText);
    await seedOpenRecord(filePath);
    await renderApp();
    await clickLabel('关闭 保留记录.json');
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
    expect(cardPaths()).toEqual([filePath]);
    await restartApp();
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
    expect(cardPaths()).toEqual([filePath]);
    await clickCard(filePath);
    expect(activeTab().textContent).toContain('保留记录.json');
  });

  it('loads the adjacent restored tab when closing the active tab', async () => {
    const firstPath = await writeJson('first.json', frameWithText);
    const secondPath = await writeJson('second.json', frameWithText);
    const openedAt = '2026-11-22T10:30:00.000Z';
    await sessionStore.save({
      activeTab: firstPath,
      projects: [
        { filePath: firstPath, openedAt },
        { filePath: secondPath, openedAt },
      ],
      recent: [],
    });
    await renderApp();
    await clickLabel('关闭 first.json');
    expect(activeTab().textContent).toContain('second.json');
    expect(openAtCalls).toEqual([firstPath, secondPath]);
    expect(sceneNode('title').text).toBe('旧标题');
  });

  it('shows actual file names, directories and open times in recent and file order', async () => {
    const now = Date.now();
    const alphaPath = await writeJson('alpha.json', frameWithText);
    const zetaPath = await writeJson('zeta.json', frameWithText);
    const folder = path.basename(directory);
    await sessionStore.save(
      recent([
        {
          filePath: alphaPath,
          openedAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
        },
        {
          filePath: zetaPath,
          openedAt: new Date(now - 5 * 60 * 1000).toISOString(),
        },
      ]),
    );

    await renderApp();

    expect(cardPaths()).toEqual([zetaPath, alphaPath]);
    expect(cardTexts()[0]).toContain('zeta.json');
    expect(cardTexts()[0]).toContain(`${folder} /`);
    expect(cardTexts()[0]).toContain('打开于 5 分钟前');
    expect(cardTexts()[1]).toContain('打开于 2 小时前');

    await clickButton('文件');

    expect(cardPaths()).toEqual([alphaPath, zetaPath]);

    const gridTexts = cardTexts();
    const listToggle = container.querySelector<HTMLButtonElement>(
      '[aria-label="列表视图"]',
    );
    if (listToggle === null) {
      throw new Error('List view toggle not found');
    }
    await click(listToggle);

    expect(cardPaths()).toEqual([alphaPath, zetaPath]);
    expect(cardTexts()).toEqual(gridTexts);
  });

  it('opens a record that is not an open tab and keeps it in recent after returning home', async () => {
    const boardPath = await writeJson('board.json', frameWithText);
    await sessionStore.save(
      recent([
        {
          filePath: boardPath,
          openedAt: '2026-11-22T10:30:00.000Z',
        },
      ]),
    );

    await renderApp();
    await clickCard(boardPath);

    expect(openAtCalls).toEqual([boardPath]);
    expect(activeTab().textContent).toContain('board.json');
    expect(sceneNode('title').text).toBe('旧标题');

    await clickButton('主页');

    expect(cardPaths()).toEqual([boardPath]);
    expect(cardTexts()[0]).toContain('打开于 刚刚');
  });

  it('reuses a project tab and browses records again after a restart', async () => {
    const boardPath = await writeJson('board.json', frameWithText);
    const openedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    await sessionStore.save({
      activeTab: HOME_SESSION_TAB,
      projects: [{ filePath: boardPath, openedAt }],
      recent: [{ filePath: boardPath, openedAt }],
    });

    await renderApp();

    expect(cards()).toHaveLength(1);
    await clickCard(boardPath);

    expect(openAtCalls).toEqual([boardPath]);
    expect(activeTab().textContent).toContain('board.json');
    expect(sceneNode('title').text).toBe('旧标题');

    await clickButton('主页');
    await clickCard(boardPath);

    // The loaded tab is selected again instead of reopening its file.
    expect(openAtCalls).toEqual([boardPath]);
    expect(activeTab().textContent).toContain('board.json');

    await clickButton('主页');
    await restartApp();

    expect(container.querySelector('[data-testid="home"]')).not.toBeNull();
    expect(cardPaths()).toEqual([boardPath]);
    expect(cardTexts()[0]).toContain('打开于 刚刚');

    await clickCard(boardPath);

    expect(openAtCalls).toEqual([boardPath]);
    expect(sceneNode('title').text).toBe('旧标题');
  });

  it('lists the saved design instead of the imported Pencil source after saving', async () => {
    const penPath = path.join(directory, 'draft.pen');
    await writeFile(
      penPath,
      JSON.stringify({
        version: '2.25',
        children: [{ id: 'imported', type: 'text', content: '导入文案' }],
      }),
      'utf8',
    );
    openDesignFile = () => readDesignFile(penPath);

    await renderApp();
    await clickButton('打开设计稿');
    expect(activeTab().textContent).toContain('draft.pen');

    await click(layerRow('imported'));
    await editCanvasText(canvas, container, 'imported', '导入后修改');
    await clickButton('主页');

    const savedPath = path.join(directory, '未命名.json');
    expect(cardPaths()).toEqual([savedPath]);
    expect(cardTexts()[0]).toContain('未命名.json');
    expect(container.textContent).not.toContain('draft.pen');

    await clickCard(savedPath);

    expect(openAtCalls).toEqual([]);
    expect(sceneNode('imported').text).toBe('导入后修改');
  });
});
