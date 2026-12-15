import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createEditorSession,
  type EditorSession,
} from '@design-ai/editor-core';
import {
  applyDesignOperationBatch,
  createDesignBatchSubmitter,
} from '@design-ai/design-tools';
import { expect, it, onTestFinished, vi } from 'vitest';
import { McpAccess, startMcpServer } from '../src';
import { agentTask } from './agent-fixture';
import { connectClient, grantWriter } from './client-fixture';

const minute = 60_000;
const card = {
  type: 'insert',
  parentId: null,
  element: { type: 'frame', name: '登录卡片', width: 360, height: 180 },
};

async function setup(
  beforePublish?: () => Promise<void>,
  afterLock?: () => void,
) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const directory = await mkdtemp(path.join(tmpdir(), 'idle-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const access = new McpAccess();
  const owner = grantWriter(access, directory, '设计师');
  const sessions = new Map<string, EditorSession>();
  const service = await startMcpServer({
    preferredPort: 0,
    access,
    openDocumentState: (file) => (sessions.has(file) ? 'idle' : undefined),
    async readSession(filePath) {
      const session = sessions.get(filePath);
      if (!session) return;
      const { document, revision, selectedElementIds } = session.getSnapshot();
      return {
        document,
        revision,
        selection: selectedElementIds,
        isActive: false,
        task: { status: session.canWrite() ? 'idle' : 'running' },
      };
    },
    async beginTask({ filePath, taskId }, load, onFinish, canPublish) {
      const session =
        sessions.get(filePath) ?? createEditorSession(await load());
      sessions.set(filePath, session);
      const task = session.beginWriteTask(onFinish);
      if (!task) throw new Error('DOCUMENT_BUSY');
      afterLock?.();
      const binding = {
        windowId: 'main',
        sessionId: filePath,
        taskId,
        session,
        scope: 'document' as const,
      };
      const submit = createDesignBatchSubmitter(
        binding,
        () => (canPublish() ? binding : undefined),
        undefined,
        { writer: task.writer, beforePublish },
      );
      return {
        revision: task.startRevision,
        submit: (operations: unknown[]) => submit({ operations }),
        end: async () => task.finish(),
      };
    },
  });
  onTestFinished(() => service.close());
  async function connect(address: string, token: string) {
    const client = await connectClient(address, token, 'editor');
    onTestFinished(() => client.close());
    const call = (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args }, { timeout: 60 * minute });
    return { call, client };
  }
  const { call, client } = await connect(service.address, owner.token);
  async function start(name: string, invoke = call) {
    const { directories } = (await invoke('list_directories', {}))
      .structuredContent as { directories: { id: string }[] };
    const directoryId = directories[0].id;
    const { documentId } = (
      await invoke('create_document', { directoryId, name })
    ).structuredContent as { documentId: string };
    const { taskId } = (
      await invoke('begin_task', { documentId, scope: 'document' })
    ).structuredContent as { taskId: string };
    const state = async () =>
      (await invoke('get_editor_state', { documentId })).structuredContent;
    const session = sessions.get(path.join(directory, name + '.json'))!;
    return { taskId, state, session, documentId };
  }
  return { service, call, start, client, connect, owner, access, directory };
}

it('续期、批次和结束任务都按原值匹配任务 ID，不能用带空格的 ID 操作已有任务', async () => {
  const { call, start } = await setup();
  const { taskId } = await start('登录');
  for (const [name, args] of Object.entries({
    heartbeat_task: {},
    batch_design: { batchId: 'first', operations: [card] },
    end_task: {},
  })) {
    const result = await call(name, { taskId: ' ' + taskId + ' ', ...args });
    expect(result.isError, name).toBe(true);
  }
  expect((await call('heartbeat_task', { taskId })).structuredContent).toEqual({
    taskId,
    status: 'running',
  });
});

