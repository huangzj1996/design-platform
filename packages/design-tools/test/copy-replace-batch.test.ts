import type { DesignElement } from '@design-ai/design-schema';
import { createEditorSession } from '@design-ai/editor-core';
import { expect, it } from 'vitest';
import { applyDesignOperationBatch } from '../src';

const frame = { type: 'frame', width: 200, height: 100 } as const;
const title = {
  type: 'text',
  textStyle: { content: '登录', fontSize: '$size' },
} as const;

function sessionWith(...children: DesignElement[]) {
  return createEditorSession({
    version: 2,
    variables: { size: { type: 'number', value: 24 } },
    children,
  });
}

function ids(element: DesignElement): string[] {
  return [
    element.id,
    ...(element.type === 'frame' ? (element.children ?? []).flatMap(ids) : []),
  ];
}

const copy = { type: 'copy', id: 'card', parentId: null };

it('copies every descendant with a fresh ID and edits only the copy through its reference', () => {
  const hidden = { ...title, name: '标题', enabled: false };
  const inner = { ...frame, cornerRadius: 3 };
  const card = {
    ...frame,
    id: 'card',
    cornerRadius: 4,
    children: [
      { ...inner, id: 'frame-1', children: [{ ...hidden, id: 'text-1' }] },
    ],
  };
  const session = sessionWith(structuredClone(card));
  const result = applyDesignOperationBatch(session, {
    operations: [
      { ...copy, ref: 'clone', overrides: { cornerRadius: 12 } },
      { type: 'update', id: '@clone', properties: { name: '副本' } },
    ],
  });
  expect(result).toMatchObject({
    success: true,
    revision: 1,
    summary: { created: 3, updated: 0, deleted: 0 },
  });
  if (!result.success) throw new Error(result.error.message);
  const { children } = session.getSnapshot().document;
  expect(children[0]).toStrictEqual(card);
  expect(children[1]).toMatchObject({
    ...frame,
    id: result.references.clone,
    cornerRadius: 12,
    name: '副本',
    children: [{ ...inner, children: [hidden] }],
  });
  expect(new Set(children.flatMap(ids)).size).toBe(6);
  const [original, duplicate] = session.selectors.elementsByName(
    session.getSnapshot(),
    '标题',
  );
  if (original.type !== 'text' || duplicate.type !== 'text') {
    throw new Error('原件与副本均应保留文字元素');
  }
  expect(duplicate.textStyle).not.toBe(original.textStyle);
});

const replace = { type: 'replace', id: 'card' };

it('replaces the middle sibling in place, retaining only its root ID and position', () => {
  const old = {
    ...frame,
    id: 'card',
    enabled: false,
    cornerRadius: 8,
    children: [
      { ...frame, id: 'frame-1', children: [{ ...title, id: 'text-1' }] },
    ],
  };
  const first = { ...title, id: 'first' };
  const last = { ...title, id: 'last' };
  const session = sessionWith({
    ...frame,
    id: 'outer',
    children: [first, old, last],
  });
  const result = applyDesignOperationBatch(session, {
    operations: [
      {
        ...replace,
        element: {
          ...frame,
          width: 120,
          children: [{ ...frame, children: [title] }],
        },
      },
      { type: 'update', id: 'card', properties: { name: '新卡片' } },
    ],
  });
  expect(result).toStrictEqual({
    success: true,
    revision: 1,
    references: {},
    summary: { created: 2, updated: 1, deleted: 2 },
  });
  const [outer] = session.getSnapshot().document.children;
  expect(outer).toStrictEqual({
    ...frame,
    id: 'outer',
    children: [
      first,
      {
        ...frame,
        width: 120,
        id: 'card',
        name: '新卡片',
        children: [
          {
            ...frame,
            id: expect.any(String),
            children: [{ ...title, id: expect.any(String) }],
          },
        ],
      },
      last,
    ],
  });
  expect(ids(outer)).not.toContain('frame-1');
  expect(ids(outer)).not.toContain('text-1');
});

