import { createBlankDocument } from '@design-ai/editor-core';
import { expect, it } from 'vitest';
import {
  applyOpenResult,
  applySaveFailure,
  createEditorBatchSubmitter,
  documentOf,
  initialEditorState,
  selectElement,
} from '../src/electron-render/editor-state';
const card = {
  type: 'insert',
  ref: 'card',
  parentId: null,
  element: {
    type: 'frame',
    name: '登录卡片',
    width: 360,
    height: 180,
    layout: 'vertical',
    padding: 24,
  },
};
const title = {
  type: 'insert',
  ref: 'title',
  parentId: '@card',
  element: {
    type: 'text',
    name: '标题',
    textStyle: { content: '欢迎回来', fontSize: 24 },
  },
};

it('schedules only committed snapshots for autosave and keeps disk failures separate from batch retries', async () => {
  let state = applyOpenResult(initialEditorState, {
    status: 'opened',
    filePath: '/designs/login.json',
    document: createBlankDocument(),
  });
  const { session } = state;
  if (!session) throw new Error('Expected an open document');
  const task = {
    windowId: 'main',
    sessionId: 'login',
    taskId: 'round',
    scope: 'document' as const,
    session,
  };
  const submit = createEditorBatchSubmitter(
    task,
    () => task,
    (update) => {
      state = update(state);
    },
  );
  const missing = await submit({
    operations: [card, { ...title, parentId: '@missing' }],
  });
  expect(missing).toMatchObject({
    success: false,
    revision: 0,
    error: {
      code: 'INVALID_REFERENCE',
      operationIndex: 1,
      path: '$.operations[1].parentId',
    },
  });
  expect(state).toMatchObject({ dirty: false, editVersion: 0 });
  expect(documentOf(state)?.children).toEqual([]);
  expect(session.canUndo()).toBe(false);

  const first = await submit({ operations: [card, title] });
  if (!first.success) throw new Error('Expected the login card');
  expect(first).toMatchObject({
    revision: 1,
    summary: { created: 2, updated: 0, deleted: 0 },
  });
  const { card: frame, title: id } = first.references;
  expect(state).toMatchObject({ dirty: true, editVersion: 1 });
  state = selectElement(state, id);
  const pending = state;
  const update = {
    type: 'update',
    id,
    properties: { textStyle: { content: '登录' } },
  };
  expect(
    await submit({
      operations: [update, { type: 'move', id: frame, parentId: frame }],
    }),
  ).toStrictEqual({
    success: false,
    revision: 1,
    error: {
      code: 'INVALID_PARENT',
      operationIndex: 1,
      path: '$.operations[1].parentId',
      message: expect.any(String),
    },
  });
  expect(state).toBe(pending);
  expect(session.getSnapshot()).toBe(pending.snapshot);
  expect(documentOf(state)?.children).toMatchObject([
    { id: frame, children: [{ id, textStyle: title.element.textStyle }] },
  ]);

  state = applySaveFailure(state, [
    { code: 'save_failed', path: '$', message: '磁盘写入失败' },
  ]);
  expect(await submit({ operations: [update] })).toMatchObject({
    success: true,
    revision: 2,
    summary: { created: 0, updated: 1, deleted: 0 },
  });
  expect(state).toMatchObject({
    dirty: true,
    editVersion: 2,
    saveStatus: 'error',
    snapshot: { selectedElementIds: [id] },
  });
  expect(documentOf(state)?.children).toMatchObject([
    { children: [{ textStyle: { content: '登录', fontSize: 24 } }] },
  ]);

  const savedContent = state;
  expect(await submit({ operations: [update] })).toMatchObject({
    success: true,
    revision: 2,
    summary: { created: 0, updated: 0, deleted: 0 },
  });
  expect(state).toBe(savedContent);
});
