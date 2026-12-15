import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { ConversationStore } from '../src/electron-main/conversation-store';

const action = fc.record({
  op: fc.constantFrom(
    'new',
    'rename',
    'delete',
    'draft',
    'select',
    'submit',
    'fail',
    'retry',
    'reopen',
  ),
  target: fc.nat(),
});

it('keeps each draft and each accepted turn with its conversation through mixed commands', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'design-ai-conversations-'));
  const filePath = path.join(dir, 'design.json');
  writeFileSync(filePath, JSON.stringify({ version: 2, children: [] }));
  try {
    fc.assert(
      fc.property(
        fc.array(action, { minLength: 15, maxLength: 50 }),
        (steps) => {
          const store = new ConversationStore(':memory:');
          const sessionId = 'open';
          const load = () =>
            store.history({ type: 'open', sessionId, filePath });
          const read = () =>
            store.history({
              type: 'read',
              sessionId,
              turnLimit: 50,
              conversationLimit: 50,
            });
          const model = new Map<
            string,
            { title: string; draft: string; turns: string[] }
          >();
          const remember = (id: string) => {
            if (!model.has(id))
              model.set(id, { title: '新对话', draft: '', turns: [] });
          };
          try {
            let current = load().current.id;
            remember(current);
            let previousTask = '';
            steps.forEach(({ op, target }, index) => {
              const id = Array.from(model.keys())[target % model.size];
              const expected = model.get(id)!;
              const value = '内容' + index;
              if (op === 'new') {
                const blank = Array.from(model.values()).some(
                  (c) => !c.draft && !c.turns.length,
                );
                current = store.history({ type: 'new', sessionId }).current.id;
                expect(model.has(current)).toBe(blank);
                remember(current);
                expect(model.get(current)?.draft).toBe('');
                expect(model.get(current)?.turns).toEqual([]);
              } else if (op === 'select') {
                store.history({ type: 'select', sessionId, id });
                current = id;
              } else if (op === 'rename') {
                store.history({ type: 'rename', sessionId, id, title: value });
                expected.title = value;
              } else if (op === 'draft') {
                store.draft(sessionId, id, value);
                expected.draft = value;
              } else if (op === 'delete') {
                const page = store.history({ type: 'delete', id, sessionId });
                model.delete(id);
                if (current === id) {
                  current = page.current.id;
                  expect(current).not.toBe(id);
                  if (model.size === 0) remember(current);
                }
                store.draft(sessionId, id, '已删除');
                expect(store.recent(sessionId, id)).toEqual([]);
              } else if (op === 'reopen') {
                store.release(sessionId);
                load();
              } else {
                const taskId = 'task-' + index;
                const active = model.get(current)!;
                const prompt = active.draft || value;
                store.begin(sessionId, current, taskId, prompt);
                store.event(previousTask, {
                  type: 'message',
                  text: '上一轮迟到消息',
                });
                store.finish(
                  previousTask,
                  { status: 'timeout', error: '迟到' },
                  [],
                  true,
                );
                if (op === 'fail')
                  store.finish(
                    taskId,
                    { status: 'failed', error: '错误' },
                    [],
                    false,
                  );
                else
                  store.finish(
                    taskId,
                    { status: 'completed', reply: value },
                    [],
                    false,
                  );
                if (op === 'retry')
                  expect(() =>
                    store.begin(sessionId, current, taskId, '重复'),
                  ).toThrow();
                if (!active.turns.length && active.title === '新对话')
                  active.title = prompt;
                active.draft = '';
                active.turns.push(prompt);
                previousTask = taskId;
              }
              const page = read();
              expect(page.current.id).toBe(current);
              expect(page.conversations).toHaveLength(model.size);
              for (const entry of page.conversations) {
                expect(entry.title).toBe(model.get(entry.id)?.title);
                expect(entry.draft).toBe(model.get(entry.id)?.draft);
              }
              expect(page.turns.map((turn) => turn.prompt)).toEqual(
                model.get(current)?.turns,
              );
              expect(page.turns.flatMap((turn) => turn.events)).toEqual([]);
              expect(
                store.recent(sessionId, current).map((t) => t.prompt),
              ).toEqual(model.get(current)?.turns.slice(-10));
            });
          } finally {
            store.close();
          }
        },
      ),
      { numRuns: 50 },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
