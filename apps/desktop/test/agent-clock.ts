import { startMcpServer } from '@design-ai/mcp-server';
import { expect, onTestFinished, vi } from 'vitest';
import type { DesignCodexRequest } from '../src/electron-main/codex-provider';
import { AgentRuns } from '../src/electron-main/mcp/agent';
import { McpEditor } from '../src/electron-main/mcp/editor';
import {
  EDITOR_REQUEST,
  type EditorRequest,
} from '../src/electron-preload/editor';

import type { DesignDocument } from '@design-ai/design-schema';

export async function startAgentClock(
  document: DesignDocument = { version: 2, variables: {}, children: [] },
  collaboratorLimit = 2,
) {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const server = await startMcpServer({ preferredPort: 0 });
  const editor = new McpEditor();
  const binding = {
    documentId: 'order',
    sessionId: 'session',
    windowId: 'window',
    taskId: 'turn',
  };

  const sender = {
    send(channel: string, request: EditorRequest) {
      if (channel === EDITOR_REQUEST)
        editor.receive(sender, {
          ...request,
          result: {
            document,
            revision: 1,
            selection: [],
            isActive: true,
            task: { status: 'running' },
          },
        });
    },
  };
  editor.attach(sender);
  editor.sync(sender, {
    activeTabId: binding.documentId,
    windowId: binding.windowId,
    tabs: [{ ...binding, filePath: 'order.json', agent: true }],
  });
  const processes: (DesignCodexRequest & {
    done: ReturnType<typeof Promise.withResolvers<string>>;
  })[] = [];
  const runs = new AgentRuns(
    editor,
    sender,
    Promise.resolve(server),
    (request) => {
      const done = Promise.withResolvers<string>();
      processes.push({ ...request, done });
      return done.promise;
    },
  );
  const result = runs.run({
    binding,
    document,
    collaboratorLimit,
    conversationId: 'one',
    revision: 1,
    prompt: '绘制订单列表和筛选区',
  });
  onTestFinished(async () => {
    runs.stop(binding);
    for (const process of processes) process.done.resolve('结束');
    await runs.close();
    vi.useRealTimers();
    await server.close();
  });
  await vi.advanceTimersByTimeAsync(0);
  async function request(index: number, name: string, args = {}) {
    return fetch(server.address, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + processes[index].token,
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
  }
  async function call(index: number, name: string, args = {}) {
    const response = await request(index, name, args);
    expect(response.status).toBe(200);
    const { result } = (await response.json()) as {
      result: { isError?: boolean; structuredContent: Record<string, unknown> };
    };
    expect(result.isError).toBeFalsy();
    return result.structuredContent;
  }
  const delegate = async (task: string) =>
    (
      await call(0, 'delegate_task', {
        task,
        context: '核对最新内容',
        brief: '简约',
        scope: { insertAtRoot: true },
      })
    ).subtaskId;
  const receive = (subtaskId: unknown) =>
    call(0, 'receive_results', { subtaskId, waitMs: 0 });
  return {
    request,
    call,
    delegate,
    receive,
    processes,
    result,
    stop: () => runs.stop(binding),
  };
}
