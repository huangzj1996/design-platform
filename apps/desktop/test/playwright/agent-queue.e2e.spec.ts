import { writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { TASK_RESPONSE } from '../../src/electron-preload/tasks';
import { test, type Round } from './agent-client';
import { evidence, stop } from './agent-ui';
import { expect } from './desktop';

const limit = (page: Page) =>
  page.getByRole('combobox', { name: '协作者人数上限' });
const request = (n: number) => ({
  task: '绘制页面' + n,
  brief: '页面间距 10 像素',
  context: '按编号分两排摆放',
  scope: { insertAtRoot: true },
});
const insert = (n: number) => ({
  type: 'insert',
  parentId: null,
  ref: 'page',
  element: {
    type: 'frame',
    name: '页面' + n,
    layout: 'none',
    x: ((n - 1) % 4) * 116,
    y: Math.floor((n - 1) / 4) * 100,
    width: 106,
    height: 90,
    fill: [{ type: 'color', color: n % 2 ? '#4763A8' : '#7CCDC2' }],
  },
});
type Ticket = {
  subtaskId: string;
  status: string;
  assignmentId?: string;
  workerId?: string;
};
const dispatch = async (run: Round, input: object) =>
  (await run.read('delegate_task', input)) as Ticket;
const poll = async (
  run: Round,
  { subtaskId }: { subtaskId: string },
  waitMs = 0,
) => (await run.read('receive_results', { subtaskId, waitMs })) as Ticket;

test('两人处理八页，第二人仍在执行时第一人依次接手第三至第八页', async ({
  desktop: { page, app },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  await limit(page).selectOption('2');
  const run = await agent.start(page, '绘制八个独立页面');
  const first = await run.delegate(request(1));
  const second = await run.delegate(request(2));
  expect(first.workerId).not.toBe(second.workerId);
  const waiting: Ticket[] = [];
  for (let n = 3; n <= 8; n++) {
    const queued = await dispatch(run, request(n));
    expect(queued).toEqual({ status: 'queued', subtaskId: expect.any(String) });
    waiting.push(queued);
  }
  expect(agent.launches).toBe(3);
  const summary = page.getByTestId('agent-subtasks');
  await expect(summary).toContainText('0/8');
  await summary.click();
  const tasks = page.getByTestId('agent-subtask');
  await expect(tasks.filter({ hasText: '排队中' })).toHaveCount(6);
  await expect(tasks.filter({ hasText: '执行中' })).toHaveCount(2);
  const start = { action: 'start', mode: 'repair' };
  expect((await run.call('review_checkpoint', start)).isError).toBe(true);
  await evidence(page, '181-queued');
  await summary.click();
  const log: unknown[] = [...waiting];
  const attempts = new Set([second.assignmentId]);
  let job = first;
  for (const n of [1, 3, 4, 5, 6, 7, 8]) {
    const { worker, ...ticket } = job;
    expect(ticket.workerId).toBe(first.workerId);
    expect(attempts.has(ticket.assignmentId)).toBe(false);
    attempts.add(ticket.assignmentId);
    const sibling = await poll(run, second);
    expect(sibling.status).toBe('running');
    for (const queued of waiting)
      expect(await poll(run, queued)).toEqual(queued);
    expect(agent.launches).toBe(1 + attempts.size);
    const batch = await worker.batch('page', [insert(n)]);
    expect(batch.revision).toBe(attempts.size - 1);
    worker.finish('已完成页面' + n);
    const result = await poll(run, ticket, 10000);
    expect(result.status).toBe('completed');
    expect(await worker.status()).toBe(401);
    log.push({ sibling, batch, result });
    const next = waiting.shift();
    if (!next) break;
    const replacement = await agent.take(request(n === 1 ? 3 : n + 1).task);
    const current = await poll(run, next);
    expect(current).toMatchObject({
      status: 'running',
      assignmentId: expect.any(String),
    });
    job = {
      ...current,
      worker: replacement,
      workerId: current.workerId!,
      assignmentId: current.assignmentId!,
    };
  }
  expect(attempts.size).toBe(8);
  // IPC timing fault injection only. Delay the actual response without
  // replacing the permission check or modifying the result.
  const win = await app.browserWindow(page);
  const gate = await win.evaluateHandle(({ webContents }, channel) => {
    const { ipc } = webContents;
    const listeners = ipc.listeners(channel);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    ipc.removeAllListeners(channel);
    ipc.once(channel, (...args: unknown[]) => {
      entered.resolve();
      void release.promise.then(() => {
        for (const listener of listeners) ipc.on(channel, listener);
        ipc.emit(channel, ...args);
      });
    });
    return { waiting: entered.promise, release: release.resolve };
  }, TASK_RESPONSE);
  const pending = second.worker.batch('page', [insert(2)]);
  try {
    await gate.evaluate((gate) => gate.waiting);
    second.worker.finish('已完成页面2');
    await expect.poll(second.worker.status).toBe(401);
    expect((await poll(run, second)).status).toBe('running');
    const blocked = await run.call('review_checkpoint', start);
    expect(blocked.isError).toBe(true);
    expect(blocked.content).toMatchObject([
      { text: expect.stringContaining('提交') },
    ]);
    log.push({ blocked: blocked.content });
    await expect(summary).toContainText('7/8');
    await evidence(page, '188-pending');
  } finally {
    await gate.evaluate((gate) => gate.release());
  }
  expect((await pending).revision).toBe(8);
  const last = await poll(run, second, 10000);
  expect(last.status).toBe('completed');
  const review = await run.read('review_checkpoint', start);
  expect(review).toMatchObject({ phase: 'check', revision: 8 });
  log.push({ review });
  const state = await run.read();
  expect(state).toMatchObject({
    revision: 8,
    topLevelElements: [1, 3, 4, 5, 6, 7, 8, 2].map((n) => ({
      name: '页面' + n,
    })),
  });
  await run.finish('八页已绘制');
  await expect(stop(page)).toBeHidden();
  await expect(summary).toContainText('8/8');
  await evidence(page, '181-pages');
  await writeFile(
    info.outputPath('181-jobs.json'),
    JSON.stringify([...log, last, state], null, 2),
  );
});

test('单人串行，主智能体按需延续或重置公开上下文，跨轮不能复用', async ({
  desktop: { page },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  await limit(page).selectOption('1');
  const run = await agent.start(page, '处理三页');
  const first = await run.delegate(request(1));
  const related = { ...request(2), continueFrom: first.subtaskId };
  const next = await dispatch(run, related);
  const last = await dispatch(run, request(3));
  expect(next.status).toBe('queued');
  expect(last.status).toBe('queued');
  expect(agent.launches).toBe(2);
  const batch = await first.worker.batch('page', [insert(1)]);
  first.worker.finish('公共标记-橄榄色，password=secret-value');
  const second = await agent.take(related.task);
  expect(second.prompt).toContain('公共标记-橄榄色');
  expect(second.prompt).not.toContain('secret-value');
  const resumed = await poll(run, next);
  expect(resumed).toMatchObject({
    status: 'running',
    workerId: first.workerId,
  });
  expect(resumed.assignmentId).not.toBe(first.assignmentId);
  expect(await first.worker.status()).toBe(401);
  await expect(
    first.worker.call('report_progress', { kind: 'result', text: '旧的分派' }),
  ).rejects.toMatchObject({ data: { status: 401 } });
  expect(await run.read('receive_messages')).toEqual({ messages: [] });
  await expect(
    first.worker.call('batch_design', {
      batchId: 'late',
      operations: [insert(4)],
    }),
  ).rejects.toMatchObject({ data: { status: 401 } });
  expect(await second.read()).toMatchObject({
    revision: 1,
    topLevelElements: [{ id: batch.references.page }],
  });
  const forbidden = await second.call('batch_design', {
    batchId: 'escape',
    operations: [{ type: 'delete', id: batch.references.page }],
  });
  expect(forbidden.structuredContent).toMatchObject({
    success: false,
    error: { code: 'OUT_OF_EDIT_SCOPE' },
  });
  await second.batch('page', [insert(2)]);
  second.finish('第二页标记-海蓝色');
  const third = await agent.take(request(3).task);
  expect(third.prompt).not.toContain('公共标记-橄榄色');
  expect(third.prompt).not.toContain('第二页标记-海蓝色');
  expect(await poll(run, last)).toMatchObject({
    status: 'running',
    workerId: first.workerId,
  });
  expect(await second.status()).toBe(401);
  await third.batch('page', [insert(3)]);
  third.finish('第三页完成');
  expect((await poll(run, last, 10000)).status).toBe('completed');
  await run.finish('已处理三页');
  await expect(stop(page)).toBeHidden();
  const follow = await agent.start(page, '调整第四页');
  expect((await follow.call('delegate_task', related)).isError).toBe(true);
  const fresh = await follow.delegate(request(4));
  expect(fresh.workerId).not.toBe(first.workerId);
  expect(fresh.worker.prompt).not.toContain('公共标记-橄榄色');
  await stop(page).click();
});

test('排队期间原页面删除且 ID 已复用，拒绝过期任务后仍可补位', async ({
  desktop: { page },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  await limit(page).selectOption('1');
  const run = await agent.start(page, '整理原页面和新页面');
  const owner = await run.delegate(request(1));
  const {
    references: { page: id },
  } = await owner.worker.batch('base', [insert(1)]);
  owner.worker.finish('页面就绪');
  expect((await poll(run, owner, 10000)).status).toBe('completed');
  const holder = await run.delegate(request(2));
  const recreate = await dispatch(run, {
    ...request(3),
    scope: { elementIds: [id], insertAtRoot: true },
  });
  const stale = await dispatch(run, {
    ...request(4),
    scope: { frameIds: [id] },
  });
  const ready = await dispatch(run, request(5));
  expect([recreate, stale, ready].map((job) => job.status)).toEqual([
    'queued',
    'queued',
    'queued',
  ]);
  holder.worker.finish('已处理');
  const replace = await agent.take(request(3).task);
  await replace.batch('delete', [{ type: 'delete', id }]);
  expect((await replace.batch('new', [insert(3)])).references.page).toBe(id);
  replace.finish('换为新页面');
  expect(await poll(run, stale, 10000)).toEqual({
    subtaskId: stale.subtaskId,
    status: 'failed',
    error: expect.stringContaining('范围'),
  });
  const fresh = await agent.take(request(5).task);
  expect(agent.launches).toBe(5);
  expect((await fresh.batch('page', [insert(5)])).revision).toBe(4);
  fresh.finish('独立页面完成');
  expect((await poll(run, ready, 10000)).status).toBe('completed');
  const checkpoint = await run.call('review_checkpoint', {
    action: 'start',
    mode: 'repair',
  });
  expect(checkpoint.isError).toBe(true);
  expect(await run.read()).toMatchObject({
    revision: 4,
    topLevelElements: [{ name: '页面3' }, { name: '页面5' }],
  });
  await evidence(page, '188-failed');
  await stop(page).click();
});

test('运行中五人调至两人，本轮跳过等待前置结果的任务并补满五人，下一轮限两人，各稿独立', async ({
  desktop: { page },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  const run = await agent.start(page, '规划七页');
  const jobs = await Promise.all(
    [1, 2, 3, 4, 5].map((n) => run.delegate(request(n))),
  );
  await limit(page).selectOption('2');
  const pending = await dispatch(run, {
    ...request(6),
    continueFrom: jobs[0].subtaskId,
  });
  const queued = await dispatch(run, request(7));
  expect([pending.status, queued.status]).toEqual(['queued', 'queued']);
  jobs[1].worker.finish('第二页完成');
  const seventh = await agent.take(request(7).task);
  expect(await poll(run, pending)).toEqual(pending);
  const active = await Promise.all(
    [jobs[0], ...jobs.slice(2), queued].map((job) => poll(run, job)),
  );
  expect(active.every((job) => job.status === 'running')).toBe(true);
  expect(new Set(active.map((job) => job.workerId)).size).toBe(5);
  expect(active[4].workerId).toBe(jobs[1].workerId);
  await page.getByTestId('agent-subtasks').click();
  const rows = page.getByTestId('agent-subtask');
  await expect(rows.filter({ hasText: '执行中' })).toHaveCount(5);
  await expect(rows.filter({ hasText: '排队中' })).toHaveCount(1);
  await evidence(page, '181-five');
  jobs[0].worker.finish('第一页完成');
  const sixth = await agent.take(request(6).task);
  expect(sixth.prompt).toContain('第一页完成');
  for (const worker of [
    sixth,
    seventh,
    ...jobs.slice(2).map((job) => job.worker),
  ])
    worker.finish('完成');
  for (const item of [...jobs, pending, queued])
    expect((await poll(run, item, 10000)).status).toBe('completed');
  await run.finish('已完成规划');
  await expect(stop(page)).toBeHidden();
  const next = await agent.start(page, '继续绘制前三页');
  const a = await next.delegate(request(1));
  const b = await next.delegate(request(2));
  const c = await dispatch(next, request(3));
  expect(c.status).toBe('queued');
  await page.getByTestId('tab-create').click();
  await expect(limit(page)).toHaveValue('5');
  const other = await agent.start(page, '另一份稿');
  const independent = await other.delegate(request(4));
  a.worker.finish('完成');
  const third = await agent.take(request(3).task);
  expect((await poll(next, c)).workerId).toBe(a.workerId);
  expect((await poll(next, b)).status).toBe('running');
  expect((await poll(other, independent)).status).toBe('running');
  await stop(page).click();
  await expect.poll(independent.worker.status).toBe(401);
  expect((await third.batch('page', [insert(3)])).revision).toBe(1);
  await page.getByTestId('tab-bar').getByRole('tab').nth(1).click();
  await stop(page).click();
  await expect.poll(b.worker.status).toBe(401);
});

test('排队的两个任务编辑同一区域，前一个执行时跳过冲突项，完成后补位', async ({
  desktop: { page },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  await limit(page).selectOption('2');
  const run = await agent.start(page, '调整客户页');
  const setup = await run.delegate(request(1));
  const {
    references: { page: id },
  } = await setup.worker.batch('base', [insert(1)]);
  setup.worker.finish('准备页');
  expect((await poll(run, setup, 10000)).status).toBe('completed');
  const a = await run.delegate(request(2));
  const b = await run.delegate(request(3));
  const scope = { elementIds: [id] };
  const first = await dispatch(run, { ...request(4), scope });
  const second = await dispatch(run, { ...request(5), scope });
  const next = await dispatch(run, request(6));
  a.worker.finish('完成');
  const firstWorker = await agent.take(request(4).task);
  b.worker.finish('完成');
  const independent = await agent.take(request(6).task);
  expect((await poll(run, first)).status).toBe('running');
  expect((await poll(run, next)).status).toBe('running');
  expect(await poll(run, second)).toEqual(second);
  firstWorker.finish('完成');
  const secondWorker = await agent.take(request(5).task);
  expect((await poll(run, second)).workerId).toBe(a.workerId);
  await secondWorker.batch('rename', [
    { type: 'update', id, properties: { name: '客户页' } },
  ]);
  await stop(page).click();
  await expect.poll(independent.status).toBe(401);
});
