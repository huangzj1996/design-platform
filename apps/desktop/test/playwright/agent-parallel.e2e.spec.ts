import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Delegation } from '@design-ai/mcp-server';
import { expect } from './desktop';
import { test, type Round } from './agent-client';
import { evidence, stop } from './agent-ui';
import { connectClient, enableAccess, grantDirectory } from './mcp-client';

const fill = (color: string) => [{ type: 'color', color }];
const region = (
  ref: string,
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
) => ({
  type: 'insert',
  parentId: '@page',
  ref,
  element: {
    type: 'frame',
    name,
    layout: 'none',
    x,
    y,
    width,
    height,
    fill: fill('#EAF0FA'),
  },
});
const label = (parentId: string, content: string) => ({
  type: 'insert',
  parentId,
  ref: 'title',
  element: {
    type: 'text',
    name: content,
    x: 12,
    y: 12,
    textStyle: { content, fontSize: 18 },
    fill: fill('#16396F'),
  },
});
const request = (id: string): Delegation => ({
  task: '绘制区域 ' + id,
  brief: '深蓝色文字，浅蓝色背景',
  context: '保留已有框架和其他区域的内容',
  scope: { frameIds: [id] },
});

test('已有客户页并行绘制导航、筛选区和列表，逐批保存、一次停止并整轮撤销重做', async ({
  desktop: { page, projectDir },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  const setup = await agent.start(page, '建立客户管理页及其现有区域');
  const { references: ids } = await setup.batch('base', [
    {
      type: 'insert',
      parentId: null,
      ref: 'page',
      element: {
        type: 'frame',
        name: '客户管理',
        layout: 'none',
        width: 500,
        height: 280,
        fill: fill('#FFFFFF'),
      },
    },
    region('nav', '导航', 12, 12, 120, 256),
    region('filter', '筛选区', 144, 12, 344, 56),
    region('list', '列表', 144, 80, 344, 188),
  ]);
  await setup.finish('框架就绪');
  await expect(stop(page)).toBeHidden();
  const readPage = async () => {
    await page.keyboard.press('Control+s');
    return JSON.parse(
      await readFile(path.join(projectDir, '未命名.json'), 'utf8'),
    ).children;
  };
  await expect.poll(readPage).toMatchObject([{ id: ids.page }]);
  const base = await readPage();
  const run = await agent.start(
    page,
    '分别在三个区域绘制客户导航、筛选条件和客户列表',
  );
  const nav = await run.delegate(request(ids.nav));
  const filter = await run.delegate(request(ids.filter));
  const list = await run.delegate(request(ids.list));
  const jobs = [nav, filter, list];
  expect(new Set(jobs.map((job) => job.workerId)).size).toBe(3);
  expect(new Set(jobs.map((job) => job.assignmentId)).size).toBe(3);
  const poll = (subtaskId: string) =>
    run.read('receive_results', { subtaskId, waitMs: 0 });
  for (const job of jobs) {
    expect(await poll(job.subtaskId)).toMatchObject({ status: 'running' });
    expect(job.worker.prompt).toContain('深蓝色文字');
  }
  const navOps = [label(ids.nav, '客户管理')];
  const [first, replay, rows] = await Promise.all([
    nav.worker.batch('title', navOps),
    nav.worker.batch('title', navOps),
    list.worker.batch('title', [label(ids.list, '客户名称        所属行业')]),
  ]);
  expect(first).toEqual(replay);
  expect([first.revision, rows.revision].sort()).toEqual([2, 3]);
  const before = await filter.worker.read('batch_get', {
    elementIds: [ids.page],
    depth: 2,
  });
  expect(before).toMatchObject({
    elements: [
      {
        children: [
          { id: ids.nav, children: [{ id: first.references.title }] },
          { id: ids.filter },
          { id: ids.list, children: [{ id: rows.references.title }] },
        ],
      },
    ],
  });
  await evidence(page, '180-nav-list');
  const selection = label(ids.filter, '搜索客户');
  const rejected = await filter.worker.call('batch_design', {
    batchId: 'escape',
    operations: [
      selection,
      { type: 'move', id: first.references.title, parentId: ids.filter },
    ],
  });
  expect(rejected.structuredContent).toMatchObject({
    success: false,
    revision: 3,
    error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: 1 },
  });
  expect(
    await filter.worker.read('batch_get', { elementIds: [ids.page], depth: 2 }),
  ).toEqual(before);
  nav.worker.finish('导航绘制完成');
  expect(
    await run.read('receive_results', { subtaskId: nav.subtaskId }),
  ).toMatchObject({ status: 'completed' });
  expect(await nav.worker.status()).toBe(401);
  expect(await poll(list.subtaskId)).toMatchObject({ status: 'running' });
  const last = await filter.worker.batch('title', [selection]);
  expect(last.revision).toBe(4);
  await expect.poll(readPage).toMatchObject([
    {
      children: [
        { id: ids.nav, children: [{ id: first.references.title }] },
        { id: ids.filter, children: [{ id: last.references.title }] },
        { id: ids.list, children: [{ id: rows.references.title }] },
      ],
    },
  ]);
  const saved = await readPage();
  await page.keyboard.press('Control+z');
  expect(await readPage()).toEqual(saved);
  expect(await run.read()).toMatchObject({ revision: 4 });
  await evidence(page, '180-saved');
  await stop(page).click();
  await expect(stop(page)).toBeHidden();
  for (const instance of [run, filter.worker, list.worker])
    await expect.poll(instance.status).toBe(401);
  await page.keyboard.press('Control+z');
  await expect.poll(readPage).toEqual(base);
  await evidence(page, '180-undo');
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(readPage).toEqual(saved);
  await evidence(page, '180-redo');
  await writeFile(
    info.outputPath('180-results.json'),
    JSON.stringify(
      {
        base,
        first,
        replay,
        rows,
        rejected: rejected.structuredContent,
        last,
        saved,
      },
      null,
      2,
    ),
  );
});

