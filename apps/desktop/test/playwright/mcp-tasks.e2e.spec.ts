import type { Client } from '@modelcontextprotocol/client';
import { enableAccess, grantDirectory, connectClient } from './mcp-client';
import { expect, test } from './desktop';
import type { Page } from '@playwright/test';
import { TASK_CAN_PUBLISH } from '../../src/electron-preload/tasks';
import {
  link,
  mkdir,
  readFile,
  rename,
  rmdir,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

async function setup(page: Page) {
  const { settings, address } = await enableAccess(page);
  const clients: Client[] = [];
  async function connect(name: string, permission: 'read' | 'read-write') {
    const token = await grantDirectory(settings, name, permission);
    const client = await connectClient(address, token, name);
    clients.push(client);
    return (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args });
  }
  const close = () => Promise.all(clients.map((client) => client.close()));
  try {
    const owner = await connect('设计工具', 'read-write');
    const { directories } = (await owner('list_directories'))
      .structuredContent as { directories: { id: string }[] };
    const { documentId } = (
      await owner('create_document', {
        directoryId: directories[0].id,
        name: '登录',
      })
    ).structuredContent as { documentId: string };
    return {
      owner,
      documentId,
      directoryId: directories[0].id,
      connect,
      settings,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

const cardBatch = (taskId: string, batchId: string) => ({
  taskId,
  batchId,
  operations: [
    {
      type: 'insert',
      parentId: null,
      element: { type: 'frame', name: batchId, width: 320, height: 180 },
    },
  ],
});

test('撤销目录写入权保留已发布的批次，拒绝准备中、排队和迟到的写入', async ({
  desktop: { page, app },
}) => {
  const { owner, documentId, connect, settings, close } = await setup(page);
  try {
    const other = await connect('校对工具', 'read-write');
    const begin = { documentId, scope: 'document' };
    const { taskId } = (await owner('begin_task', begin)).structuredContent as {
      taskId: string;
    };
    const insert = (name: string) =>
      owner('batch_design', cardBatch(taskId, name));
    expect((await insert('已提交')).structuredContent).toMatchObject({
      success: true,
    });
    // Delay an affirmative IPC reply until after the editor has lost its lock.
    const win = await app.browserWindow(page);
    const gate = await win.evaluateHandle(({ webContents }, channel) => {
      let entered!: () => void;
      let release!: () => void;
      const waiting = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const allowed = new Promise<boolean>((resolve) => {
        release = () => resolve(true);
      });
      webContents.ipc.removeHandler(channel);
      webContents.ipc.handle(channel, () => {
        entered();
        return allowed;
      });
      return { waiting, release };
    }, TASK_CAN_PUBLISH);
    const pending = insert('准备中');
    await gate.evaluate((gate) => gate.waiting);
    const queued = insert('排队');
    const region = settings.getByRole('region', { name: '设计工具' });
    await region.getByRole('combobox').selectOption('read');
    await expect(region.getByRole('combobox')).toHaveValue('read');
    const state = async () =>
      (await other('get_editor_state', { documentId })).structuredContent;
    await expect.poll(state).toMatchObject({ task: { status: 'idle' } });
    await region.getByRole('combobox').selectOption('read-write');
    await expect(region.getByRole('combobox')).toHaveValue('read-write');
    const next = (await owner('begin_task', begin)).structuredContent as {
      taskId: string;
    };
    await gate.evaluate((gate) => gate.release());
    for (const result of await Promise.all([
      pending,
      queued,
      insert('迟到'),
      insert('已提交'),
    ])) {
      expect(result.structuredContent).toMatchObject({
        error: { code: 'TASK_INACTIVE' },
      });
    }
    expect(await state()).toMatchObject({
      revision: 1,
      task: { status: 'running' },
      topLevelElements: [{ name: '已提交' }],
    });
    await region.getByRole('button', { name: /^移除 / }).click();
    await expect.poll(state).toMatchObject({ task: { status: 'idle' } });
    expect(
      (await owner('heartbeat_task', { taskId: next.taskId })).content,
    ).toMatchObject([{ text: 'TASK_INACTIVE' }]);
    await settings.getByRole('button', { name: '关闭设置' }).click();
    await page.getByRole('tab', { name: /登录.json/ }).click();
    await page.keyboard.press('Control+z');
    await expect.poll(state).toMatchObject({ topLevelElements: [] });
  } finally {
    await close();
  }
});

async function verifyRecreation(
  page: Page,
  projectDir: string,
  prepareDeletion: (file: string) => Promise<string>,
) {
  const { owner, documentId, directoryId, settings, close } = await setup(page);
  try {
    await settings.getByRole('button', { name: '关闭设置' }).click();
    const file = path.join(projectDir, '登录.json');
    const tab = page.getByRole('tab', { name: /登录.json/ });
    const writeAndClose = async (documentId: string) => {
      const { taskId } = (
        await owner('begin_task', { documentId, scope: 'document' })
      ).structuredContent as { taskId: string };
      expect(
        (await owner('batch_design', cardBatch(taskId, '登录卡片')))
          .structuredContent,
      ).toMatchObject({ success: true });
      expect((await owner('end_task', { taskId })).isError).toBeFalsy();
      await page.getByRole('button', { name: '关闭 登录.json' }).press('Enter');
      await expect(tab).toHaveCount(0);
      expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({
        children: [{ name: '登录卡片' }],
      });
    };
    await writeAndClose(documentId);

    const original = await readFile(file);
    const originalLocation = await prepareDeletion(file);
    await page.getByRole('button', { name: '更多操作 登录.json' }).click();
    await page.getByRole('menuitem', { name: '删除 登录.json' }).click();
    await expect(page.getByTestId('home-empty')).toBeVisible();
    const recreated = (
      await owner('create_document', { directoryId, name: '登录' })
    ).structuredContent as { documentId: string };
    expect(recreated.documentId).not.toBe(documentId);
    await writeAndClose(recreated.documentId);
    expect(await readFile(originalLocation)).toEqual(original);
    expect(await readFile(file)).toEqual(original);
    await page.getByTestId('home-project').click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('sidebar-tab-layers').click();
    await expect(page.getByText('登录卡片', { exact: true })).toBeVisible();
  } finally {
    await close();
  }
}

test('删除后由 MCP 在同一路径重建设计稿，写入相同内容并关闭后仍可重开', async ({
  desktop: { page, app, projectDir },
}) => {
  await verifyRecreation(page, projectDir, async (file) => {
    // Keep the trashed file inside the temporary project.
    await app.evaluate(({ dialog, shell }) => {
      dialog.showMessageBox = async () => ({
        response: 1,
        checkboxChecked: false,
      });
      shell.trashItem = (target) =>
        process
          .getBuiltinModule('node:fs/promises')
          .rename(target, target + '.trashed');
    });
    return file + '.trashed';
  });
});

test('外部移走设计稿后从主页删除记录，MCP 在同一路径重建并保存相同内容', async ({
  desktop: { page, projectDir },
}) => {
  await verifyRecreation(page, projectDir, async (file) => {
    const moved = path.join(projectDir, '已移走.json');
    await rename(file, moved);
    return moved;
  });
});

test('主页删除失联记录时丢弃后台未保存的修改，停止写入且不重建原文件', async ({
  desktop: { page, projectDir },
}, info) => {
  const { owner, documentId, settings, close } = await setup(page);
  try {
    await settings.getByRole('button', { name: '关闭设置' }).click();
    const file = path.join(projectDir, '登录.json');
    const moved = path.join(projectDir, '移动后.json');
    const before = await readFile(file);
    const { taskId } = (
      await owner('begin_task', { documentId, scope: 'document' })
    ).structuredContent as { taskId: string };
    await page.getByRole('button', { name: '更多操作 登录.json' }).click();
    expect(
      (await owner('batch_design', cardBatch(taskId, '未保存')))
        .structuredContent,
    ).toMatchObject({ success: true });
    await expect(page.getByTestId('tab-unsaved')).toBeVisible();
    await rename(file, moved);
    await page.getByRole('menuitem', { name: '删除 登录.json' }).click();
    await expect(page.getByTestId('home-empty')).toBeVisible();
    await expect(page.getByRole('tab', { name: /登录.json/ })).toHaveCount(0);
    expect(
      (await owner('batch_design', cardBatch(taskId, '迟到')))
        .structuredContent,
    ).toMatchObject({ error: { code: 'TASK_INACTIVE' } });
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(moved)).toEqual(before);
    await page.screenshot({ path: info.outputPath('discarded.png') });
  } finally {
    await close();
  }
});

test('外部客户端直接从硬链接开始写入，与原路径共用编辑锁', async ({
  desktop: { page, projectDir },
}) => {
  const { owner, documentId, settings, close } = await setup(page);
  try {
    await settings.getByRole('button', { name: '关闭设置' }).click();
    await link(
      path.join(projectDir, '登录.json'),
      path.join(projectDir, '硬链接.json'),
    );
    const search = await owner('search_documents', { query: '硬链接' });
    const { documents } = search.structuredContent as {
      documents: { documentId: string }[];
    };
    const alias = documents[0].documentId;
    const started = await owner('begin_task', {
      documentId: alias,
      scope: 'document',
    });
    expect(started.isError).toBeFalsy();
    const { taskId } = started.structuredContent as { taskId: string };
    const state = await owner('get_editor_state', { documentId });
    expect(state.structuredContent).toMatchObject({
      isOpen: true,
      task: { status: 'running' },
    });
    const denied = await owner('begin_task', { documentId, scope: 'document' });
    expect(denied.isError).toBe(true);
    await expect(page.getByRole('tab', { name: /硬链接.json/ })).toHaveCount(1);
    await expect(page.getByRole('tab', { name: /登录.json/ })).toHaveCount(0);
    expect((await owner('end_task', { taskId })).isError).toBeFalsy();
  } finally {
    await close();
  }
});

test('打开后新增的硬链接共享锁，保存时只替换任务指定的路径', async ({
  desktop: { app, page, projectDir },
}) => {
  const { owner, documentId, settings, close } = await setup(page);
  try {
    await settings.getByRole('button', { name: '关闭设置' }).click();
    const original = path.join(projectDir, '登录.json');
    const alias = path.join(projectDir, '别名.json');
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, original);
    await page.getByTestId('home-empty').getByTestId('home-open').click();
    await expect(
      page.getByRole('tab', { name: '登录.json', selected: true }),
    ).toBeVisible();
    await link(original, alias);
    const before = await readFile(original, 'utf8');
    const begin = (id: string) =>
      owner('begin_task', { documentId: id, scope: 'document' });
    const task = (await begin(documentId)).structuredContent as {
      taskId: string;
    };
    const search = await owner('search_documents', { query: '别名' });
    const { documents } = search.structuredContent as {
      documents: { documentId: string; isOpen: boolean }[];
    };
    const other = documents[0].documentId;
    expect(other).not.toBe(documentId);
    expect(documents[0].isOpen).toBe(true);
    expect(
      (await owner('get_editor_state', { documentId: other }))
        .structuredContent,
    ).toMatchObject({
      isOpen: true,
      task: { status: 'running' },
    });
    expect((await begin(other)).isError).toBe(true);
    expect(
      (await owner('end_task', { taskId: task.taskId })).isError,
    ).toBeFalsy();
    const { taskId } = (await begin(other)).structuredContent as {
      taskId: string;
    };
    expect((await begin(documentId)).isError).toBe(true);
    const batch = await owner('batch_design', cardBatch(taskId, '仅写别名'));
    expect(batch.structuredContent).toMatchObject({
      success: true,
      revision: 1,
    });
    expect((await owner('end_task', { taskId })).isError).toBeFalsy();
    expect(JSON.parse(await readFile(alias, 'utf8'))).toMatchObject({
      children: [{ name: '仅写别名' }],
    });
    expect(await readFile(original, 'utf8')).toBe(before);
    expect(
      (await owner('get_editor_state', { documentId })).structuredContent,
    ).toMatchObject({
      topLevelElements: [],
      task: { status: 'idle' },
    });
  } finally {
    await close();
  }
});

test('通过目录联接打开的设计稿与真实路径上的 MCP 任务共享会话和编辑锁', async ({
  desktop: { page, app, projectDir },
}) => {
  const { owner, documentId, settings, close } = await setup(page);
  try {
    await settings.getByRole('button', { name: '关闭设置' }).click();
    const alias = path.join(projectDir, '..', '联接');
    await symlink(projectDir, alias, 'junction');
    await app.evaluate(
      ({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [file],
        });
      },
      path.join(alias, '登录.json'),
    );
    await page.getByTestId('home-empty').getByTestId('home-open').click();
    const tab = page.getByRole('tab', { name: /登录.json/ });
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('sidebar-tab-layers').click();
    const frame = page.getByRole('button', { name: '画框', exact: true });
    await frame.click();
    await expect(
      page.getByTestId('canvas-stage').locator('canvas').first(),
    ).toBeVisible();
    await page.mouse.move(500, 280);
    await page.mouse.down();
    await page.mouse.move(700, 420, { steps: 4 });
    await page.mouse.up();
    const id = await page
      .locator('[data-layer-container="true"]')
      .getAttribute('data-layer-id');
    const state = await owner('get_editor_state', { documentId });
    expect.soft(state.structuredContent).toMatchObject({
      isOpen: true,
      isActive: true,
      revision: 1,
      selection: [id],
      topLevelElements: [{ id }],
    });
    expect
      .soft((await owner('search_documents')).structuredContent)
      .toMatchObject({
        documents: [{ documentId, isOpen: true }],
      });

    const begin = () => owner('begin_task', { documentId, scope: 'document' });
    const started = await begin();
    await expect(tab).toHaveCount(1);
    await expect(frame).toBeDisabled();
    expect(started.structuredContent).toMatchObject({ revision: 1 });
    expect((await begin()).isError).toBe(true);
    const { taskId } = started.structuredContent as { taskId: string };
    expect(
      (await owner('batch_design', cardBatch(taskId, '登录卡片')))
        .structuredContent,
    ).toMatchObject({ success: true, revision: 2 });
    await expect(page.getByText('登录卡片', { exact: true })).toBeVisible();
    expect((await owner('end_task', { taskId })).isError).toBeFalsy();
    await expect(frame).toBeEnabled();
    await page.getByRole('button', { name: '关闭 登录.json' }).press('Enter');
    await expect(tab).toHaveCount(0);
    expect(
      JSON.parse(await readFile(path.join(projectDir, '登录.json'), 'utf8')),
    ).toMatchObject({ children: [{ id }, { name: '登录卡片' }] });
  } finally {
    await close();
  }
});

