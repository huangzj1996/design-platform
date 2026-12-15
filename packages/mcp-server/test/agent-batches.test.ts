import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import { expect, it, onTestFinished, vi } from 'vitest';
import { startMcpServer, WriteResultUnknown } from '../src';
import { connectAgent, deferred, type agentTask } from './agent-fixture';
import { card } from './batch-fixture';

async function run(options?: Parameters<typeof agentTask>[1]) {
  const service = await startMcpServer({ preferredPort: 0 });
  onTestFinished(() => service.close());
  return connectAgent(service, '登录', options);
}

it('失败批次保留之前的卡片和诊断，换 ID 修正后重试旧批次仍返回原版本和引用', async () => {
  const { batch, editor } = await run();
  const created = await batch('create');
  const [original] = editor.getSnapshot().document.children;
  const { id } = original;
  expect(created).toMatchObject({
    success: true,
    revision: 1,
    references: { card: id },
  });
  const update = { type: 'update', id, properties: { cornerRadius: 12 } };
  const invalid = [
    [{ type: 'delete', id: '@missing' }, 'INVALID_REFERENCE'],
    [{ type: 'update', id, properties: { id: 'new' } }, 'INVALID_OPERATION'],
    [
      { ...card, element: { ...card.element, width: '$missing' } },
      'INVALID_DOCUMENT',
    ],
    [{ type: 'unknown' }, 'INVALID_OPERATION'],
  ] as const;
  const failed = [];
  for (const [i, [step, code]] of invalid.entries()) {
    const operations = [update, step];
    const batchId = 'broken' + i;
    const failure = await batch(batchId, operations);
    expect(failure).toMatchObject({
      success: false,
      revision: 1,
      error: {
        code,
        operationIndex: 1,
        path: expect.stringContaining('$.operations[1]'),
      },
    });
    expect(editor.getSnapshot().document.children).toEqual([original]);
    failed.push({ batchId, operations, failure });
  }
  expect(await batch('broken0', [update])).toMatchObject({
    error: { code: 'BATCH_ID_CONFLICT' },
  });
  expect(await batch('corrected', [update])).toMatchObject({
    success: true,
    revision: 2,
  });
  expect(await batch('create')).toEqual(created);
  for (const { batchId, operations, failure } of failed)
    expect(await batch(batchId, operations)).toEqual(failure);
  expect(editor.getSnapshot().document.children).toEqual([
    { ...original, cornerRadius: 12 },
  ]);
});

it('同批次并发重试共用一次提交，结果未知时不重放已写入的操作', async () => {
  const committed = deferred();
  const reply = deferred();
  let publications = 0;
  const { batch, editor } = await run({
    afterCommit: async () => {
      publications++;
      committed.resolve();
      await reply.promise;
      throw new WriteResultUnknown('BATCH_RESULT_UNKNOWN');
    },
  });
  const first = batch('lost');
  await committed.promise;
  const retry = batch('lost');
  const conflict = await batch('lost', []);
  reply.resolve();
  expect(conflict).toMatchObject({ error: { code: 'BATCH_ID_CONFLICT' } });
  const unknown = { success: false, error: { code: 'BATCH_RESULT_UNKNOWN' } };
  expect(await Promise.all([first, retry])).toMatchObject([unknown, unknown]);
  expect(await batch('lost')).toMatchObject(unknown);
  expect(editor.getSnapshot().document.children).toHaveLength(1);
  expect(publications).toBe(1);
});

it('预备后版本发生变化，重读后新 ID 提交只添加一张卡片', async () => {
  const editor = createEditorSession(createBlankDocument());
  const { batch, call } = await run({
    editor,
    async beforePublish(writer) {
      if (editor.getSnapshot().revision === 0)
        editor.dispatch({
          type: 'replace-document',
          writer,
          document: {
            ...createBlankDocument(),
            children: [{ ...card.element, type: 'frame', id: 'original' }],
          },
        });
    },
  });
  const stale = await batch('stale');
  expect(stale).toMatchObject({
    success: false,
    revision: 0,
    error: { code: 'STALE_REVISION' },
  });
  expect((await call('get_editor_state')).structuredContent).toMatchObject({
    revision: 1,
    topLevelElements: [{ id: 'original' }],
  });
  expect(await batch('fresh')).toMatchObject({ success: true, revision: 2 });
  expect(await batch('stale')).toEqual(stale);
  expect(editor.getSnapshot().document.children).toHaveLength(2);
});

