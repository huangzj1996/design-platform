import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import type { DesignDocument } from '@design-ai/design-schema';
import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ConversationStore } from '../src/electron-main/conversation-store';
import {
  changesBetween,
  historyContext,
} from '../src/electron-main/mcp/agent-history';
import { DesignFileSaver } from '../src/electron-main/save-design-file';
import {
  renameDesignFile,
  trashDesignFile,
} from '../src/electron-main/manage-design-file';
import type { ToolEvent, Change } from '../src/electron-preload/conversations';

let directory: string;
let file: string;
let second: string;
let database: string;
let store: ConversationStore;

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'design-ai-history-'));
  database = path.join(directory, 'profile', 'conversations.sqlite');
  file = path.join(directory, '一.json');
  second = path.join(directory, '二.json');
  writeFileSync(file, JSON.stringify(createBlankDocument()));
  copyFileSync(file, second);
  store = new ConversationStore(database);
});

afterEach(() => {
  store.close();
  rmSync(directory, { recursive: true, force: true });
});

const open = (sessionId = 'a', filePath = file) =>
  store.history({ type: 'open', sessionId, filePath });
const read = (sessionId = 'a') => store.history({ type: 'read', sessionId });

function restart() {
  store.close();
  store = new ConversationStore(database);
}

function edit(filePath = file, sessionId = 'a') {
  const document: DesignDocument = JSON.parse(readFileSync(filePath, 'utf8'));
  const editor = createEditorSession(document);
  const { current } = store.history({
    type: 'open',
    sessionId,
    filePath,
    document,
  });
  editor.onElementChanges((changes) =>
    store.elementsChanged(sessionId, changes),
  );
  const input = () => ({
    filePath,
    sessionId,
    document: editor.getSnapshot().document,
  });
  function begin(owner: string, taskId: string) {
    const task = editor.beginWriteTask()!;
    const before = input().document;
    const removed = store.begin(sessionId, owner, taskId, taskId);
    return {
      submit: (document: DesignDocument) =>
        editor.dispatch({
          type: 'replace-document',
          document,
          writer: task.writer,
        }),
      finish: () => {
        task.finish();
        const changes = changesBetween(
          before,
          input().document,
          undefined,
          removed,
        );
        store.finish(taskId, { status: 'stopped' }, changes, !!changes.length);
      },
    };
  }
  return { owner: current.id, editor, input, begin };
}

const box = (id: string, width = 80) => ({
  id,
  type: 'rectangle' as const,
  width,
  height: 20,
});

it('tracks committed descendants immediately and restores their creators across grouped undo', () => {
  const { owner: first, editor, begin } = edit();
  const document = (children: DesignDocument['children']) => ({
    ...createBlankDocument(),
    children,
  });
  const card = {
    id: 'card',
    type: 'frame' as const,
    width: 300,
    height: 120,
    layout: 'none' as const,
  };
  const a = begin(first, 'page');
  expect(a.submit(document([card])).ok).toBe(true);
  expect(store.originIds('a', first)).toEqual(['card']);
  expect(a.submit(document([card, card])).ok).toBe(false);
  const saved = document([{ ...card, children: [box('title')] }]);
  expect(a.submit(saved).ok).toBe(true);
  expect(store.originIds('a', first).sort()).toEqual(['card', 'title']);
  const title = store.elementIdentity('a', 'title');
  expect(title).toBeTruthy();
  a.finish();
  const manual = box('manual');
  editor.dispatch({
    type: 'replace-document',
    document: document([{ ...card, children: [box('title'), manual] }]),
  });
  editor.dispatch({
    type: 'rename-element',
    elementId: 'title',
    name: '手动改名',
  });
  editor.dispatch({
    type: 'move-element-to',
    elementId: 'title',
    parentId: null,
    position: { x: 410, y: 20 },
  });
  expect(store.elementIdentity('a', 'title')).toBe(title);
  const second = store.history({ type: 'new', sessionId: 'a' }).current.id;
  const b = begin(second, 'copy');
  const original = { ...card, children: [manual, box('column')] };
  const copied = { ...card, id: 'copy', children: [box('other')] };
  const page = document([original, copied, box('title', 120)]);
  expect(b.submit(page).ok).toBe(true);
  expect(store.originIds('a', second).sort()).toEqual([
    'column',
    'copy',
    'other',
  ]);
  expect(store.originIds('a', first).sort()).toEqual(['card', 'title']);
  expect(store.elementIdentity('a', 'title')).toBe(title);
  expect(b.submit(document([original, copied])).ok).toBe(true);
  expect(b.submit(document([original, copied, box('title', 170)])).ok).toBe(
    true,
  );
  b.finish();
  expect(store.elementIdentity('a', 'title')).not.toBe(title);
  expect(store.originIds('a', first)).toEqual(['card']);
  expect(store.originIds('a', second).sort()).toEqual([
    'column',
    'copy',
    'other',
    'title',
  ]);
  editor.dispatch({ type: 'undo' });
  expect(store.originIds('a', second)).toEqual([]);
  expect(store.originIds('a', first).sort()).toEqual(['card', 'title']);
  store.history({ type: 'delete', sessionId: 'a', id: second });
  editor.dispatch({ type: 'redo' });
  expect(store.originIds('a', second)).toEqual([]);
  expect(store.originIds('a', first)).toEqual(['card']);
  expect(editor.getSnapshot().document.children).toHaveLength(3);
});

