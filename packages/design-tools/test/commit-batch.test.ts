import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import { expect, it } from 'vitest';
import { applyDesignOperationBatch, createDesignBatchSubmitter } from '../src';
import { card, title } from './login-card';

function bind(
  session: ReturnType<typeof createEditorSession>,
  beforePublish?: () => Promise<void>,
) {
  const task = {
    windowId: 'main',
    sessionId: 'draft',
    taskId: 'round',
    scope: 'document' as const,
    session,
  };
  return createDesignBatchSubmitter(task, () => task, undefined, {
    beforePublish,
  });
}

it('rejects unowned local writes while the session belongs to a task', async () => {
  const session = createEditorSession(createBlankDocument());
  const before = session.getSnapshot();
  const other = bind(session);
  const task = session.beginWriteTask()!;
  const busy = {
    success: false,
    revision: 0,
    error: { code: 'DOCUMENT_BUSY' },
  };
  expect(
    applyDesignOperationBatch(session, { operations: [card] }),
  ).toMatchObject(busy);
  expect(await other({ operations: [card] })).toMatchObject(busy);
  expect(session.getSnapshot()).toBe(before);
  task.finish();
});

it('publishes the complete login card once with the IDs returned for both references', async () => {
  const original = createBlankDocument();
  const session = createEditorSession(original);
  const published: unknown[] = [];
  session.subscribe(({ document }) => published.push(document));

  const submit = bind(session);
  const result = await submit({ operations: [card, title] });

  expect(result).toStrictEqual({
    success: true,
    revision: 1,
    references: { card: expect.any(String), title: expect.any(String) },
    summary: { created: 2, updated: 0, deleted: 0 },
  });
  if (!result.success) throw new Error(result.error.message);
  expect(result.references.card).not.toBe(result.references.title);
  expect(published).toStrictEqual([
    {
      ...createBlankDocument(),
      children: [
        {
          ...card.element,
          id: result.references.card,
          children: [{ ...title.element, id: result.references.title }],
        },
      ],
    },
  ]);
  expect(session.getSnapshot().revision).toBe(1);
  expect(original.children).toEqual([]);
});

it('rejects a stale candidate and starts the next queued batch from the newer revision', async () => {
  const session = createEditorSession(createBlankDocument());
  let pause!: () => void;
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => {
    pause = resolve;
  });
  const released = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const submit = bind(session, () => {
    pause();
    return released;
  });
  const stale = submit({ operations: [card, title] });
  const retry = submit({
    operations: [
      { type: 'update', id: 'existing', properties: { name: '保留' } },
    ],
  });
  await paused;
  session.dispatch({
    type: 'replace-document',
    document: {
      ...createBlankDocument(),
      children: [{ id: 'existing', type: 'frame', width: 100, height: 100 }],
    },
  });
  resume();
  expect(await stale).toStrictEqual({
    success: false,
    revision: 0,
    error: { code: 'STALE_REVISION', message: expect.any(String) },
  });
  expect(await retry).toMatchObject({
    success: true,
    revision: 2,
    summary: { created: 0, updated: 1, deleted: 0 },
  });
  expect(session.getSnapshot().document.children).toMatchObject([
    { id: 'existing', name: '保留' },
  ]);
});

it('preserves the last committed card and its save content when final v2 validation fails', async () => {
  const session = createEditorSession(createBlankDocument());
  const submit = bind(session);
  const first = await submit({ operations: [card, title] });
  if (!first.success) throw new Error(first.error.message);
  const before = session.getSnapshot();
  const parentId = first.references.card;
  const pendingSave = JSON.stringify(before.document);
  const published: unknown[] = [];
  session.subscribe(({ document }) => published.push(document));

  const result = await submit({
    operations: [
      { ...title, parentId },
      { ...card, parentId, element: { ...card.element, width: '$missing' } },
    ],
  });

  expect(result).toStrictEqual({
    success: false,
    revision: 1,
    error: {
      code: 'INVALID_DOCUMENT',
      operationIndex: 1,
      path: '$.operations[1].element.width',
      message: expect.any(String),
      diagnostics: [
        {
          code: 'missing_variable',
          path: '$.children[0].children[2].width',
          message: expect.any(String),
        },
      ],
    },
  });
  expect(published).toHaveLength(0);
  expect(session.getSnapshot()).toBe(before);
  expect(JSON.stringify(before.document)).toBe(pendingSave);
});

it.each([
  { windowId: 'other' },
  { sessionId: 'other' },
  { taskId: 'other' },
  { session: createEditorSession(createBlankDocument()) },
])(
  'rechecks the bound task before publication after a change to %j',
  async (change) => {
    const session = createEditorSession(createBlankDocument());
    const task = {
      windowId: 'main',
      sessionId: 'draft',
      taskId: 'round',
      scope: 'document' as const,
      session,
    };
    let current = task;
    const submit = createDesignBatchSubmitter(task, () => current);
    const before = session.getSnapshot();
    const pending = submit({ operations: [card, title] });
    await Promise.resolve();
    current = { ...task, ...change };
    expect(await pending).toMatchObject({
      success: false,
      revision: 0,
      error: { code: 'TASK_INACTIVE' },
    });
    expect(await submit({ operations: [card] })).toMatchObject({
      success: false,
      revision: 0,
      error: { code: 'TASK_INACTIVE' },
    });
    expect(session.getSnapshot()).toBe(before);
    expect(current.session.getSnapshot().revision).toBe(0);
    expect(session.canUndo()).toBe(false);
  },
);

