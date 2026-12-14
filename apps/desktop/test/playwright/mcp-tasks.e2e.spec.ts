import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { expect, test } from './desktop';
import type { Page } from '@playwright/test';
import fc from 'fast-check';

async function setup(page: Page) {
  await page.getByRole('button', { name: 'MCP 设置' }).click();
  const settings = page.getByRole('dialog', { name: 'MCP 设置' });
  await settings.getByRole('switch').click();
  const address = new URL(await settings.locator('code').innerText());
  const clients: Client[] = [];
  async function connect(name: string, writable: boolean) {
    await settings.getByRole('textbox', { name: '客户端名称' }).fill(name);
    await settings.getByRole('button', { name: '添加客户端' }).click();
    const region = settings.getByRole('region', { name });
    const token = await region.locator('code').innerText();
    await region.getByRole('button', { name: '我已保存' }).click();
    await region.getByRole('button', { name: '添加项目目录' }).click();
    if (writable) await region.getByRole('combobox').selectOption('read-write');
    await expect(region.getByRole('combobox')).toHaveValue(
      writable ? 'read-write' : 'read',
    );
    const client = new Client({ name, version: '1' });
    clients.push(client);
    await client.connect(
      new StreamableHTTPClientTransport(address, {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      }),
    );
    return (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args });
  }
  const close = () => Promise.all(clients.map((client) => client.close()));
  try {
    const owner = await connect('设计工具', true);
    const { directories } = (await owner('list_directories'))
      .structuredContent as { directories: { id: string }[] };
    const { documentId } = (
      await owner('create_document', {
        directoryId: directories[0].id,
        name: '登录',
      })
    ).structuredContent as { documentId: string };
    return { owner, documentId, connect, settings, close };
  } catch (error) {
    await close();
    throw error;
  }
}

test('批次发布后其他客户端立即读到已提交的设计稿', async ({
  desktop: { page },
}) => {
  const { owner, documentId, connect, settings, close } = await setup(page);
  try {
    const other = await connect('校对工具', true);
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
      { operations: [] },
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
    await tab.hover();
    await page.getByRole('button', { name: '关闭 登录.json' }).click();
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

test('局部任务可复制范围外参考，随机越界批次不改变已提交设计稿', async ({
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
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 1, max: 300 }), {
          minLength: 1,
          maxLength: 6,
        }),
        fc.constantFrom(
          insert,
          { ...copy, parentId: null },
          { type: 'move', id: reference, parentId: target },
          { type: 'delete', id: reference },
          { type: 'replace', id: reference, element: frame },
          { type: 'update', id: reference, properties: { name: '越界' } },
        ),
        async (widths, invalid) => {
          const prefix = widths.map((width) => ({
            type: 'update',
            id: target,
            properties: { width },
          }));
          expect(await submit([...prefix, invalid])).toMatchObject({
            isError: true,
            structuredContent: {
              error: {
                code: 'OUT_OF_EDIT_SCOPE',
                operationIndex: widths.length,
              },
            },
          });
          expect(await state()).toEqual(before);
        },
      ),
      { numRuns: 20 },
    );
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
    const other = await connect('校对工具', false);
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