it('binds origins to the native file through rename and skipped writes with identical JSON', async () => {
  const saver = new DesignFileSaver({
    projectDirectory: directory,
    conversations: store,
  });
  const { owner, begin, input, editor } = edit();
  const page = { ...createBlankDocument(), children: [box('card')] };
  const task = begin(owner, 'create');
  expect(task.submit(page).ok).toBe(true);
  task.finish();
  expect((await saver.save(input())).status).toBe('saved');
  editor.dispatch({ type: 'delete-element', elementId: 'card' });
  editor.dispatch({ type: 'replace-document', document: page });
  expect(store.originIds('a', owner)).toEqual([]);
  expect((await saver.save(input())).status).toBe('skipped');
  restart();
  expect(edit().owner).toBe(owner);
  expect(store.originIds('a', owner)).toEqual([]);
  restart();
  const current = edit();
  current.editor.dispatch({ type: 'delete-element', elementId: 'card' });
  const next = current.begin(owner, 'recreate');
  expect(next.submit(page).ok).toBe(true);
  next.finish();
  expect((await saverForCurrentStore().save(current.input())).status).toBe(
    'saved',
  );
  const renamed = path.join(directory, '改名.json');
  renameSync(file, renamed);
  store.renamed(file, renamed);
  copyFileSync(renamed, file);
  restart();
  expect(edit(renamed).owner).toBe(owner);
  expect(store.originIds('a', owner)).toEqual(['card']);
  expect(edit(file, 'copy').owner).not.toBe(owner);
  expect(store.originIds('copy', owner)).toEqual([]);
});

function saverForCurrentStore() {
  return new DesignFileSaver({
    projectDirectory: directory,
    conversations: store,
  });
}

it.each([false, true])(
  'only restores origins from the snapshot that reached disk, replacement landed=%s',
  async (landed) => {
    const { owner, input, begin } = edit();
    const task = begin(owner, 'create');
    const first = { ...createBlankDocument(), children: [box('title')] };
    const second = { ...first, children: [box('new')] };
    expect(task.submit(first).ok).toBe(true);
    const pending = saverForCurrentStore().save(input());
    expect(task.submit(second).ok).toBe(true);
    expect((await pending).status).toBe('saved');
    const interrupted = new DesignFileSaver({
      projectDirectory: directory,
      conversations: store,
      dependencies: {
        rename: async (from, to) => {
          if (landed) renameSync(from, to);
          throw new Error('保存中断');
        },
      },
    });
    expect((await interrupted.save(input())).status).toBe('failed');
    restart();
    expect(edit().owner).toBe(owner);
    expect(store.originIds('a', owner)).toEqual([landed ? 'new' : 'title']);
    expect(read().turns[0].status).toBe('interrupted');
  },
);

