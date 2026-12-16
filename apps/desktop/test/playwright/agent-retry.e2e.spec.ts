import { writeFile } from 'node:fs/promises';
import { test, type Round } from './agent-client';
import { evidence, record, stop } from './agent-ui';
import { expect } from './desktop';

const task = '绘制表头和订单数据行';
const input = (frame: string) => ({
  task,
  brief: '深蓝色表头，行距 36',
  context: '订单 A-17，已付款',
  scope: { frameIds: [frame] },
});
const line = (parentId: string, header: boolean) => ({
  type: 'insert',
  ref: 'line',
  parentId,
  element: {
    type: 'text',
    name: header ? '表头' : '数据行',
    x: 18,
    y: header ? 12 : 48,
    textStyle: {
      content: header
        ? '订单编号         付款状态'
        : 'A-17              已付款',
      fontSize: 18,
      fontFamily: 'sans-serif',
    },
    fill: [{ type: 'color', color: header ? '#193568' : '#22694B' }],
  },
});
async function pageFrame(run: Round) {
  const frame = await run.read('create_page_frame', {
    batchId: 'frame',
    page: {
      ref: 'table',
      name: '订单列表',
      x: 0,
      y: 0,
      width: 300,
      height: 120,
      layout: 'none',
    },
  });
  return (frame as { references: { table: string } }).references.table;
}
type Ticket = { subtaskId: string; assignmentId: string; workerId: string };
const retry = async (
  run: Round,
  { subtaskId, assignmentId }: Ticket,
  mode: 'same' | 'reassign',
) =>
  (await run.read('retry_task', { subtaskId, assignmentId, mode })) as Ticket;

