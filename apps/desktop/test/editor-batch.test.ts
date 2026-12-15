import { createBlankDocument } from '@design-ai/editor-core';
import { expect, it } from 'vitest';
import {
  applyOpenResult,
  applySaveFailure,
  applySaveResult,
  canUndoOf,
  documentOf,
  initialEditorState,
  previewPropertiesInState,
  redoInState,
  renameElementInState,
  selectElement,
  startEditorTask,
  undoInState,
} from '../src/electron-render/editor-state';
import {
  applyOpenToProject,
  emptySession,
  renameWorkspaceFile,
  restoreWorkspace,
  updateProjectState,
} from '../src/electron-render/workspace';

const card = {
  type: 'insert',
  ref: 'card',
  parentId: null,
  element: {
    type: 'frame',
    width: 360,
    height: 180,
  },
};
const title = {
  type: 'insert',
  ref: 'title',
  parentId: '@card',
  element: {
    type: 'text',
    textStyle: { content: '欢迎回来', fontSize: 24 },
  },
};

function openEditor(document = createBlankDocument()) {
  const state = applyOpenResult(initialEditorState, {
    status: 'opened',
    filePath: '/designs/login.json',
    document,
  });
  const { session } = state;
  if (!session) throw new Error('Expected an open document');
  const editor = {
    session,
    state,
    canUndo: canUndoOf(state),
    start(
      taskId: string,
      beforePublish?: (signal: AbortSignal) => Promise<void>,
    ) {
      const task = startEditorTask(
        {
          windowId: 'main',
          sessionId: 'login',
          session,
          taskId,
          targets: 'document',
        },
        (update) => {
          const next = update(editor.state);
          if (next !== editor.state) editor.canUndo = canUndoOf(next);
          editor.state = next;
        },
        beforePublish,
      );
      if (!task.ok) throw new Error(task.error.message);
      return task;
    },
  };
  return editor;
}

it('恢复硬链接标签时沿用已持有的锁，关闭从属标签不能释放锁', () => {
  const editor = openEditor();
  const filePath = '/designs/alias.json';
  const restored = restoreWorkspace({
    ...emptySession,
    projects: [editor.state.filePath!, filePath].map((filePath) => ({
      filePath,
      openedAt: new Date().toISOString(),
    })),
  });
  const [owner, peer] = restored.projects;
  const task = editor.start('background');
  const loaded = updateProjectState(restored, owner.id, () => ({
    ...editor.state,
    linkIdentity: 'same-file',
  }));
  const shown = applyOpenToProject(loaded, peer.id, {
    status: 'opened',
    filePath,
    linkIdentity: 'same-file',
    document: createBlankDocument(),
  });
  const session = shown.projects[1].state.session!;
  expect(session.canWrite()).toBe(false);
  session.stopWriteTask();
  expect(session.beginWriteTask()).toBeUndefined();
  expect(
    session.dispatch({
      type: 'replace-document',
      document: createBlankDocument(),
    }).ok,
  ).toBe(false);
  task.complete();
  expect(session.canWrite()).toBe(true);
});

it('切换到恢复的标签时，迟到的磁盘内容不覆盖后台任务和已提交的历史', async () => {
  const editor = openEditor();
  const filePath = editor.state.filePath!;
  const restored = restoreWorkspace({
    ...emptySession,
    projects: [{ filePath, openedAt: new Date().toISOString() }],
  });
  const { id } = restored.projects[0];
  const disk = {
    status: 'opened' as const,
    filePath,
    document: createBlankDocument(),
  };
  const task = editor.start('background');
  await task.submit({ operations: [card] });
  const loaded = updateProjectState(restored, id, () => editor.state);
  const selected = applyOpenToProject(loaded, id, disk);
  expect(selected.activeTabId).toBe(id);
  const { state } = selected.projects[0];
  expect(state.dirty).toBe(true);
  expect(state.session?.canWrite()).toBe(false);
  expect(documentOf(state)?.children).toHaveLength(1);
  task.complete();
  expect(state.session?.canUndo()).toBe(true);
  const renamed = renameWorkspaceFile(restored, filePath, '/designs/new.json');
  expect(applyOpenToProject(renamed, id, disk)).toEqual(renamed);
});

