import {
  layoutDesignDocument,
  parseDesignDocument,
  exportVisibleDesignDocument,
  type DesignElement,
} from '@design-ai/design-schema';
import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import { expect, it } from 'vitest';
import { applyDesignOperationBatch } from '../src';

function sessionWith(...children: DesignElement[]) {
  return createEditorSession({ ...createBlankDocument(), children });
}

const frame = {
  type: 'frame',
  layout: 'none',
  width: 200,
  height: 150,
} as const;

const box = { type: 'rectangle', width: 10, height: 20 } as const;

it('keeps the canvas position and descendant IDs across nested free frames', () => {
  const session = sessionWith(
    {
      ...frame,
      id: 'outer',
      x: 100,
      y: 50,
      padding: 5,
      children: [
        {
          ...frame,
          id: 'source',
          x: 20,
          y: 10,
          padding: 2,
          children: [
            {
              ...frame,
              id: 'card',
              x: 8,
              y: 4,
              children: [{ ...box, id: 'badge' }],
            },
          ],
        },
      ],
    },
    {
      ...frame,
      id: 'other',
      x: 50,
      y: 20,
      children: [
        {
          ...frame,
          id: 'target',
          x: 10,
          y: 12,
          padding: [3, 7],
          children: [{ ...box, id: 'overlap', x: 68, y: 36 }],
        },
      ],
    },
  );
  session.dispatch({ type: 'select', elementIds: ['card', 'badge'] });
  const result = applyDesignOperationBatch(session, {
    operations: [{ type: 'move', id: 'card', parentId: 'target' }],
  });
  expect(result).toMatchObject({
    success: true,
    summary: { created: 0, updated: 1, deleted: 0 },
  });
  const { document, selectedElementIds } = session.getSnapshot();
  expect(selectedElementIds).toEqual(['card', 'badge']);
  const [outer, other] = layoutDesignDocument(document).roots;
  expect(outer.children[0].children).toEqual([]);
  const target = other.children[0];
  expect(target.children).toMatchObject([
    { element: { id: 'overlap' } },
    { element: { id: 'card' }, children: [{ element: { id: 'badge' } }] },
  ]);
  const card = target.children[1];
  expect(other.box.x + target.box.x + card.box.x).toBe(135);
  expect(other.box.y + target.box.y + card.box.y).toBe(71);
});

function rowSession() {
  return sessionWith({
    ...frame,
    id: 'row',
    layout: 'horizontal',
    gap: 5,
    children: ['A', 'B', 'C'].map((id) => ({ ...box, id })),
  });
}

const moveA = { type: 'move', id: 'A', parentId: 'row' };

it('counts insertion slots after detaching and lays out only the new sibling order', () => {
  const session = rowSession();
  expect(
    applyDesignOperationBatch(session, {
      operations: [{ ...moveA, index: 2 }],
    }),
  ).toMatchObject({ success: true, revision: 1, summary: { updated: 1 } });
  const row = layoutDesignDocument(session.getSnapshot().document).roots[0];
  expect(row.children).toMatchObject([
    { element: { id: 'B' }, box: { x: 0 } },
    { element: { id: 'C' }, box: { x: 15 } },
    { element: { id: 'A' }, box: { x: 30 } },
  ]);
  expect(
    applyDesignOperationBatch(session, {
      operations: [{ ...moveA, index: 1 }, moveA],
    }),
  ).toMatchObject({ success: true, revision: 1, summary: { updated: 0 } });
});

it.each([
  [{ ...moveA, index: 3 }, 'INVALID_INDEX', 'index'],
  [{ ...moveA, parentId: 'B' }, 'INVALID_PARENT', 'parentId'],
  [{ ...moveA, parentId: 'missing' }, 'INVALID_PARENT', 'parentId'],
  [{ ...moveA, id: 'row' }, 'INVALID_PARENT', 'parentId'],
  [{ ...moveA, id: 'outer' }, 'INVALID_PARENT', 'parentId'],
  [{ ...moveA, id: 'missing' }, 'ELEMENT_NOT_FOUND', 'id'],
] as const)(
  'rejects %j and rolls back the preceding update',
  (move, code, field) => {
    const session = sessionWith({
      ...frame,
      id: 'outer',
      children: rowSession().getSnapshot().document.children,
    });
    const before = session.getSnapshot();
    const result = applyDesignOperationBatch(session, {
      operations: [
        { type: 'update', id: 'B', properties: { name: '修改' } },
        move,
      ],
    });
    expect(result).toMatchObject({
      success: false,
      revision: 0,
      error: { operationIndex: 1, path: `$.operations[1].${field}`, code },
    });
    expect(session.getSnapshot()).toBe(before);
  },
);