test('恢复旧会话时合并目录联接和真实路径的标签及最近记录，保留活动稿', async ({
  desktop: { page, profile, projectDir },
}) => {
  const { owner, documentId, close } = await setup(page);
  try {
    const alias = path.join(projectDir, '..', '联接');
    await symlink(projectDir, alias, 'junction');
    const projects = [alias, projectDir].map((directory) => ({
      filePath: path.join(directory, '登录.json'),
      openedAt: '2026-12-14T10:00:00.000Z',
    }));
    await writeFile(
      path.join(profile, 'design-session.json'),
      JSON.stringify({
        activeTab: projects[0].filePath,
        projects,
        recent: projects,
      }),
    );
    await page.reload();
    await expect(page.getByRole('tab', { name: /登录.json/ })).toHaveCount(1);
    await expect
      .poll(
        async () =>
          (await owner('get_editor_state', { documentId })).structuredContent,
      )
      .toMatchObject({ isOpen: true, isActive: true });
    await page.getByRole('tab', { name: '主页' }).click();
    await expect(page.getByTestId('home-project')).toHaveCount(1);
  } finally {
    await close();
  }
});

test('项目目录为目录联接时桌面新建的设计稿沿用同一个 MCP 编辑会话', async ({
  desktop: { page, projectDir },
}) => {
  const target = path.join(projectDir, '..', '实际目录');
  await mkdir(target);
  await symlink(target, projectDir, 'junction');
  const { owner, settings, close } = await setup(page);
  try {
    await settings.getByRole('button', { name: '关闭设置' }).click();
    await page.getByTestId('home-create').click();
    await expect(page.getByRole('tab', { name: '新建聊天' })).toBeVisible();
    const search = await owner('search_documents', { query: '未命名' });
    const { documents } = search.structuredContent as {
      documents: { documentId: string }[];
    };
    const { documentId } = documents[0];
    expect(
      (await owner('get_editor_state', { documentId })).structuredContent,
    ).toMatchObject({ isOpen: true, isActive: true });
    const started = await owner('begin_task', {
      documentId,
      scope: 'document',
    });
    expect(started.isError).toBeFalsy();
    await expect(
      page.getByRole('button', { name: '画框', exact: true }),
    ).toBeDisabled();
    await expect(page.getByTestId('tab-bar').getByRole('tab')).toHaveCount(2);
  } finally {
    await close();
  }
});

