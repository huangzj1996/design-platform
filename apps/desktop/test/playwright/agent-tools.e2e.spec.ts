import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, type Round } from './agent-client';
import { evidence, record, stop } from './agent-ui';
import { expect } from './desktop';

const tools = (page: Page, name: string) =>
  record(page).getByTestId('agent-tool').filter({ hasText: name });
const detail = (page: Page) => record(page).getByTestId('agent-tool-detail');
const card = {
  type: 'insert',
  ref: 'card',
  parentId: null,
  element: {
    type: 'frame',
    name: '登录卡片',
    layout: 'none',
    width: 320,
    height: 180,
    fill: [{ type: 'color', color: '#EBF2FF' }],
    cornerRadius: 18,
    children: [
      {
        type: 'text',
        x: 24,
        y: 26,
        textStyle: {
          content: '欢迎回来',
          fontSize: 24,
          fontFamily: 'sans-serif',
        },
        fill: [{ type: 'color', color: '#142235' }],
      },
      {
        type: 'text',
        x: 24,
        y: 63,
        textStyle: {
          content: '登录后继续设计',
          fontSize: 14,
          fontFamily: 'sans-serif',
        },
        fill: [{ type: 'color', color: '#4E607D' }],
      },
      {
        type: 'rectangle',
        x: 24,
        y: 108,
        width: 272,
        height: 48,
        cornerRadius: 10,
        fill: [{ type: 'color', color: '#2255EE' }],
      },
      {
        type: 'text',
        x: 144,
        y: 120,
        textStyle: { content: '登录', fontSize: 16, fontFamily: 'sans-serif' },
        fill: [{ type: 'color', color: '#FFFFFF' }],
      },
    ],
  },
};

async function openOriginal(page: Page) {
  await page.getByRole('tab', { name: '主页' }).click();
  await page
    .getByTestId('home-project')
    .filter({ hasText: '未命名.json' })
    .first()
    .click();
  await expect(
    page.getByRole('tab', { name: '未命名.json', selected: true }),
  ).toBeVisible();
}

test('逐次核对被拒批次、修正与重试，脱敏工具详情可重开，设置页只有摘要', async ({
  desktop,
  agent,
}) => {
  const { page, profile } = desktop;
  await page.getByTestId('home-create').click();
  const run = await agent.start(page, '添加登录卡片并核对修改');
  const rejected = await run.call('batch_design', {
    batchId: 'missing-target',
    operations: [
      {
        type: 'update',
        id: 'missing',
        properties: { context: 'Bearer private-tool-value' },
      },
    ],
  });
  expect(rejected.structuredContent).toMatchObject({
    success: false,
    revision: 0,
    error: { code: 'ELEMENT_NOT_FOUND' },
  });
  const applied = await run.batch('corrected-150', [card]);
  expect(await run.batch('corrected-150', [card])).toEqual(applied);
  expect(await run.read()).toMatchObject({
    revision: 1,
    topLevelElements: [{ id: applied.references.card }],
  });
  await run.read('get_schema', { elementTypes: ['text'] });
  run.finish('已修正目标并添加一张登录卡片。');
  await expect(record(page)).toContainText('设计稿已修改');
  const batches = tools(page, 'batch_design');
  await expect(batches).toHaveText([/失败/, /成功/, /成功/]);
  await expect(detail(page)).toHaveCount(0);
  await batches.first().click();
  await expect(detail(page)).toContainText(/耗时 \d+ ms/);
  await expect(detail(page)).toContainText('missing-target');
  await expect(detail(page)).toContainText('ELEMENT_NOT_FOUND');
  await expect(detail(page)).toContainText('[已隐藏]');
  await expect(detail(page)).not.toContainText('private-tool-value');
  await evidence(page, '150-rejected');
  await batches.first().click();
  for (const button of [batches.nth(1), batches.last()]) {
    await button.click();
    await expect(detail(page)).toContainText('corrected-150');
    await expect(detail(page)).toContainText(applied.references.card);
    await expect(detail(page)).toContainText('"revision": 1');
    await button.click();
  }
  const schema = tools(page, 'get_schema');
  await schema.click();
  const json = detail(page).locator('pre').last();
  await expect(json).toContainText('textStyle');
  expect(
    await json.evaluate((node) => node.scrollHeight > node.clientHeight),
  ).toBe(true);
  await schema.click();
  await page.getByRole('tab', { name: '主页' }).click();
  await page.getByRole('button', { name: 'MCP 设置' }).click();
  const summary = page.getByRole('region', { name: '调用记录' });
  await expect(summary.getByText('batch_design')).toHaveCount(3);
  await summary.getByText('失败').click();
  await expect(summary).toContainText('ELEMENT_NOT_FOUND');
  await expect(summary).not.toContainText(
    /private-tool-value|missing-target|corrected-150|登录卡片|textStyle/,
  );
  await page.getByRole('button', { name: '关闭设置' }).click();
  await page.getByTestId('tab-close').first().press('Enter');
  await expect(page.getByTestId('tab-close')).toHaveCount(0);
  await openOriginal(page);
  await expect(batches).toHaveText([/失败/, /成功/, /成功/]);
  await batches.first().click();
  await expect(detail(page)).toContainText('ELEMENT_NOT_FOUND');
  await batches.first().click();
  await batches.last().click();
  await expect(detail(page)).toContainText(applied.references.card);
  await detail(page).locator('pre').last().scrollIntoViewIfNeeded();
  await evidence(page, '150-history');
  const query = await agent.start(page, '核对卡片数量');
  expect(query.prompt).not.toMatch(
    /private-tool-value|missing-target|corrected-150|ELEMENT_NOT_FOUND/,
  );
  expect(await query.read()).toMatchObject({
    topLevelElements: [{ id: applied.references.card }],
  });
  await stop(page).click();
  await expect.poll(query.status).toBe(401);
  await expect(query.call('get_schema')).rejects.toThrow();
  await expect(record(page).getByTestId('agent-turn').last()).toContainText(
    '设计稿无变化',
  );
  await expect(schema).toHaveCount(1);
  await desktop.close();
  const stored = await readFile(
    path.join(profile, 'conversations.sqlite'),
    'utf8',
  );
  expect(stored).toContain('corrected-150');
  expect(stored).not.toContain('private-tool-value');
});

