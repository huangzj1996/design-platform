import {
  createBlankDocument,
  createEditorSession,
  type EditorSession,
} from '@design-ai/editor-core';
import { expect, it } from 'vitest';
import {
  bindDesignTask,
  createDesignBatchSubmitter,
  type DesignTaskInput,
} from '../src';

const frame = { type: 'frame' as const, width: 160, height: 80 };

function draft() {
  return createEditorSession({
    ...createBlankDocument(),
    children: [
      { ...frame, id: 'A', cornerRadius: 12 },
      {
        ...frame,
        id: 'B',
        children: [
          { type: 'text', id: 'label', textStyle: { content: '注册' } },
        ],
      },
      { ...frame, id: 'C' },
    ],
  });
}

function task(session: EditorSession) {
  return { windowId: 'main', sessionId: 'draft', taskId: 'round', session };
}

it('defaults only a blank design to document scope and respects cleared targets', () => {
  const blank = task(createEditorSession(createBlankDocument()));
  const existing = task(draft());
  expect(bindDesignTask(blank)).toMatchObject({
    ok: true,
    binding: { scope: 'document' },
  });
  expect(bindDesignTask(existing)).toMatchObject({
    ok: false,
    error: { code: 'OUT_OF_EDIT_SCOPE' },
  });
  existing.session.dispatch({ type: 'select', elementIds: ['A'] });
  for (const input of [blank, existing]) {
    expect(bindDesignTask({ ...input, targets: [] })).toMatchObject({
      ok: false,
      error: { code: 'OUT_OF_EDIT_SCOPE' },
    });
  }
});

it('fixes the outermost targets, with manual choices taking precedence over the viewing selection', () => {
  const input = task(draft());
  input.session.dispatch({ type: 'select', elementIds: ['A'] });
  const targets = ['label', 'C', 'B', 'B'];
  const result = bindDesignTask({ ...input, targets });
  targets.push('A');
  expect(result).toMatchObject({
    ok: true,
    binding: { scope: [{ id: 'C' }, { id: 'B' }] },
  });
  expect(bindDesignTask(input)).toMatchObject({
    ok: true,
    binding: { scope: [{ id: 'A' }] },
  });
  expect(bindDesignTask({ ...input, targets: ['B', 'gone'] })).toMatchObject({
    ok: false,
    error: { code: 'ELEMENT_NOT_FOUND' },
  });
});

it('validates body references as real IDs even with document permission', () => {
  const input = task(draft());
  const referenceIds = ['A'];
  const result = bindDesignTask({
    ...input,
    targets: 'document',
    referenceIds,
  });
  referenceIds.push('B');
  expect(result).toMatchObject({
    ok: true,
    binding: { scope: 'document', bodyReferences: [{ id: 'A' }] },
  });
  input.session.dispatch({ type: 'delete-element', elementId: 'A' });
  expect(
    bindDesignTask({ ...input, targets: 'document', referenceIds }),
  ).toMatchObject({
    ok: false,
    error: { code: 'INVALID_REFERENCE', message: expect.stringContaining('A') },
  });
});

function start(input: DesignTaskInput) {
  const result = bindDesignTask(input);
  if (!result.ok) throw new Error(result.error.message);
  return createDesignBatchSubmitter(result.binding, () => result.binding);
}

function rename(id: string, name: string) {
  return { type: 'update', id, properties: { name } };
}

function reuseFrameId(session: EditorSession, id: string) {
  const { document } = session.getSnapshot();
  const result = session.dispatch({
    type: 'replace-document',
    document: {
      ...document,
      children: [...document.children, { ...frame, id }],
    },
  });
  expect(result.changed).toBe(true);
}

it('keeps the original selection through renames and selection changes until the next task', async () => {
  const session = draft();
  session.dispatch({ type: 'select', elementIds: ['B'] });
  const submit = start({ ...task(session), referenceIds: ['A'] });
  session.dispatch({ type: 'select', elementIds: ['A'] });
  session.dispatch({ type: 'rename-element', elementId: 'B', name: '新名称' });
  expect(
    await submit({ operations: [rename('label', '按钮文案')] }),
  ).toMatchObject({
    success: true,
    revision: 2,
  });
  const before = session.getSnapshot();
  expect(
    await submit({ operations: [rename('B', '回滚'), rename('A', '越界')] }),
  ).toMatchObject({
    success: false,
    revision: 2,
    error: {
      code: 'OUT_OF_EDIT_SCOPE',
      operationIndex: 1,
      path: '$.operations[1].id',
    },
  });
  expect(session.getSnapshot()).toBe(before);
  const next = start({ ...task(session), taskId: 'next' });
  expect(await next({ operations: [rename('A', '新一轮')] })).toMatchObject({
    success: true,
    revision: 3,
  });
  expect(session.getSnapshot().document.children[1]).toMatchObject({
    name: '新名称',
    children: [{ name: '按钮文案' }],
  });
});