test('后台关闭保存失败时已释放编辑锁，重试并重开只保留已提交内容', async ({
  desktop: { page, projectDir },
}, testInfo) => {
  const { owner, documentId, settings, close } = await setup(page);
  try {
    await settings.getByRole('button', { name: '关闭设置' }).click();
    await page.getByTestId('tab-create').click();
    const begin = () => owner('begin_task', { documentId, scope: 'document' });
    const { taskId } = (await begin()).structuredContent as { taskId: string };
    const tab = page.getByRole('tab', { name: /登录.json/ });
    await expect(
      page.getByRole('tab', { name: '新建聊天', selected: true }),
    ).toBeVisible();
    expect(
      (await owner('batch_design', cardBatch(taskId, '保留')))
        .structuredContent,
    ).toMatchObject({ success: true });
    const target = path.join(projectDir, '登录.json');
    await rename(target, target + '.bak');
    await mkdir(target);
    await page.getByRole('button', { name: '关闭 登录.json' }).press('Enter');
    await expect(page.getByRole('heading', { name: '保存失败' })).toBeVisible();
    await rmdir(target);
    await rename(target + '.bak', target);
    const notice = page.locator('[data-sonner-toast]').filter({
      has: page.getByRole('heading', { name: '保存失败' }),
    });
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.save-error')).toHaveCount(0);
    const retry = notice.getByRole('button', { name: '重试保存' });
    await expect(retry).toBeVisible();
    await page.getByTestId('zoom-in').click();
    await expect(page.getByTestId('zoom-percentage')).not.toHaveText('100%');
    await page.getByTestId('zoom-out').click();
    await expect(page.getByTestId('zoom-percentage')).toHaveText('100%');
    await expect(notice).toHaveAttribute('data-dismissible', 'false');
    await expect(
      notice.getByRole('button', { name: '放弃修改并关闭' }),
    ).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath('save-retry.png'),
      animations: 'disabled',
      mask: [page.getByRole('region').locator('code:visible')],
    });
    const state = async () =>
      (await owner('get_editor_state', { documentId })).structuredContent;
    expect(await state()).toMatchObject({
      isActive: true,
      task: { status: 'idle' },
      topLevelElements: [{ name: '保留' }],
    });
    await retry.click();
    await expect(tab).toHaveCount(0);
    await expect(notice).toHaveCount(0);
    expect((await begin()).isError).toBeFalsy();
    expect(
      (await owner('batch_design', cardBatch(taskId, '迟到')))
        .structuredContent,
    ).toMatchObject({ error: { code: 'TASK_INACTIVE' } });
    expect(await state()).toMatchObject({
      task: { status: 'running' },
      topLevelElements: [{ name: '保留' }],
    });
  } finally {
    await close();
  }
});

