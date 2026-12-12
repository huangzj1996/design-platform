import {
  layoutDesignDocument,
  parseDesignDocument,
} from '@design-ai/design-schema';
import { createEditorSession } from '@design-ai/editor-core';
import { expect, it } from 'vitest';
import { applyDesignOperationBatch } from '../src';

it('updates the title by its allocated ID and omits cleared spacing after reopening', () => {
  const variables = { weight: { type: 'number' as const, value: 600 } };
  const session = createEditorSession({ version: 2, variables, children: [] });
  const inserted = applyDesignOperationBatch(session, {
    operations: [
      {
        type: 'insert',
        parentId: null,
        ref: 'title',
        element: {
          type: 'text',
          textStyle: {
            content: '欢迎回来',
            fontSize: 24,
            fontWeight: '$weight',
            letterSpacing: 2,
          },
        },
      },
    ],
  });
  if (!inserted.success) throw new Error(inserted.error.message);
  const id = inserted.references.title;
  const before = session.getSnapshot().document;
  const result = applyDesignOperationBatch(session, {
    operations: [
      {
        type: 'update',
        id,
        properties: { textStyle: { content: '登录' } },
        unset: ['textStyle.letterSpacing'],
      },
    ],
  });

  expect(result).toStrictEqual({
    success: true,
    revision: 2,
    references: {},
    summary: { created: 0, updated: 1, deleted: 0 },
  });
  const expected = {
    version: 2,
    variables,
    children: [
      {
        type: 'text',
        id,
        textStyle: { content: '登录', fontSize: 24, fontWeight: '$weight' },
      },
    ],
  };
  const { document } = session.getSnapshot();
  expect(document).toStrictEqual(expected);
  expect(parseDesignDocument(JSON.stringify(document))).toStrictEqual({
    ok: true,
    document: expected,
  });
  expect(before.children[0]).toMatchObject({
    textStyle: { content: '欢迎回来', letterSpacing: 2 },
  });
});

it('replaces all fill layers on a batch reference independently of an escaped real ID', () => {
  const session = createEditorSession({
    version: 2,
    variables: {},
    children: [{ id: '@card', type: 'rectangle', width: 30, height: 20 }],
  });
  const fill = [{ type: 'color', color: '#102030' }];
  const result = applyDesignOperationBatch(session, {
    operations: [
      {
        type: 'insert',
        ref: 'card',
        parentId: null,
        element: {
          type: 'frame',
          width: 100,
          height: 50,
          fill: [
            { type: 'color', color: '#000000', opacity: 0.6 },
            { type: 'color', color: '#ffffff' },
          ],
        },
      },
      { type: 'update', id: '@card', properties: { fill } },
      { type: 'update', id: '@@card', properties: { name: '@card' } },
      { type: 'update', id: '@@card', properties: { cornerRadius: 4 } },
    ],
  });
  expect(result).toMatchObject({
    success: true,
    revision: 1,
    summary: { created: 1, updated: 1, deleted: 0 },
  });
  expect(session.getSnapshot().document.children).toMatchObject([
    { id: '@card', name: '@card', cornerRadius: 4 },
    { type: 'frame', fill },
  ]);
  expect(session.getSnapshot().document.children[1].fill).toStrictEqual(fill);
});

const update = { type: 'update', id: 'title' };

