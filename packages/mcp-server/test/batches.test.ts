import { expect, it } from 'vitest';
import { WriteResultUnknown } from '../src';
import { batchFixture, card } from './batch-fixture';

it('首次响应丢失后重发原批次，仍只创建一张卡片并返回首次引用和版本', async () => {
  const { batch, session } = await batchFixture();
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
  const { batch, session } = await batchFixture();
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

it('空操作批次保留参数错误和原版本，修正操作必须换新 ID', async () => {
  const { batch } = await batchFixture();
  const failure = await batch('empty', []);
  expect(failure).toMatchObject({
    success: false,
    revision: 0,
    error: { code: 'INVALID_OPERATION', path: '$.operations' },
  });
  expect(await batch('empty')).toMatchObject({
    success: false,
    error: { code: 'BATCH_ID_CONFLICT' },
  });
  expect(await batch('corrected')).toMatchObject({
    success: true,
    revision: 1,
  });
  expect(await batch('empty', [])).toEqual(failure);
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
  const { batch, call, begin, session } = await batchFixture(async () => {
    if (session.getSnapshot().revision !== 1) return;
    notify();
    await response;
    throw new WriteResultUnknown('BATCH_RESULT_UNKNOWN');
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
  const { batch, session } = await batchFixture();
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
  const { batch, taskId, session } = await batchFixture();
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