test('改派后必须先读回已提交的表头，只补缺失数据行，原子任务保留两次执行', async ({
  desktop: { page },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  await page
    .getByRole('combobox', { name: '协作者人数上限' })
    .selectOption('2');
  const run = await agent.start(page, '绘制订单列表');
  const frame = await pageFrame(run);
  const first = await run.delegate(input(frame));
  const { subtaskId } = first;
  const header = await first.worker.batch('content', [line(frame, true)]);
  await evidence(page, '185-header');
  first.worker.fail();
  const failure = await run.read('receive_results', { subtaskId });
  expect(failure).toMatchObject({ status: 'failed', retriesRemaining: 2 });
  const next = await retry(run, first, 'reassign');
  expect(next.subtaskId).toBe(subtaskId);
  expect(next.assignmentId).not.toBe(first.assignmentId);
  expect(next.workerId).not.toBe(first.workerId);
  const worker = await agent.take(next.assignmentId);
  expect(await first.worker.status()).toBe(401);
  await expect(
    first.worker.call('batch_design', {
      batchId: 'late',
      operations: [line(frame, true)],
    }),
  ).rejects.toMatchObject({ data: { status: 401 } });
  await expect(
    first.worker.call('report_progress', {
      kind: 'result',
      text: '迟到的汇报',
    }),
  ).rejects.toMatchObject({ data: { status: 401 } });
  const rejected = await worker.call('batch_design', {
    batchId: 'blind',
    operations: [line(frame, true)],
  });
  expect(rejected.isError).toBe(true);
  const read = await worker.read('batch_get', {
    elementIds: [frame],
    depth: -1,
  });
  expect(read).toMatchObject({
    revision: 2,
    elements: [
      { id: frame, children: [{ id: header.references.line, name: '表头' }] },
    ],
  });
  const row = await worker.batch('content', [line(frame, false)]);
  worker.finish('已补齐订单数据行');
  const result = await run.read('receive_results', { subtaskId });
  expect(result).toMatchObject({
    status: 'completed',
    assignmentId: next.assignmentId,
  });
  const latest = await run.read('batch_get', {
    elementIds: [frame],
    depth: -1,
  });
  expect(latest).toMatchObject({
    revision: 3,
    elements: [
      {
        id: frame,
        children: [
          { id: header.references.line, name: '表头' },
          { id: row.references.line, name: '数据行' },
        ],
      },
    ],
  });
  await run.finish('已完成订单列表');
  await expect(stop(page)).toBeHidden();
  const history = record(page);
  const summary = history.getByTestId('agent-subtasks');
  await expect(summary).toContainText('已完成 1/1');
  await summary.click();
  await history.getByTestId('agent-subtask').click();
  const attempts = history.getByTestId('agent-attempt');
  await expect(attempts).toHaveCount(2);
  await expect(attempts.first()).toContainText(/协作者 1.*本地 Codex 运行失败/);
  await expect(attempts.last()).toContainText(
    /重试.*协作者 2.*已补齐订单数据行/,
  );
  await expect(history).not.toContainText('迟到的汇报');
  await summary.scrollIntoViewIfNeeded();
  await evidence(page, '185-rows');
  await writeFile(
    info.outputPath('185-handoff.json'),
    JSON.stringify(
      { failure, next, rejected: rejected.content, read, result, latest },
      null,
      2,
    ),
  );
});

test('三次执行都失败，保留独立成果和已提交表头，报告缺项及原因', async ({
  desktop: { page },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  await page
    .getByRole('combobox', { name: '协作者人数上限' })
    .selectOption('2');
  const run = await agent.start(page, '新增订单列表和筛选条件');
  const frame = await pageFrame(run);
  const first = await run.delegate(input(frame));
  const sibling = await run.delegate({
    ...input(frame),
    task: '添加筛选条件',
    scope: { insertAtRoot: true },
  });
  const { subtaskId } = first;
  const header = await first.worker.batch('content', [line(frame, true)]);
  first.worker.fail();
  const one = await run.read('receive_results', { subtaskId });
  expect(one).toMatchObject({ status: 'failed', retriesRemaining: 2 });
  const second = await retry(run, first, 'same');
  expect(second.workerId).toBe(first.workerId);
  const worker = await agent.take(second.assignmentId);
  worker.fail();
  const two = await run.read('receive_results', { subtaskId });
  expect(two).toMatchObject({ status: 'failed', retriesRemaining: 1 });
  const waiting = await retry(run, second, 'reassign');
  expect(waiting).toMatchObject({ status: 'retrying' });
  expect(agent.launches).toBe(4);
  await expect(page.getByTestId('agent-running-count')).toHaveText('1');
  const filter = await sibling.worker.batch('filter', [
    {
      type: 'insert',
      ref: 'filter',
      parentId: null,
      element: {
        type: 'text',
        x: 18,
        y: -40,
        textStyle: {
          content: '筛选条件：已付款',
          fontSize: 18,
          fontFamily: 'sans-serif',
        },
        fill: [{ type: 'color', color: '#193568' }],
      },
    },
  ]);
  sibling.worker.finish('已添加筛选条件');
  expect(
    await run.read('receive_results', { subtaskId: sibling.subtaskId }),
  ).toMatchObject({ status: 'completed' });
  const last = await agent.take(task);
  last.fail();
  const three = (await run.read('receive_results', { subtaskId })) as Ticket;
  expect(three).toMatchObject({
    status: 'failed',
    workerId: sibling.workerId,
    retriesRemaining: 0,
  });
  const denied = await run.call('retry_task', {
    subtaskId,
    assignmentId: three.assignmentId,
    mode: 'reassign',
  });
  expect(denied.isError).toBe(true);
  const review = await run.call('review_checkpoint', {
    action: 'start',
    mode: 'repair',
  });
  expect(review.isError).toBe(true);
  expect(review.content).toMatchObject([
    { text: expect.stringContaining('子任务') },
  ]);
  expect(agent.launches).toBe(5);
  const latest = await run.read('batch_get', {
    elementIds: [frame, filter.references.filter],
    depth: -1,
  });
  expect(latest).toMatchObject({
    revision: 3,
    elements: [
      { id: frame, children: [{ id: header.references.line, name: '表头' }] },
      { id: filter.references.filter },
    ],
  });
  await run.finish('表头已保留，数据行尚未补齐');
  await expect(stop(page)).toBeHidden();
  const history = record(page);
  await expect(history).toContainText('表头已保留，数据行尚未补齐');
  const error = history.getByRole('alert');
  await expect(error).toContainText('添加筛选条件');
  await expect(error).toContainText(task);
  await expect(error).toContainText('本地 Codex 运行失败');
  await expect(error).toContainText('未进入正式视觉检查');
  await expect(history.getByRole('note', { name: '视觉检查' })).toHaveCount(0);
  await evidence(page, '185-incomplete');
  const summary = history.getByTestId('agent-subtasks');
  await expect(summary).toContainText('已完成 1/2');
  await summary.click();
  await history.getByTestId('agent-subtask').first().click();
  const attempts = history.getByTestId('agent-attempt');
  await expect(attempts).toHaveText([
    /协作者 1.*运行失败/,
    /重试.*协作者 1.*运行失败/,
    /重试.*协作者 2.*运行失败/,
  ]);
  await summary.scrollIntoViewIfNeeded();
  await evidence(page, '185-attempts');
  await writeFile(
    info.outputPath('185-failed.json'),
    JSON.stringify(
      {
        one,
        two,
        waiting,
        three,
        denied: denied.content,
        review: review.content,
        latest,
      },
      null,
      2,
    ),
  );
});
