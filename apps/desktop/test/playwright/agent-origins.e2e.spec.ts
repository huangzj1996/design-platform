import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, type Round } from './agent-client';
import { evidence, stop } from './agent-ui';
import { expect } from './desktop';

async function finish(page: Page, run: Round) {
  run.finish('已核对');
  await expect(stop(page)).toBeHidden();
}

async function select(page: Page, name: string) {
  const title = page.getByTestId('agent-title');
  await title.click();
  await page
    .getByRole('dialog', { name: '对话历史' })
    .getByRole('button', { name, exact: true })
    .click();
  await expect(title).toHaveText(name);
}

async function check(run: Round, ids: string[]) {
  const start = (await run.read('review_checkpoint', {
    action: 'start',
    scope: 'conversation',
    full: true,
  })) as { pendingIds: string[] };
  expect(start.pendingIds.toSorted()).toEqual(ids.toSorted());
  if (!ids.length) return;
  const report = (await run.read('inspect_layout', { review: true })) as {
    coveredIds: string[];
  };
  expect(report.coveredIds.toSorted()).toEqual(ids.toSorted());
}

test('停止保留已提交的同 ID 新元素，按整轮撤销和重做时归属切换', async ({
  desktop: { page },
  agent,
}) => {
  const create = (name: string) => ({
    type: 'insert',
    ref: 'box',
    parentId: null,
    element: { type: 'rectangle', name, width: 144, height: 36 },
  });
  const a = '生成原标签';
  const b = '移除原标签后另建标签';
  await page.getByTestId('home-create').click();
  const first = await agent.start(page, a);
  const {
    references: { box },
  } = await first.batch('first', [create('原标签')]);
  await check(first, [box]);
  await finish(page, first);
  await page.getByRole('button', { name: '新建对话' }).click();
  await expect(page.getByTestId('agent-title')).toHaveText('新对话');
  const second = await agent.start(page, b);
  await second.batch('remove', [{ type: 'delete', id: box }]);
  const inserted = await second.batch('insert', [create('新标签')]);
  expect(inserted.references.box).toBe(box);
  await stop(page).click();
  await expect.poll(second.status).toBe(401);
  const verify = async (name: string, owned: boolean) => {
    const query = await agent.start(page, '只检查当前对话生成的内容');
    expect(await query.read()).toMatchObject({
      topLevelElements: [{ id: box, name }],
    });
    await check(query, owned ? [box] : []);
    await finish(page, query);
  };
  await verify('新标签', true);
  await select(page, a);
  await verify('新标签', false);
  await page.keyboard.press('Control+z');
  await verify('原标签', true);
  await select(page, b);
  await verify('原标签', false);
  await page.keyboard.press('Control+Shift+z');
  await verify('新标签', true);
});