function selectedSession() {
  const session = sessionWith(
    { ...frame, id: 'card', children: [{ ...box, id: 'badge' }] },
    { ...box, id: 'keep' },
    { ...box, id: 'other' },
  );
  session.dispatch({
    type: 'select',
    elementIds: ['other', 'card', 'badge', 'keep'],
  });
  return session;
}

const removeCard = { type: 'delete', id: 'card' };

it('publishes the surviving selection together with the subtree deletion', () => {
  const session = selectedSession();
  const selections: (readonly string[])[] = [];
  session.subscribe((snapshot) => selections.push(snapshot.selectedElementIds));
  expect(
    applyDesignOperationBatch(session, {
      operations: [
        { type: 'update', id: 'badge', properties: { x: 42 } },
        removeCard,
      ],
    }),
  ).toMatchObject({
    success: true,
    revision: 1,
    summary: { created: 0, updated: 0, deleted: 2 },
  });
  expect(session.getSnapshot().document.children).toMatchObject([
    { id: 'keep' },
    { id: 'other' },
  ]);
  expect(selections).toEqual([['other', 'keep']]);
});

const insertGroup = {
  type: 'insert',
  parentId: 'card',
  ref: 'group',
  element: frame,
};
const insertItem = {
  type: 'insert',
  parentId: null,
  ref: 'item',
  element: box,
};
const moveItem = { type: 'move', id: '@item', parentId: '@group' };

it('returns only references and counts for elements surviving moves and deletion', () => {
  const session = selectedSession();
  const result = applyDesignOperationBatch(session, {
    operations: [
      insertGroup,
      insertItem,
      moveItem,
      { type: 'move', id: '@item', parentId: null, index: 0 },
      { type: 'delete', id: '@group' },
    ],
  });
  expect(result).toEqual({
    success: true,
    revision: 1,
    references: { item: 'rectangle-1' },
    summary: { created: 1, updated: 0, deleted: 0 },
  });
  expect(session.getSnapshot().document.children[0].id).toBe('rectangle-1');
});

it.each([
  [{ type: 'delete', id: 'badge' }, 'ELEMENT_NOT_FOUND', 'id'],
  [
    { type: 'update', id: '@item', properties: { x: 10 } },
    'INVALID_REFERENCE',
    'id',
  ],
  [{ ...moveItem, id: 'keep' }, 'INVALID_REFERENCE', 'parentId'],
  [{ ...moveItem, parentId: null }, 'INVALID_REFERENCE', 'id'],
  [insertItem, 'INVALID_REFERENCE', 'ref'],
] as const)(
  'rejects %j after deleting its subtree and preserves the entire snapshot',
  (operation, code, field) => {
    const session = selectedSession();
    const before = session.getSnapshot();
    const saved = JSON.stringify(before);
    expect(
      applyDesignOperationBatch(session, {
        operations: [insertGroup, insertItem, moveItem, removeCard, operation],
      }),
    ).toMatchObject({
      success: false,
      revision: 0,
      error: { operationIndex: 4, path: `$.operations[4].${field}`, code },
    });
    expect(session.getSnapshot()).toBe(before);
    expect(JSON.stringify(before)).toBe(saved);
  },
);

