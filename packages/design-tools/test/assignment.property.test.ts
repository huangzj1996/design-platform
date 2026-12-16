import fc from 'fast-check';
import { expect, it } from 'vitest';
import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import { createDesignBatchSubmitter } from '../src';

const frame = {
  type: 'frame' as const,
  width: 200,
  height: 100,
  layout: 'none' as const,
};
const update = (id: string, width: number) => ({
  type: 'update',
  id,
  properties: { width },
});

it('子任务只改按钮本身，混入越界操作整批拒绝，目标的后代与父级均不自动授权', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 190 }),
      fc.constantFrom(
        update('title', 1),
        update('label', 1),
        { type: 'replace', id: 'button', element: frame },
        { type: 'delete', id: 'button' },
        { type: 'move', id: 'button', parentId: 'title' },
        { type: 'insert', parentId: 'title', element: frame },
        { type: 'copy', id: 'title', parentId: null },
      ),
      async (width, forbidden) => {
        const session = createEditorSession({
          ...createBlankDocument(),
          children: [
            {
              ...frame,
              id: 'page',
              children: [
                { ...frame, id: 'title' },
                {
                  ...frame,
                  id: 'button',
                  children: [{ ...frame, id: 'label' }],
                },
              ],
            },
          ],
        });
        const binding = {
          session,
          windowId: 'main',
          sessionId: 'doc',
          taskId: 'turn',
          scope: 'document' as const,
        };
        const submit = createDesignBatchSubmitter(binding, () => binding);
        const scope = { assignmentId: 'first', elementIds: ['button'] };
        const first = await submit(
          { operations: [update('button', width)] },
          undefined,
          scope,
        );
        expect(first).toMatchObject({ success: true, revision: 1 });
        const before = session.getSnapshot();
        expect(
          await submit(
            { operations: [update('button', width + 1), forbidden] },
            undefined,
            scope,
          ),
        ).toMatchObject({
          success: false,
          error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: 1 },
        });
        expect(session.getSnapshot()).toEqual(before);
      },
    ),
  );
});

it('并行分派的批次只能改动本区，越界整批拒绝，撤权不释放整稿写入权，结束后整轮撤销', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.shuffledSubarray(['nav', 'filter', 'list'], {
        minLength: 3,
        maxLength: 3,
      }),
      fc.array(
        fc.tuple(
          fc.integer({ min: 0, max: 2 }),
          fc.integer({ min: 0, max: 5 }),
        ),
        { minLength: 1, maxLength: 14 },
      ),
      async (order, steps) => {
        const base = {
          ...createBlankDocument(),
          children: order.map((id) => ({
            ...frame,
            id,
            children: [{ ...frame, id: id + '-row' }],
          })),
        };
        const session = createEditorSession(base);
        const lock = session.beginWriteTask()!;
        const binding = {
          session,
          windowId: 'window',
          sessionId: 'doc',
          taskId: 'turn',
          scope: 'document' as const,
        };
        const active = new Set(order);
        const submit = createDesignBatchSubmitter(
          binding,
          () => (session.canWrite(lock.writer) ? binding : undefined),
          undefined,
          {
            writer: lock.writer,
            beforePublish: async (assignmentId) => active.has(assignmentId!),
          },
        );
        const scopes = order.map((assignmentId) => ({
          assignmentId,
          frameIds: [assignmentId],
        }));
        const heights = [100, 100, 100];
        let revision = 0;
        const commands = (index: number, kind: number, height: number) => {
          const own = order[index];
          const peer = order[(index + 1) % 3];
          const row = own + '-row';
          const edit = { type: 'update', id: row, properties: { height } };
          const forbidden = [
            update(own, 123),
            { type: 'move', id: row, parentId: peer },
            { type: 'move', id: peer + '-row', parentId: row },
            { type: 'delete', id: peer },
            { type: 'copy', id: row, parentId: peer },
          ][kind];
          return { operations: forbidden ? [edit, forbidden] : [edit] };
        };
        const trace = [...order.map((_, index) => [index, 5]), ...steps];
        const results = await Promise.all(
          trace.map(([index, kind], i) =>
            submit(commands(index, kind, 101 + i), undefined, scopes[index]),
          ),
        );
        for (const [i, [index, kind]] of trace.entries()) {
          const result = results[i];
          if (kind === 5) {
            heights[index] = 101 + i;
            revision++;
            expect(result).toMatchObject({ success: true, revision });
          } else {
            expect(result).toMatchObject({
              success: false,
              revision,
              error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: 1 },
            });
          }
        }
        expect(session.getSnapshot().document.children).toMatchObject(
          order.map((id, index) => ({
            id,
            children: [{ id: id + '-row', height: heights[index] }],
          })),
        );
        for (const [index, scope] of scopes.entries()) {
          const inFlight = submit(commands(index, 5, 250), undefined, scope);
          active.delete(scope.assignmentId);
          expect(await inFlight).toMatchObject({
            success: false,
            error: { code: 'TASK_INACTIVE' },
          });
          expect(session.beginWriteTask()).toBeUndefined();
        }
        const after = session.getSnapshot().document;
        lock.finish();
        expect(session.dispatch({ type: 'undo' }).snapshot.document).toEqual(
          base,
        );
        expect(session.canUndo()).toBe(false);
        expect(session.dispatch({ type: 'redo' }).snapshot.document).toEqual(
          after,
        );
      },
    ),
  );
});

