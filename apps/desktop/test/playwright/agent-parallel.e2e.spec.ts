import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Delegation } from '@design-ai/mcp-server';
import { expect } from './desktop';
import { test } from './agent-client';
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

test('两份稿可各有五名协作者，外部客户端不能抢锁，停止一稿后另一稿仍能提交', async ({
  desktop: { page },
  agent,
}) => {
  const { address, settings } = await enableAccess(page);
  const token = await grantDirectory(settings, '并行验证客户端', 'read-write');
  await settings.getByRole('button', { name: '关闭设置' }).click();
  const client = await connectClient(address, token);
  try {
    const draw = async (name: string) => {
      const run = await agent.start(page, '在' + name + '稿绘制五个独立模块');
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
    };
    await page.getByTestId('home-create').click();
    const a = await draw('客户');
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
    const b = await draw('订单');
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