test('活动分派独占新增画框，结束后允许再分派，父级与后代不能同时交给其他协作者', async ({
  desktop: { page },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  const run = await agent.start(page, '创建独立导航卡片并加工内部内容');
  const task = request('导航');
  const owner = await run.delegate({ ...task, scope: { insertAtRoot: true } });
  const { references: ids } = await owner.worker.batch('root', [
    {
      type: 'insert',
      parentId: null,
      ref: 'page',
      element: {
        type: 'frame',
        name: '客户管理',
        layout: 'none',
        width: 500,
        height: 280,
      },
    },
    region('nav', '导航', 12, 12, 120, 256),
    label('@nav', '首页'),
  ]);
  const conflict = async (scope: Delegation['scope']) => {
    const denied = await run.call('delegate_task', { ...task, scope });
    expect(denied.isError).toBe(true);
    expect(denied.content).toEqual([
      expect.objectContaining({ text: expect.stringContaining('范围冲突') }),
    ]);
  };
  await conflict({ frameIds: [ids.nav] });
  owner.worker.finish('已建卡片');
  expect(
    await run.read('receive_results', { subtaskId: owner.subtaskId }),
  ).toMatchObject({ status: 'completed' });
  const nav = await run.delegate(request(ids.nav));
  expect(nav.assignmentId).not.toBe(owner.assignmentId);
  await conflict({ elementIds: [ids.page] });
  await conflict({ frameIds: [ids.page] });
  await conflict({ elementIds: [ids.title] });
  await conflict({ elementIds: [ids.nav] });
  await conflict({ frameIds: [ids.nav] });
  expect(agent.launches).toBe(3);
  const batch = await nav.worker.batch('root', [
    { type: 'update', id: ids.title, properties: { name: '首页链接' } },
  ]);
  expect(batch.revision).toBe(2);
  await stop(page).click();
  await expect.poll(nav.worker.status).toBe(401);
});

async function draw(run: Round, name: string) {
  const workers = await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      run.delegate({
        task: name + '模块' + i,
        brief: '同一字号，模块间隔 8',
        context: '按编号从上到下',
        scope: { insertAtRoot: true },
      }),
    ),
  );
  expect(new Set(workers.map((w) => w.workerId)).size).toBe(5);
  return { run, workers };
}

