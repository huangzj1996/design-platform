import {
  link,
  mkdir,
  readFile,
  readdir,
  rename,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test } from './agent-client';
import { evidence, expandSubtasks, record, send, stop } from './agent-ui';
import { expect } from './desktop';
import { connectClient, enableAccess, grantDirectory } from './mcp-client';

async function openFile(
  app: ElectronApplication,
  page: Page,
  filePath: string,
) {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, filePath);
  await page.getByTestId('home-empty').getByTestId('home-open').click();
  await expect(
    page.getByRole('tab', { name: path.basename(filePath), selected: true }),
  ).toBeVisible();
}

const frame = (name: string) => ({
  type: 'insert',
  ref: 'frame',
  parentId: null,
  element: {
    type: 'frame',
    name,
    layout: 'none',
    width: 320,
    height: 180,
    cornerRadius: 12,
    fill: [{ type: 'color', color: '#D6E7FF' }],
  },
});
const saved = async (filePath: string) =>
  JSON.parse(await readFile(filePath, 'utf8'));

test('导入稿手动保存后才首次发送，重开 JSON 能恢复对话和设计变量草稿', async ({
  desktop: { app, page, projectDir },
  agent,
}) => {
  const source = path.join(projectDir, '..', '源.pen');
  await writeFile(
    source,
    JSON.stringify({
      version: '2.25',
      children: [{ id: 'title', type: 'text', content: '标题' }],
    }),
  );
  await openFile(app, page, source);
  await page.getByTestId('sidebar-tab-layers').click();
  await page.getByTestId('tool-frame').click();
  await expect(
    page.getByTestId('canvas-stage').locator('canvas').first(),
  ).toBeVisible();
  await page.mouse.move(755, 180);
  await page.mouse.down();
  await page.mouse.move(850, 285, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('[data-layer-id]')).toHaveCount(2);
  await page.getByTestId('sidebar-tab-agent').click();
  await page.keyboard.press('Control+s');
  const target = path.join(projectDir, '未命名.json');
  await expect(
    page.getByRole('tab', { name: '未命名.json', selected: true }),
  ).toBeVisible();
  expect((await saved(target)).children).toHaveLength(2);

  const run = await agent.start(page, '核对原生稿');
  await run.read();
  run.finish('已核对两个元素');
  await expect(record(page)).toContainText('已核对两个元素');
  await expect(stop(page)).toBeHidden();
  const input = page.getByRole('textbox', { name: '设计提示词' });
  const draft = '将主要按钮填充改为 design token: brand.primary，标题不变';
  await input.fill(draft);
  await page.getByRole('button', { name: '关闭 未命名.json' }).press('Enter');
  await page
    .getByTestId('home-project')
    .filter({ hasText: '未命名.json' })
    .click();
  await expect(record(page)).toContainText('核对原生稿');
  await expect(record(page)).toContainText('已核对两个元素');
  await expect(input).toHaveValue(draft);
});

test('外部客户端通过后建硬链接写入时与内置 Agent 互斥，授权目录外原稿保持不变', async ({
  desktop: { app, page, projectDir },
  agent,
}) => {
  const { settings, address } = await enableAccess(page);
  const token = await grantDirectory(settings, '项目写入', 'read-write');
  await settings.getByRole('button', { name: '关闭设置' }).click();
  const original = path.join(projectDir, '..', '原稿.json');
  const alias = path.join(projectDir, '别名.json');
  const before = JSON.stringify({ version: 2, variables: {}, children: [] });
  await writeFile(original, before);
  await openFile(app, page, original);
  await link(original, alias);
  const client = await connectClient(address, token);
  const call = (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args });
  try {
    const run = await agent.start(page, '检查原稿');
    expect(await run.read()).toMatchObject({ task: { status: 'running' } });
    const search = await call('search_documents');
    expect(search.structuredContent).toMatchObject({
      documents: [{ relativePath: '别名.json', isOpen: true }],
    });
    const { documents } = search.structuredContent as {
      documents: { documentId: string }[];
    };
    const { documentId } = documents[0];
    const begin = () => call('begin_task', { documentId, scope: 'document' });
    expect((await begin()).isError).toBe(true);
    await stop(page).click();
    await expect.poll(run.status).toBe(401);

    const started = await begin();
    expect(started.isError).toBeFalsy();
    const { taskId } = started.structuredContent as { taskId: string };
    const batch = await call('batch_design', {
      taskId,
      batchId: 'card',
      operations: [frame('项目卡片')],
    });
    expect(batch.structuredContent).toMatchObject({
      success: true,
      revision: 1,
    });
    expect((await call('end_task', { taskId })).isError).toBeFalsy();
    await page.getByRole('button', { name: '关闭 原稿.json' }).press('Enter');
    await expect(page.getByRole('tab', { name: /原稿.json/ })).toHaveCount(0);
    expect(await readFile(original, 'utf8')).toBe(before);
    expect(await saved(alias)).toMatchObject({
      children: [{ name: '项目卡片' }],
    });
    expect(
      (await call('get_editor_state', { documentId })).structuredContent,
    ).toMatchObject({ topLevelElements: [{ name: '项目卡片' }] });
  } finally {
    await client.close();
  }
});

