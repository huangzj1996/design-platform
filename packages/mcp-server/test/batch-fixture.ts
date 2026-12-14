import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import { createDesignBatchSubmitter } from '@design-ai/design-tools';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { onTestFinished } from 'vitest';
import { McpAccess, startMcpServer } from '../src';

export const card = {
  type: 'insert',
  ref: 'card',
  parentId: null,
  element: { type: 'frame', name: '登录卡片', width: 320, height: 180 },
};

export async function batchFixture(afterCommit?: () => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), 'batch-'));
  onTestFinished(() => rm(root, { force: true, recursive: true }));
  const access = new McpAccess();
  const { id, token } = access.createClient('设计工具');
  access.grant(id, root, 'read-write');
  access.setEnabled(true);
  const session = createEditorSession(createBlankDocument());
  const service = await startMcpServer({
    preferredPort: 0,
    access,
    async beginTask({ taskId }, _load, onFinish) {
      const task = session.beginWriteTask(onFinish)!;
      const binding = {
        windowId: 'window',
        sessionId: 'session',
        taskId,
        session,
        scope: 'document' as const,
      };
      const submit = createDesignBatchSubmitter(
        binding,
        () => binding,
        undefined,
        { writer: task.writer },
      );
      return {
        revision: task.startRevision,
        async submit(operations) {
          const result = await submit({ operations });
          if (result.success) await afterCommit?.();
          return result;
        },
        async end() {
          task.finish();
        },
      };
    },
  });
  onTestFinished(() => service.close());
  const client = new Client({ name: 'batch', version: '1' });
  onTestFinished(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(new URL(service.address), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  );
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args }))
      .structuredContent as Record<string, unknown>;
  const directoryId = access.settings().clients[0].directories[0].id;
  const { documentId } = await call('create_document', {
    directoryId,
    name: '登录',
  });
  const begin = async () =>
    (await call('begin_task', { documentId, scope: 'document' }))
      .taskId as string;
  const taskId = await begin();
  const batch = (batchId: string, operations: unknown[] = [card]) =>
    call('batch_design', { taskId, batchId, operations });
  return { batch, call, begin, taskId, session, service, token };
}