test('退出时同时停止前后台任务，保存失败后可重试并写入两份设计稿', async ({
  desktop: { page, app, projectDir },
}, testInfo) => {
  const { owner, documentId, directoryId, settings, close } = await setup(page);
  try {
    const second = (
      await owner('create_document', { directoryId, name: '首页' })
    ).structuredContent as { documentId: string };
    await settings.getByRole('button', { name: '关闭设置' }).click();
    const begin = async (documentId: string) =>
      (
        (await owner('begin_task', { documentId, scope: 'document' }))
          .structuredContent as { taskId: string }
      ).taskId;
    const firstTask = await begin(documentId);
    await page.getByRole('tab', { name: /登录.json/ }).click();
    const secondTask = await begin(second.documentId);
    for (const [taskId, name] of [
      [firstTask, '前台'],
      [secondTask, '后台'],
    ]) {
      expect(
        (await owner('batch_design', cardBatch(taskId, name)))
          .structuredContent,
      ).toMatchObject({ success: true });
    }
    const target = path.join(projectDir, '登录.json');
    await rename(target, target + '.bak');
    await mkdir(target);
    const win = await app.browserWindow(page);
    await win.evaluate((win) => win.close());
    const notice = page.locator('[data-sonner-toast]').filter({
      has: page.getByRole('heading', { name: '保存失败' }),
    });
    const cancel = notice.getByRole('button', { name: '取消关闭' });
    const discard = notice.getByRole('button', { name: '放弃修改并关闭' });
    const retry = notice.getByRole('button', { name: '重试保存' });
    try {
      await expect(cancel).toBeVisible();
      await expect(discard).toBeVisible();
      await expect(retry).toBeVisible();
      await expect(notice).toBeInViewport({ ratio: 1 });
      await expect(page.locator('.save-error')).toHaveCount(0);
      await page.screenshot({
        path: testInfo.outputPath('save-on-exit.png'),
        animations: 'disabled',
        mask: [page.getByRole('region').locator('code:visible')],
      });
      await cancel.click();
      await expect(cancel).toHaveCount(0);
      await expect(discard).toHaveCount(0);
      await expect(retry).toBeVisible();
      await win.evaluate((win) => win.close());
      await expect(cancel).toBeVisible();
      await expect(discard).toBeVisible();
    } finally {
      await rmdir(target);
      await rename(target + '.bak', target);
    }
    for (const taskId of [firstTask, secondTask]) {
      expect((await owner('heartbeat_task', { taskId })).content).toMatchObject(
        [{ text: 'TASK_INACTIVE' }],
      );
    }
    await Promise.all([page.waitForEvent('close'), retry.click()]);
    for (const [file, name] of [
      ['登录.json', '前台'],
      ['首页.json', '后台'],
    ]) {
      expect(
        JSON.parse(await readFile(path.join(projectDir, file), 'utf8')),
      ).toMatchObject({ children: [{ name }] });
    }
  } finally {
    await close();
  }
});