async function capture(run: Round, scale: number, warnings: string[] = []) {
  const result = await run.call('get_screenshot', { scale });
  expect(result.structuredContent).toMatchObject({
    width: 320 * scale,
    height: 180 * scale,
    scale,
    incomplete: warnings.length > 0,
    warnings,
  });
  const image = result.content.find((block) => block.type === 'image');
  expect(image?.mimeType).toBe('image/png');
  return 'data:image/png;base64,' + image!.data;
}

test('核对截图与实际图像、资源警告和失败，切换设计稿各自保留，关闭重开只留元信息', async ({
  desktop,
  agent,
}) => {
  const { page, profile } = desktop;
  await page.getByTestId('home-create').click();
  const title = '创建登录卡片并检查资源';
  const run = await agent.start(page, title);
  const { references } = await run.batch('card', [card]);
  const clean = await capture(run, 2);
  await run.batch(
    'assets',
    ['missing.png', 'data:image/png;base64,YQ=='].map((url, i) => ({
      type: 'insert',
      parentId: references.card,
      element: {
        type: 'rectangle',
        width: 24,
        height: 24,
        x: 240 + i * 32,
        y: 28,
        fill: [{ type: 'image', url }],
      },
    })),
  );
  const partial = await capture(run, 1, [
    '图片加载失败，已显示占位图',
    '图片解码失败，已显示占位图',
  ]);
  expect(
    (await run.call('get_screenshot', { elementId: 'missing' })).isError,
  ).toBe(true);
  run.finish('两张图片无法加载，卡片已显示占位图。');
  await expect(record(page)).toContainText('设计稿已修改');
  const shots = tools(page, 'get_screenshot');
  const preview = detail(page).getByRole('img', {
    name: '工具截图',
    exact: true,
  });
  await expect(shots).toHaveText([/成功/, /成功/, /失败/]);
  await shots.first().click();
  await expect(preview).toHaveAttribute('src', clean);
  await expect(detail(page)).toContainText('640 × 360 · 2x');
  await detail(page).getByRole('button', { name: '放大截图' }).click();
  const dialog = page.getByRole('dialog', { name: '截图预览' });
  await expect(dialog.getByRole('img')).toHaveAttribute('src', clean);
  await evidence(page, '151-preview');
  await dialog.getByRole('button', { name: '关闭预览' }).click();
  await shots.first().click();
  await shots.nth(1).click();
  await expect(preview).toHaveAttribute('src', partial);
  await expect(detail(page)).toContainText('资源警告');
  await expect(detail(page)).toContainText('图片加载失败');
  await expect(detail(page)).toContainText('图片解码失败');
  await detail(page).locator('pre').first().scrollIntoViewIfNeeded();
  await evidence(page, '151-warnings');
  await shots.nth(1).click();
  await shots.last().click();
  await expect(detail(page)).toContainText('无法生成截图');
  await expect(preview).toHaveCount(0);
  await shots.last().click();
  await page.getByRole('button', { name: '新建对话' }).click();
  await expect(shots).toHaveCount(0);
  await page.getByTestId('agent-title').click();
  await page.getByRole('button', { name: title, exact: true }).click();
  await shots.nth(1).click();
  await expect(preview).toHaveAttribute('src', partial);
  await page.getByTestId('tab-create').click();
  const b = await agent.start(page, '在另一份稿件创建卡片并检查');
  await b.batch('card', [card]);
  const other = await capture(b, 1);
  expect(other).not.toBe(partial);
  b.finish('资源正常');
  await expect(record(page)).toContainText('资源正常');
  await expect(shots).toHaveCount(1);
  await shots.first().click();
  await expect(preview).toHaveAttribute('src', other);
  await page.getByTestId('tab-close').first().press('Enter');
  await expect(page.getByTestId('tab-close')).toHaveCount(1);
  await expect(preview).toHaveAttribute('src', other);
  await openOriginal(page);
  await expect(shots).toHaveText([/成功/, /成功/, /失败/]);
  await shots.nth(1).click();
  await expect(detail(page)).toContainText('320 × 180 · 1x');
  await expect(detail(page)).toContainText('图片加载失败');
  await expect(detail(page)).toContainText('图片解码失败');
  await expect(detail(page)).toContainText('截图未保留');
  await expect(preview).toHaveCount(0);
  await evidence(page, '151-reopened');
  const query = await agent.start(page, '继续检查');
  expect(query.prompt).not.toMatch(/data:image|iVBORw0KGgo|图片加载失败/);
  query.finish('未修改');
  await expect(record(page)).toContainText('设计稿无变化');
  await page.getByRole('tab', { name: '主页' }).click();
  await page.getByRole('button', { name: 'MCP 设置' }).click();
  await expect(
    page.getByRole('region', { name: '调用记录' }).getByText('get_screenshot'),
  ).toHaveCount(4);
  await desktop.close();
  const stored = await readFile(
    path.join(profile, 'conversations.sqlite'),
    'utf8',
  );
  expect(stored).toContain('get_screenshot');
  expect(stored).not.toMatch(/data:image|iVBORw0KGgo/);
});

