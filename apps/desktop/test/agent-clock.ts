import { createEditorSession } from '@design-ai/editor-core';
import { createDesignBatchSubmitter } from '@design-ai/design-tools';
import type { DesignDocument } from '@design-ai/design-schema';
import { startMcpServer } from '@design-ai/mcp-server';
import { expect, onTestFinished, vi } from 'vitest';
import type { DesignCodexRequest } from '../src/electron-main/codex-provider';
import { AgentRuns } from '../src/electron-main/mcp/agent';
import { McpEditor } from '../src/electron-main/mcp/editor';
import {
  EDITOR_REQUEST,
  type EditorRequest,
} from '../src/electron-preload/editor';

import { TASK_REQUEST, type TaskRequest } from '../src/electron-preload/tasks';

export async function startAgentClock(
  document: DesignDocument = { version: 2, variables: {}, children: [] },
  collaboratorLimit = 2,
  beforePublish?: () => Promise<void>,
  afterCommit?: () => Promise<void>,
) {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const server = await startMcpServer({ preferredPort: 0 });
  let closing: Promise<void> | undefined;
  const closeServer = () => (closing ??= server.close());
  const editor = new McpEditor();
  const binding = {
    documentId: 'order',
    sessionId: 'session',
    windowId: 'window',
    taskId: 'turn',
  };

  const session = createEditorSession(document);
  const lock = session.beginWriteTask()!;
  const writer = { ...binding, session, scope: 'document' as const };
  const submit = createDesignBatchSubmitter(
    writer,
    () => (session.canWrite(lock.writer) ? writer : undefined),
    undefined,
    {
      writer: lock.writer,
      async beforePublish(assignmentId) {
        const target = { ...binding, assignmentId };
        if (!editor.tasks.canPublish(sender, target)) return false;
        await beforePublish?.();
        return editor.tasks.canPublish(sender, target);
      },
    },
  );
  const sender = {
    send(channel: string, request: EditorRequest | TaskRequest) {
      if (channel === TASK_REQUEST && request.command === 'batch-design') {
        const { operations, repair, assignment } = request.payload;
        void submit({ operations }, repair, assignment).then(async (batch) => {
          if (batch.success) await afterCommit?.();
          editor.tasks.receive(sender, {
            command: request.command,
            requestId: request.requestId,
            ...binding,
            binding,
            revision: batch.revision,
            batch,
          });
        });
      }
      if (channel === EDITOR_REQUEST && request.command === 'read-session') {
        const { document, revision } = session.getSnapshot();
        editor.receive(sender, {
          ...request,
          result: {
            document,
            revision,
            selection: [],
            isActive: true,
            task: { status: 'running' },
          },
        });
      }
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
    revision: lock.startRevision,
    prompt: '绘制订单列表和筛选区',
  });
  onTestFinished(async () => {
    runs.stop(binding);
    for (const process of processes) process.done.resolve('结束');
    await runs.close();
    lock.finish();
    vi.useRealTimers();
    await closeServer();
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
    snapshot: () => session.getSnapshot(),
    closeServer,
    release: () => runs.release(binding.sessionId, 'stopped'),
    canPublish: (assignmentId?: string) =>
      editor.tasks.canPublish(sender, { ...binding, assignmentId }),
    stop: () => runs.stop(binding),
  };
}
