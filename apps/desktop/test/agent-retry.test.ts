import { expect, it, vi } from 'vitest';
import { startAgentClock as setup } from './agent-clock';
const limit = 300_000;
it('协作者各自连续空闲五分钟才撤权，进程和工具活动只延长本人，排队与主智能体等待不超时', async () => {
  const { request, call, delegate, receive, processes } = await setup();
  const list = await delegate('列表');
  const filter = await delegate('筛选区');
  const footer = await delegate('分页');
  await vi.advanceTimersByTimeAsync(limit - 1);
  expect(await receive(list)).toMatchObject({ status: 'running' });
  expect(await receive(footer)).toMatchObject({ status: 'queued' });
  await call(2, 'get_editor_state');
  await vi.advanceTimersByTimeAsync(1);
  expect(await receive(list)).toMatchObject({
    status: 'failed',
    error: expect.stringContaining('5 分钟'),
  });
  expect(processes[1].signal.aborted).toBe(true);
  expect((await request(1, 'batch_design')).status).toBe(401);
  expect(await receive(filter)).toMatchObject({ status: 'running' });
  expect(await receive(footer)).toMatchObject({ status: 'running' });
  await vi.advanceTimersByTimeAsync(limit - 2);
  processes[2].onActivity();
  await vi.advanceTimersByTimeAsync(2);
  expect(await receive(footer)).toMatchObject({ status: 'failed' });
  expect(await receive(filter)).toMatchObject({ status: 'running' });
  await vi.advanceTimersByTimeAsync(limit - 2);
  expect(await receive(filter)).toMatchObject({ status: 'failed' });
  expect(processes[0].signal.aborted).toBe(false);
});

it('同一子任务重试和改派共用两次机会，迟到事件与重复请求不增加执行次数', async () => {
  const { request, call, delegate, receive, processes } = await setup();
  const subtaskId = await delegate('列表');
  const first = await receive(subtaskId);
  vi.setSystemTime(Date.now() + limit);
  processes[1].onActivity();
  expect((await request(1, 'get_editor_state')).status).toBe(401);
  expect(await receive(subtaskId)).toMatchObject({
    status: 'failed',
    retriesRemaining: 2,
  });
  const retry = { subtaskId, assignmentId: first.assignmentId, mode: 'same' };
  const second = await call(0, 'retry_task', retry);
  expect(second).toMatchObject({
    subtaskId,
    workerId: first.workerId,
    status: 'running',
  });
  expect(second.assignmentId).not.toBe(first.assignmentId);
  processes[1].done.resolve('迟到的完成信号');
  expect(await receive(subtaskId)).toEqual(second);
  processes[2].done.reject(new Error('failed'));
  expect(await receive(subtaskId)).toMatchObject({
    status: 'failed',
    retriesRemaining: 1,
  });
  const denied = async (args: object) =>
    expect(await (await request(0, 'retry_task', args)).json()).toMatchObject({
      result: { isError: true },
    });
  await denied(retry);
  const third = await call(0, 'retry_task', {
    subtaskId,
    assignmentId: second.assignmentId,
    mode: 'reassign',
  });
  expect(third.workerId).not.toBe(second.workerId);
  processes[3].done.reject(new Error('failed'));
  expect(await receive(subtaskId)).toMatchObject({
    status: 'failed',
    retriesRemaining: 0,
  });
  await denied({ subtaskId, assignmentId: third.assignmentId, mode: 'same' });
  await denied({
    subtaskId,
    assignmentId: third.assignmentId,
    mode: 'reassign',
  });
  expect(processes).toHaveLength(4);
});

it('等待原协作者空闲时停止整轮，迟到完成和旧重试请求不能补位', async () => {
  const { request, call, delegate, receive, processes, stop, result } =
    await setup(undefined, 1);
  const subtaskId = await delegate('列表');
  const { assignmentId } = await receive(subtaskId);
  const next = await delegate('筛选区');
  processes[1].done.reject(new Error('failed'));
  expect(await receive(next)).toMatchObject({ status: 'running' });
  const retry = { subtaskId, assignmentId, mode: 'same' };
  expect(await call(0, 'retry_task', retry)).toMatchObject({
    status: 'retrying',
  });
  stop();
  processes[2].done.resolve('迟到完成');
  expect(await result).toEqual({ status: 'stopped' });
  expect((await request(0, 'retry_task', retry)).status).toBe(401);
  await vi.advanceTimersByTimeAsync(limit);
  expect(processes).toHaveLength(3);
});
