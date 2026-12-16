import { expect, it, vi } from 'vitest';
import { startAgentClock as setup } from './agent-clock';
const limit = 300_000;
it('新批次超限时报告建框或其他分派刚提交的版本，同批重放保留原拒绝', async () => {
  const { call, delegate, request, snapshot } = await setup();
  await call(0, 'create_page_frame', {
    batchId: 'page',
    page: { ref: 'page', x: 0, y: 0, width: 100, height: 100 },
  });
  await delegate('列表');
  await delegate('导航');
  const add = {
    type: 'insert',
    parentId: null,
    element: { type: 'frame', width: 80, height: 80 },
  };
  const reject = async (batchId: string) =>
    await (
      await request(1, 'batch_design', {
        batchId,
        operations: Array(101).fill(add),
      })
    ).json();
  const first = await reject('large');
  expect(first).toMatchObject({
    result: {
      structuredContent: {
        success: false,
        revision: 1,
        error: { code: 'BATCH_LIMIT_EXCEEDED' },
      },
    },
  });
  expect(
    await call(2, 'batch_design', { batchId: 'large', operations: [add] }),
  ).toMatchObject({ success: true, revision: 2 });
  expect(await reject('large')).toEqual(first);
  expect(await reject('again')).toMatchObject({
    result: {
      structuredContent: {
        success: false,
        revision: 2,
        error: { code: 'BATCH_LIMIT_EXCEEDED' },
      },
    },
  });
  expect(snapshot().revision).toBe(2);
});
it('接手时跳页、过滤隐藏内容、深度不足或只读部分页面都不能授权，跨版本续读无效', async () => {
  const frame = { type: 'frame' as const, width: 100, height: 100 };
  const { request, call, processes, delegate, receive, snapshot } = await setup(
    {
      version: 2,
      variables: {},
      children: [
        {
          ...frame,
          id: 'list',
          enabled: false,
          children: [
            {
              ...frame,
              id: 'header',
              children: Array.from({ length: 500 }, (_, i) => ({
                ...frame,
                id: 'column' + i,
              })),
            },
          ],
        },
      ],
    },
  );
  const { subtaskId, assignmentId } = await call(0, 'delegate_task', {
    task: '调整列表',
    brief: '简约',
    context: '订单',
    scope: { elementIds: ['list'] },
  });
  processes[1].done.reject(new Error('failed'));
  expect(await receive(subtaskId)).toMatchObject({ status: 'failed' });
  await call(0, 'retry_task', { subtaskId, assignmentId, mode: 'same' });
  const update = {
    batchId: 'resize',
    operations: [{ type: 'update', id: 'list', properties: { width: 202 } }],
  };
  const denied = async () => {
    expect(
      await (await request(2, 'batch_design', update)).json(),
    ).toMatchObject({ result: { isError: true } });
    expect(snapshot().document.children[0]).toMatchObject({ width: 100 });
  };
  const read = (args = {}) =>
    call(2, 'batch_get', { elementIds: ['list'], depth: -1, ...args });
  expect(await read({ includeHidden: false })).toMatchObject({ elements: [] });
  await denied();
  expect(await read({ cursor: '502' })).toMatchObject({ elements: [] });
  await denied();
  expect(await read({ depth: 1 })).toMatchObject({ total: 2 });
  await denied();
  const first = await read();
  expect(first).toMatchObject({ total: 502, truncated: true, revision: 0 });
  await denied();
  await delegate('导航');
  await call(3, 'batch_design', {
    batchId: 'navigation',
    operations: [{ type: 'insert', parentId: null, element: frame }],
  });
  expect(await read({ cursor: first.nextCursor })).toMatchObject({
    revision: 1,
  });
  await denied();
  let page = await read();
  while (page.nextCursor) page = await read({ cursor: page.nextCursor });
  await call(3, 'batch_design', {
    batchId: 'more',
    operations: [{ type: 'insert', parentId: null, element: frame }],
  });
  expect(await (await request(2, 'batch_design', update)).json()).toMatchObject(
    {
      result: {
        structuredContent: { error: { code: 'STALE_REVISION' }, revision: 2 },
      },
    },
  );
  page = await read();
  while (page.nextCursor) page = await read({ cursor: page.nextCursor });
  expect(
    await call(2, 'batch_design', { ...update, batchId: 'new' }),
  ).toMatchObject({ success: true, revision: 3 });
  expect(snapshot().document.children[0]).toMatchObject({ width: 202 });
});

it('顶层内容分片必须从头读取到最后一片，空页或首片均不能放行', async () => {
  const { call, request, processes, delegate, receive } = await setup({
    version: 2,
    variables: {},
    children: [
      {
        id: 'long',
        type: 'frame',
        width: 100,
        height: 100,
        name: '表头'.repeat(30000),
      },
    ],
  });
  const subtaskId = await delegate('添加导航');
  processes[1].done.reject(new Error('failed'));
  const { assignmentId } = await receive(subtaskId);
  await call(0, 'retry_task', { subtaskId, assignmentId, mode: 'same' });
  const batch = {
    batchId: 'navigation',
    operations: [
      {
        type: 'insert',
        parentId: null,
        element: { type: 'frame', width: 100, height: 100 },
      },
    ],
  };
  expect(await call(2, 'get_editor_state', { cursor: '1' })).toMatchObject({
    topLevelElements: [],
  });
  const deny = async () =>
    expect(
      await (await request(2, 'batch_design', batch)).json(),
    ).toMatchObject({ result: { isError: true } });
  await deny();
  let page = await call(2, 'get_editor_state');
  expect(page).toMatchObject({ fragment: { last: false } });
  await deny();
  while (page.nextCursor)
    page = await call(2, 'get_editor_state', { cursor: page.nextCursor });
  expect(page).toMatchObject({ fragment: { last: true } });
  expect(await call(2, 'batch_design', batch)).toMatchObject({
    success: true,
    revision: 1,
  });
});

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