it.each([0, 1])(
  'stops with %i published batches and rejects late writes after restart',
  async (published) => {
    const editor = openEditor();
    const paused = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let count = 0;
    let releasedBeforeCleanup = false;
    const task = editor.start('round', async (signal) => {
      if (count++ < published) return;
      signal.addEventListener('abort', () => {
        releasedBeforeCleanup = editor.session.canWrite();
      });
      paused.resolve();
      await release.promise;
    });
    if (published) await task.submit({ operations: [card, title] });
    const pending = task.submit({ operations: [card] });
    const queued = task.submit({ operations: [card] });
    await paused.promise;
    expect(() => editor.start('other')).toThrow('设计稿已有正在进行的任务');
    task.stop();
    expect(releasedBeforeCleanup).toBe(true);
    expect(editor.state.editVersion).toBe(published);
    expect(documentOf(editor.state)?.children).toHaveLength(published);
    if (published) {
      editor.state = undoInState(editor.state);
      expect(documentOf(editor.state)?.children).toEqual([]);
      editor.state = redoInState(editor.state);
      expect(documentOf(editor.state)?.children).toMatchObject([
        { children: [{ textStyle: title.element.textStyle }] },
      ]);
    }
    const next = editor.start('round');
    task.fail();
    expect((await next.submit({ operations: [card] })).success).toBe(true);
    const latest = editor.state;
    release.resolve();
    for (const result of await Promise.all([pending, queued])) {
      expect(result).toMatchObject({
        success: false,
        error: { code: 'TASK_INACTIVE' },
      });
    }
    expect(editor.state).toBe(latest);
    expect(editor.session.canWrite()).toBe(false);
    next.fail();
    editor.start('restart').complete();
  },
);

async function insertLoginCard(editor: ReturnType<typeof openEditor>) {
  const task = editor.start('login');
  const first = await task.submit({ operations: [card, title] });
  if (!first.success) throw new Error(first.error.message);
  return { task, references: first.references };
}

it('treats a cancelled executor as inactive and releases the lock on an execution failure', async () => {
  const editor = openEditor();
  const paused = Promise.withResolvers<void>();
  const task = editor.start(
    'cancel',
    (signal) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
        paused.resolve();
      }),
  );
  const pending = task.submit({ operations: [card] });
  await paused.promise;
  task.stop();
  await expect(pending).resolves.toMatchObject({
    error: { code: 'TASK_INACTIVE' },
  });
  const failed = editor.start('failed', async () => {
    throw new Error('执行失败');
  });
  await expect(failed.submit({ operations: [card] })).rejects.toThrow(
    '执行失败',
  );
  expect(editor.session.canWrite()).toBe(true);
  expect(editor.state.editVersion).toBe(0);
  editor.start('next').complete();
});

function changeTitle(id: string) {
  return {
    type: 'update',
    id,
    properties: { textStyle: { content: '登录' } },
  };
}

it.each(['complete', 'stop', 'fail'] as const)(
  'undoes both published batches together and redoes only the final title after %s',
  async (end) => {
    const editor = openEditor();
    const blank = documentOf(editor.state);
    const { task, references } = await insertLoginCard(editor);
    expect(editor.state).toMatchObject({ dirty: true, editVersion: 1 });
    expect(documentOf(editor.state)?.children).toMatchObject([
      { children: [{ textStyle: title.element.textStyle }] },
    ]);
    const update = changeTitle(references.title);
    expect(await task.submit({ operations: [update] })).toMatchObject({
      success: true,
      revision: 2,
    });
    const final = documentOf(editor.state);
    expect(final?.children).toMatchObject([
      { children: [{ textStyle: { content: '登录', fontSize: 24 } }] },
    ]);
    task[end]();
    expect(editor.canUndo).toBe(true);
    expect(editor.state.editVersion).toBe(2);
    editor.state = undoInState(editor.state);
    expect(documentOf(editor.state)).toEqual(blank);
    expect(editor.session.canUndo()).toBe(false);
    editor.state = redoInState(editor.state);
    expect(documentOf(editor.state)).toEqual(final);
    expect(editor.session.canRedo()).toBe(false);
  },
);

