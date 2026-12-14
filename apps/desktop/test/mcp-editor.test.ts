import { afterEach, expect, it, vi } from 'vitest';
import { McpEditor } from '../src/electron-main/mcp/editor';
import type { EditorRequest } from '../src/electron-preload/editor';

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