it('轮换令牌只释放原客户端的锁，关闭外部访问保留内部任务，恢复授权后旧任务仍失效', async () => {
  const { access, service, start, connect, owner, directory } = await setup();
  const peer = access.createClient('其他设计师');
  access.grant(peer.id, directory, 'read-write');
  const other = await connect(service.address, peer.token);
  const third = agentTask('首页');
  const internal = await connect(
    service.address,
    service.issueAgent(third.task).token,
  );
  const first = await start('登录');
  const second = await start('注册', other.call);

  access.rotate(owner.id);
  expect(first.session.canWrite()).toBe(true);
  expect(second.session.canWrite()).toBe(false);
  expect(third.editor.canWrite()).toBe(false);
  access.setEnabled(false);
  expect(second.session.canWrite()).toBe(true);
  expect((await internal.call('get_editor_state', {})).isError).toBeFalsy();
  access.setEnabled(true);
  expect(
    (await other.call('heartbeat_task', { taskId: second.taskId })).content,
  ).toMatchObject([{ text: 'TASK_INACTIVE' }]);
  const next = await start('设置', other.call);
  access.revoke(peer.id);
  expect(next.session.canWrite()).toBe(true);
  expect(third.editor.canWrite()).toBe(false);
});

it('父目录降级不影响同一客户端仍有独立写入权的子目录任务', async () => {
  const { access, owner, directory, start, call } = await setup();
  const parent = await start('首页');
  const child = await mkdtemp(path.join(directory, 'child-'));
  access.grant(owner.id, child, 'read-write');
  const [root, grant] = access.settings().clients[0].directories;
  const { documentId } = (
    await call('create_document', { directoryId: grant.id, name: '登录' })
  ).structuredContent as { documentId: string };
  const { taskId } = (
    await call('begin_task', { documentId, scope: 'document' })
  ).structuredContent as { taskId: string };
  access.setPermission(owner.id, root.id, 'read');
  expect(parent.session.canWrite()).toBe(true);
  expect((await call('heartbeat_task', { taskId })).isError).toBeFalsy();
  access.removeDirectory(owner.id, grant.id);
  expect(
    (await call('get_editor_state', { documentId })).structuredContent,
  ).toMatchObject({ task: { status: 'idle' } });
});

it('开始写入时失去目录权限，即使收到编辑器响应前恢复授权也不能持锁', async () => {
  const { access, owner, call } = await setup(undefined, () => {
    access.setPermission(owner.id, directoryId, 'read');
    access.setPermission(owner.id, directoryId, 'read-write');
  });
  const directoryId = access.settings().clients[0].directories[0].id;
  const { documentId } = (
    await call('create_document', { directoryId, name: '首页' })
  ).structuredContent as { documentId: string };
  const result = await call('begin_task', { documentId, scope: 'document' });
  expect(result.content).toMatchObject([{ text: 'TASK_INACTIVE' }]);
  expect(
    (await call('get_editor_state', { documentId })).structuredContent,
  ).toMatchObject({ task: { status: 'idle' } });
});

it('第 4 分钟续期后再空闲 5 分钟才恢复手动写入', async () => {
  const { service, call, start } = await setup();
  const { taskId, state, session } = await start('登录');
  vi.advanceTimersByTime(4 * minute);
  expect(
    (await call('heartbeat_task', { taskId })).structuredContent,
  ).toMatchObject({ taskId });
  expect(service.recentCalls()[0]).toMatchObject({
    tool: 'heartbeat_task',
    documentName: '登录',
    result: 'success',
  });
  vi.advanceTimersByTime(5 * minute - 1);
  expect(await state()).toMatchObject({ task: { status: 'running' } });
  const insert = () =>
    applyDesignOperationBatch(session, { operations: [card] });
  expect(insert()).toMatchObject({ error: { code: 'DOCUMENT_BUSY' } });
  vi.advanceTimersByTime(1);
  expect(await state()).toMatchObject({ task: { status: 'idle' } });
  expect(insert().success).toBe(true);
  expect((await call('heartbeat_task', { taskId })).content).toMatchObject([
    { text: 'TASK_INACTIVE' },
  ]);
});

it('主进程恢复时即使定时器尚未执行也拒绝过期任务的续期', async () => {
  const { start, call } = await setup();
  const { taskId, session } = await start('首页');
  vi.setSystemTime(Date.now() + 5 * minute);
  expect((await call('heartbeat_task', { taskId })).content).toMatchObject([
    { text: 'TASK_INACTIVE' },
  ]);
  expect(session.canWrite()).toBe(true);
});