test('Agent 标签只显示当前稿的执行人数，后台完成、切换对话和主智能体检查时不串稿', async ({
  desktop: { page },
  agent,
}, info) => {
  const tabs = page.getByTestId('tab-bar').getByRole('tab');
  const count = page
    .getByTestId('sidebar-tab-agent')
    .getByTestId('agent-running-count');
  const progress = page.getByTestId('agent-subtasks');
  await page.getByTestId('home-create').click();
  const a = await draw(await agent.start(page, '绘制客户页五个模块'), '客户');
  await expect(count).toHaveText('5');
  await page.getByTestId('tab-create').click();
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
  await expect(count).toHaveCount(0);
  const b = await draw(await agent.start(page, '绘制订单页五个模块'), '订单');
  await expect(count).toHaveText('5');
  await page
    .getByRole('combobox', { name: '协作者人数上限' })
    .selectOption('1');
  await expect(count).toHaveText('5');
  await expect(progress).toContainText('已完成 0/5');
  await evidence(page, '184-orders-five');
  await tabs.nth(1).click();
  await expect(count).toHaveText('5');

  const finishModule = async (i: number) => {
    const { worker, subtaskId } = b.workers[i];
    const title = label(
      '',
      ['订单编号', '客户名称', '下单时间', '金额', '状态'][i],
    );
    const batch = await worker.batch('module', [
      {
        ...title,
        parentId: null,
        element: { ...title.element, y: 12 + i * 32 },
      },
    ]);
    worker.finish('已绘制' + title.element.name);
    const result = await b.run.read('receive_results', { subtaskId });
    expect(result).toMatchObject({ status: 'completed' });
    return { batch, result };
  };
  const modules = [];
  for (const i of [0, 1, 2]) modules.push(await finishModule(i));
  await expect(count).toHaveText('5');
  await expect(progress).toContainText('已完成 0/5');
  await evidence(page, '184-customers-five');
  await tabs.nth(2).click();
  await expect(count).toHaveText('2');
  await expect(count).toHaveAccessibleName('2 名协作者正在执行子任务');
  await expect(progress).toContainText('已完成 3/5');
  await evidence(page, '184-orders-two');
  await page.getByRole('button', { name: '新建对话' }).click();
  await expect(page.getByTestId('agent-title')).toHaveText('新对话');
  await expect(count).toHaveText('2');
  await expect(progress).toHaveCount(0);
  modules.push(await finishModule(3));
  await expect(count).toHaveText('1');
  await page.getByRole('button', { name: '返回运行中的对话' }).click();
  await expect(progress).toContainText('已完成 4/5');
  modules.push(await finishModule(4));
  await expect(count).toHaveCount(0);
  const review = await b.run.read('review_checkpoint', {
    action: 'start',
    mode: 'check',
    scope: 'conversation',
  });
  expect(review).toMatchObject({
    phase: 'check',
    mayRepair: false,
    revision: 5,
  });
  await expect(stop(page)).toBeVisible();
  await expect(count).toHaveCount(0);
  await expect(progress).toContainText('已完成 5/5');
  await evidence(page, '184-orders-check');
  await tabs.nth(1).click();
  await expect(count).toHaveText('5');
  await b.run.finish('订单模块绘制结束');
  await expect.poll(b.run.status).toBe(401);
  await expect(count).toHaveText('5');
  await stop(page).click();
  await expect(count).toHaveCount(0);
  for (const { worker } of a.workers)
    await expect.poll(worker.status).toBe(401);
  await tabs.nth(2).click();
  await expect(stop(page)).toBeHidden();
  await expect(count).toHaveCount(0);
  await tabs.nth(1).click();
  await expect(count).toHaveCount(0);
  await writeFile(
    info.outputPath('184-tools.json'),
    JSON.stringify({ modules, review }, null, 2),
  );
});

test('两份稿可各有五名协作者，外部客户端不能抢锁，停止一稿后另一稿仍能提交', async ({
  desktop: { page },
  agent,
}) => {
  const { address, settings } = await enableAccess(page);
  const token = await grantDirectory(settings, '并行验证客户端', 'read-write');
  await settings.getByRole('button', { name: '关闭设置' }).click();
  const client = await connectClient(address, token);
  try {
    await page.getByTestId('home-create').click();
    const a = await draw(
      await agent.start(page, '在客户稿绘制五个独立模块'),
      '客户',
    );
    const documents = await client.callTool({
      name: 'search_documents',
      arguments: {},
    });
    const [{ documentId }] = (
      documents.structuredContent as { documents: { documentId: string }[] }
    ).documents;
    const begin = () =>
      client.callTool({
        name: 'begin_task',
        arguments: { documentId, scope: 'document' },
      });
    expect((await begin()).isError).toBe(true);
    await page.getByTestId('tab-create').click();
    const tabs = page.getByTestId('tab-bar').getByRole('tab');
    await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
    const b = await draw(
      await agent.start(page, '在订单稿绘制五个独立模块'),
      '订单',
    );
    const create = (name: string) => ({ ...label('', name), parentId: null });
    await a.workers[4].worker.batch('module', [create('客户编号')]);
    expect(await b.workers[4].worker.read()).toMatchObject({
      topLevelElements: [],
    });
    expect(
      (await b.workers[4].worker.call('get_editor_state', { documentId }))
        .isError,
    ).toBe(true);
    await tabs.nth(1).click();
    await stop(page).click();
    for (const { worker } of a.workers)
      await expect.poll(worker.status).toBe(401);
    const external = await begin();
    expect(external.isError).toBeFalsy();
    await expect(page.getByTestId('agent-running-count')).toHaveCount(0);
    const { taskId } = external.structuredContent as { taskId: string };
    await client.callTool({ name: 'end_task', arguments: { taskId } });
    await b.workers[4].worker.batch('module', [create('订单编号')]);
    expect(await b.run.read()).toMatchObject({
      topLevelElements: [{ name: '订单编号' }],
    });
    await tabs.nth(2).click();
    await stop(page).click();
    for (const { worker } of b.workers)
      await expect.poll(worker.status).toBe(401);
  } finally {
    await client.close();
  }
});
