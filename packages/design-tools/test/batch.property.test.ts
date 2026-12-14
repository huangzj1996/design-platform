import fc from 'fast-check';
import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import { expect, it, vi } from 'vitest';
import {
  applyDesignOperationBatch,
  bindDesignTask,
  createDesignBatchSubmitter,
} from '../src';

const width = fc.integer({ min: 1, max: 500 });

it('局部任务中，越界操作会回滚同批对目标的全部修改，保留此前提交的副本', async () => {
  const frame = {
    type: 'frame' as const,
    name: '卡片',
    width: 320,
    height: 180,
  };
  const copy = {
    type: 'copy',
    id: 'reference',
    parentId: 'target',
    ref: 'child',
  };
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.integer({ min: 1, max: 300 }), {
        minLength: 1,
        maxLength: 6,
      }),
      fc.constantFrom(
        { type: 'insert', element: frame, parentId: null },
        { ...copy, parentId: null },
        { type: 'move', id: 'reference', parentId: 'target' },
        { type: 'delete', id: 'reference' },
        { type: 'replace', id: 'reference', element: frame },
        { type: 'update', id: 'reference', properties: { name: '越界' } },
      ),
      async (widths, invalid) => {
        const session = createEditorSession({
          ...createBlankDocument(),
          children: [
            { ...frame, id: 'reference' },
            { ...frame, id: 'target' },
          ],
        });
        const task = bindDesignTask({
          session,
          windowId: 'window',
          sessionId: 'session',
          taskId: 'task',
          targets: ['target'],
        });
        if (!task.ok) throw new Error(task.error.message);
        const submit = createDesignBatchSubmitter(
          task.binding,
          () => task.binding,
        );
        expect(
          await submit({
            operations: [
              copy,
              { type: 'update', id: '@child', properties: { name: '副本' } },
            ],
          }),
        ).toMatchObject({ success: true, revision: 1 });
        const before = session.getSnapshot();
        const updates = widths.map((width) => ({
          type: 'update',
          id: 'target',
          properties: { width },
        }));
        expect(
          await submit({ operations: [...updates, invalid] }),
        ).toMatchObject({
          success: false,
          error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: widths.length },
        });
        expect(session.getSnapshot()).toBe(before);
      },
    ),
  );
});

it('同一批次复制画框多次，原件和所有副本的元素 ID 互不重复', () => {
  fc.assert(
    fc.property(
      fc.array(width, { maxLength: 8 }),
      fc.integer({ min: 1, max: 5 }),
      (widths, copies) => {
        const children = widths.map((width, index) => ({
          id: `rectangle-${index + 1}`,
          type: 'rectangle' as const,
          width,
          height: 20,
        }));
        const session = createEditorSession({
          ...createBlankDocument(),
          children: [
            { id: 'frame-1', type: 'frame', width: 500, height: 200, children },
          ],
        });
        const result = applyDesignOperationBatch(session, {
          operations: Array.from({ length: copies }, () => ({
            type: 'copy',
            id: 'frame-1',
            parentId: null,
          })),
        });
        if (!result.success) throw new Error(result.error.message);
        const frames = session.getSnapshot().document.children;
        expect(frames).toHaveLength(copies + 1);
        const ids = frames.flatMap((frame) => {
          if (frame.type !== 'frame') throw new Error('Expected a frame');
          const items = frame.children ?? [];
          expect(items).toMatchObject(
            widths.map((width) => ({ type: 'rectangle', width })),
          );
          return [frame.id, ...items.map((item) => item.id)];
        });
        expect(new Set(ids).size).toBe(ids.length);
      },
    ),
  );
});

it('批次中任意位置的无效操作都不会发布部分修改或写入撤销历史', () => {
  const updates = fc.array(width, { minLength: 1, maxLength: 10 });
  fc.assert(
    fc.property(updates, fc.nat(10), (widths, index) => {
      const session = createEditorSession({
        ...createBlankDocument(),
        children: [{ id: 'box', type: 'rectangle', width: 600, height: 20 }],
      });
      const before = session.getSnapshot();
      const published = vi.fn();
      session.subscribe(published);
      const operations = widths.map((width) => ({
        type: 'update',
        id: 'box',
        properties: { width },
      }));
      const operationIndex = Math.min(index, operations.length);
      operations.splice(operationIndex, 0, {
        type: 'update',
        id: 'missing',
        properties: { width: 1 },
      });
      expect(applyDesignOperationBatch(session, { operations })).toMatchObject({
        success: false,
        error: { code: 'ELEMENT_NOT_FOUND', operationIndex },
      });
      expect(published).not.toHaveBeenCalled();
      expect(session.getSnapshot()).toBe(before);
      expect(before.document.children[0]).toMatchObject({ width: 600 });
      expect(session.canUndo()).toBe(false);
    }),
  );
});