it('migrates only verified legacy creations, including changes by another conversation', () => {
  const start = createBlankDocument();
  const first = {
    ...start,
    children: ['created', 'retired', 'edited', 'missing', 'unknown'].map((id) =>
      box(id),
    ),
  };
  const current = {
    ...start,
    children: [
      box('created', 100),
      box('retired'),
      box('edited', 200),
      box('missing'),
      box('unknown'),
    ],
  };
  writeFileSync(file, JSON.stringify(current));
  const a = open().current.id;
  store.begin('a', a, 'create', '生成');
  const changes = changesBetween(start, first).filter(
    (change) => change.id !== 'unknown',
  );
  delete changes.find((change) => change.id === 'missing')!.type;
  store.finish('create', { status: 'completed', reply: '完成' }, changes, true);
  store.retire('a', ['retired']);
  const b = store.history({ type: 'new', sessionId: 'a' }).current.id;
  store.begin('a', b, 'edit', '编辑');
  store.finish(
    'edit',
    { status: 'stopped' },
    changesBetween(first, current).filter((change) => change.id === 'created'),
    true,
  );
  for (let i = 0; i < 12; i++) {
    store.begin('a', a, String(i), '查询');
    store.finish(String(i), { status: 'stopped' }, [], false);
  }
  restart();
  edit();
  expect(store.originIds('a', a)).toEqual(['created']);
  expect(store.originIds('a', b)).toEqual([]);
  store.history({ type: 'delete', sessionId: 'a', id: a });
  restart();
  edit();
  expect(store.originIds('a', a)).toEqual([]);
});

it('does not assume continuity across an interrupted legacy turn', () => {
  const start = createBlankDocument();
  const current = { ...start, children: [box('title')] };
  writeFileSync(file, JSON.stringify(current));
  const a = open().current.id;
  store.begin('a', a, 'create', '生成');
  store.finish(
    'create',
    { status: 'completed', reply: '完成' },
    changesBetween(start, current),
    true,
  );
  store.begin('a', a, 'interrupted', '替换');
  restart();
  edit();
  expect(store.originIds('a', a)).toEqual([]);
});

const changes: Change[] = [
  {
    id: 'button',
    name: '登录按钮',
    property: 'color',
    before: 'green',
    after: 'blue',
  },
];
const call: ToolEvent = {
  type: 'tool',
  id: 'once',
  text: 'get_screenshot',
  status: 'running',
};
const screenshot = {
  width: 420,
  height: 100,
  scale: 2,
  warnings: ['图片缺失'],
};
const dataUrl = 'data:image/png;base64,neverStoredAsText';

it('手动删除元素后重开设计稿，复用 ID 不继承旧属性，其他稿不受影响', () => {
  const page = (width: number) => ({
    ...createBlankDocument(),
    children: [
      { id: 'rectangle-1', type: 'rectangle' as const, width, height: 40 },
    ],
  });
  const original = open().current.id;
  const other = open('b', second).current.id;
  const outcome = { status: 'completed', reply: '已调整' } as const;
  for (const [session, conversation] of [
    ['a', original],
    ['b', other],
  ]) {
    store.begin(session, conversation, session, '调整宽度');
    store.finish(session, outcome, changesBetween(page(110), page(200)), true);
  }
  const session = createEditorSession(page(200));
  session.onElementsRemoved((ids) => store.retire('a', ids));
  session.dispatch({ type: 'delete-element', elementId: 'rectangle-1' });
  restart();
  open();
  open('b', second);
  const context = historyContext(store.recent('a', original), page(200));
  expect(context).toContain('请先澄清');
  expect(context).toContain(
    '仅当本次需求依赖该旧目标且无法从最新稿件确定指代时',
  );
  expect(context).not.toContain('本轮有目标已删除');
  expect(context).not.toContain('110 → 200');
  expect(historyContext(store.recent('b', other), page(200))).toContain(
    '110 → 200',
  );
  store.begin('a', original, 'new', '新矩形再宽一些');
  store.finish('new', outcome, changesBetween(page(200), page(240)), true);
  const updated = historyContext(store.recent('a', original), page(240));
  expect(updated).toContain('200 → 240');
  expect(updated).not.toContain('110 → 200');
});

