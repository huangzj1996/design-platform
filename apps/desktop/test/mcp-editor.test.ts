import { afterEach, expect, it, vi } from 'vitest';
import { McpEditor } from '../src/electron-main/mcp/editor';
import type {
  EditorRequest,
  RenameRequest,
} from '../src/electron-preload/editor';
import type { TaskRequest } from '../src/electron-preload/tasks';

afterEach(() => {
  vi.useRealTimers();
});

const filePath = 'a.json';
const tab = { filePath, documentId: 'tab', sessionId: 'session' };
const workspace = { windowId: 'window', tabs: [tab] };
const snapshot = {
  document: { version: 2 as const, children: [], variables: {} },
  revision: 2,
  selection: [],
  isActive: true,
  task: { status: 'idle' as const },
};

it('磁盘改名进行中超时，明确报告结果未定，迟到提交仍同步同一会话', async () => {
  vi.useFakeTimers();
  const editor = new McpEditor();
  const requests: RenameRequest[] = [];
  const sender = {
    send: (_: string, request: RenameRequest) => requests.push(request),
  };
  editor.attach(sender);
  editor.sync(sender, workspace);
  const disk = Promise.withResolvers<void>();
  const renamed = editor.withRename(filePath, 'b.json', () => disk.promise);
  const { requestId } = requests[0];
  const committing = editor.renames.commit(sender, requestId);
  const timeout = expect(renamed).rejects.toMatchObject({
    code: 'RENAME_RESULT_UNKNOWN',
  });
  await vi.advanceTimersByTimeAsync(15_000);
  await timeout;
  disk.resolve();
  expect(await committing).toBe(true);
  editor.sync(sender, { ...workspace, tabs: [{ ...tab, filePath: 'b.json' }] });
  editor.renames.receive(sender, requestId, true);
  expect(editor.paths()).toEqual(['b.json']);
  expect(await editor.renames.commit(sender, requestId)).toBe(false);
});

it('磁盘提交后，同一会话同步的新路径可确认已改名，即使回执丢失', async () => {
  vi.useFakeTimers();
  const editor = new McpEditor();
  const requests: RenameRequest[] = [];
  const sender = {
    send: (_: string, request: RenameRequest) => requests.push(request),
  };
  editor.attach(sender);
  editor.sync(sender, workspace);
  const renamed = editor.withRename(filePath, 'b.json', async () => {});
  const { requestId } = requests[0];
  expect(await editor.renames.commit(sender, requestId)).toBe(true);
  editor.sync(sender, { ...workspace, tabs: [{ ...tab, filePath: 'b.json' }] });
  const result = expect(renamed).resolves.toBeUndefined();
  vi.advanceTimersByTime(15_000);
  await result;
});

it('发布前重新检查任务所属窗口、会话和当前授权', async () => {
  const editor = new McpEditor();
  const requests: TaskRequest[] = [];
  const sender = {
    send: (_channel: string, request: TaskRequest) => requests.push(request),
  };
  editor.attach(sender);
  editor.sync(sender, workspace);
  let writable = true;
  const taskId = 'check';
  const starting = editor.tasks.begin(
    { filePath, taskId, scope: 'document', clientName: '设计工具' },
    async () => snapshot.document,
    () => {},
    () => writable,
  );
  const binding = { ...tab, taskId, windowId: workspace.windowId };
  editor.sync(sender, { ...workspace, tabs: [binding] });
  editor.tasks.receive(sender, { ...requests[0], binding, revision: 0 });
  await starting;
  expect(editor.tasks.canPublish(sender, binding)).toBe(true);
  expect(editor.tasks.canPublish({ ...sender }, binding)).toBe(false);
  expect(
    editor.tasks.canPublish(sender, { ...binding, sessionId: 'other' }),
  ).toBe(false);
  writable = false;
  expect(editor.tasks.canPublish(sender, binding)).toBe(false);
});

