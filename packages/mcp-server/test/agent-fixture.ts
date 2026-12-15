import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import { createDesignBatchSubmitter } from '@design-ai/design-tools';
import { onTestFinished } from 'vitest';
import type { AgentTask, startMcpServer } from '../src';
import { connectClient } from './client-fixture';
import { card } from './batch-fixture';

export function agentTask(
  name = '登录',
  {
    editor = createEditorSession(createBlankDocument()),
    beforePublish,
    afterCommit,
    onTool,
    review,
  }: {
    editor?: ReturnType<typeof createEditorSession>;
    beforePublish?: (writer: symbol) => Promise<void>;
    afterCommit?: () => Promise<void>;
    onTool?: AgentTask['onTool'];
    review?: AgentTask['review'];
  } = {},
) {
  const lock = editor.beginWriteTask();
  if (!lock) throw new Error('DOCUMENT_BUSY');
  const taskId = randomUUID();
  const binding = {
    windowId: 'window',
    sessionId: randomUUID(),
    taskId,
    session: editor,
    maxCreatedPerBatch: 500,
    scope: 'document' as const,
  };
  let activity = 0;
  const submit = createDesignBatchSubmitter(
    binding,
    () => (editor.canWrite(lock.writer) ? binding : undefined),
    undefined,
    {
      writer: lock.writer,
      beforePublish: beforePublish && (() => beforePublish(lock.writer)),
    },
  );
  const task: AgentTask = {
    review,
    onTool,
    taskId,
    session: {
      revision: lock.startRevision,
      async submit(operations, repair) {
        const response = await submit({ operations }, repair);
        if (response.success) await afterCommit?.();
        return response;
      },
      async end() {
        lock.finish();
      },
    },
    async read() {
      const { document, revision, selectedElementIds } = editor.getSnapshot();
      return {
        document,
        revision,
        selection: selectedElementIds,
        isActive: false,
        task: { status: 'running' },
        filePath: path.join(tmpdir(), name + '.json'),
      };
    },
    isActive: () => editor.canWrite(lock.writer),
    onActivity: () => {
      activity++;
    },
  };
  return { task, editor, activity: () => activity };
}

export async function connectAgent(
  service: Awaited<ReturnType<typeof startMcpServer>>,
  ...args: Parameters<typeof agentTask>
) {
  const scope = agentTask(...args);
  const grant = service.issueAgent(scope.task);
  const client = await connectClient(service.address, grant.token, 'agent');
  onTestFinished(async () => {
    grant.revoke();
    await scope.task.session.end();
    await client.close();
  });
  const call = (name: string, input: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: input });
  const batch = async (batchId: string, operations: unknown[] = [card]) =>
    (await call('batch_design', { batchId, operations })).structuredContent;
  return { ...scope, ...grant, client, call, batch };
}

export function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