it('alternates saves and keeps histories through the desktop and MCP rename path', async () => {
  const saver = new DesignFileSaver({
    projectDirectory: directory,
    conversations: store,
  });
  const original = open().current.id;
  const other = open('b', second).current.id;
  store.begin('a', original, 'turn-1', '改成蓝色');
  store.finish(
    'turn-1',
    { status: 'completed', reply: '已改成蓝色' },
    changes,
    true,
  );
  store.draft('b', other, '另一份草稿');
  for (const filePath of [file, second, file]) {
    const result = await saver.save({
      filePath,
      document: createBlankDocument(),
    });
    expect(['saved', 'skipped']).toContain(result.status);
    expect(JSON.parse(readFileSync(filePath, 'utf8'))).toEqual({
      ...createBlankDocument(),
      filePath,
    });
  }
  let renamed = file;
  for (const newName of ['登录页', '欢迎页']) {
    const result = await renameDesignFile({ filePath: renamed, newName });
    if (result.status !== 'renamed') throw new Error('重命名失败');
    renamed = result.filePath;
    saver.renamed(result.previousPath, renamed);
    expect(
      (await saver.save({ filePath: renamed, document: createBlankDocument() }))
        .status,
    ).toBe('saved');
  }
  restart();
  expect(open('new', renamed).turns).toMatchObject([
    {
      status: 'completed',
      prompt: '改成蓝色',
      reply: '已改成蓝色',
      changed: true,
    },
  ]);
  expect(store.recent('new', original)).toEqual([
    { prompt: '改成蓝色', reply: '已改成蓝色', changes },
  ]);
  expect(open('new-b', second).current).toEqual({
    id: other,
    title: '新对话',
    draft: '另一份草稿',
    collaboratorLimit: 5,
  });
  expect(store.recent('new-b', original)).toEqual([]);
  expect(() =>
    store.history({ type: 'select', sessionId: 'new-b', id: original }),
  ).toThrow('找不到');
});

it.each([true, false])(
  'recovers the file that survived an interrupted save, replacement landed=%s',
  (landed) => {
    const id = open().current.id;
    store.draft('a', id, '跨越保存');
    const tempPath = file + '.tmp';
    writeFileSync(tempPath, readFileSync(file));
    store.prepareSave(file, tempPath);
    if (landed) renameSync(tempPath, file);
    restart();
    expect(open('after').current).toMatchObject({ id, draft: '跨越保存' });
  },
);

it('isolates copies, missing files, external moves and same-path replacements', () => {
  const id = open().current.id;
  store.draft('a', id, '只属于原稿');
  store.release('a');
  const moved = path.join(directory, 'moved.json');
  renameSync(file, moved);
  expect(() => open('offline')).toThrow();
  expect(open('moved', moved).current.draft).toBe('');
  copyFileSync(moved, file);
  const replacement = open('copy').current;
  expect(replacement.id).not.toBe(id);
  expect(replacement.draft).toBe('');
  store.draft('copy', replacement.id, '同名副本');
  store.release('copy');
  renameSync(file, path.join(directory, 'copy.json'));
  renameSync(moved, file);
  restart();
  expect(open('restored').current).toMatchObject({ id, draft: '只属于原稿' });
});

