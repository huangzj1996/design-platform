import fc from 'fast-check';
import { expect, it } from 'vitest';
import { batchFixture } from './batch-fixture';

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