it.each([
  [{ id: 'missing', unset: ['name'] }, 'ELEMENT_NOT_FOUND', 'id'],
  [{ id: '@later', unset: ['name'] }, 'INVALID_REFERENCE', 'id'],
  [{ properties: { width: 24 } }, 'INVALID_OPERATION', 'properties.width'],
  [{ unset: ['layout'] }, 'INVALID_OPERATION', 'unset[0]'],
  [{ unset: ['textStyle.content'] }, 'INVALID_OPERATION', 'unset[0]'],
  [{ unset: ['fill.0.color'] }, 'INVALID_OPERATION', 'unset[0]'],
  [{ unset: ['id'] }, 'INVALID_OPERATION', 'unset[0]'],
  [{ unset: ['type'] }, 'INVALID_OPERATION', 'unset[0]'],
  [{ unset: ['children'] }, 'INVALID_OPERATION', 'unset[0]'],
  [
    { properties: { children: [] } },
    'INVALID_OPERATION',
    'properties.children',
  ],
  [
    { properties: { textStyle: { unknown: 1 } } },
    'INVALID_OPERATION',
    'properties.textStyle.unknown',
  ],
  [
    { properties: { stroke: { width: 2 } }, unset: ['stroke'] },
    'INVALID_OPERATION',
    'unset[0]',
  ],
  [
    {
      properties: { textStyle: { fontSize: 30 } },
      unset: ['textStyle.fontSize'],
    },
    'INVALID_OPERATION',
    'unset[0]',
  ],
] as const)(
  'rejects %j without committing the preceding edit',
  (fields, code, path) => {
    const session = createEditorSession({
      version: 2,
      variables: {},
      children: [{ type: 'text', id: 'title', textStyle: { content: '原稿' } }],
    });
    const before = session.getSnapshot();
    const saved = JSON.stringify(before.document);
    const result = applyDesignOperationBatch(session, {
      operations: [
        { ...update, properties: { textStyle: { content: '登录' } } },
        { ...update, ...fields },
      ],
    });
    expect(result).toMatchObject({
      success: false,
      revision: 0,
      error: { code, operationIndex: 1, path: `$.operations[1].${path}` },
    });
    expect(session.getSnapshot()).toBe(before);
    expect(JSON.stringify(before.document)).toBe(saved);
    expect(session.canUndo()).toBe(false);
  },
);

it('keeps hidden descendants and the last effective height until the frame is shown', () => {
  const session = createEditorSession({
    version: 2,
    variables: {},
    children: [
      {
        id: 'row',
        type: 'frame',
        layout: 'horizontal',
        width: 150,
        height: 'fit_content',
        children: [
          {
            id: 'card',
            type: 'frame',
            width: 50,
            height: 40,
            children: [
              { id: 'title', type: 'text', textStyle: { content: '标题' } },
            ],
          },
          {
            id: 'rest',
            type: 'rectangle',
            width: 30,
            height: 'fill_container',
          },
        ],
      },
    ],
  });
  const card = { type: 'update', id: 'card' };
  const hide = { ...card, properties: { enabled: false } };
  expect(
    applyDesignOperationBatch(session, { operations: [hide] }),
  ).toMatchObject({ success: true });
  const hidden = session.getSnapshot();
  expect(hidden.document.layoutFallbacks).toEqual({ row: { height: 40 } });
  expect(hidden.document.children[0]).toMatchObject({
    children: [{ enabled: false, children: [{ id: 'title' }] }, { id: 'rest' }],
  });
  const layout = layoutDesignDocument(hidden.document);
  expect(layout.issues).toStrictEqual([]);
  expect(layout.roots[0].children).toMatchObject([
    { element: { id: 'rest' }, box: { x: 0, height: 40 } },
  ]);
  const invalid = applyDesignOperationBatch(session, {
    operations: [
      { ...card, properties: { height: 80 } },
      { ...update, properties: { textStyle: { textGrowth: 'fixed-width' } } },
    ],
  });
  expect(invalid).toMatchObject({
    success: false,
    error: { code: 'INVALID_DOCUMENT' },
  });
  expect(session.getSnapshot()).toBe(hidden);

  expect(
    applyDesignOperationBatch(session, {
      operations: [
        { ...card, properties: { height: 80 } },
        { ...card, unset: ['enabled'] },
      ],
    }),
  ).toMatchObject({ success: true, summary: { updated: 1 } });
  const shown = session.getSnapshot().document;
  expect(shown).not.toHaveProperty('layoutFallbacks');
  expect(shown).not.toHaveProperty('children[0].children[0].enabled');
  expect(layoutDesignDocument(shown).roots[0]).toMatchObject({
    box: { height: 80 },
    children: [
      { element: { id: 'card' }, children: [{ element: { id: 'title' } }] },
      { element: { id: 'rest' }, box: { x: 50, height: 80 } },
    ],
  });
});