test('批次发布后其他客户端立即读到已提交的设计稿', async ({
  desktop: { page },
}) => {
  const { owner, documentId, connect, settings, close } = await setup(page);
  try {
    const other = await connect('校对工具', 'read-write');
    const { taskId } = (
      await owner('begin_task', { documentId, scope: 'document' })
    ).structuredContent as { taskId: string };
    const first = {
      taskId,
      batchId: 'card',
      operations: [
        {
          type: 'insert',
          ref: 'card',
          parentId: null,
          element: { type: 'frame', name: '登录卡片', width: 320, height: 180 },
        },
      ],
    };
    expect(await other('batch_design', first)).toMatchObject({
      isError: true,
      structuredContent: { success: false, error: { code: 'TASK_INACTIVE' } },
    });
    for (const extra of [
      { documentId },
      { expectedRevision: 0 },
      { scope: 'document' },
      { batchId: 'empty', operations: [] },
      { batchId: '' },
    ]) {
      expect(
        (await owner('batch_design', { ...first, ...extra })).isError,
      ).toBe(true);
    }
    const created = await owner('batch_design', first);
    expect(await other('batch_design', first)).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'TASK_INACTIVE' } },
    });
    expect(created.structuredContent).toMatchObject({
      success: true,
      revision: 1,
      references: { card: expect.any(String) },
      summary: { created: 1, updated: 0, deleted: 0 },
    });
    const state = async () =>
      (await other('get_editor_state', { documentId })).structuredContent;
    expect(await state()).toMatchObject({
      revision: 1,
      topLevelElements: [{ name: '登录卡片' }],
    });
    const { card } = (
      created.structuredContent as { references: { card: string } }
    ).references;
    const update = { type: 'update', id: card, properties: { width: 400 } };
    const child = {
      type: 'insert',
      parentId: card,
      element: { type: 'rectangle', name: '登录按钮', width: 120, height: 44 },
    };
    const rejected = await owner('batch_design', {
      taskId,
      batchId: 'broken',
      operations: [
        update,
        { ...child, element: { ...child.element, width: '$missing' } },
      ],
    });
    expect(rejected).toMatchObject({
      isError: true,
      structuredContent: {
        success: false,
        revision: 1,
        error: {
          code: 'INVALID_DOCUMENT',
          message: expect.any(String),
          operationIndex: 1,
          path: '$.operations[1].element.width',
          diagnostics: [{ code: 'missing_variable' }],
        },
      },
    });
    expect(await state()).toMatchObject({
      revision: 1,
      topLevelElements: [{ id: card, width: 320, childCount: 0 }],
    });
    await settings.getByRole('button', { name: '刷新调用记录' }).click();
    await expect(
      settings
        .getByRole('listitem')
        .filter({ hasText: 'batch_design' })
        .filter({ hasText: '成功' }),
    ).toContainText('登录');
    await settings.getByRole('button', { name: '关闭设置' }).click();
    const tab = page.getByRole('tab', { name: /登录.json/ });
    await tab.click();
    await page.getByTestId('sidebar-tab-layers').click();
    const layer = page.locator(`[data-layer-id="${card}"]`);
    await layer.click();
    const width = page
      .getByTestId('property-panel')
      .locator('input[aria-label="宽度"]');
    await expect(width).toHaveValue('320');
    const fixed = await owner('batch_design', {
      taskId,
      batchId: 'fixed',
      operations: [update, child],
    });
    expect(fixed.structuredContent).toMatchObject({
      success: true,
      revision: 2,
    });
    await expect(width).toHaveValue('400');
    await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
    expect((await owner('end_task', { taskId })).isError).toBeFalsy();
    await page.keyboard.press('Control+z');
    await expect(layer).toHaveCount(0);
    await page.keyboard.press('Control+Shift+z');
    await expect(layer).toBeVisible();
    await page.getByRole('button', { name: '关闭 登录.json' }).press('Enter');
    await expect(tab).toHaveCount(0);
    const reopened = await owner('begin_task', {
      documentId,
      scope: 'document',
    });
    expect(reopened.isError).toBeFalsy();
    expect(await state()).toMatchObject({
      topLevelElements: [{ id: card, width: 400, childCount: 1 }],
    });
    await owner('end_task', {
      taskId: (reopened.structuredContent as { taskId: string }).taskId,
    });
  } finally {
    await close();
  }
});

