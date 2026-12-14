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

it('超过 100 条操作或 512 KB 时，重试保留各自首次失败时的版本', async () => {
  const { batch, taskId } = await batchFixture();
  const operations = Array.from({ length: 100 }, (_, i) => ({
    ...card,
    ref: 'card' + i,
  }));
  const tooMany = await batch('count', [...operations, card]);
  expect.soft(tooMany).toMatchObject({
    success: false,
    revision: 0,
    error: {
      code: 'BATCH_LIMIT_EXCEEDED',
      message: expect.stringContaining('100'),
    },
  });
  expect(await batch('count', operations)).toMatchObject({
    error: { code: 'BATCH_ID_CONFLICT' },
  });
  expect(await batch('exact', operations)).toMatchObject({
    success: true,
    revision: 1,
    summary: { created: 100 },
  });

  const large = [{ ...card, element: { ...card.element } }];
  const args = { batchId: 'size', taskId, operations: large };
  large[0].element.name += 'x'.repeat(
    512 * 1024 - Buffer.byteLength(JSON.stringify(args)),
  );
  // The extra byte is in the batch ID, outside the operations array.
  const tooLarge = await batch('extra', large);
  expect.soft(tooLarge).toMatchObject({
    success: false,
    revision: 1,
    error: {
      code: 'BATCH_LIMIT_EXCEEDED',
      message: expect.stringContaining('512 KB'),
    },
  });
  expect(await batch('size', large)).toMatchObject({
    success: true,
    revision: 2,
  });
  expect(await batch('count', [...operations, card])).toEqual(tooMany);
  expect(await batch('extra', large)).toEqual(tooLarge);
});