it('retains the last effective height when only fill children remain, until content returns', () => {
  const session = sessionWith({
    id: 'row',
    type: 'frame',
    width: 100,
    height: 'fit_content',
    children: [
      { ...box, id: 'basis' },
      { ...box, id: 'fill', height: 'fill_container' },
    ],
  });
  expect(
    applyDesignOperationBatch(session, {
      operations: [
        { type: 'update', id: 'basis', properties: { height: 42 } },
        { type: 'delete', id: 'basis' },
      ],
    }),
  ).toMatchObject({ success: true, summary: { updated: 0, deleted: 1 } });
  const { document } = session.getSnapshot();
  expect(document.layoutFallbacks).toEqual({ row: { height: 42 } });
  const layout = layoutDesignDocument(document);
  expect(layout.issues).toEqual([]);
  expect(layout.roots[0].children[0].box.height).toBe(42);
  expect(
    applyDesignOperationBatch(session, {
      operations: [{ ...insertItem, parentId: 'row' }],
    }),
  ).toMatchObject({ success: true });
  const restored = session.getSnapshot().document;
  expect(restored.layoutFallbacks).toBeUndefined();
  expect(layoutDesignDocument(restored).roots[0].box.height).toBe(20);
});

it.each([true, false])(
  'reopens the last visible child deletion with hidden sibling = %s',
  (hidden) => {
    const session = sessionWith({
      id: 'row',
      type: 'frame',
      width: 'fit_content',
      height: 80,
      padding: 5,
      children: [
        { ...box, id: 'basis' },
        ...(hidden
          ? [{ ...box, id: 'hidden', width: 100, enabled: false }]
          : []),
      ],
    });
    expect(
      applyDesignOperationBatch(session, {
        operations: [{ type: 'delete', id: 'basis' }],
      }),
    ).toMatchObject({ success: true });
    const saved = parseDesignDocument(
      JSON.stringify(session.getSnapshot().document),
    );
    if (!saved.ok) throw new Error(JSON.stringify(saved.errors));
    expect(saved.document.layoutFallbacks).toEqual({ row: { width: 20 } });
    expect(layoutDesignDocument(saved.document).roots[0]).toMatchObject({
      box: { width: 20 },
      children: [],
    });
    expect(
      exportVisibleDesignDocument(saved.document).children[0],
    ).toMatchObject({ width: 20, children: [] });
    if (hidden) {
      expect(
        applyDesignOperationBatch(session, {
          operations: [
            { type: 'update', id: 'hidden', properties: { enabled: true } },
          ],
        }),
      ).toMatchObject({ success: true });
      const shown = session.getSnapshot().document;
      expect(shown.layoutFallbacks).toBeUndefined();
      expect(layoutDesignDocument(shown).roots[0].box.width).toBe(110);
    }
  },
);

it.each([
  ['source', 'basis', '$.children[0].height'],
  ['destination', 'stretch', '$.children[1].height'],
])(
  'rejects a move that breaks the %s layout without publishing selection changes',
  (_, id, path) => {
    const session = sessionWith(
      {
        id: 'source',
        type: 'frame',
        width: 100,
        height: 'fit_content',
        children: [
          { ...box, id: 'basis' },
          { ...box, id: 'stretch', height: 'fill_container' },
        ],
      },
      {
        id: 'target',
        type: 'frame',
        layout: 'vertical',
        width: 100,
        height: 'fit_content',
      },
      { ...box, id: 'remove' },
    );
    session.dispatch({ type: 'select', elementIds: ['remove', id] });
    const before = session.getSnapshot();
    expect(
      applyDesignOperationBatch(session, {
        operations: [
          { type: 'delete', id: 'remove' },
          { type: 'move', id, parentId: 'target' },
        ],
      }),
    ).toMatchObject({
      success: false,
      error: {
        code: 'INVALID_DOCUMENT',
        diagnostics: expect.arrayContaining([
          expect.objectContaining({ code: 'missing_size_basis', path }),
        ]),
      },
    });
    expect(session.getSnapshot()).toBe(before);
  },
);

it('keeps the canvas position when detaching shifts the destination frame', () => {
  const session = sessionWith({
    ...frame,
    id: 'row',
    layout: 'horizontal',
    x: 30,
    gap: 5,
    children: [
      { ...box, id: 'A' },
      { ...frame, id: 'target', padding: 2 },
    ],
  });
  expect(
    applyDesignOperationBatch(session, {
      operations: [{ ...moveA, parentId: 'target' }],
    }),
  ).toMatchObject({ success: true });
  const row = layoutDesignDocument(session.getSnapshot().document).roots[0];
  const target = row.children[0];
  expect(row.box.x + target.box.x + target.children[0].box.x).toBe(30);
});

