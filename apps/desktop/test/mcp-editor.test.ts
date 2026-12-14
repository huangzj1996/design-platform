import { afterEach, expect, it, vi } from 'vitest';
import { McpEditor } from '../src/electron-main/mcp/editor';
import type { EditorRequest } from '../src/electron-preload/editor';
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