it('keeps the active conversation when an in-app rename reverses an external move', async () => {
  const original = open().current.id;
  store.draft('a', original, '之前的独立草稿');
  store.release('a');
  const moved = path.join(directory, '外部改名.json');
  renameSync(file, moved);
  const active = open('moved', moved).current.id;
  expect(active).not.toBe(original);
  store.draft('moved', active, '本次改名要保留的草稿');
  const result = await renameDesignFile({
    filePath: moved,
    newName: path.basename(file),
  });
  if (result.status !== 'renamed') throw new Error('重命名失败');
  store.renamed(result.previousPath, result.filePath);
  restart();
  expect(open('after').current).toMatchObject({
    id: active,
    draft: '本次改名要保留的草稿',
  });
  expect(readFileSync(database).includes(Buffer.from('之前的独立草稿'))).toBe(
    true,
  );
});

it('deletes only after a successful trash operation and rejects old callbacks after restore', async () => {
  const id = open().current.id;
  const other = open('b', second).current.id;
  store.draft('b', other, '另一稿');
  store.begin('a', id, 'old', '删除这段对话');
  store.event(
    'old',
    { ...call, status: 'completed' },
    { args: {}, screenshot: { ...screenshot, dataUrl } },
  );
  store.finish('old', { status: 'stopped' }, changes, true);
  store.draft('a', id, '此稿草稿');
  const saver = new DesignFileSaver({
    projectDirectory: directory,
    conversations: store,
  });
  const trash = file + '.trash';
  for (const scenario of ['cancelled', 'failed', 'deleted']) {
    let documentId: string | undefined;
    const result = await trashDesignFile(
      file,
      async (target) => {
        documentId = store.identify(target);
        if (scenario === 'failed') throw new Error('未移动');
        renameSync(target, trash);
      },
      async () => scenario !== 'cancelled',
    );
    expect(result.status).toBe(scenario);
    if (result.status === 'deleted') saver.deleted(file, documentId);
    else expect(read().current.draft).toBe('此稿草稿');
  }
  store.draft('a', id, '迟到的文字');
  store.event(
    'old',
    { ...call, status: 'completed' },
    { args: {}, screenshot: { ...screenshot, dataUrl } },
  );
  store.finish('old', { status: 'failed', error: '迟到的错误' }, [], false);
  expect(store.detail('a', id, call.id)).toBeUndefined();
  expect(() => read()).toThrow('关闭');
  renameSync(trash, file);
  restart();
  const restored = open('restored');
  expect(restored.turns).toEqual([]);
  expect(restored.current.draft).toBe('');
  expect(store.recent('restored', id)).toEqual([]);
  expect(open('b', second).current.draft).toBe('另一稿');
  expect(readFileSync(database).includes(Buffer.from('删除这段对话'))).toBe(
    false,
  );
});

it('只设过协作者人数的对话不会被新建复用，旧对话默认五人且设置只属于原稿', () => {
  const first = open().current.id;
  store.draft('a', first, '原对话的草稿');
  restart();
  expect(open().current).toMatchObject({ id: first, collaboratorLimit: 5 });
  const configured = store.history({ type: 'new', sessionId: 'a' }).current;
  store.setCollaboratorLimit('a', configured.id, 2);
  const fresh = store.history({ type: 'new', sessionId: 'a' }).current;
  expect(fresh.id).not.toBe(configured.id);
  expect(fresh.collaboratorLimit).toBe(5);
  open('b', second);
  store.setCollaboratorLimit('b', configured.id, 3);
  restart();
  expect(open().conversations).toContainEqual({
    ...configured,
    collaboratorLimit: 2,
  });
  expect(store.recent('a', configured.id)).toEqual([]);
});