it('keeps the saved height of a nested frame that lost its sizing child', () => {
  const session = sessionWith({
    ...frame,
    id: 'card',
    children: [
      {
        ...frame,
        id: 'row',
        height: 'fit_content',
        children: [
          { type: 'rectangle', id: 'basis', width: 20, height: 42 },
          {
            type: 'rectangle',
            id: 'fill',
            width: 10,
            height: 'fill_container',
          },
        ],
      },
    ],
  });
  const result = applyDesignOperationBatch(session, {
    operations: [{ type: 'delete', id: 'basis' }, copy],
  });
  expect(result).toMatchObject({ success: true });
  const { children, layoutFallbacks } = session.getSnapshot().document;
  const [, copiedRow] = ids(children[1]);
  expect(layoutFallbacks).toStrictEqual({
    row: { height: 42 },
    [copiedRow]: { height: 42 },
  });
});

it('does not use the old frame height to validate an invalid replacement', () => {
  const session = createEditorSession({
    version: 2,
    variables: {},
    children: [{ ...frame, id: 'card', height: 'fit_content' }],
    layoutFallbacks: { card: { height: 42 } },
  });
  const before = session.getSnapshot();
  const result = applyDesignOperationBatch(session, {
    operations: [
      copy,
      {
        ...replace,
        element: {
          ...frame,
          height: 'fit_content',
          children: [
            { type: 'rectangle', width: 10, height: 'fill_container' },
          ],
        },
      },
    ],
  });
  expect(result).toMatchObject({
    success: false,
    error: { code: 'INVALID_DOCUMENT' },
  });
  expect(session.getSnapshot()).toBe(before);
  expect(before.document.layoutFallbacks).toEqual({ card: { height: 42 } });
});

it('merges nested overrides and replaces arrays at the requested index in a copied frame', () => {
  const black = { type: 'color', color: '#000000' } as const;
  const white = { type: 'color', color: '#ffffff' } as const;
  const source = { ...title, id: 'label', fill: [black, white] };
  const session = sessionWith(source, {
    ...frame,
    id: 'card',
    children: [{ ...title, id: 'existing' }],
  });
  const result = applyDesignOperationBatch(session, {
    operations: [
      { ...copy, ref: 'target' },
      {
        type: 'copy',
        id: 'label',
        parentId: '@target',
        index: 0,
        overrides: { textStyle: { content: '注册' }, fill: [white] },
      },
    ],
  });
  expect(result).toMatchObject({ success: true, summary: { created: 3 } });
  const { children } = session.getSnapshot().document;
  expect(children[0]).toStrictEqual(source);
  expect(children[2]).toMatchObject({
    children: [
      { textStyle: { content: '注册', fontSize: '$size' }, fill: [white] },
      title,
    ],
  });
});

const replaceCopyWithText = [
  { ...copy, ref: 'clone' },
  { type: 'insert', parentId: '@clone', ref: 'old', element: title },
  { ...replace, id: '@clone', element: title },
];

it('keeps a replaced root reference across a type change and drops descendant references', () => {
  const session = sessionWith({ ...frame, id: 'card' });
  const result = applyDesignOperationBatch(session, {
    operations: [
      ...replaceCopyWithText,
      {
        type: 'update',
        id: '@clone',
        properties: { textStyle: { fontSize: 18 } },
      },
    ],
  });
  expect(result).toStrictEqual({
    success: true,
    revision: 1,
    references: { clone: expect.any(String) },
    summary: { created: 1, updated: 0, deleted: 0 },
  });
  if (!result.success) throw new Error(result.error.message);
  expect(session.getSnapshot().document.children[1]).toStrictEqual({
    id: result.references.clone,
    type: 'text',
    textStyle: { content: '登录', fontSize: 18 },
  });
});

it('rejects access to a replaced descendant by its batch reference', () => {
  const session = sessionWith({ ...frame, id: 'card' });
  const before = session.getSnapshot();
  const result = applyDesignOperationBatch(session, {
    operations: [...replaceCopyWithText, { ...copy, id: '@old' }],
  });
  expect(result).toMatchObject({
    success: false,
    error: {
      code: 'INVALID_REFERENCE',
      operationIndex: 3,
      path: '$.operations[3].id',
    },
  });
  expect(session.getSnapshot()).toBe(before);
});