test('停止截图后立即重发，迟到图片不进入旧轮，新轮仍可写入', async ({
  desktop: { page },
  agent,
}) => {
  const ready = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const server = createServer(async (_request, response) => {
    ready.resolve();
    await release.promise;
    response
      .writeHead(200, { 'Content-Type': 'image/svg+xml' })
      .end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#2255EE"/></svg>',
      );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('图片服务未启动');
    await page.getByTestId('home-create').click();
    const run = await agent.start(page, '加载图标并生成预览');
    const { references } = await run.batch('asset', [
      {
        type: 'insert',
        ref: 'icon',
        parentId: null,
        element: {
          type: 'rectangle',
          width: 64,
          height: 64,
          fill: [
            {
              type: 'image',
              url: 'http://127.0.0.1:' + address.port + '/icon.svg',
            },
          ],
        },
      },
    ]);
    const pending = run.call('get_screenshot');
    const shot = tools(page, 'get_screenshot');
    await expect(shot).toContainText('调用中');
    await ready.promise;
    await stop(page).click();
    const next = await agent.start(page, '把图标宽度改为 80');
    await expect.poll(run.status).toBe(401);
    release.resolve();
    expect((await pending).isError).toBe(true);
    const update = await next.batch('asset', [
      {
        type: 'update',
        id: references.icon,
        properties: { width: 80 },
      },
    ]);
    expect(update.revision).toBe(2);
    expect(await next.read()).toMatchObject({
      topLevelElements: [{ id: references.icon, width: 80 }],
    });
    next.finish('已调整图标宽度');
    const turns = record(page).getByTestId('agent-turn');
    await expect(turns.first()).toContainText('已保留本轮已提交的修改');
    await expect(turns.last()).toContainText('设计稿已修改');
    await expect(turns.last()).not.toContainText('get_screenshot');
    await expect(shot).toContainText('已中断');
    await shot.click();
    await expect(detail(page)).toContainText('参数');
    await expect(detail(page).locator('img')).toHaveCount(0);
    await evidence(page, '150-stopped');
  } finally {
    release.resolve();
    server.close();
  }
});