it.each([
  [rename('A', '越界'), 'id'],
  [{ type: 'replace', id: 'A', element: frame }, 'id'],
  [{ type: 'delete', id: 'A' }, 'id'],
  [{ type: 'move', id: 'A', parentId: 'B' }, 'id'],
  [{ type: 'move', id: 'B', parentId: 'C' }, 'parentId'],
  [{ type: 'move', id: 'label', parentId: null }, 'parentId'],
  [{ type: 'copy', id: 'A', parentId: null }, 'parentId'],
  [{ type: 'copy', id: 'B', parentId: 'A' }, 'parentId'],
  [{ type: 'insert', element: frame, parentId: 'C' }, 'parentId'],
  [{ type: 'insert', element: frame, parentId: null }, 'parentId'],
] as const)(
  'rolls back the entire batch for %j outside B',
  async (operation, field) => {
    const session = draft();
    const submit = start({
      ...task(session),
      targets: ['B'],
      referenceIds: ['A'],
    });
    expect(await submit({ operations: [rename('B', '已提交')] })).toMatchObject(
      {
        success: true,
        revision: 1,
      },
    );
    const before = session.getSnapshot();
    expect(
      await submit({ operations: [rename('label', '回滚'), operation] }),
    ).toMatchObject({
      success: false,
      revision: 1,
      error: {
        code: 'OUT_OF_EDIT_SCOPE',
        operationIndex: 1,
        path: `$.operations[1].${field}`,
      },
    });
    expect(session.getSnapshot()).toBe(before);
    expect(before.document.children[1]).toMatchObject({ name: '已提交' });
  },
);

it('does not recover a deleted root when the same ID reappears in the committed design', async () => {
  const session = draft();
  const submit = start({ ...task(session), targets: ['B', 'C'] });
  expect(
    await submit({ operations: [{ type: 'delete', id: 'B' }] }),
  ).toMatchObject({
    success: true,
    revision: 1,
  });
  reuseFrameId(session, 'B');
  expect(
    await submit({ operations: [rename('B', '同名新元素')] }),
  ).toMatchObject({
    success: false,
    error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: 0 },
  });
  expect(await submit({ operations: [rename('C', '保留授权')] })).toMatchObject(
    {
      success: true,
      revision: 3,
    },
  );
});

it('reads A from the bound document, preserves the text in B and edits only the new copy', async () => {
  const session = draft();
  const original = structuredClone(session.getSnapshot().document.children[0]);
  const result = bindDesignTask({
    ...task(session),
    targets: ['B'],
    referenceIds: ['A'],
  });
  if (!result.ok) throw new Error(result.error.message);
  const { binding } = result;
  const reference = binding.session.selectors.elementById(
    binding.session.getSnapshot(),
    binding.bodyReferences![0].id,
  );
  if (reference?.type !== 'frame') throw new Error('Missing reference');
  const submit = createDesignBatchSubmitter(binding, () => binding);
  const response = await submit({
    operations: [
      {
        type: 'update',
        id: 'B',
        properties: { cornerRadius: reference.cornerRadius },
      },
      { type: 'copy', id: 'A', parentId: 'B', ref: 'A' },
      rename('@A', '副本'),
      { type: 'insert', element: frame, parentId: '@A', ref: 'child' },
      rename('@child', '新增后代'),
    ],
  });
  if (!response.success) throw new Error(response.error.message);
  expect(session.getSnapshot().document.children[0]).toEqual(original);
  expect(session.getSnapshot().document.children[1]).toMatchObject({
    id: 'B',
    cornerRadius: 12,
    children: [
      { id: 'label', textStyle: { content: '注册' } },
      {
        id: response.references.A,
        name: '副本',
        cornerRadius: 12,
        children: [{ id: response.references.child, name: '新增后代' }],
      },
    ],
  });
  expect(
    await submit({ operations: [rename('@A', '批外引用')] }),
  ).toMatchObject({
    success: false,
    error: { code: 'INVALID_REFERENCE' },
  });
});

