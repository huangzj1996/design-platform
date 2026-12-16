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

it('修复按实际对象授权，拒绝越界操作时保留前一批次且本批没有部分提交', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 195 }),
      fc.constantFrom(
        { type: 'update', id: 'title', properties: { width: 10 } },
        { type: 'delete', id: 'card' },
        { type: 'move', id: 'card', parentId: 'page' },
        { type: 'replace', id: 'card', element: frame },
        { type: 'insert', parentId: null, element: frame },
        { type: 'insert', parentId: 'card', element: frame },
        { type: 'copy', id: 'title', parentId: 'card' },
        {
          type: 'replace',
          id: 'empty',
          element: { ...frame, children: [frame] },
        },
        { type: 'copy', id: 'card', parentId: 'title' },
      ),
      async (height, forbidden) => {
        const session = createEditorSession({
          ...createBlankDocument(),
          children: [
            {
              ...frame,
              id: 'page',
              children: [
                { ...frame, id: 'card', children: [{ ...frame, id: 'title' }] },
              ],
            },
            { ...frame, id: 'empty' },
          ],
        });
        const binding = {
          windowId: 'main',
          sessionId: 'test',
          taskId: 'turn',
          scope: 'document' as const,
          session,
        };
        const submit = createDesignBatchSubmitter(binding, () => binding);
        const elementIds = ['card', 'page', 'empty'];
        const update = { type: 'update', id: 'card', properties: { height } };
        const first = await submit(
          { operations: [update] },
          { round: 1, revision: 0, elementIds },
        );
        expect(first.success).toBe(true);
        const before = session.getSnapshot();
        const batch = await submit(
          {
            operations: [
              { ...update, properties: { height: height + 1 } },
              forbidden,
            ],
          },
          { round: 1, revision: first.revision, elementIds },
        );
        expect(batch).toMatchObject({
          success: false,
          error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: 1 },
        });
        expect(session.getSnapshot().document).toEqual(before.document);
        expect(
          await submit(
            { operations: [update] },
            { round: 1, revision: first.revision + 1, elementIds },
          ),
        ).toMatchObject({ success: false, error: { code: 'STALE_REVISION' } });
      },
    ),
  );
});