test('首轮保存导入稿时，保存前后新增的元素随对话重开，导入的标题不归该对话', async ({
  desktop: { app, page, projectDir },
  agent,
}) => {
  const source = path.join(projectDir, '..', '导入稿.pen');
  await writeFile(
    source,
    JSON.stringify({
      version: '2.25',
      children: [{ id: 'title', type: 'text', content: '导入标题' }],
    }),
  );
  await openFile(app, page, source);
  const run = await agent.start(page, '在导入稿中创建两个卡片');
  const before = await run.batch('first', [frame('首次保存前')]);
  await page.keyboard.press('Control+s');
  await expect(
    page.getByRole('tab', { name: '未命名.json', selected: true }),
  ).toBeVisible();
  const after = await run.batch('next', [frame('首次保存后')]);
  run.finish('两个卡片已创建');
  await expect(stop(page)).toBeHidden();
  const verify = async () => {
    const review = await agent.start(page, '只检查当前对话生成的内容');
    expect(
      await review.read('review_checkpoint', {
        action: 'start',
        scope: 'conversation',
        full: true,
      }),
    ).toMatchObject({
      pendingIds: [before.references.frame, after.references.frame],
    });
    review.finish('核对来源');
    await expect(stop(page)).toBeHidden();
  };
  await verify();
  await page.getByTestId('tab-close').press('Enter');
  await page
    .getByTestId('home-project')
    .filter({ hasText: '未命名.json' })
    .click();
  await verify();
  await evidence(page, '167-first-save');
});

