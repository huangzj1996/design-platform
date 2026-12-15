import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import fc from 'fast-check';
import { expect, it, onTestFinished } from 'vitest';
import { startMcpServer } from '../src';
import { connectAgent } from './agent-fixture';
import { batchFixture, card } from './batch-fixture';

it('随机交错新批次与并发重试，每个批次只生效一次，整轮只留下一个撤销步骤', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 2, maxLength: 8 }),
      async (ids) => {
        const { batch, session, call, taskId } = await batchFixture();
        const results = await Promise.all(
          [...ids, ids[0]].map((id) => batch(String(id))),
        );
        const unique = new Set(ids);
        for (const id of unique) {
          const initial = results[ids.indexOf(id)];
          expect(initial).toMatchObject({
            success: true,
            references: { card: expect.any(String) },
          });
          expect(await batch(String(id))).toEqual(initial);
        }
        expect(results.at(-1)).toEqual(results[0]);
        expect(session.getSnapshot().revision).toBe(unique.size);
        expect(session.getSnapshot().document.children).toHaveLength(
          unique.size,
        );
        await call('end_task', { taskId });
        session.dispatch({ type: 'undo' });
        expect(session.getSnapshot().document.children).toEqual([]);
        expect(session.canUndo()).toBe(false);
      },
    ),
    { numRuns: 8 },
  );
});

it('随机交错提交、失败和并发重试，停止后禁止迟到写入，无净变化时保留原重做', async () => {
  const service = await startMcpServer({ preferredPort: 0 });
  onTestFinished(() => service.close());
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({ id: fc.integer({ min: 0, max: 3 }), fail: fc.boolean() }),
        { minLength: 2, maxLength: 8 },
      ),
      fc.nat({ max: 8 }),
      fc.boolean(),
      async (actions, stopAfter, restore) => {
        const editor = createEditorSession(createBlankDocument());
        const manual = {
          ...card.element,
          type: 'frame' as const,
          id: 'manual',
        };
        editor.dispatch({
          type: 'replace-document',
          document: { ...createBlankDocument(), children: [manual] },
        });
        const start = editor.dispatch({ type: 'undo' }).snapshot.revision;
        const { batch, revoke, task } = await connectAgent(service, '登录', {
          editor,
        });
        let applied = 0;
        const results = new Map<string, unknown>();
        for (const { id, fail } of actions.slice(0, stopAfter)) {
          const key = String(id) + (fail ? 'fail' : 'ok');
          const operations = fail
            ? [card, { type: 'delete', id: 'missing' }]
            : [card];
          const [first, retry] = await Promise.all([
            batch(key, operations),
            batch(key, operations),
          ]);
          if (!results.has(key)) {
            if (!fail) applied++;
            expect(first).toMatchObject({
              success: !fail,
              revision: start + applied,
            });
            results.set(key, first);
          }
          expect(first).toEqual(results.get(key));
          expect(retry).toEqual(first);
          expect(editor.getSnapshot().document.children).toHaveLength(applied);
        }
        if (restore && applied) {
          const remove = editor
            .getSnapshot()
            .document.children.map(({ id }) => ({ type: 'delete', id }));
          expect(await batch('restore', remove)).toMatchObject({
            success: true,
            revision: start + applied + 1,
          });
        }
        const count = restore ? 0 : applied;
        const revision = editor.getSnapshot().revision;
        revoke();
        await task.session.end();
        await expect(batch('late')).rejects.toThrow();
        expect(editor.getSnapshot().revision).toBe(revision);
        expect(editor.getSnapshot().document.children).toHaveLength(count);
        expect(editor.canUndo()).toBe(count > 0);
        expect(editor.canRedo()).toBe(count === 0);
        if (count > 0) {
          editor.dispatch({ type: 'undo' });
          expect(editor.getSnapshot().document.children).toEqual([]);
        } else {
          editor.dispatch({ type: 'redo' });
          expect(editor.getSnapshot().document.children).toEqual([manual]);
        }
      },
    ),
    { numRuns: 12 },
  );
});