it('rejects an expired body reference even when another layer has taken its ID', async () => {
  const session = draft();
  const submit = start({
    ...task(session),
    targets: ['B'],
    referenceIds: ['A'],
  });
  session.dispatch({ type: 'delete-element', elementId: 'A' });
  reuseFrameId(session, 'A');
  const before = session.getSnapshot();
  expect(await submit({ operations: [rename('B', '过期参考')] })).toMatchObject(
    {
      success: false,
      error: { code: 'INVALID_REFERENCE' },
    },
  );
  expect(session.getSnapshot()).toBe(before);
});

it('retains a replaced root and allows moves between authorized subtrees', async () => {
  const session = draft();
  const submit = start({ ...task(session), targets: ['B', 'C'] });
  expect(
    await submit({
      operations: [
        { type: 'replace', id: 'B', element: { ...frame, width: 240 } },
        { type: 'move', id: 'C', parentId: 'B' },
      ],
    }),
  ).toMatchObject({ success: true, revision: 1 });
  expect(
    await submit({
      operations: [rename('B', '容器'), rename('C', '子元素')],
    }),
  ).toMatchObject({ success: true, revision: 2 });
  expect(session.getSnapshot().document.children[1]).toMatchObject({
    id: 'B',
    name: '容器',
    width: 240,
    children: [{ id: 'C', name: '子元素' }],
  });
});

it('keeps passively reflowed siblings outside the editable subtree', async () => {
  const session = createEditorSession({
    ...createBlankDocument(),
    children: [
      {
        ...frame,
        id: 'row',
        width: 600,
        layout: 'horizontal',
        children: [
          { ...frame, id: 'B' },
          { ...frame, id: 'C' },
        ],
      },
    ],
  });
  const submit = start({ ...task(session), targets: ['B'] });
  expect(
    await submit({
      operations: [{ type: 'update', id: 'B', properties: { width: 200 } }],
    }),
  ).toMatchObject({ success: true, revision: 1 });
  expect(
    await submit({
      operations: [{ type: 'delete', id: 'B' }, rename('C', '越界')],
    }),
  ).toMatchObject({
    success: false,
    revision: 1,
    error: { code: 'OUT_OF_EDIT_SCOPE' },
  });
  expect(await submit({ operations: [rename('B', '仍可编辑')] })).toMatchObject(
    {
      success: true,
      revision: 2,
    },
  );
});

it('allows explicit document scope to cross frames and write to the top level', async () => {
  const session = draft();
  const submit = start({ ...task(session), targets: 'document' });
  expect(
    await submit({
      operations: [
        { type: 'move', id: 'label', parentId: 'A' },
        { type: 'copy', id: 'A', parentId: null },
        { type: 'move', id: 'label', parentId: null },
        { type: 'insert', element: frame, parentId: null },
      ],
    }),
  ).toMatchObject({ success: true, revision: 1 });
  expect(session.getSnapshot().document.children).toMatchObject([
    { id: 'A' },
    { id: 'B' },
    { id: 'C' },
    { children: [{ textStyle: { content: '注册' } }] },
    { id: 'label' },
    frame,
  ]);
});

it('keeps a task on its bound tab and treats a leading @ in a body ID literally', async () => {
  const first = createEditorSession({
    ...createBlankDocument(),
    children: [
      { ...frame, id: '@A' },
      { ...frame, id: 'B' },
    ],
  });
  const other = draft();
  let visible = first;
  const result = bindDesignTask({
    ...task(visible),
    targets: ['B'],
    referenceIds: ['@A'],
  });
  if (!result.ok) throw new Error(result.error.message);
  const submit = createDesignBatchSubmitter(
    result.binding,
    (windowId, sessionId) =>
      windowId === 'main' && sessionId === 'draft' ? result.binding : undefined,
  );
  visible = other;
  expect(
    await submit({ operations: [{ type: 'copy', id: '@@A', parentId: 'B' }] }),
  ).toMatchObject({
    success: true,
    revision: 1,
  });
  expect(await submit({ operations: [rename('@@A', '越界')] })).toMatchObject({
    success: false,
    error: { code: 'OUT_OF_EDIT_SCOPE' },
  });
  expect(first.getSnapshot().document.children[1]).toMatchObject({
    children: [frame],
  });
  expect(visible.getSnapshot().revision).toBe(0);
});

it.each([
  [['A'], 'OUT_OF_EDIT_SCOPE'],
  [['A', 'B'], 'INVALID_PARENT'],
] as const)(
  'checks scope before the destination type for targets %j',
  async (targets, code) => {
    const session = draft();
    const submit = start({ ...task(session), targets });
    expect(
      await submit({
        operations: [{ type: 'move', id: 'A', parentId: 'label' }],
      }),
    ).toMatchObject({
      success: false,
      error: { code, operationIndex: 0, path: '$.operations[0].parentId' },
    });
  },
);
