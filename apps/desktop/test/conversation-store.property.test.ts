import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { ConversationStore } from '../src/electron-main/conversation-store';

it('keeps creators through arbitrary history branches reusing the same ID', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'design-ai-origins-'));
  const filePath = path.join(directory, 'design.json');
  const document = createBlankDocument();
  writeFileSync(filePath, JSON.stringify(document));
  try {
    fc.assert(
      fc.property(
        fc.array(
          fc.constantFrom(
            'a',
            'b',
            'manual',
            'update',
            'undo',
            'redo',
            'remove',
            'noop',
            'delete-chat',
          ),
          {
            minLength: 20,
            maxLength: 60,
          },
        ),
        (steps) => {
          const store = new ConversationStore(':memory:');
          try {
            const sessionId = 'opened';
            const editor = createEditorSession(document);
            editor.onElementChanges((changes) =>
              store.elementsChanged(sessionId, changes),
            );
            let a = store.history({
              type: 'open',
              sessionId,
              filePath,
              document,
            }).current.id;
            const b = store.history({ type: 'new', sessionId, occupied: a })
              .current.id;
            type Item = { owner?: string; width: number } | undefined;
            let item: Item;
            const past: Item[] = [];
            const future: Item[] = [];
            for (const [index, action] of steps.entries()) {
              if (action === 'delete-chat') {
                const deleted = a;
                store.history({ type: 'delete', sessionId, id: a });
                a = store.history({ type: 'new', sessionId, occupied: b })
                  .current.id;
                expect(store.originIds(sessionId, deleted)).toEqual([]);
              } else if (action === 'undo' || action === 'redo') {
                const [source, target] =
                  action === 'undo' ? [past, future] : [future, past];
                expect(editor.dispatch({ type: action }).changed).toBe(
                  source.length > 0,
                );
                if (source.length) {
                  target.push(item);
                  item = source.pop();
                }
              } else {
                const task = editor.beginWriteTask()!;
                const writer =
                  action === 'b' ? b : action === 'manual' ? undefined : a;
                const width = index + 1;
                let next: Item = { owner: writer, width };
                if (action === 'remove') next = undefined;
                if (action === 'noop') next = item;
                if (action === 'update') next = item && { ...item, width };
                const taskId = String(index);
                if (writer) store.begin(sessionId, writer, taskId, action);
                const publish = (entry: Item) => {
                  const result = editor.dispatch({
                    type: 'replace-document',
                    writer: task.writer,
                    document: {
                      ...document,
                      children: entry
                        ? [
                            {
                              id: 'reused',
                              type: 'rectangle',
                              width: entry.width,
                              height: 20,
                            },
                          ]
                        : [],
                    },
                  });
                  expect(result.ok).toBe(true);
                };
                if (action !== 'update') publish(undefined);
                publish(next);
                task.finish();
                if (writer)
                  store.finish(
                    taskId,
                    { status: 'stopped' },
                    [],
                    item !== next,
                  );
                if (next !== item) {
                  past.push(item);
                  future.length = 0;
                  item = next;
                }
              }
              for (const id of [a, b])
                expect(store.originIds(sessionId, id)).toEqual(
                  item?.owner === id ? ['reused'] : [],
                );
              expect(editor.getSnapshot().document.children).toEqual(
                item
                  ? [
                      {
                        id: 'reused',
                        type: 'rectangle',
                        width: item.width,
                        height: 20,
                      },
                    ]
                  : [],
              );
            }
          } finally {
            store.close();
          }
        },
      ),
      { numRuns: 50 },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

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