it('批次响应超时后报告结果未定，取消原写入资格且不重放', async () => {
  vi.useFakeTimers();
  const editor = new McpEditor();
  const requests: TaskRequest[] = [];
  const sender = {
    send: (_channel: string, request: TaskRequest) => requests.push(request),
  };
  editor.attach(sender);
  editor.sync(sender, workspace);
  let finished = false;
  const taskId = 'batch-timeout';
  const starting = editor.tasks.begin(
    { filePath, taskId, scope: 'document', clientName: '设计工具' },
    async () => snapshot.document,
    () => {
      finished = true;
    },
    () => true,
  );
  const binding = { ...tab, taskId, windowId: workspace.windowId };
  editor.sync(sender, { ...workspace, tabs: [binding] });
  editor.tasks.receive(sender, { ...requests[0], binding, revision: 0 });
  const session = await starting;
  const expired = expect(
    session.submit([{ type: 'delete', id: 'a' }]),
  ).rejects.toMatchObject({ code: 'BATCH_RESULT_UNKNOWN' });
  await vi.advanceTimersByTimeAsync(30_000);
  await expired;
  expect(finished).toBe(true);
  editor.tasks.receive(sender, { ...requests[1], binding, revision: 1 });
  await expect(session.submit([{ type: 'delete', id: 'a' }])).rejects.toThrow(
    'TASK_INACTIVE',
  );
  expect(requests.map(({ command }) => command)).toEqual([
    'begin-task',
    'batch-design',
    'end-task',
  ]);
});

it('会话被替换或窗口失效时立即拒绝等待中的读取', async () => {
  const editor = new McpEditor();
  const sender = { send: vi.fn() };
  editor.attach(sender);
  editor.sync(sender, workspace);
  const previous = editor.readSession(filePath);
  editor.sync(sender, { ...workspace, tabs: [{ ...tab, sessionId: 'new' }] });
  await expect(previous).rejects.toThrow('失效');
  const active = editor.readSession(filePath);
  editor.detach(sender);
  await expect(active).rejects.toThrow('失效');
});

it('独立请求超时后丢弃迟到响应、错误窗口和不同会话的响应', async () => {
  vi.useFakeTimers();
  const editor = new McpEditor();
  const requests: EditorRequest[] = [];
  const sender = {
    send: (_channel: string, request: EditorRequest) => requests.push(request),
  };
  editor.attach(sender);
  editor.sync(sender, workspace);
  const expired = expect(editor.readSession(filePath)).rejects.toThrow('超时');
  await vi.advanceTimersByTimeAsync(30_000);
  await expired;
  const next = editor.readSession(filePath);
  const [first, second] = requests;
  expect(second.requestId).not.toBe(first.requestId);
  const wrong = { ...snapshot, revision: 1 };
  editor.receive(sender, { ...first, result: wrong });
  editor.receive({ ...sender }, { ...second, result: wrong });
  editor.receive(sender, {
    ...second,
    payload: { ...second.payload, sessionId: 'old' },
    result: wrong,
  });
  editor.receive(sender, { ...second, result: snapshot });
  expect(await next).toEqual(snapshot);
});

it('等待上锁时原会话失效即拒绝，迟到的成功响应不能绑定新会话', async () => {
  vi.useFakeTimers();
  const editor = new McpEditor();
  const requests: TaskRequest[] = [];
  const sender = {
    send: (_channel: string, request: TaskRequest) => requests.push(request),
  };
  editor.attach(sender);
  editor.sync(sender, workspace);
  const begin = (taskId: string) =>
    editor.tasks.begin(
      { filePath, taskId, scope: 'document', clientName: '设计工具' },
      async () => snapshot.document,
      () => {},
      () => true,
    );
  const previous = begin('old');
  const replacement = { ...tab, sessionId: 'replacement' };
  editor.sync(sender, { ...workspace, tabs: [replacement] });
  await expect(previous).rejects.toThrow('TASK_INACTIVE');
  const next = begin('new');
  const [first, second] = requests;
  const binding = {
    ...replacement,
    taskId: 'new',
    windowId: workspace.windowId,
  };
  editor.sync(sender, { ...workspace, tabs: [binding] });
  editor.tasks.receive(sender, {
    ...first,
    binding: { ...binding, taskId: 'old', sessionId: tab.sessionId },
    revision: 1,
  });
  editor.tasks.receive(sender, { ...second, binding, revision: 2 });
  expect((await next).revision).toBe(2);
});