test('每批最多新增 500 个元素，包含复制的后代和同批已删除的子树', async ({
  desktop: { page },
}) => {
  const { owner, documentId, close } = await setup(page);
  try {
    const { taskId } = (
      await owner('begin_task', { documentId, scope: 'document' })
    ).structuredContent as { taskId: string };
    const frame = { type: 'frame', name: '卡片', width: 320, height: 180 };
    const insert = { type: 'insert', element: frame, parentId: null };
    const operations = [
      {
        ...insert,
        ref: 'card',
        element: { ...frame, children: Array(249).fill(frame) },
      },
      { type: 'copy', id: '@card', parentId: null },
      { type: 'delete', id: '@card' },
    ];
    const over = await owner('batch_design', {
      taskId,
      batchId: '501',
      operations: [...operations, insert],
    });
    expect(over.structuredContent).toMatchObject({
      success: false,
      revision: 0,
      error: {
        code: 'BATCH_LIMIT_EXCEEDED',
        operationIndex: 3,
        message: expect.stringContaining('500'),
      },
    });
    const exact = await owner('batch_design', {
      taskId,
      batchId: '500',
      operations,
    });
    expect(exact.structuredContent).toMatchObject({
      success: true,
      revision: 1,
      summary: { created: 250 },
    });
    await owner('end_task', { taskId });
  } finally {
    await close();
  }
});