it('stops after an invalid second batch and restores only the saved first batch', async () => {
  const editor = openEditor();
  const { task, references } = await insertLoginCard(editor);
  const filePath = '/designs/saved.json';
  editor.state = applySaveResult(
    editor.state,
    { status: 'saved', filePath, fingerprint: 'card' },
    1,
  );
  const saved = editor.state;
  const { card: frame, title: id } = references;
  expect(
    await task.submit({
      operations: [
        changeTitle(id),
        { type: 'move', id: frame, parentId: frame },
      ],
    }),
  ).toMatchObject({
    success: false,
    revision: 1,
    error: { code: 'INVALID_PARENT' },
  });
  task.stop();
  expect(editor.state).toMatchObject({ dirty: false, editVersion: 1 });
  expect(documentOf(editor.state)).toBe(documentOf(saved));
  editor.state = undoInState(editor.state);
  expect(documentOf(editor.state)).toEqual({
    ...createBlankDocument(),
    filePath,
  });
  expect(editor.session.canUndo()).toBe(false);
  editor.state = redoInState(editor.state);
  expect(documentOf(editor.state)).toEqual(documentOf(saved));
  expect(editor.session.canRedo()).toBe(false);
});

const button = {
  id: 'button',
  type: 'rectangle' as const,
  cornerRadius: 4,
  width: 120,
  height: 40,
};

it('commits the hand-edited title before styling the button in two independent tasks', async () => {
  const original = {
    id: 'title',
    type: 'text' as const,
    textStyle: title.element.textStyle,
  };
  const editor = openEditor({
    ...createBlankDocument(),
    children: [original, button],
  });
  const textStyle = { ...original.textStyle, content: '手动修改的标题' };
  editor.state = previewPropertiesInState(editor.state, [
    { elementId: original.id, patch: { textStyle } },
  ]);
  const style = editor.start('style');
  expect(style.startRevision).toBe(1);
  expect(editor.state).toMatchObject({
    dirty: true,
    editVersion: 1,
    snapshot: { previewDocument: null },
  });
  const manual = { ...original, textStyle };
  expect(documentOf(editor.state)?.children).toEqual([manual, button]);
  const fill = [{ type: 'color', color: '#102030' }];
  expect(
    await style.submit({
      operations: [{ type: 'update', id: button.id, properties: { fill } }],
    }),
  ).toMatchObject({ success: true, revision: 2 });
  style.complete();
  const round = editor.start('radius');
  expect(round.startRevision).toBe(2);
  expect(
    await round.submit({
      operations: [
        { type: 'update', id: button.id, properties: { cornerRadius: 12 } },
      ],
    }),
  ).toMatchObject({ success: true, revision: 3 });
  round.complete();
  expect(documentOf(editor.state)?.children).toEqual([
    manual,
    { ...button, fill, cornerRadius: 12 },
  ]);
  editor.state = undoInState(editor.state);
  expect(documentOf(editor.state)?.children).toEqual([
    manual,
    { ...button, fill },
  ]);
  editor.state = undoInState(editor.state);
  expect(documentOf(editor.state)?.children).toEqual([manual, button]);
  editor.state = undoInState(editor.state);
  expect(documentOf(editor.state)?.children).toEqual([original, button]);
  expect(editor.session.canUndo()).toBe(false);
});

const radius = {
  type: 'update',
  id: button.id,
  properties: { cornerRadius: 4 },
};

