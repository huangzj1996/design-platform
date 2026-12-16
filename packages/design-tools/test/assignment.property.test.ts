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