test('局部任务可复制范围外参考，越界批次不改变已提交设计稿', async ({
  desktop: { page },
}) => {
  const { owner, documentId, close } = await setup(page);
  try {
    const begin = async (scope: 'document' | string[]) =>
      (
        (await owner('begin_task', { documentId, scope }))
          .structuredContent as { taskId: string }
      ).taskId;
    const initial = await begin('document');
    const frame = { type: 'frame', name: '卡片', width: 320, height: 180 };
    const insert = { type: 'insert', element: frame, parentId: null };
    const created = await owner('batch_design', {
      taskId: initial,
      batchId: 'setup',
      operations: [
        { ...insert, ref: 'reference' },
        { ...insert, ref: 'target' },
      ],
    });
    const { target, reference } = (
      created.structuredContent as { references: Record<string, string> }
    ).references;
    await owner('end_task', { taskId: initial });
    const taskId = await begin([target]);
    let count = 0;
    const submit = (operations: unknown[]) =>
      owner('batch_design', {
        taskId,
        batchId: String(++count),
        operations,
      });
    const state = async () =>
      (await owner('get_editor_state', { documentId })).structuredContent;
    const copy = {
      type: 'copy',
      ref: 'child',
      id: reference,
      parentId: target,
    };
    const copied = await submit([
      copy,
      { type: 'update', id: '@child', properties: { name: '副本' } },
    ]);
    expect(copied.structuredContent).toMatchObject({
      success: true,
      revision: 2,
    });
    const before = await state();
    expect(before).toMatchObject({
      topLevelElements: [
        { id: reference, name: '卡片', childCount: 0 },
        { id: target, childCount: 1 },
      ],
    });
    for (const invalid of [
      insert,
      { ...copy, parentId: null },
      { type: 'move', id: reference, parentId: target },
      { type: 'delete', id: reference },
      { type: 'replace', id: reference, element: frame },
      { type: 'update', id: reference, properties: { name: '越界' } },
    ]) {
      expect(
        await submit([
          { type: 'update', id: target, properties: { width: 120 } },
          invalid,
        ]),
      ).toMatchObject({
        isError: true,
        structuredContent: {
          error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: 1 },
        },
      });
      expect(await state()).toEqual(before);
    }
    await owner('end_task', { taskId });
  } finally {
    await close();
  }
});

test('后台写入任务独占指定稿，仅所属客户端可结束，调用记录可识别稿名', async ({
  desktop: { page },
}) => {
  const { owner, documentId, connect, settings, close } = await setup(page);
  try {
    const other = await connect('校对工具', 'read');
    const begin = { documentId, scope: 'document' };
    expect((await other('begin_task', begin)).isError).toBe(true);
    expect((await owner('begin_task', { documentId })).isError).toBe(true);
    expect((await owner('begin_task', { documentId, scope: [] })).isError).toBe(
      true,
    );
    const started = await owner('begin_task', begin);
    expect(started.structuredContent).toMatchObject({
      taskId: expect.any(String),
    });
    const { taskId } = started.structuredContent as { taskId: string };
    const permission = settings
      .getByRole('region', { name: '校对工具' })
      .getByRole('combobox');
    await permission.selectOption('read-write');
    await expect(permission).toHaveValue('read-write');
    expect((await other('begin_task', begin)).isError).toBe(true);
    expect((await other('end_task', { taskId })).isError).toBe(true);
    const state = async () =>
      (await other('get_editor_state', { documentId })).structuredContent;
    expect(await state()).toMatchObject({
      isOpen: true,
      isActive: false,
      task: { status: 'running' },
    });
    expect((await owner('end_task', { taskId })).isError).toBeFalsy();
    expect(await state()).toMatchObject({ task: { status: 'idle' } });
    await settings.getByRole('button', { name: '刷新调用记录' }).click();
    await expect(
      settings
        .getByRole('listitem')
        .filter({ hasText: 'end_task' })
        .filter({ hasText: '成功' }),
    ).toContainText('登录');
  } finally {
    await close();
  }
});

