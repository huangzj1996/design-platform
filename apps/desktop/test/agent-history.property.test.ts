import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import { createDesignBatchSubmitter } from '@design-ai/design-tools';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import {
  changesBetween,
  historyContext,
} from '../src/electron-main/mcp/agent-history';

it('分批更新、拒绝和还原后，修改记录与编辑器整轮提交及撤销重做一致', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          width: fc.integer({ min: 1, max: 500 }),
          cornerRadius: fc.integer({ min: 0, max: 20 }),
          refuse: fc.boolean(),
        }),
        { minLength: 1, maxLength: 8 },
      ),
      fc.boolean(),
      async (batches, restore) => {
        const original = { width: 100, cornerRadius: 4 };
        const editor = createEditorSession({
          ...createBlankDocument(),
          children: [
            {
              id: 'button',
              type: 'rectangle',
              name: '登录',
              height: 40,
              ...original,
            },
          ],
        });
        const manual = { ...createBlankDocument(), children: [] };
        editor.dispatch({ type: 'replace-document', document: manual });
        const start = editor.dispatch({ type: 'undo' }).snapshot.document;
        const lock = editor.beginWriteTask()!;
        const binding = {
          session: editor,
          windowId: 'window',
          sessionId: 'session',
          taskId: 'task',
          scope: 'document' as const,
        };
        const submit = createDesignBatchSubmitter(
          binding,
          () => binding,
          undefined,
          { writer: lock.writer },
        );
        let expected = original;
        const actions = restore
          ? [...batches, { ...original, refuse: false }]
          : batches;
        for (const { refuse, ...properties } of actions) {
          const response = await submit({
            operations: [
              { type: 'update', id: 'button', properties },
              ...(refuse ? [{ type: 'delete', id: 'missing' }] : []),
            ],
          });
          expect(response.success).toBe(!refuse);
          if (!refuse) expected = properties;
        }
        lock.finish();
        const end = editor.getSnapshot().document;
        expect(end.children[0]).toMatchObject(expected);
        const changes = changesBetween(start, end);
        const changed = (['width', 'cornerRadius'] as const).filter(
          (key) => expected[key] !== original[key],
        );
        expect(changes).toHaveLength(changed.length);
        for (const property of changed) {
          expect(changes).toContainEqual(
            expect.objectContaining({
              id: 'button',
              name: '登录',
              property,
              before: original[property],
              after: expected[property],
            }),
          );
        }
        expect(editor.canUndo()).toBe(!!changed.length);
        if (changed.length) {
          expect(editor.dispatch({ type: 'undo' }).snapshot.document).toEqual(
            start,
          );
          expect(editor.canUndo()).toBe(false);
        }
        expect(editor.dispatch({ type: 'redo' }).snapshot.document).toEqual(
          changed.length ? end : manual,
        );
      },
    ),
  );
});

it('长问答只用最近十轮的字符预算，不会裁剪原记录或拆分代理对', () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.nat(3000), fc.nat(3000)), {
        minLength: 1,
        maxLength: 20,
      }),
      (sizes) => {
        const turns = sizes.map(([question, answer], i) => ({
          prompt: '问[' + i + ']' + '🌟'.repeat(question),
          reply: '答[' + i + ']' + '字'.repeat(answer),
          changes: [],
        }));
        const original = structuredClone(turns);
        const context = historyContext(turns, createBlankDocument());
        expect(context.length).toBeLessThanOrEqual(2000);
        expect(context).not.toMatch(/[\uD800-\uDFFF]/u);
        expect(context).toContain('问[' + (sizes.length - 1) + ']');
        expect(context).toContain('答[' + (sizes.length - 1) + ']');
        for (let i = 0; i < sizes.length - 10; i++) {
          expect(context).not.toContain('问[' + i + ']');
          expect(context).not.toContain('答[' + i + ']');
        }
        expect(turns).toEqual(original);
      },
    ),
  );
});