it('按内部参数字节数、操作数及包含复制后代的新增元素数限制整批，允许拆分重试', async () => {
  const { batch, editor } = await run();
  const large = [{ ...card, element: { ...card.element } }];
  large[0].element.name += 'x'.repeat(
    512 * 1024 -
      Buffer.byteLength(JSON.stringify({ batchId: 'size', operations: large })),
  );
  const subtree = (n: number) => ({
    ...card,
    element: {
      ...card.element,
      children: Array.from({ length: n }, () => ({
        type: 'rectangle',
        width: 1,
        height: 1,
      })),
    },
  });
  const copy = { type: 'copy', id: '@card', parentId: null };
  for (const [batchId, operations] of [
    ['extra', large],
    [
      'count',
      Array.from({ length: 101 }, (_, i) => ({ ...card, ref: 'card' + i })),
    ],
    ['children', [subtree(500)]],
    ['copy', [subtree(250), copy]],
  ] as const) {
    expect(await batch(batchId, [...operations])).toMatchObject({
      success: false,
      revision: 0,
      error: { code: 'BATCH_LIMIT_EXCEEDED' },
    });
    expect(editor.getSnapshot().document.children).toEqual([]);
  }
  expect(await batch('size', large)).toMatchObject({
    success: true,
    revision: 1,
  });
  expect(await batch('split', [subtree(249), copy])).toMatchObject({
    success: true,
    revision: 2,
    summary: { created: 500 },
  });
  expect(await batch('last')).toMatchObject({ success: true, revision: 3 });
});

it('停止后旧轮已预备和排队的操作都不能覆盖下一轮修改', async () => {
  const service = await startMcpServer({ preferredPort: 0 });
  onTestFinished(() => service.close());
  const entered = deferred();
  const release = deferred();
  const previous = await connectAgent(service, 'A', {
    async beforePublish() {
      entered.resolve();
      await release.promise;
    },
  });
  const first = previous.batch('first');
  await entered.promise;
  const queued = previous.batch('queued');
  await vi.waitFor(() => expect(previous.activity()).toBe(2));
  previous.revoke();
  await previous.task.session.end();
  const current = await connectAgent(service, 'A', { editor: previous.editor });
  expect(await current.batch('first')).toMatchObject({
    success: true,
    revision: 1,
  });
  release.resolve();
  for (const response of await Promise.all([first, queued]))
    expect(response).toMatchObject({
      success: false,
      error: { code: 'TASK_INACTIVE' },
    });
  expect(previous.editor.getSnapshot().revision).toBe(1);
  expect(previous.editor.canWrite()).toBe(false);
});

it('删除选中元素后继续在顶层插入，复制并跨画框移动时只改变指定元素', async () => {
  const editor = createEditorSession({
    ...createBlankDocument(),
    children: [{ ...card.element, type: 'frame', id: 'old' }],
  });
  editor.dispatch({ type: 'select', elementIds: ['old'] });
  const { batch, call } = await run({ editor });
  expect(await batch('remove', [{ type: 'delete', id: 'old' }])).toMatchObject({
    success: true,
  });
  const title = { type: 'text', textStyle: { content: '登录' } };
  const create = await batch('new', [
    card,
    { type: 'insert', parentId: '@card', element: title, ref: 'title' },
    { ...card, ref: 'other', element: { ...card.element, name: '注册卡片' } },
  ]);
  expect(create).toMatchObject({
    success: true,
    revision: 2,
    references: {
      card: expect.any(String),
      other: expect.any(String),
      title: expect.any(String),
    },
  });
  const { references: ids } = create as { references: Record<string, string> };
  expect(
    await batch('move', [
      { type: 'copy', id: ids.title, ref: 'copy', parentId: ids.card },
      { type: 'move', id: '@copy', parentId: ids.other },
      {
        type: 'replace',
        id: '@copy',
        element: { ...title, textStyle: { content: '注册' } },
      },
      { type: 'update', id: ids.other, properties: { cornerRadius: 12 } },
    ]),
  ).toMatchObject({ success: true, revision: 3 });
  expect(
    (await call('batch_get', { elementIds: [ids.card, ids.other] }))
      .structuredContent,
  ).toMatchObject({
    elements: [
      {
        id: ids.card,
        children: [{ id: ids.title, textStyle: { content: '登录' } }],
      },
      {
        id: ids.other,
        cornerRadius: 12,
        children: [{ textStyle: { content: '注册' } }],
      },
    ],
  });
});
