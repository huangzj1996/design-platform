import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import {
  TASK_CAN_PUBLISH,
  TASK_RESPONSE,
  type TaskResponse,
} from '../../src/electron-preload/tasks';
import { test } from './agent-client';
import { evidence, record, stop } from './agent-ui';
import { expect } from './desktop';

const job = (task: string) => ({
  brief: '浅蓝色背景，深蓝色文字',
  context: '已有内容保持原位',
  task,
  scope: { insertAtRoot: true },
});
const card = (name: string, x = 0) => ({
  type: 'insert',
  parentId: null,
  ref: 'card',
  element: {
    type: 'frame',
    layout: 'vertical',
    padding: 16,
    name,
    x,
    width: 220,
    height: 130,
    fill: [{ type: 'color', color: '#D7EBFF' }],
    children: [
      {
        type: 'text',
        textStyle: { content: name, fontSize: 18 },
        fill: [{ type: 'color', color: '#17447F' }],
      },
    ],
  },
});
const save = async (page: Page, dir: string) => {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
  return JSON.parse(await readFile(path.join(dir, '未命名.json'), 'utf8'))
    .children;
};

test('停止排队、暂停、待重试与执行中的工作，立即接手，旧许可到达时不影响新轮次', async ({
  desktop: { page, app, projectDir },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  await page
    .getByRole('combobox', { name: '协作者人数上限' })
    .selectOption('1');
  const seed = await agent.start(page, '准备列表');
  const {
    references: { card: id },
  } = await seed.batch('base', [card('列表')]);
  await seed.finish('准备完成');
  await expect(stop(page)).toBeHidden();
  const before = await save(page, projectDir);
  const run = await agent.start(page, '补齐后台页面，协调列表与筛选区宽度');
  const list = await run.delegate({
    ...job('调整列表'),
    scope: { elementIds: [id] },
  });
  const width = (width: number) => ({
    type: 'update',
    id,
    properties: { width },
  });
  const resized = await list.worker.batch('size', [width(240)]);
  const paused = await run.read('pause_task', {
    assignmentId: list.assignmentId,
    scope: { frameIds: [id] },
  });
  const failed = await run.delegate(job('绘制筛选区'));
  failed.worker.fail();
  expect(
    await run.read('receive_results', { subtaskId: failed.subtaskId }),
  ).toMatchObject({ status: 'failed' });
  const active = await run.delegate({
    ...job('协调宽度和导航'),
    scope: { insertAtRoot: true, elementIds: [id] },
  });
  const nav = await active.worker.batch('navigation', [card('导航', 260)]);
  const retry = await run.read('retry_task', {
    assignmentId: failed.assignmentId,
    subtaskId: failed.subtaskId,
    mode: 'same',
  });
  const queued = await run.read('delegate_task', job('绘制页脚'));
  const summary = page.getByTestId('agent-subtasks').last();
  await expect(summary).toContainText('0/4');
  await summary.click();
  const jobs = page.getByTestId('agent-subtask');
  for (const status of ['已暂停', '执行中', '排队中', '待重试'])
    await expect(jobs.filter({ hasText: status })).toHaveCount(1);
  const count = page.getByTestId('agent-running-count');
  await expect(count).toHaveText('1');
  await evidence(page, '187-jobs');
  const launches = agent.launches;
  // Deliver a stale asynchronous permission only after the next turn has started.
  const win = await app.browserWindow(page);
  const gate = await win.evaluateHandle(
    ({ webContents: { ipc } }, channels) => {
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<boolean>();
      const receipt = Promise.withResolvers<unknown>();
      ipc.once(channels.response, (_: unknown, result: TaskResponse) =>
        receipt.resolve('error' in result ? result.error : result.batch),
      );
      ipc.removeHandler(channels.permission);
      ipc.handle(channels.permission, () => {
        entered.resolve();
        return release.promise;
      });
      return {
        entered: entered.promise,
        release: release.resolve,
        result: receipt.promise,
      };
    },
    { permission: TASK_CAN_PUBLISH, response: TASK_RESPONSE },
  );
  const pending = active.worker.call('batch_design', {
    batchId: 'late',
    operations: [width(99)],
  });
  await gate.evaluate((g) => g.entered);
  await stop(page).click();
  await expect(count).toHaveCount(0);
  await expect(jobs.filter({ hasText: '已停止' })).toHaveCount(4);
  await expect(page.getByTestId('tool-frame')).toBeEnabled();
  const stopped = await save(page, projectDir);
  expect(stopped).toMatchObject([
    { id, width: 240 },
    { id: nav.references.card },
  ]);
  await evidence(page, '187-stopped');
  await page.keyboard.press('Control+z');
  expect(await save(page, projectDir)).toEqual(before);
  await page.keyboard.press('Control+Shift+z');
  expect(await save(page, projectDir)).toEqual(stopped);
  await page.getByTestId('sidebar-tab-layers').click();
  await page
    .locator('[data-layer-id="' + id + '"] .layer-row')
    .first()
    .click();
  const input = page.getByTestId('property-width');
  await input.fill('280');
  await input.press('Enter');
  await expect(input).toHaveValue('280');
  await evidence(page, '187-manual');
  const next = await agent.start(page, '读取接手后的宽度');
  await gate.evaluate((g) => g.release(true));
  const stale = await gate.evaluate((g) => g.result);
  expect(stale).toMatchObject({
    success: false,
    error: { code: 'TASK_INACTIVE' },
  });
  const late = (await pending).structuredContent;
  expect(late).toMatchObject({
    success: false,
    error: { code: 'TASK_INACTIVE' },
  });
  for (const old of [run, list.worker, failed.worker, active.worker])
    expect(await old.status()).toBe(401);
  await expect(
    active.worker.call('report_progress', {
      kind: 'result',
      text: '迟到的回复',
    }),
  ).rejects.toMatchObject({ data: { status: 401 } });
  await expect(record(page)).not.toContainText('迟到的回复');
  await expect(page.getByTestId('tool-frame')).toBeDisabled();
  const latest = await next.read('batch_get', { elementIds: [id] });
  expect(latest).toMatchObject({ elements: [{ id, width: 280 }] });
  expect(agent.launches).toBe(launches + 1);
  await next.finish('已核对 280');
  await expect(stop(page)).toBeHidden();
  expect(await save(page, projectDir)).toMatchObject([
    { id, width: 280 },
    { id: nav.references.card },
  ]);
  await writeFile(
    info.outputPath('187-stop.json'),
    JSON.stringify(
      {
        before,
        resized,
        paused,
        retry,
        queued,
        nav,
        stopped,
        stale,
        late,
        latest,
      },
      null,
      2,
    ),
  );
});

test('末批已提交但回执丢失，主智能体先退出仍提示核对，保存重开不重放', async ({
  desktop: { page, app, projectDir },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  const run = await agent.start(page, '分别绘制客户和订单');
  const customers = await run.delegate(job('客户'));
  const orders = await run.delegate(job('订单'));
  const batch = [card('客户')];
  const committed = await customers.worker.batch('one', batch);
  expect(await customers.worker.batch('one', batch)).toEqual(committed);
  const win = await app.browserWindow(page);
  const gate = await win.evaluateHandle(({ webContents: { ipc } }, channel) => {
    const listeners = ipc.listeners(channel);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    ipc.removeAllListeners(channel);
    ipc.once(channel, (...args: unknown[]) => {
      for (const listener of listeners) ipc.on(channel, listener);
      entered.resolve();
      void release.promise.then(() => {
        ipc.emit(channel, ...args);
      });
    });
    return { entered: entered.promise, release: release.resolve };
  }, TASK_RESPONSE);
  const request = orders.worker.call('batch_design', {
    batchId: 'one',
    operations: [card('订单', 240)],
  });
  await gate.evaluate((g) => g.entered);
  const state = await customers.worker.read();
  expect(state).toMatchObject({
    revision: 2,
    topLevelElements: [{ name: '客户' }, { name: '订单' }],
  });
  await run.finish('两项均已完成');
  await expect(record(page)).toContainText(/结果未知.*核对设计稿.*勿重复提交/);
  await expect(stop(page)).toBeHidden();
  await expect(page.getByTestId('agent-running-count')).toHaveCount(0);
  const response = (await request).structuredContent;
  expect(response).toMatchObject({
    success: false,
    error: { code: 'BATCH_RESULT_UNKNOWN' },
  });
  await gate.evaluate((g) => g.release());
  await evidence(page, '187-unknown');
  for (const old of [run, customers.worker, orders.worker])
    expect(await old.status()).toBe(401);
  const saved = await save(page, projectDir);
  expect(saved).toMatchObject([
    { id: committed.references.card },
    { name: '订单' },
  ]);
  await page.keyboard.press('Control+z');
  expect(await save(page, projectDir)).toEqual([]);
  await page.keyboard.press('Control+Shift+z');
  expect(await save(page, projectDir)).toEqual(saved);
  const follow = await agent.start(page, '继续添加导航');
  const current = await follow.delegate(job('导航'));
  await page.getByRole('button', { name: '关闭 未命名.json' }).press('Enter');
  await expect.poll(follow.status).toBe(401);
  expect(await current.worker.status()).toBe(401);
  await page
    .getByTestId('home-project')
    .filter({ hasText: '未命名.json' })
    .click();
  await expect(record(page)).toContainText(/结果未知.*核对设计稿/);
  await expect(record(page)).toContainText('已停止');
  await expect(page.getByTestId('tool-frame')).toBeEnabled();
  await expect(page.getByTestId('agent-running-count')).toHaveCount(0);
  expect(await save(page, projectDir)).toEqual(saved);
  expect(agent.launches).toBe(5);
  await evidence(page, '187-reopened');
  await writeFile(
    info.outputPath('187-unknown.json'),
    JSON.stringify(
      {
        committed,
        state,
        response,
        saved,
      },
      null,
      2,
    ),
  );
});