it('rejects empty batches or binding overrides, and allows overlapping frames in a corrected batch', async () => {
  const session = createEditorSession(createBlankDocument());
  const submit = bind(session);
  for (const input of [
    { operations: [] },
    { operations: [card], scope: 'document' },
    { operations: [{ ...card, taskId: 'other' }] },
  ]) {
    expect(await submit(input)).toMatchObject({
      success: false,
      revision: 0,
      error: { code: 'INVALID_OPERATION' },
    });
  }
  expect(
    await submit({ operations: [card, { ...card, ref: 'other' }] }),
  ).toMatchObject({
    success: true,
    revision: 1,
    summary: { created: 2, updated: 0, deleted: 0 },
  });
});

it('counts each retained ID once, excludes passive shifts and removes all descendants', async () => {
  const session = createEditorSession(createBlankDocument());
  const submit = bind(session);
  const first = await submit({
    operations: [
      card,
      title,
      { ...card, ref: 'other' },
      { ...card, ref: 'last' },
    ],
  });
  if (!first.success) throw new Error(first.error.message);
  const { other, card: root } = first.references;
  const edits = await submit({
    operations: [
      { type: 'update', id: other, properties: { name: '第一次' } },
      { type: 'update', id: other, properties: { name: '第二次' } },
      { type: 'move', id: other, parentId: null },
      { type: 'delete', id: root },
    ],
  });
  expect(edits).toStrictEqual({
    success: true,
    revision: 2,
    references: {},
    summary: { created: 0, updated: 1, deleted: 2 },
  });
  expect(session.getSnapshot().document.children).toMatchObject([
    { id: first.references.last },
    { id: other, name: '第二次' },
  ]);
});

it('keeps the snapshot and redo history when an inserted subtree is removed again', async () => {
  const session = createEditorSession(createBlankDocument());
  const submit = bind(session);
  await submit({ operations: [card] });
  session.dispatch({ type: 'undo' });
  const before = session.getSnapshot();
  const result = await submit({
    operations: [card, title, { type: 'delete', id: '@card' }],
  });
  expect(result).toStrictEqual({
    success: true,
    revision: 2,
    references: {},
    summary: { created: 0, updated: 0, deleted: 0 },
  });
  expect(session.getSnapshot()).toBe(before);
  expect(session.canRedo()).toBe(true);
  expect(session.canUndo()).toBe(false);
});

it('locates the original field after subsequent edits and sibling insertions', async () => {
  const session = createEditorSession(createBlankDocument());
  const submit = bind(session);
  expect(
    await submit({
      operations: [
        card,
        title,
        {
          type: 'update',
          id: '@title',
          properties: { textStyle: { fontSize: '$missing' } },
        },
        {
          type: 'update',
          id: '@title',
          properties: { textStyle: { content: '登录' } },
        },
        { ...card, ref: 'other', index: 0 },
      ],
    }),
  ).toMatchObject({
    success: false,
    revision: 0,
    error: {
      code: 'INVALID_DOCUMENT',
      operationIndex: 2,
      path: '$.operations[2].properties.textStyle.fontSize',
      diagnostics: [
        {
          code: 'missing_variable',
          path: '$.children[1].children[0].textStyle.fontSize',
        },
      ],
    },
  });
});

it('retains a new save path set while a candidate is being prepared', async () => {
  const session = createEditorSession(createBlankDocument());
  const submit = bind(session);
  const committing = submit({ operations: [card] });
  await Promise.resolve();
  session.dispatch({
    type: 'set-document-path',
    filePath: '/designs/login.json',
  });
  expect(await committing).toMatchObject({ success: true, revision: 1 });
  expect(session.getSnapshot().document.filePath).toBe('/designs/login.json');
});

it('checks the complete v2 document even when the operations cancel and no field can be blamed', async () => {
  const session = createEditorSession({
    ...createBlankDocument(),
    children: [
      { type: 'frame', id: 'existing', width: '$missing', height: 40 },
    ],
  });
  const before = session.getSnapshot();
  const submit = bind(session);
  expect(
    await submit({ operations: [card, { type: 'delete', id: '@card' }] }),
  ).toStrictEqual({
    success: false,
    revision: 0,
    error: {
      code: 'INVALID_DOCUMENT',
      message: expect.any(String),
      diagnostics: [
        {
          code: 'missing_variable',
          path: '$.children[0].width',
          message: expect.any(String),
        },
      ],
    },
  });
  expect(session.getSnapshot()).toBe(before);
  expect(session.canUndo()).toBe(false);
});

it('links a missing text dimension to the change of sizing mode', async () => {
  const session = createEditorSession(createBlankDocument());
  const submit = bind(session);
  const first = await submit({ operations: [card, title] });
  if (!first.success) throw new Error(first.error.message);
  const before = session.getSnapshot();
  expect(
    await submit({
      operations: [
        {
          type: 'update',
          id: first.references.title,
          properties: { textStyle: { textGrowth: 'fixed-width' } },
        },
      ],
    }),
  ).toMatchObject({
    success: false,
    revision: 1,
    error: {
      code: 'INVALID_DOCUMENT',
      operationIndex: 0,
      path: '$.operations[0].properties.textStyle.textGrowth',
      diagnostics: [{ path: '$.children[0].children[0].textStyle.width' }],
    },
  });
  expect(session.getSnapshot()).toBe(before);
});