it('restores recent activity, draft, UTF-8 titles and paged turns independently of model history', () => {
  const first = open().current.id;
  expect(store.history({ type: 'new', sessionId: 'a' }).current.id).toBe(first);
  store.draft('a', first, '我的草稿');
  const { id } = store.history({ type: 'new', sessionId: 'a' }).current;
  expect(id).not.toBe(first);
  const prompt = '设计一个登录界面，使用蓝色背景。😊'.repeat(5);
  store.draft('a', id, prompt);
  store.begin('a', id, 'first', prompt);
  expect(read().current).toEqual({
    id,
    title: '设计一个登录界面，使用蓝色背景。😊设计一',
    draft: '',
    collaboratorLimit: 5,
  });
  store.draft('a', id, '下一条');
  store.finish(
    'first',
    { status: 'completed', reply: '第一个回复' },
    [],
    false,
  );
  for (let n = 1; n <= 25; n++) {
    store.begin('a', id, String(n), '需求' + n);
    store.finish(
      String(n),
      { status: 'completed', reply: '回复' + n },
      [],
      false,
    );
  }
  expect(read().moreTurns).toBe(true);
  expect(read().turns.map((t) => t.prompt)).toEqual(
    Array.from({ length: 20 }, (_, n) => '需求' + (n + 6)),
  );
  const page = store.history({
    type: 'read',
    sessionId: 'a',
    turnLimit: 40,
    conversationLimit: 1,
  });
  expect(page.turns.map((t) => t.prompt)).toEqual([
    prompt,
    ...Array.from({ length: 25 }, (_, n) => '需求' + (n + 1)),
  ]);
  expect(page.moreTurns).toBe(false);
  expect(page.moreConversations).toBe(true);
  expect(store.recent('a', id).map((t) => t.reply)).toEqual(
    Array.from({ length: 10 }, (_, n) => '回复' + (n + 16)),
  );
  store.history({ type: 'rename', sessionId: 'a', id, title: '注册流程' });
  store.history({ type: 'select', sessionId: 'a', id: first });
  restart();
  const { current, conversations } = open('c');
  expect(current).toEqual({
    id: first,
    title: '新对话',
    draft: '我的草稿',
    collaboratorLimit: 5,
  });
  expect(conversations[1]).toEqual({
    id,
    title: '注册流程',
    draft: '下一条',
    collaboratorLimit: 5,
  });
  store.history({ type: 'delete', sessionId: 'c', id: first });
  store.draft('c', first, '迟到');
  expect(read('c').current.id).toBe(id);
  const blank = store.history({ type: 'delete', sessionId: 'c', id });
  expect(blank.conversations).toHaveLength(1);
  expect(blank.current).toMatchObject({ title: '新对话', draft: '' });
  expect(blank.turns).toHaveLength(0);
});

it('restores a design token draft verbatim after restart', () => {
  const id = open().current.id;
  const draft = '将主要按钮填充改为 design token: brand.primary，标题不变';
  store.draft('a', id, draft);
  restart();
  expect(open('b').current.draft).toBe(draft);
});

it('keeps tool details separate from transient previews and refuses cross-session reads', () => {
  const id = open().current.id;
  const other = open('b', second).current.id;
  store.begin('a', id, 't1', '查看画面');
  store.event('t1', call, { args: { scale: 2 } });
  store.event('t1', { type: 'message', text: '正在查看' });
  store.event(
    't1',
    { ...call, status: 'completed' },
    {
      args: { scale: 2 },
      durationMs: 45,
      screenshot: { ...screenshot, dataUrl },
    },
  );
  store.event(
    't1',
    { ...call, id: 'twice', status: 'failed' },
    { args: { scale: 3 }, durationMs: 2, error: '截图失败' },
  );
  const another = store.history({ type: 'new', sessionId: 'a' }).current.id;
  expect(() => store.history({ type: 'delete', sessionId: 'a', id })).toThrow(
    '运行中',
  );
  expect(() => store.begin('a', another, 't2', '不能并发')).toThrow();
  expect(store.detail('a', another, call.id)).toBeUndefined();
  expect(store.detail('b', id, call.id)).toBeUndefined();
  expect(store.detail('a', id, call.id)?.screenshot?.dataUrl).toBe(dataUrl);
  expect(
    readFileSync(database).includes(Buffer.from('neverStoredAsText')),
  ).toBe(false);
  expect(store.detail('a', id, 'twice')).toEqual({
    args: { scale: 3 },
    durationMs: 2,
    error: '截图失败',
  });
  store.begin('b', other, 'other', '另一稿');
  store.event(
    'other',
    { ...call, id: 'b-image', status: 'completed' },
    { args: {}, screenshot: { ...screenshot, dataUrl: '另一张图' } },
  );
  store.finish('t1', { status: 'stopped' }, [], false);
  store.history({ type: 'select', sessionId: 'a', id });
  expect(read().turns[0].events).toEqual([
    { ...call, status: 'completed' },
    { type: 'message', text: '正在查看' },
    { ...call, id: 'twice', status: 'failed' },
  ]);
  store.release('a');
  store.event(
    't1',
    { ...call, status: 'completed' },
    { args: {}, screenshot: { ...screenshot, dataUrl } },
  );
  open('reopened');
  expect(store.detail('reopened', id, call.id)).toEqual({
    args: { scale: 2 },
    durationMs: 45,
    screenshot,
  });
  expect(store.detail('b', other, 'b-image')?.screenshot?.dataUrl).toBe(
    '另一张图',
  );
  store.history({ type: 'delete', sessionId: 'reopened', id });
  expect(store.detail('reopened', id, call.id)).toBeUndefined();
  expect(
    readFileSync(database).includes(Buffer.from('neverStoredAsText')),
  ).toBe(false);
});

