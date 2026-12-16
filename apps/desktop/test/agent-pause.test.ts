import type { DesignDocument } from '@design-ai/design-schema';
import { expect, it, vi } from 'vitest';
import { startAgentClock } from './agent-clock';

const document: DesignDocument = {
  version: 2,
  variables: {},
  children: ['list', 'bar', 'nav'].map((id) => ({
    id,
    type: 'frame',
    width: 200,
    height: 150,
    layout: 'vertical',
    children:
      id === 'list'
        ? [{ id: 'button', type: 'rectangle', width: 50, height: 30 }]
        : [],
  })),
};
const input = {
  task: '客户列表',
  brief: '保留原有设计',
  context: '补齐列表',
  scope: { frameIds: ['list'] },
};
const scope = { moveId: 'button', frameIds: ['list', 'bar'] };
const minute = 60_000;

it('暂停六分钟仍保留剩余重试机会，排队者补位，恢复后独立重新计时', async () => {
  const { processes, request, call, delegate, receive } =
    await startAgentClock(document);
  const { subtaskId, assignmentId } = await call(0, 'delegate_task', input);
  const nav = await delegate('导航');
  processes[1].done.reject(new Error('意外退出'));
  expect(await receive(subtaskId)).toMatchObject({
    status: 'failed',
    retriesRemaining: 2,
  });
  const retry = await call(0, 'retry_task', {
    subtaskId,
    assignmentId,
    mode: 'same',
  });
  const footer = await delegate('分页');
  expect(await receive(footer)).toMatchObject({ status: 'queued' });
  await vi.advanceTimersByTimeAsync(minute);
  const paused = await call(0, 'pause_task', {
    assignmentId: retry.assignmentId,
    scope,
  });
  expect(paused).toMatchObject({ subtaskId, status: 'paused' });
  expect(processes[3].signal.aborted).toBe(true);
  expect(await receive(footer)).toMatchObject({
    status: 'running',
    workerId: retry.workerId,
  });
  await vi.advanceTimersByTimeAsync(3 * minute);
  await call(2, 'get_editor_state');
  await call(4, 'get_editor_state');
  await vi.advanceTimersByTimeAsync(3 * minute);
  expect(processes[0].signal.aborted).toBe(false);
  expect(await receive(nav)).toMatchObject({ status: 'running' });
  expect(await receive(subtaskId)).toEqual(paused);
  expect((await request(3, 'get_editor_state')).status).toBe(401);
  const resume = {
    subtaskId,
    assignmentId: retry.assignmentId,
    context: input.context,
    scope: input.scope,
    revision: 0,
  };
  expect(await call(0, 'resume_task', resume)).toMatchObject({
    status: 'queued',
  });
  processes[4].done.resolve('分页完成');
  processes[2].done.resolve('导航完成');
  const next = await receive(subtaskId);
  expect(next).toMatchObject({ status: 'running', subtaskId });
  expect(next.assignmentId).not.toBe(paused.assignmentId);
  processes[3].done.resolve('迟到的回复');
  await vi.advanceTimersByTimeAsync(5 * minute - 1);
  expect(await receive(subtaskId)).toEqual(next);
  await vi.advanceTimersByTimeAsync(1);
  expect(await receive(subtaskId)).toMatchObject({
    status: 'failed',
    retriesRemaining: 1,
  });
});

it('最后一项暂停后只有主智能体计时，停止整轮时不得恢复', async () => {
  const { call, request, processes, result } = await startAgentClock(
    document,
    1,
  );
  const { assignmentId, subtaskId } = await call(0, 'delegate_task', input);
  await call(0, 'pause_task', { assignmentId, scope });
  await vi.advanceTimersByTimeAsync(5 * minute);
  expect(processes[0].signal.aborted).toBe(true);
  expect(await result).toMatchObject({ status: 'timeout' });
  expect(
    (
      await request(0, 'resume_task', {
        assignmentId,
        subtaskId,
        context: input.context,
        scope: input.scope,
        revision: 0,
      })
    ).status,
  ).toBe(401);
  expect(processes).toHaveLength(2);
});

it('撤销发布许可不等待旧请求，恢复后同名批次仍可在原编辑锁下提交', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { call, request, receive, processes } = await startAgentClock(
    document,
    1,
    () => {
      entered.resolve();
      return release.promise;
    },
  );
  const { subtaskId, assignmentId } = await call(0, 'delegate_task', input);
  const batch = (width: number) => ({
    batchId: 'width',
    operations: [{ type: 'update', id: 'button', properties: { width } }],
  });
  const late = request(1, 'batch_design', batch(99));
  await entered.promise;
  const paused = await call(0, 'pause_task', { assignmentId, scope });
  expect(paused).toMatchObject({ status: 'paused', assignmentId });
  expect(processes[1].signal.aborted).toBe(true);
  expect(await receive(subtaskId)).toEqual(paused);
  release.resolve();
  expect(await (await late).json()).toMatchObject({
    result: {
      isError: true,
      structuredContent: { success: false, error: { code: 'TASK_INACTIVE' } },
    },
  });
  const snapshot = await call(0, 'batch_get', { elementIds: ['list'] });
  expect(snapshot).toMatchObject({
    revision: 0,
    elements: [{ children: [{ id: 'button', width: 50 }] }],
  });
  const resumed = await call(0, 'resume_task', {
    assignmentId,
    subtaskId,
    context: input.context,
    scope: input.scope,
    revision: snapshot.revision,
  });
  expect(resumed.assignmentId).not.toBe(assignmentId);
  await call(2, 'batch_get', { elementIds: ['list'] });
  expect(await call(2, 'batch_design', batch(80))).toMatchObject({
    success: true,
    revision: 1,
  });
  expect(await call(0, 'batch_get', { elementIds: ['list'] })).toMatchObject({
    revision: 1,
    elements: [{ children: [{ id: 'button', width: 80 }] }],
  });
});