test('按创建对话检查混合来源画框，跨十轮、停止、复制、替换、撤销重做和改名重开', async ({
  desktop: { page, projectDir },
  agent,
}) => {
  test.setTimeout(90_000);
  const a = '生成客户页和卡片';
  const b = '复制客户页再加列并替换卡片';
  const review = async (ids: string[]) => {
    const run = await agent.start(page, '只检查当前对话生成的内容');
    await check(run, ids);
    await finish(page, run);
  };
  const frame = { type: 'frame', layout: 'none', width: 240, height: 150 };
  const label = {
    type: 'text',
    name: '标题',
    textStyle: { content: '客户管理', fontSize: 18 },
  };
  await page.getByTestId('home-create').click();
  const first = await agent.start(page, a);
  const {
    references: { root, card },
  } = await first.batch('frames', [
    {
      type: 'insert',
      ref: 'root',
      parentId: null,
      element: { ...frame, name: '客户页' },
    },
    {
      type: 'insert',
      ref: 'card',
      parentId: null,
      element: { ...frame, x: 280, name: '卡片' },
    },
  ]);
  const {
    references: { heading, old },
  } = await first.batch('titles', [
    { type: 'insert', ref: 'heading', parentId: root, element: label },
    {
      type: 'insert',
      ref: 'old',
      parentId: card,
      element: { ...label, name: '旧名称' },
    },
  ]);
  await check(first, [root, card, heading, old]);
  await finish(page, first);
  await page.getByTestId('sidebar-tab-layers').click();
  const title = page.locator(`[data-layer-id="${heading}"] .layer-label`);
  await title.dblclick();
  const input = page.getByTestId('layer-name-input');
  await input.fill('手改标题');
  await input.press('Enter');
  await expect(title).toHaveText('手改标题');
  await page.getByTestId('sidebar-tab-agent').click();
  for (let i = 0; i < 10; i++) {
    const read = await agent.start(page, `第${i + 1}次查询客户页`);
    expect(await read.read()).toMatchObject({ total: 2 });
    await finish(page, read);
  }
  await page.getByRole('button', { name: '新建对话' }).click();
  await expect(page.getByTestId('agent-title')).toHaveText('新对话');
  const second = await agent.start(page, b);
  const {
    references: { clone, column },
  } = await second.batch('copy', [
    {
      type: 'copy',
      id: root,
      parentId: null,
      ref: 'clone',
      overrides: { x: 560, name: '副本' },
    },
    {
      type: 'insert',
      parentId: root,
      ref: 'column',
      element: {
        ...label,
        y: 76,
        name: '负责人',
        textStyle: { content: '负责人' },
      },
    },
    {
      type: 'update',
      id: heading,
      properties: { fill: [{ type: 'color', color: '#158654' }] },
    },
  ]);
  await second.batch('replace', [
    {
      type: 'replace',
      id: card,
      element: {
        ...frame,
        x: 280,
        name: '新卡片',
        children: [{ ...label, name: '新内容' }],
      },
    },
  ]);
  const { elements } = (await second.read('batch_get', {
    elementIds: [clone, card],
  })) as {
    elements: { children: { id: string; name: string }[] }[];
  };
  expect(elements).toMatchObject([
    { children: [{ name: '手改标题' }] },
    { children: [{ name: '新内容' }] },
  ]);
  const copied = elements[0].children[0].id;
  const rebuilt = elements[1].children[0].id;
  expect(copied).not.toBe(heading);
  expect(rebuilt).not.toBe(old);
  await stop(page).click();
  await expect.poll(second.status).toBe(401);
  const fromB = [clone, copied, column, rebuilt];
  await review(fromB);
  await page.keyboard.press('Control+z');
  await review([]);
  await page.keyboard.press('Control+Shift+z');
  await review(fromB);
  const remove = await agent.start(page, '删除副本');
  await remove.batch('delete', [{ type: 'delete', id: clone }]);
  await finish(page, remove);
  await review([column, rebuilt]);
  await page.keyboard.press('Control+z');
  await review(fromB);
  await evidence(page, '166-origins');
  await select(page, a);
  await review([root, heading, card]);
  await page.getByTestId('tab-close').press('Enter');
  await page.getByRole('button', { name: '更多操作 未命名.json' }).click();
  await page.getByRole('menuitem', { name: '重命名 未命名.json' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('客户资料');
  await dialog.getByRole('button', { name: '保存' }).click();
  await page
    .getByTestId('home-project')
    .filter({ hasText: '客户资料.json' })
    .click();
  await expect(page.getByTestId('agent-title')).toHaveText(a);
  const document = JSON.parse(
    await readFile(path.join(projectDir, '客户资料.json'), 'utf8'),
  );
  expect(document).toMatchObject({
    version: 2,
    children: [
      {
        id: root,
        children: [{ id: heading, name: '手改标题' }, { id: column }],
      },
      { id: card, children: [{ id: rebuilt }] },
      { id: clone, children: [{ id: copied }] },
    ],
  });
  expect(JSON.stringify(document)).not.toMatch(
    /origin|conversationId|taskId|sessionId/i,
  );
  await review([root, heading, card]);
  await select(page, b);
  await review(fromB);
  await evidence(page, '167-reopened');
  await page.getByTestId('agent-title').click();
  await page.getByRole('button', { name: '删除 ' + a, exact: true }).click();
  await page.getByRole('button', { name: '确认删除' }).click();
  await expect(page.getByRole('dialog', { name: '对话历史' })).toBeHidden();
  await review(fromB);
});