it('keeps explicit stops but marks an unfinished turn interrupted on renderer detach', () => {
  const id = open().current.id;
  store.begin('a', id, 'stop', '调整颜色');
  store.finish('stop', { status: 'stopped' }, changes, true);
  store.begin('a', id, 'reload', '添加一个卡片');
  const batch: ToolEvent = {
    type: 'tool',
    id: 'card',
    text: 'batch_design',
    status: 'completed',
  };
  store.event('reload', batch);
  store.release('a', 'interrupted');
  const reopened = open('b');
  expect(reopened.turns).toEqual([
    {
      taskId: 'stop',
      prompt: '调整颜色',
      status: 'stopped',
      changed: true,
      events: [],
    },
    {
      taskId: 'reload',
      prompt: '添加一个卡片',
      status: 'interrupted',
      events: [batch],
    },
  ]);
  store.finish('reload', { status: 'stopped' }, [], false);
  restart();
  expect(open('c').turns).toEqual(reopened.turns);
});

it('marks orphaned turns interrupted without replay, while preserving all known terminal outcomes', () => {
  const id = open().current.id;
  for (const outcome of [
    { status: 'failed', error: '故障' },
    { status: 'timeout', error: '超时' },
    { status: 'completed', reply: '结束' },
  ] as const) {
    store.begin('a', id, outcome.status, outcome.status);
    store.finish(outcome.status, outcome, [], false);
  }
  store.begin('a', id, 'close', '关闭标签页');
  store.release('a');
  open('c');
  store.begin('c', id, 'crash', '未确认的请求');
  store.event('crash', { type: 'message', text: '正在提交' });
  store.event('crash', call, { args: { scale: 1 } });
  store.draft('c', id, '请检查 token=PRIVATE123456');
  restart();
  const page = open('after');
  expect(page.turns.map((t) => t.status)).toEqual([
    'failed',
    'timeout',
    'completed',
    'stopped',
    'interrupted',
  ]);
  expect(page.turns.at(-1)).toEqual({
    taskId: 'crash',
    prompt: '未确认的请求',
    status: 'interrupted',
    events: [
      { type: 'message', text: '正在提交' },
      { ...call, status: 'interrupted' },
    ],
  });
  expect(store.detail('after', id, call.id)?.args).toEqual({ scale: 1 });
  expect(page.current.draft).toBe('请检查 [已隐藏]');
  expect(readFileSync(database).includes(Buffer.from('PRIVATE123456'))).toBe(
    false,
  );
  store.begin('after', id, 'next', '查询最新设计稿');
  store.finish('next', { status: 'completed', reply: '已核对' }, [], false);
  restart();
  expect(open('again').turns.map((t) => t.status)).toEqual([
    'failed',
    'timeout',
    'completed',
    'stopped',
    'interrupted',
    'completed',
  ]);
});