it.each([
  { scenario: 'empty', operations: [], revision: 2 },
  {
    scenario: 'failed',
    operations: [{ ...radius, id: 'missing' }],
    revision: 2,
  },
  { scenario: 'unchanged', operations: [radius], revision: 2 },
  {
    scenario: 'cancelled across batches',
    operations: [
      { type: 'update', id: button.id, unset: ['cornerRadius'] },
      radius,
    ],
    revision: 4,
  },
])(
  'keeps redo when the task is $scenario',
  async ({ scenario, operations, revision }) => {
    const editor = openEditor({ ...createBlankDocument(), children: [button] });
    editor.state = renameElementInState(editor.state, button.id, '确认');
    editor.state = undoInState(editor.state);
    expect(editor.session.canRedo()).toBe(true);
    const task = editor.start('radius');
    for (const operation of operations) {
      const result = await task.submit({ operations: [operation] });
      expect(result.success).toBe(scenario !== 'failed');
    }
    task.complete();
    expect(editor.state.snapshot?.revision).toBe(revision);
    expect(documentOf(editor.state)?.children).toEqual([button]);
    expect(editor.session.canUndo()).toBe(false);
    expect(editor.session.canRedo()).toBe(true);
    editor.state = redoInState(editor.state);
    expect(documentOf(editor.state)?.children).toEqual([
      { ...button, name: '确认' },
    ]);
  },
);

it('schedules only committed snapshots for autosave and keeps disk failures separate from batch retries', async () => {
  const editor = openEditor();
  const { session } = editor;
  const { submit, complete } = editor.start('round');
  const missing = await submit({
    operations: [card, { ...title, parentId: '@missing' }],
  });
  expect(missing).toMatchObject({
    success: false,
    revision: 0,
    error: {
      code: 'INVALID_REFERENCE',
      operationIndex: 1,
      path: '$.operations[1].parentId',
    },
  });
  expect(editor.state).toMatchObject({ dirty: false, editVersion: 0 });
  expect(documentOf(editor.state)?.children).toEqual([]);
  expect(session.canUndo()).toBe(false);

  const first = await submit({ operations: [card, title] });
  if (!first.success) throw new Error('Expected the login card');
  expect(first).toMatchObject({
    revision: 1,
    summary: { created: 2, updated: 0, deleted: 0 },
  });
  const { card: frame, title: id } = first.references;
  expect(editor.state).toMatchObject({ dirty: true, editVersion: 1 });
  editor.state = selectElement(editor.state, id);
  const pending = editor.state;
  const update = changeTitle(id);
  expect(
    await submit({
      operations: [update, { type: 'move', id: frame, parentId: frame }],
    }),
  ).toStrictEqual({
    success: false,
    revision: 1,
    error: {
      code: 'INVALID_PARENT',
      operationIndex: 1,
      path: '$.operations[1].parentId',
      message: expect.any(String),
    },
  });
  expect(editor.state).toBe(pending);
  expect(session.getSnapshot()).toBe(pending.snapshot);
  expect(documentOf(editor.state)?.children).toMatchObject([
    { id: frame, children: [{ id, textStyle: title.element.textStyle }] },
  ]);

  editor.state = applySaveFailure(editor.state, [
    { code: 'save_failed', path: '$', message: '磁盘写入失败' },
  ]);
  expect(await submit({ operations: [update] })).toMatchObject({
    success: true,
    revision: 2,
    summary: { created: 0, updated: 1, deleted: 0 },
  });
  expect(editor.state).toMatchObject({
    dirty: true,
    editVersion: 2,
    saveStatus: 'error',
    snapshot: { selectedElementIds: [id] },
  });
  expect(documentOf(editor.state)?.children).toMatchObject([
    { children: [{ textStyle: { content: '登录', fontSize: 24 } }] },
  ]);

  const pendingRetry = editor.state;
  expect(await submit({ operations: [update] })).toMatchObject({
    success: true,
    revision: 2,
    summary: { created: 0, updated: 0, deleted: 0 },
  });
  expect(editor.state).toBe(pendingRetry);
  complete();
  editor.state = undoInState(editor.state);
  expect(documentOf(editor.state)?.children).toEqual([]);
});
