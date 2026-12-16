import { expect, it, vi } from 'vitest';
import { startAgentClock } from './agent-clock';

it('停止时在清理任一实例前撤销建框和全部分派的发布许可', async () => {
  const { processes, delegate, receive, canPublish, stop, result } =
    await startAgentClock();
  const first = await receive(await delegate('列表'));
  const second = await receive(await delegate('导航'));
  const grants = () => [
    canPublish(),
    canPublish(String(first.assignmentId)),
    canPublish(String(second.assignmentId)),
  ];
  expect(grants()).toEqual([true, true, true]);
  const cleanup: boolean[][] = [];
  for (const { signal } of processes)
    signal.addEventListener('abort', () => cleanup.push(grants()));
  stop();
  expect(await result).toEqual({ status: 'stopped' });
  expect(cleanup).toEqual(Array(3).fill([false, false, false]));
});

it.each(['release', 'closeServer'] as const)(
  '%s 使会话或整轮授权失效时立即取消运行和排队任务',
  async (revoke) => {
    const clock = await startAgentClock(undefined, 1);
    const { processes, delegate, receive, canPublish, result } = clock;
    const job = await receive(await delegate('列表'));
    expect(await receive(await delegate('导航'))).toMatchObject({
      status: 'queued',
    });
    await clock[revoke]();
    expect(canPublish()).toBe(false);
    expect(canPublish(String(job.assignmentId))).toBe(false);
    expect(processes.map((p) => p.signal.aborted)).toEqual([true, true]);
    expect(await result).toEqual({ status: 'stopped' });
  },
);

const card = {
  batchId: 'card',
  operations: [
    {
      type: 'insert',
      parentId: null,
      ref: 'card',
      element: { type: 'frame', name: '客户列表', width: 220, height: 120 },
    },
  ],
};

it('设计者主动停止，未发布的请求撤权，迟到的许可不能再改稿', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { delegate, request, processes, stop, snapshot, result } =
    await startAgentClock(undefined, 1, () => {
      entered.resolve();
      return release.promise;
    });
  await delegate('列表');
  await delegate('筛选');
  const pending = request(1, 'batch_design', card);
  await entered.promise;
  stop();
  expect(await result).toEqual({ status: 'stopped' });
  processes[1].done.resolve('迟到的完成回复');
  release.resolve();
  expect(await (await pending).json()).toMatchObject({
    result: {
      isError: true,
      structuredContent: { error: { code: 'TASK_INACTIVE' } },
    },
  });
  await vi.advanceTimersByTimeAsync(300_000);
  expect(snapshot()).toMatchObject({ revision: 0, document: { children: [] } });
  expect(processes).toHaveLength(2);
});

it.each(['主智能体先退出', '回执超时'])(
  '提交已生效但丢失回执（%s），整轮停止并提示核对，不重试或补位',
  async (cause) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const { delegate, receive, request, processes, snapshot, result } =
      await startAgentClock(undefined, 2, undefined, () => {
        entered.resolve();
        return release.promise;
      });
    const first = await receive(await delegate('列表'));
    await delegate('导航');
    await delegate('分页');
    const pending = request(1, 'batch_design', card);
    await entered.promise;
    processes[1].done.reject(new Error('协作者意外退出'));
    await vi.advanceTimersByTimeAsync(14999);
    expect(await receive(first.subtaskId)).toEqual(first);
    expect(snapshot().revision).toBe(1);
    if (cause === '主智能体先退出') processes[0].done.resolve('已经完成');
    else await vi.advanceTimersByTimeAsync(1);
    expect(await result).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/结果未知.*核对设计稿.*勿重复提交/),
    });
    expect(processes.map((p) => p.signal.aborted)).toEqual([true, true, true]);
    release.resolve();
    expect(await (await pending).json()).toMatchObject({
      result: {
        isError: true,
        structuredContent: { error: { code: 'BATCH_RESULT_UNKNOWN' } },
      },
    });
    for (const index of [0, 1, 2])
      expect((await request(index, 'get_editor_state')).status).toBe(401);
    expect((await request(1, 'batch_design', card)).status).toBe(401);
    expect(
      (
        await request(0, 'retry_task', {
          assignmentId: first.assignmentId,
          subtaskId: first.subtaskId,
          mode: 'same',
        })
      ).status,
    ).toBe(401);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(processes).toHaveLength(3);
    expect(snapshot()).toMatchObject({
      revision: 1,
      document: { children: [{ name: '客户列表' }] },
    });
  },
);
