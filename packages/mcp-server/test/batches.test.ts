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
import { expect, it, onTestFinished } from 'vitest';
import fc from 'fast-check';
import { McpAccess, startMcpServer } from '../src';

const card = {
  type: 'insert',
  ref: 'card',
  parentId: null,
  element: { type: 'frame', name: '登录卡片', width: 320, height: 180 },
};

async function fixture(afterCommit?: () => Promise<void>) {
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
  return { batch, call, begin, taskId, session };
}

it('首次响应丢失后重发原批次，仍只创建一张卡片并返回首次引用和版本', async () => {
  const { batch, session } = await fixture();
  await batch('first');
  const [inserted] = session.getSnapshot().document.children;
  const retry = await batch('first', [
    { parentId: null, ref: 'card', element: card.element, type: 'insert' },
  ]);
  expect(retry).toMatchObject({
    success: true,
    revision: 1,
    references: { card: inserted.id },
  });
  expect(session.getSnapshot().document.children).toEqual([inserted]);
});

it('失败批次只能用新 ID 修正，原 ID 保留之前的诊断和版本', async () => {
  const { batch, session } = await fixture();
  const broken = [{ type: 'delete', id: 'missing' }];
  const failure = await batch('initial', broken);
  expect(failure).toMatchObject({
    success: false,
    revision: 0,
    error: { code: 'ELEMENT_NOT_FOUND' },
  });
  expect(await batch('initial')).toMatchObject({
    success: false,
    error: { code: 'BATCH_ID_CONFLICT' },
  });
  expect(await batch('corrected')).toMatchObject({
    success: true,
    revision: 1,
  });
  expect(await batch('initial', broken)).toEqual(failure);
  expect(session.getSnapshot().revision).toBe(1);
});

it('随机交错新批次与并发重试，每个批次只生效一次，整轮只留下一个撤销步骤', async () => {
  const { batch, session, call, taskId } = await fixture();
  let round = 0;
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 2, maxLength: 8 }),
      async (ids) => {
        const prefix = String(++round) + '-';
        const before = session.getSnapshot().revision;
        const results = await Promise.all(
          [...ids, ids[0]].map((id) => batch(prefix + id)),
        );
        const unique = new Set(ids);
        for (const id of unique) {
          const initial = results[ids.indexOf(id)];
          expect(initial).toMatchObject({
            success: true,
            references: { card: expect.any(String) },
          });
          expect(await batch(prefix + id)).toEqual(initial);
        }
        expect(results.at(-1)).toEqual(results[0]);
        expect(session.getSnapshot().revision).toBe(before + unique.size);
        expect(session.getSnapshot().document.children).toHaveLength(
          before + unique.size,
        );
      },
    ),
    { numRuns: 8 },
  );
  await call('end_task', { taskId });
  session.dispatch({ type: 'undo' });
  expect(session.getSnapshot().document.children).toEqual([]);
  expect(session.canUndo()).toBe(false);
});

it('并发重试等待同一响应，提交后 IPC 超时不重放，下一轮可复用原 ID', async () => {
  let notify!: () => void;
  let expire!: () => void;
  const committed = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const response = new Promise<void>((resolve) => {
    expire = resolve;
  });
  const { batch, call, begin, session } = await fixture(async () => {
    if (session.getSnapshot().revision !== 1) return;
    notify();
    await response;
    throw new Error('BATCH_RESULT_UNKNOWN');
  });
  const first = batch('first');
  await committed;
  const retry = batch('first');
  const conflict = await batch('first', [{ type: 'delete', id: 'missing' }]);
  expire();
  expect(conflict).toMatchObject({ error: { code: 'BATCH_ID_CONFLICT' } });
  const unknown = { success: false, error: { code: 'BATCH_RESULT_UNKNOWN' } };
  expect(await Promise.all([first, retry])).toMatchObject([unknown, unknown]);
  expect(await batch('first')).toMatchObject({
    error: { code: 'TASK_INACTIVE' },
  });
  expect(session.getSnapshot().revision).toBe(1);
  expect(session.getSnapshot().document.children).toHaveLength(1);
  const taskId = await begin();
  expect(
    await call('batch_design', {
      taskId,
      batchId: 'first',
      operations: [card],
    }),
  ).toMatchObject({
    success: true,
    revision: 2,
  });
});

it('每批允许 100 条操作，多一条则整批拒绝并保留失败批次 ID', async () => {
  const { batch, session } = await fixture();
  const operations = Array.from({ length: 100 }, (_, i) => ({
    ...card,
    ref: 'card' + i,
  }));
  expect(await batch('over', [...operations, card])).toMatchObject({
    success: false,
    error: {
      code: 'BATCH_LIMIT_EXCEEDED',
      message: expect.stringContaining('100'),
    },
  });
  expect(session.getSnapshot().revision).toBe(0);
  expect(await batch('over', operations)).toMatchObject({
    error: { code: 'BATCH_ID_CONFLICT' },
  });
  expect(await batch('exact', operations)).toMatchObject({
    success: true,
    summary: { created: 100 },
  });
});

it('按完整工具入参的紧凑 JSON 计量 UTF-8 字节，允许 512 KB，超出一字节则拒绝', async () => {
  const { batch, taskId, session } = await fixture();
  const operations = [{ ...card, element: { ...card.element } }];
  const args = { batchId: 'size', taskId, operations };
  operations[0].element.name += 'x'.repeat(
    512 * 1024 - Buffer.byteLength(JSON.stringify(args)),
  );
  expect(await batch('size', operations)).toMatchObject({
    success: true,
    revision: 1,
  });
  operations[0].element.name += 'x';
  expect(await batch('over', operations)).toMatchObject({
    success: false,
    error: {
      code: 'BATCH_LIMIT_EXCEEDED',
      message: expect.stringContaining('512 KB'),
    },
  });
  expect(session.getSnapshot().revision).toBe(1);
});
