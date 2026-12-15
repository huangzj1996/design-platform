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
  expect(current).toEqual({ id: first, title: '新对话', draft: '我的草稿' });
  expect(conversations[1]).toEqual({ id, title: '注册流程', draft: '下一条' });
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