test('导入稿首次保存与改名沿用原任务，关闭重开只保留已提交的内容', async ({
  desktop: { app, page, projectDir },
  agent,
}) => {
  const source = path.join(projectDir, '..', '导入稿.pen');
  const original = JSON.stringify({
    version: '2.25',
    children: [{ id: 'title', type: 'text', content: '原始标题' }],
  });
  await writeFile(source, original);
  await openFile(app, page, source);
  const run = await agent.start(page, '修改标题，保存改名后继续添加说明');
  expect(await run.read()).toMatchObject({
    topLevelElements: [{ id: 'title' }],
  });
  await run.batch('title', [
    {
      type: 'update',
      id: 'title',
      properties: { textStyle: { content: '登录中心', fontSize: 26 } },
    },
  ]);
  await page.keyboard.press('Control+s');
  await expect(
    page.getByRole('tab', { name: '未命名.json', selected: true }),
  ).toBeVisible();
  expect(await saved(path.join(projectDir, '未命名.json'))).toMatchObject({
    children: [{ textStyle: { content: '登录中心' } }],
  });
  await page.getByRole('tab', { name: '主页' }).click();
  await page.getByRole('button', { name: '更多操作 未命名.json' }).click();
  await page.getByRole('menuitem', { name: /重命名/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('登录页');
  await dialog.getByRole('button', { name: '保存' }).click();
  const tab = page.getByRole('tab', { name: '登录页.json' });
  await tab.click();
  await expect(stop(page)).toBeVisible();
  await expect(record(page)).toContainText('保存改名后继续添加说明');
  expect(await run.read()).toMatchObject({
    revision: 1,
    topLevelElements: [{ id: 'title' }],
  });
  const { references } = await run.batch('note', [
    {
      type: 'insert',
      ref: 'note',
      parentId: null,
      element: {
        type: 'text',
        name: '登录说明',
        y: 52,
        textStyle: { content: '使用邮箱或手机号登录', fontSize: 18 },
      },
    },
  ]);
  await expandSubtasks(record(page));
  await expect(record(page)).toContainText('batch_design');
  await evidence(page, '135-import');
  await page.getByRole('button', { name: '关闭 登录页.json' }).press('Enter');
  await expect(tab).toHaveCount(0);
  await expect.poll(run.status).toBe(401);
  expect(await readFile(source, 'utf8')).toBe(original);
  expect(await readdir(projectDir)).toEqual(['登录页.json']);
  const target = path.join(projectDir, '登录页.json');
  expect(await saved(target)).toMatchObject({
    filePath: target,
    children: [{ textStyle: { content: '登录中心' } }, { id: references.note }],
  });
  await page
    .getByTestId('home-project')
    .filter({ hasText: '登录页.json' })
    .click();
  await expect(send(page)).toBeEnabled();
  await expect(
    page.getByRole('button', { name: '画框', exact: true }),
  ).toBeEnabled();
  await page.getByTestId('sidebar-tab-layers').click();
  await expect(
    page.locator('[data-layer-id="' + references.note + '"]'),
  ).toHaveText(/登录说明/);
  expect(await run.status()).toBe(401);
  await evidence(page, '135-reopened');
});

test('关闭项目外后台稿后重试保存，旧凭据失效，前台稿继续写入', async ({
  desktop: { app, page, projectDir },
  agent,
}) => {
  const file = path.join(projectDir, '..', '订单.json');
  await writeFile(
    file,
    JSON.stringify({ version: 2, variables: {}, children: [] }),
  );
  await openFile(app, page, file);
  const background = await agent.start(page, '在订单页创建卡片');
  await page.getByTestId('tab-create').click();
  await expect(
    page.getByRole('tab', { name: '新建聊天', selected: true }),
  ).toBeVisible();
  const active = await agent.start(page, '添加首页内容');
  await rename(file, file + '.bak');
  await mkdir(file);
  const { references } = await background.batch('one', [frame('订单卡片')]);
  await page.getByRole('button', { name: '关闭 订单.json' }).press('Enter');
  await expect(page.getByRole('heading', { name: '保存失败' })).toBeVisible();
  await expect.poll(background.status).toBe(401);
  await expect(send(page)).toBeEnabled();
  await rmdir(file);
  await rename(file + '.bak', file);
  await page.getByRole('button', { name: '重试保存' }).click();
  await expect(page.getByRole('tab', { name: '订单.json' })).toHaveCount(0);
  expect(await saved(file)).toMatchObject({
    children: [{ id: references.frame, name: '订单卡片' }],
  });
  await active.batch('one', [frame('首页卡片')]);
  active.finish('首页卡片已创建');
  await expect(record(page)).toContainText('设计稿已修改');
  await page.getByRole('tab', { name: '主页' }).click();
  await page
    .getByTestId('home-project')
    .filter({ hasText: '订单.json' })
    .click();
  await expect(send(page)).toBeEnabled();
  await page.getByTestId('sidebar-tab-layers').click();
  await expect(
    page.locator('[data-layer-id="' + references.frame + '"]'),
  ).toHaveText(/订单卡片/);
  expect(await background.status()).toBe(401);
  await evidence(page, '135-retry');
});

test('双稿并行退出前撤销所有访问权，恢复保存后两稿均写入磁盘', async ({
  desktop: { app, page, projectDir },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  const a = await agent.start(page, '创建账户卡片');
  await page.getByTestId('tab-create').click();
  await expect(
    page.getByRole('tab', { name: '新建聊天', selected: true }),
  ).toBeVisible();
  const b = await agent.start(page, '创建支付卡片');
  const first = path.join(projectDir, '未命名.json');
  const second = path.join(projectDir, '未命名-2.json');
  await rename(second, second + '.bak');
  await mkdir(second);
  await a.batch('one', [frame('账户卡片')]);
  await b.batch('one', [frame('支付卡片')]);
  await evidence(page, '135-quit');
  const win = await app.browserWindow(page);
  await win.evaluate((window) => window.close());
  await expect(page.getByRole('button', { name: '取消关闭' })).toBeVisible();
  await expect.poll(a.status).toBe(401);
  await expect.poll(b.status).toBe(401);
  await rmdir(second);
  await rename(second + '.bak', second);
  await Promise.all([
    page.waitForEvent('close'),
    page.getByRole('button', { name: '重试保存' }).click(),
  ]);
  expect(await saved(first)).toMatchObject({
    children: [{ name: '账户卡片' }],
  });
  expect(await saved(second)).toMatchObject({
    children: [{ name: '支付卡片' }],
  });
});