it('leaves the revision and counts unchanged when cleared paths are absent', () => {
  const session = createEditorSession({
    version: 2,
    variables: {},
    children: [
      {
        id: 'title',
        type: 'text',
        textStyle: { content: '登录' },
        layoutOffset: {},
      },
    ],
  });
  const before = session.getSnapshot();
  const result = applyDesignOperationBatch(session, {
    operations: [
      {
        ...update,
        unset: ['stroke.width', 'textStyle.letterSpacing', 'layoutOffset.x'],
      },
    ],
  });
  expect(result).toMatchObject({
    success: true,
    revision: 0,
    summary: { created: 0, updated: 0, deleted: 0 },
  });
  expect(session.getSnapshot()).toBe(before);
});

it('rejects an ambiguous reference before an update could hit the escaped real ID', () => {
  const session = createEditorSession({
    version: 2,
    variables: {},
    children: [{ id: '@card', type: 'frame', width: 40, height: 40 }],
  });
  const before = session.getSnapshot();
  expect(
    applyDesignOperationBatch(session, {
      operations: [
        {
          type: 'insert',
          parentId: null,
          ref: '@card',
          element: { type: 'frame' },
        },
        { type: 'update', id: '@@card', properties: { enabled: false } },
      ],
    }),
  ).toMatchObject({
    success: false,
    error: {
      code: 'INVALID_REFERENCE',
      operationIndex: 0,
      path: '$.operations[0].ref',
    },
  });
  expect(session.getSnapshot()).toBe(before);
});

it.each([
  { unset: ['stroke', 'stroke.width'] },
  { unset: ['stroke.width', 'stroke'] },
])(
  'clears the entire stroke regardless of the order in $unset',
  ({ unset }) => {
    const session = createEditorSession({
      version: 2,
      variables: {},
      children: [
        {
          id: 'title',
          type: 'text',
          textStyle: { content: '登录' },
          stroke: { fill: [{ type: 'color', color: '#000000' }], width: 2 },
        },
      ],
    });
    expect(
      applyDesignOperationBatch(session, {
        operations: [{ ...update, unset }],
      }),
    ).toMatchObject({ success: true, summary: { updated: 1 } });
    expect(session.getSnapshot().document.children[0]).not.toHaveProperty(
      'stroke',
    );
  },
);

it('rejects a hide if the remaining visible layout still has an invalid dimension', () => {
  const session = createEditorSession({
    version: 2,
    variables: {},
    children: [
      {
        id: 'column',
        type: 'frame',
        layout: 'vertical',
        width: 'fit_content',
        height: 100,
        children: [
          { id: 'wide', type: 'rectangle', width: 100, height: 4 },
          { id: 'narrow', type: 'rectangle', width: 5, height: 4 },
          {
            id: 'title',
            type: 'text',
            // One line fits a finite height. Wrapping to two lines overflows.
            textStyle: {
              textGrowth: 'fixed-width',
              width: 'fill_container',
              content: '标题',
              fontSize: 10,
              lineHeight: 1e307,
            },
          },
        ],
      },
    ],
  });
  const before = session.getSnapshot();
  expect(layoutDesignDocument(before.document).issues).toEqual([]);
  const result = applyDesignOperationBatch(session, {
    operations: [
      { type: 'update', id: 'wide', properties: { enabled: false } },
    ],
  });
  expect(result).toMatchObject({
    success: false,
    error: {
      code: 'INVALID_DOCUMENT',
      diagnostics: [{ path: '$.children[0].children[2].textStyle.height' }],
    },
  });
  expect(session.getSnapshot()).toBe(before);
});