it('counts an active reorder even if another deletion masks the index change', () => {
  const session = rowSession();
  const result = applyDesignOperationBatch(session, {
    operations: [
      { ...moveA, id: 'B', index: 2 },
      { type: 'delete', id: 'A' },
    ],
  });
  expect(result).toMatchObject({
    success: true,
    summary: { created: 0, updated: 1, deleted: 1 },
  });
  expect(session.getSnapshot().document.children[0]).toMatchObject({
    children: [{ id: 'C' }, { id: 'B' }],
  });
});

it('ignores passive changes to the order of parent subtrees', () => {
  const session = sessionWith(...rowSession().getSnapshot().document.children, {
    ...frame,
    id: 'other',
    children: [{ ...box, id: 'other-child' }],
  });
  expect(
    applyDesignOperationBatch(session, {
      operations: [
        moveA,
        { ...moveA, index: 0 },
        { type: 'move', id: 'row', parentId: null },
      ],
    }),
  ).toMatchObject({ success: true, summary: { updated: 1 } });
});

it('keeps an empty frame stretched when its parent resizes after deletion', () => {
  const session = sessionWith({
    id: 'row',
    type: 'frame',
    width: 200,
    height: 80,
    alignItems: 'stretch',
    children: [
      {
        type: 'frame',
        id: 'inner',
        width: 'fit_content',
        children: [{ ...box, id: 'basis' }],
      },
    ],
  });
  expect(
    applyDesignOperationBatch(session, {
      operations: [{ type: 'delete', id: 'basis' }],
    }),
  ).toMatchObject({ success: true });
  expect(
    applyDesignOperationBatch(session, {
      operations: [{ type: 'update', id: 'row', properties: { height: 120 } }],
    }),
  ).toMatchObject({ success: true });
  const doc = session.getSnapshot().document;
  expect(layoutDesignDocument(doc).roots[0].children[0].box).toMatchObject({
    width: 10,
    height: 120,
  });
  expect(doc.layoutFallbacks).toEqual({ inner: { width: 10 } });
});

it('does not use an unrelated deletion to hide a later move that breaks layout', () => {
  const session = sessionWith({
    id: 'row',
    type: 'frame',
    width: 200,
    height: 'fit_content',
    children: [
      { ...box, id: 'remove', height: 75 },
      { ...box, id: 'basis' },
      { ...box, id: 'fill', height: 'fill_container' },
    ],
  });
  session.dispatch({ type: 'select', elementIds: ['remove', 'basis'] });
  const before = session.getSnapshot();
  expect(
    applyDesignOperationBatch(session, {
      operations: [
        { type: 'delete', id: 'remove' },
        { type: 'move', id: 'basis', parentId: null },
      ],
    }),
  ).toMatchObject({ success: false, error: { code: 'INVALID_DOCUMENT' } });
  expect(session.getSnapshot()).toBe(before);
});

it('deletes the innermost child of a deeply nested v2 subtree', () => {
  let child: DesignElement = { ...box, id: 'leaf' };
  for (let depth = 0; depth < 3000; depth++) {
    child = { type: 'frame', id: `frame-${depth}`, children: [child] };
  }
  const session = sessionWith(child);
  expect(
    applyDesignOperationBatch(session, {
      operations: [{ type: 'delete', id: 'leaf' }],
    }),
  ).toMatchObject({ success: true, summary: { deleted: 1 } });
  expect(session.getSnapshot().document.layoutFallbacks).toEqual({
    'frame-0': { width: 10, height: 20 },
  });
});

it('does not treat a missing size after a move as a valid fallback for the next deletion', () => {
  const session = sessionWith({
    id: 'row',
    type: 'frame',
    width: 100,
    height: 'fit_content',
    children: [
      { ...box, id: 'basis' },
      ...['fill', 'remove'].map((id) => ({
        ...box,
        id,
        height: 'fill_container' as const,
      })),
    ],
  });
  const before = session.getSnapshot();
  expect(
    applyDesignOperationBatch(session, {
      operations: [
        { type: 'move', id: 'basis', parentId: null },
        { type: 'delete', id: 'remove' },
      ],
    }),
  ).toMatchObject({ success: false, error: { code: 'INVALID_DOCUMENT' } });
  expect(session.getSnapshot()).toBe(before);
});
