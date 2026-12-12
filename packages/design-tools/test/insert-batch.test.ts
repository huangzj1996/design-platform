import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import { expect, it } from 'vitest';
import { applyInsertBatch, type ElementInput } from '../src';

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

it('publishes the complete login card once with the IDs returned for both references', () => {
  const original = createBlankDocument();
  const session = createEditorSession(original);
  const published: unknown[] = [];
  session.subscribe(({ document }) => published.push(document));

  const result = applyInsertBatch(session, { operations: [card, title] });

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

it.each([
  [[card, { ...title, parentId: '@missing' }], 1, 'parentId'],
  [[title, card], 0, 'parentId'],
  [[{ ...card, parentId: '@card' }], 0, 'parentId'],
  [[card, { ...title, ref: 'card' }], 1, 'ref'],
] as const)(
  'rejects unresolved or duplicate references in %j without publishing',
  (operations, operationIndex, field) => {
    const session = createEditorSession(createBlankDocument());
    const before = session.getSnapshot();
    const published: unknown[] = [];
    session.subscribe((snapshot) => published.push(snapshot));

    expect(applyInsertBatch(session, { operations })).toStrictEqual({
      success: false,
      revision: 0,
      error: {
        code: 'INVALID_REFERENCE',
        operationIndex,
        path: `$.operations[${operationIndex}].${field}`,
        message: expect.any(String),
      },
    });
    expect(published).toHaveLength(0);
    expect(session.getSnapshot()).toBe(before);
    expect(before.document.children).toEqual([]);
    expect(session.canUndo()).toBe(false);
  },
);

it('distinguishes a real @card from a batch reference and leaves text and variables intact', () => {
  const session = createEditorSession({
    version: 2,
    variables: { label: { type: 'string', value: '@card' } },
    children: [{ id: '@card', type: 'frame', width: 300, height: 200 }],
  });
  const literal = {
    type: 'text',
    name: '@card',
    textStyle: { content: '参考 @登录按钮，联系 user@example.com 或 @@card' },
  };

  const result = applyInsertBatch(session, {
    operations: [
      card,
      { type: 'insert', parentId: '@@card', element: literal },
      { ...title, element: { type: 'text', textStyle: { content: '$label' } } },
    ],
  });
  if (!result.success) throw new Error(result.error.message);
  expect(session.getSnapshot().document).toMatchObject({
    variables: { label: { value: '@card' } },
    children: [
      { id: '@card', children: [literal] },
      {
        id: result.references.card,
        children: [
          { id: result.references.title, textStyle: { content: '$label' } },
        ],
      },
    ],
  });
  expect(applyInsertBatch(session, { operations: [title] })).toMatchObject({
    success: false,
    revision: 1,
    error: { code: 'INVALID_REFERENCE' },
  });
  expect(
    applyInsertBatch(session, {
      operations: [{ ...title, parentId: result.references.card }],
    }),
  ).toMatchObject({ success: true, revision: 2 });
});

it('assigns unique IDs throughout an explicit subtree without capturing the enclosed element', () => {
  const existing = {
    type: 'rectangle' as const,
    id: 'rectangle-1',
    x: 10,
    y: 10,
    width: 20,
    height: 20,
  };
  const session = createEditorSession({
    ...createBlankDocument(),
    children: [existing],
  });
  const rectangle = { type: 'rectangle', width: 8, height: 8 };
  const result = applyInsertBatch(session, {
    operations: [
      {
        ...card,
        element: {
          ...card.element,
          children: [
            { type: 'frame', width: 100, height: 40, children: [rectangle] },
            rectangle,
          ],
        },
      },
    ],
  });
  expect(result).toMatchObject({ success: true, summary: { created: 4 } });
  expect(session.getSnapshot().document.children).toMatchObject([
    existing,
    {
      type: 'frame',
      id: expect.any(String),
      children: [
        {
          type: 'frame',
          id: expect.any(String),
          children: [{ ...rectangle, id: expect.any(String) }],
        },
        { ...rectangle, id: expect.any(String) },
      ],
    },
  ]);
});

it('can insert and extend a deeply nested v2 subtree', () => {
  const session = createEditorSession(createBlankDocument());
  let element: ElementInput = { type: 'text', textStyle: { content: '标题' } };
  for (let depth = 0; depth < 3000; depth++) {
    element = { type: 'frame', children: [element] };
  }
  const first = applyInsertBatch(session, {
    operations: [{ ...card, element }],
  });
  if (!first.success) throw new Error(first.error.message);
  expect(first.summary.created).toBe(3001);
  expect(
    applyInsertBatch(session, {
      operations: [{ ...title, parentId: first.references.card }],
    }),
  ).toMatchObject({ success: true, revision: 2 });
});

it('uses the current sibling order for zero-based insertions and appends by default', () => {
  const session = createEditorSession(createBlankDocument());
  const text = (name: string) => ({
    type: 'insert',
    parentId: '@card',
    element: { ...title.element, name },
  });
  const result = applyInsertBatch(session, {
    operations: [
      card,
      { ...text('封面'), parentId: null, index: 0 },
      text('乙'),
      { ...text('甲'), index: 0 },
      { ...text('丙'), index: 2 },
      text('丁'),
    ],
  });
  expect(result).toMatchObject({ success: true });
  expect(session.getSnapshot().document.children).toMatchObject([
    { name: '封面' },
    {
      name: '登录卡片',
      children: [
        { name: '甲' },
        { name: '乙' },
        { name: '丙' },
        { name: '丁' },
      ],
    },
  ]);
});

it.each([
  [{ ...title, index: 1 }, 'INVALID_INDEX', 'index'],
  [{ ...title, parentId: null, index: 3 }, 'INVALID_INDEX', 'index'],
  [{ ...title, index: -1 }, 'INVALID_INDEX', 'index'],
  [{ ...title, index: 0.5 }, 'INVALID_INDEX', 'index'],
  [{ ...title, parentId: 'missing' }, 'INVALID_PARENT', 'parentId'],
  [{ ...title, parentId: 'existing-text' }, 'INVALID_PARENT', 'parentId'],
  [{ type: 'delete', id: '@card' }, 'INVALID_OPERATION', 'type'],
  [
    { ...title, element: { ...title.element, id: 'forged' } },
    'INVALID_OPERATION',
    'element.id',
  ],
  [
    {
      ...title,
      element: {
        type: 'frame',
        children: [
          { type: 'frame', children: [{ ...title.element, id: 'forged' }] },
        ],
      },
    },
    'INVALID_OPERATION',
    'element.children[0].children[0].id',
  ],
] as const)(
  'rolls back the batch for invalid destination or input %j',
  (operation, code, field) => {
    const session = createEditorSession({
      ...createBlankDocument(),
      children: [
        { id: 'existing-text', type: 'text', textStyle: { content: '原稿' } },
      ],
    });
    const before = session.getSnapshot();
    const pendingSave = JSON.stringify(before.document);
    expect(
      applyInsertBatch(session, { operations: [card, operation] }),
    ).toMatchObject({
      success: false,
      revision: 0,
      error: { code, operationIndex: 1, path: `$.operations[1].${field}` },
    });
    expect(session.getSnapshot()).toBe(before);
    expect(JSON.stringify(before.document)).toBe(pendingSave);
  },
);

it('preserves the last committed card and its save content when final v2 validation fails', () => {
  const session = createEditorSession(createBlankDocument());
  const first = applyInsertBatch(session, { operations: [card, title] });
  if (!first.success) throw new Error(first.error.message);
  const before = session.getSnapshot();
  const parentId = first.references.card;
  const pendingSave = JSON.stringify(before.document);
  const published: unknown[] = [];
  session.subscribe(({ document }) => published.push(document));

  const result = applyInsertBatch(session, {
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