test('设计者可编辑其他稿、切换和停止任务，旧任务不能影响下一轮', async ({
  desktop: { page },
}) => {
  const { owner, documentId, settings, close } = await setup(page);
  try {
    await settings.getByRole('button', { name: '关闭设置' }).click();
    await page.getByTestId('tab-create').click();
    const active = page.getByRole('tab', { name: '新建聊天', selected: true });
    await expect(active).toBeVisible();
    const start = () => owner('begin_task', { documentId, scope: 'document' });
    const { taskId } = (await start()).structuredContent as { taskId: string };
    await expect(active).toBeVisible();
    const stop = page.getByRole('button', {
      name: '停止 设计工具 对 登录.json 的写入',
    });
    await expect(stop).toBeVisible();
    const frame = page.getByRole('button', { name: '画框', exact: true });
    await page.getByTestId('sidebar-tab-layers').click();
    await frame.click();
    await expect(
      page.getByTestId('canvas-stage').locator('canvas').first(),
    ).toBeVisible();
    await page.mouse.move(500, 280);
    await page.mouse.down();
    await page.mouse.move(700, 420, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator('[data-layer-container="true"]')).toBeVisible();
    await page.getByRole('tab', { name: /登录.json/ }).click();
    await expect(frame).toBeDisabled();
    await stop.click();
    await expect(frame).toBeEnabled();
    const second = await start();
    expect(second.isError).toBeFalsy();
    expect((await owner('end_task', { taskId })).isError).toBe(true);
    await expect(frame).toBeDisabled();
    await stop.click();
    await expect(frame).toBeEnabled();
    await frame.click();
    await expect(
      page.getByTestId('canvas-stage').locator('canvas').first(),
    ).toBeVisible();
    await page.mouse.move(500, 280);
    await page.mouse.down();
    await page.mouse.move(700, 420, { steps: 4 });
    await page.mouse.up();
    const width = page
      .getByTestId('property-panel')
      .locator('input[aria-label="宽度"]');
    await expect(width).toHaveValue('200');
  } finally {
    await close();
  }
});

test('局部写入锁定前保留非法输入、提交有效输入，空任务保留重做栈', async ({
  desktop: { page },
}) => {
  const { owner, documentId, settings, close } = await setup(page);
  try {
    await settings.getByRole('button', { name: '关闭设置' }).click();
    const state = async () =>
      (await owner('get_editor_state', { documentId })).structuredContent;
    const initial = await owner('begin_task', {
      documentId,
      scope: 'document',
    });
    const { taskId } = initial.structuredContent as { taskId: string };
    await owner('end_task', { taskId });
    await page.getByRole('tab', { name: /登录.json/ }).click();
    await page.getByTestId('sidebar-tab-layers').click();
    await page.getByRole('button', { name: '画框', exact: true }).click();
    await expect(
      page.getByTestId('canvas-stage').locator('canvas').first(),
    ).toBeVisible();
    await page.mouse.move(500, 280);
    await page.mouse.down();
    await page.mouse.move(700, 420, { steps: 4 });
    await page.mouse.up();
    const id = await page
      .locator('[data-layer-container="true"]')
      .getAttribute('data-layer-id');
    const begin = () => owner('begin_task', { documentId, scope: [id] });
    expect(
      (await owner('begin_task', { documentId, scope: ['missing'] })).isError,
    ).toBe(true);
    const opacity = page
      .getByTestId('property-panel')
      .locator('input[aria-label="不透明度"]');
    await opacity.fill('120');
    expect((await begin()).isError).toBe(true);
    await expect(opacity).toHaveValue('120');
    await expect(opacity).toBeFocused();
    expect(await state()).toMatchObject({
      revision: 1,
      task: { status: 'idle' },
    });
    await opacity.fill('60');
    const task = await begin();
    expect(task.structuredContent).toMatchObject({ revision: 2 });
    await expect(opacity).toBeDisabled();
    await page.keyboard.press('Control+z');
    expect(await state()).toMatchObject({
      revision: 2,
      task: { status: 'running' },
    });
    const end = (result: typeof task) =>
      owner('end_task', {
        taskId: (result.structuredContent as { taskId: string }).taskId,
      });
    await end(task);
    await page.keyboard.press('Control+z');
    await expect(opacity).toHaveValue('100');
    await end(await begin());
    await page.keyboard.press('Control+Shift+z');
    await expect(opacity).toHaveValue('60');
  } finally {
    await close();
  }
});