it.each([
  [{ ...copy, id: 'missing' }, 'ELEMENT_NOT_FOUND', 'id'],
  [{ ...copy, id: '@missing' }, 'INVALID_REFERENCE', 'id'],
  [{ ...copy, ref: 'clone' }, 'INVALID_REFERENCE', 'ref'],
  [{ ...copy, parentId: 'label' }, 'INVALID_PARENT', 'parentId'],
  [{ ...copy, parentId: '@missing' }, 'INVALID_REFERENCE', 'parentId'],
  [{ ...copy, index: 3 }, 'INVALID_INDEX', 'index'],
  [{ ...copy, index: -1 }, 'INVALID_INDEX', 'index'],
  [{ ...copy, overrides: { id: 'new' } }, 'INVALID_OPERATION', 'overrides.id'],
  [
    { ...copy, overrides: { type: 'text' } },
    'INVALID_OPERATION',
    'overrides.type',
  ],
  [
    { ...copy, overrides: { children: [] } },
    'INVALID_OPERATION',
    'overrides.children',
  ],
  [
    { ...copy, overrides: { unknown: 1 } },
    'INVALID_OPERATION',
    'overrides.unknown',
  ],
  [
    { ...copy, overrides: { textStyle: { fontSize: 18 } } },
    'INVALID_OPERATION',
    'overrides.textStyle',
  ],
  [{ ...replace, id: 'missing', element: title }, 'ELEMENT_NOT_FOUND', 'id'],
  [{ ...replace, id: '@missing', element: title }, 'INVALID_REFERENCE', 'id'],
  [
    {
      ...replace,
      element: { ...frame, children: [{ ...title, id: 'label' }] },
    },
    'INVALID_OPERATION',
    'element.children[0].id',
  ],
] as const)('rolls back the preceding copy on %j', (operation, code, path) => {
  const session = sessionWith({
    ...frame,
    id: 'card',
    children: [{ ...title, id: 'label' }],
  });
  const before = session.getSnapshot();
  const saved = JSON.stringify(before.document);
  const result = applyDesignOperationBatch(session, {
    operations: [{ ...copy, ref: 'clone' }, operation],
  });
  expect(result).toMatchObject({
    success: false,
    revision: 0,
    error: { code, operationIndex: 1, path: `$.operations[1].${path}` },
  });
  expect(session.getSnapshot()).toBe(before);
  expect(JSON.stringify(before.document)).toBe(saved);
  expect(session.canUndo()).toBe(false);
});

it('rolls back replacement when a copy override references a missing variable', () => {
  const session = sessionWith({ ...frame, id: 'card' });
  const before = session.getSnapshot();
  const result = applyDesignOperationBatch(session, {
    operations: [
      { ...replace, element: title },
      { ...copy, overrides: { textStyle: { fontSize: '$missing' } } },
    ],
  });
  expect(result).toMatchObject({
    success: false,
    revision: 0,
    error: {
      code: 'INVALID_DOCUMENT',
      diagnostics: [
        { code: 'missing_variable', path: '$.children[1].textStyle.fontSize' },
      ],
    },
  });
  expect(session.getSnapshot()).toBe(before);
  expect(before.document.children).toStrictEqual([{ ...frame, id: 'card' }]);
});

it('clears the previous saved height even if only the empty frame layout changes', () => {
  const element = { ...frame, height: 'fit_content' } as const;
  const session = createEditorSession({
    version: 2,
    variables: {},
    children: [{ ...element, id: 'card' }],
    layoutFallbacks: { card: { height: 42 } },
  });
  const result = applyDesignOperationBatch(session, {
    operations: [{ ...replace, element }],
  });
  expect(result).toMatchObject({
    success: true,
    revision: 1,
    summary: { created: 0, updated: 1, deleted: 0 },
  });
  expect(session.getSnapshot().document.layoutFallbacks).toBeUndefined();
});

it('honors omitted children on a complete replacement and skips an identical repeat', () => {
  const session = sessionWith({ ...frame, id: 'card', children: [] });
  const batch = { operations: [{ ...replace, element: frame }] };
  expect(applyDesignOperationBatch(session, batch)).toMatchObject({
    success: true,
    revision: 1,
    summary: { updated: 1 },
  });
  expect(session.getSnapshot().document.children[0]).toStrictEqual({
    ...frame,
    id: 'card',
  });
  expect(applyDesignOperationBatch(session, batch)).toMatchObject({
    success: true,
    revision: 1,
    summary: { updated: 0 },
  });
});