it('单独调整画框自身不能通过替换向未获准的内部添加内容', async () => {
  const session = createEditorSession({
    ...createBlankDocument(),
    children: [{ ...frame, id: 'nav' }],
  });
  const binding = {
    session,
    windowId: 'w',
    sessionId: 's',
    taskId: 't',
    scope: 'document' as const,
  };
  const submit = createDesignBatchSubmitter(binding, () => binding);
  const before = session.getSnapshot();
  expect(
    await submit(
      {
        operations: [
          update('nav', 150),
          {
            type: 'replace',
            id: 'nav',
            element: { ...frame, children: [frame] },
          },
        ],
      },
      undefined,
      { assignmentId: 'style', elementIds: ['nav'] },
    ),
  ).toMatchObject({
    success: false,
    error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: 1 },
  });
  expect(session.getSnapshot()).toEqual(before);
});

it('跨区移动许可只用于指定子元素和目标画框，混入其他操作不改变任一区域', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.boolean(),
      fc.boolean(),
      fc.constantFrom(
        'sibling',
        'reverse',
        'update',
        'descendant',
        'copy',
        'repeat',
      ),
      async (escaped, first, mutation) => {
        const button = escaped ? '@filter' : 'filter';
        const target = escaped ? '@bar' : 'bar';
        const session = createEditorSession({
          ...createBlankDocument(),
          children: [
            {
              ...frame,
              id: 'list',
              children: [
                { ...frame, id: button, children: [{ ...frame, id: 'icon' }] },
                { ...frame, id: 'header' },
              ],
            },
            { ...frame, id: target, children: [{ ...frame, id: 'title' }] },
          ],
        });
        const binding = {
          session,
          windowId: 'w',
          sessionId: 's',
          taskId: 'turn',
          scope: 'document' as const,
        };
        const submit = createDesignBatchSubmitter(binding, () => binding);
        const assignment = {
          assignmentId: 'move',
          frameIds: ['list', target],
          moveId: button,
        };
        const id = escaped ? '@@filter' : button;
        const parentId = escaped ? '@@bar' : target;
        const move = { type: 'move', id, parentId };
        const invalid = {
          sibling: { ...move, id: 'header' },
          reverse: { ...move, id: 'title', parentId: 'list' },
          update: update(id, 16),
          descendant: { ...move, id: 'icon' },
          copy: { type: 'copy', id, parentId },
          repeat: move,
        }[mutation];
        const operations = first ? [invalid, move] : [move, invalid];
        const before = session.getSnapshot();
        expect(
          await submit({ operations }, undefined, assignment),
        ).toMatchObject({
          success: false,
          error: { code: 'OUT_OF_EDIT_SCOPE' },
        });
        expect(session.getSnapshot()).toEqual(before);
        expect(
          await submit({ operations: [move] }, undefined, assignment),
        ).toMatchObject({ success: true, revision: 1 });
        expect(session.getSnapshot().document.children).toMatchObject([
          { id: 'list', children: [{ id: 'header' }] },
          {
            id: target,
            children: [
              { id: 'title' },
              { id: button, children: [{ id: 'icon' }] },
            ],
          },
        ]);
      },
    ),
  );
});
