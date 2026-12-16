import { afterEach, expect, it, vi } from 'vitest';
import type { AgentTask } from '@design-ai/mcp-server';
import { AgentRuns } from '../src/electron-main/mcp/agent';
import type { runDesignCodex } from '../src/electron-main/codex-provider';
import { McpEditor } from '../src/electron-main/mcp/editor';
import type { TaskBinding } from '../src/electron-preload/tasks';

afterEach(() => vi.useRealTimers());

function setup() {
  vi.useFakeTimers();
  const sender = { send: vi.fn() };
  const editor = new McpEditor();
  editor.attach(sender);
  const tabs = new Map<string, TaskBinding>();
  const calls: {
    request: Parameters<typeof runDesignCodex>[0];
    process: ReturnType<typeof Promise.withResolvers<string>>;
    task: AgentTask;
    revoked: () => boolean;
  }[] = [];
  const grants = new Map<string, { task: AgentTask; revoked: () => boolean }>();
  const server = {
    address: 'http://127.0.0.1:12345/mcp',
    issueAgent(task: AgentTask) {
      const token = 'private-' + task.taskId;
      let revoked = false;
      grants.set(token, { task, revoked: () => revoked });
      return {
        token,
        role: 'coordinator' as const,
        readOnly: false,
        repairing: false,
        report: () => undefined,
        rememberUnfinished: () => {},
        revoke: () => {
          revoked = true;
        },
      };
    },
  };
  const runs = new AgentRuns(
    editor,
    sender,
    Promise.resolve(server),
    (request) => {
      const process = Promise.withResolvers<string>();
      calls.push({ request, process, ...grants.get(request.token)! });
      return process.promise;
    },
  );
  const sync = (activeTabId: string) =>
    editor.sync(sender, {
      windowId: 'window',
      activeTabId,
      tabs: [...tabs.values()].map((tab) => ({
        ...tab,
        filePath: tab.documentId + '.json',
        agent: true,
      })),
    });
  const start = async (documentId: string, taskId: string) => {
    const binding = {
      documentId,
      taskId,
      windowId: 'window',
      sessionId: documentId + '-session',
    };
    tabs.set(documentId, binding);
    sync(documentId);
    const result = runs.run({
      binding,
      revision: 2,
      prompt: '查看颜色',
      conversationId: 'one',
      collaboratorLimit: 5,
      document: { version: 2, variables: {}, children: [] },
    });
    await vi.advanceTimersByTimeAsync(0);
    return { binding, result, ...calls.at(-1)! };
  };
  return { start, runs, sender, editor, sync, tabs, calls };
}

it('仅本轮的进度或工具活动重置空闲计时，活动期间没有总时长上限', async () => {
  const { start, editor, sender } = setup();
  const a = await start('A', 'a');
  const b = await start('B', 'b');
  const minute = 60_000;
  await vi.advanceTimersByTimeAsync(4 * minute);
  a.request.onActivity();
  b.task.onActivity();
  await vi.advanceTimersByTimeAsync(4 * minute);
  b.task.onActivity();
  expect(a.task.isActive()).toBe(true);
  await vi.advanceTimersByTimeAsync(minute - 1);
  expect(editor.tasks.canPublish(sender, a.binding)).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(await a.result).toMatchObject({ status: 'timeout' });
  expect(a.revoked()).toBe(true);
  expect(a.request.signal.aborted).toBe(true);
  expect(editor.tasks.canPublish(sender, a.binding)).toBe(false);
  expect(b.revoked()).toBe(false);
  expect(editor.tasks.canPublish(sender, b.binding)).toBe(true);
  b.process.resolve('查询成功');
  expect(await b.result).toEqual({ status: 'completed', reply: '查询成功' });
  expect(b.revoked()).toBe(true);
});

it('连续静默五分钟超时，旧进程迟到事件和重复停止不影响新任务', async () => {
  const { start, runs, sender, editor, sync } = setup();
  const first = await start('A', '1');
  await vi.advanceTimersByTimeAsync(240_000);
  sync('A');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await first.result).toMatchObject({ status: 'timeout' });
  const second = await start('A', '2');
  runs.stop(second.binding);
  expect(second.revoked()).toBe(true);
  expect(await second.result).toEqual({ status: 'stopped' });
  const third = await start('A', '3');
  expect(sender.send).toHaveBeenCalledTimes(3);
  sender.send.mockClear();
  first.request.onActivity();
  second.request.onProgress({ type: 'message', text: '迟到回复' });
  second.process.reject(new Error('old error'));
  first.process.resolve('迟到');
  runs.stop(second.binding);
  runs.stop({ ...third.binding, sessionId: 'wrong' });
  await vi.advanceTimersByTimeAsync(0);
  expect(sender.send).not.toHaveBeenCalled();
  expect(editor.tasks.canPublish(sender, third.binding)).toBe(true);
  third.process.reject(new Error('private-secret'));
  expect(await third.result).toMatchObject({
    status: 'failed',
    error: expect.not.stringContaining('private-secret'),
  });
  expect(third.revoked()).toBe(true);
});

it('编辑器提交超时后单独报告未知结果，撤权且不重放', async () => {
  const { start, sender } = setup();
  const a = await start('A', 'a');
  expect(sender.send).toHaveBeenCalledWith(expect.any(String), {
    type: 'phase',
    text: '正在启动本地 Codex',
    binding: a.binding,
  });
  sender.send.mockClear();
  const rejected = expect(
    a.task.session.submit([{ type: 'delete', id: 'x' }]),
  ).rejects.toMatchObject({ code: 'BATCH_RESULT_UNKNOWN' });
  await vi.advanceTimersByTimeAsync(15_000);
  await rejected;
  expect(await a.result).toMatchObject({
    status: 'failed',
    error: expect.stringContaining('结果未知'),
  });
  expect(a.revoked()).toBe(true);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(sender.send.mock.calls.map(([, req]) => req.command)).toEqual([
    'batch-design',
  ]);
});

it('拒绝未绑定、后台和被占用的任务，窗口失效立即撤权', async () => {
  const { start, editor, sender, runs, calls, sync } = setup();
  const a = await start('A', 'a');
  const run = (binding: TaskBinding) =>
    runs.run({
      binding,
      revision: 2,
      conversationId: 'one',
      collaboratorLimit: 5,
      document: { version: 2, variables: {}, children: [] },
      prompt: '查阅',
    });
  expect(await run(a.binding)).toMatchObject({ status: 'failed' });
  expect(await run({ ...a.binding, taskId: 'other' })).toMatchObject({
    status: 'failed',
  });
  runs.stop(a.binding);
  sync('B');
  expect(await run(a.binding)).toMatchObject({ status: 'failed' });
  expect(calls).toHaveLength(1);
  const b = await start('B', 'b');
  editor.detach(sender);
  expect(b.revoked()).toBe(true);
  expect(await b.result).toEqual({ status: 'stopped' });
  await expect(b.task.read()).rejects.toThrow('TASK_INACTIVE');
});

it('主进程挂起后先到达的工具或进程事件不能重新激活过期授权', async () => {
  const { start, editor, sender } = setup();
  const a = await start('A', 'a');
  const b = await start('B', 'b');
  vi.setSystemTime(Date.now() + 300_000);
  a.task.onActivity();
  b.request.onActivity();
  expect(editor.tasks.canPublish(sender, a.binding)).toBe(false);
  expect(editor.tasks.canPublish(sender, b.binding)).toBe(false);
  expect(await a.result).toMatchObject({ status: 'timeout' });
  expect(await b.result).toMatchObject({ status: 'timeout' });
});