it('其他客户端的请求和同一客户端在另一份稿的续期不延长断线任务', async () => {
  const { start, call, connect, client, service, access, directory } =
    await setup();
  const stranger = access.createClient('其他设计师');
  access.grant(stranger.id, directory, 'read-write');
  const other = await connect(service.address, stranger.token);
  const first = await start('登录');
  const second = await start('首页');
  vi.advanceTimersByTime(4 * minute);
  expect(
    (await other.call('heartbeat_task', { taskId: first.taskId })).content,
  ).toMatchObject([{ text: 'TASK_INACTIVE' }]);
  expect(
    (await call('heartbeat_task', { taskId: second.taskId })).isError,
  ).toBeFalsy();
  await client.close();
  expect(first.session.canWrite()).toBe(false);
  vi.advanceTimersByTime(minute);
  expect(first.session.canWrite()).toBe(true);
  expect(second.session.canWrite()).toBe(false);
  vi.advanceTimersByTime(4 * minute);
  expect(second.session.canWrite()).toBe(true);
});

it('服务关闭时释放本轮编辑锁，重启后同一凭据也不能恢复旧任务', async () => {
  const { service, start, client, connect, access, owner } = await setup();
  const { taskId, session } = await start('首页');
  await client.close();
  expect(session.canWrite()).toBe(false);
  await service.close();
  expect(session.canWrite()).toBe(true);
  const restarted = await startMcpServer({ preferredPort: 0, access });
  onTestFinished(() => restarted.close());
  const { call } = await connect(restarted.address, owner.token);
  expect((await call('heartbeat_task', { taskId })).content).toMatchObject([
    { text: 'TASK_INACTIVE' },
  ]);
});

it('长批次执行时暂停空闲计时，从最后一次响应起计满 5 分钟后整轮可撤销', async () => {
  const { start, call } = await setup(async () => {
    vi.advanceTimersByTime(10 * minute);
  });
  const { taskId, session } = await start('登录');
  for (const batchId of ['first', 'second']) {
    vi.advanceTimersByTime(4 * minute);
    const result = await call('batch_design', {
      taskId,
      batchId,
      operations: [card],
    });
    expect(result.structuredContent).toMatchObject({ success: true });
  }
  vi.advanceTimersByTime(5 * minute - 1);
  expect(session.canWrite()).toBe(false);
  vi.advanceTimersByTime(1);
  expect(session.getSnapshot().document.children).toHaveLength(2);
  expect(session.dispatch({ type: 'undo' }).snapshot.document.children).toEqual(
    [],
  );
});

it('在批次执行期间收到续期也要等批次完成后才重新计时', async () => {
  const { start, call } = await setup(async () => {
    const heartbeat = await call('heartbeat_task', { taskId });
    expect(heartbeat.isError).toBeFalsy();
    vi.advanceTimersByTime(6 * minute);
  });
  const { taskId, session } = await start('登录');
  const result = await call('batch_design', {
    taskId,
    batchId: 'one',
    operations: [card],
  });
  expect(result.structuredContent).toMatchObject({ success: true });
  vi.advanceTimersByTime(5 * minute);
  expect(session.canWrite()).toBe(true);
});

it('结束后迟到的批次响应不能恢复旧任务或延长同稿下一轮', async () => {
  const { start, call } = await setup(async () => {
    await call('end_task', { taskId });
    await call('begin_task', { documentId, scope: 'document' });
    vi.advanceTimersByTime(4 * minute);
  });
  const { taskId, documentId, session } = await start('登录');
  const result = await call('batch_design', {
    taskId,
    batchId: 'late',
    operations: [card],
  });
  expect(result.structuredContent).toMatchObject({
    error: { code: 'TASK_INACTIVE' },
  });
  expect((await call('heartbeat_task', { taskId })).content).toMatchObject([
    { text: 'TASK_INACTIVE' },
  ]);
  expect(session.getSnapshot().document.children).toEqual([]);
  expect(session.canWrite()).toBe(false);
  vi.advanceTimersByTime(minute);
  expect(session.canWrite()).toBe(true);
});
