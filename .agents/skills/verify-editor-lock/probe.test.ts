import {
  existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, statSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument, createEditorSession } from '@design-ai/editor-core';
import { McpAccess } from '../../../packages/mcp-server/src/auth/access';
import { AgentAccess } from '../../../packages/mcp-server/src/auth/agents';
import { McpDocuments } from '../../../packages/mcp-server/src/documents';
import { McpTasks } from '../../../packages/mcp-server/src/tasks/tasks';
import { readDesignFile } from '../../../apps/desktop/src/electron-main/read-design-file';
import { AgentRuns } from '../../../apps/desktop/src/electron-main/mcp/agent';
import { McpEditor } from '../../../apps/desktop/src/electron-main/mcp/editor';
import type { DesignAiApi } from '../../../apps/desktop/src/electron-preload/contract';
import { publicPrompt } from '../../../apps/desktop/src/electron-preload/conversations';
import type { EditorRequest } from '../../../apps/desktop/src/electron-preload/editor';
import type { TaskRequest } from '../../../apps/desktop/src/electron-preload/tasks';
import type { StartLocalTask } from '../../../apps/desktop/src/electron-render/App';
import { startEditorTask } from '../../../apps/desktop/src/electron-render/editor-state';
import { useMcpTasks } from '../../../apps/desktop/src/electron-render/mcp/useMcpTasks';
import { useMcpEditor } from '../../../apps/desktop/src/electron-render/mcp/useMcpEditor';
import { useAgent } from '../../../apps/desktop/src/electron-render/use-agent';
import {
  activeProjectOf, applyOpenToWorkspace, initialWorkspaceState, projectPath,
} from '../../../apps/desktop/src/electron-render/workspace';

vi.mock('../../../apps/desktop/src/electron-render/mcp/layout', () => ({
  measureLayout: vi.fn(),
}));

const operations = [{
  type: 'insert', parentId: null,
  element: { type: 'frame', name: '写入验证', width: 10, height: 10 },
}];
const windowId = 'window';
const output = process.env.LOCK_OUTPUT!;
function record(file: string, data: unknown) {
  writeFileSync(path.join(output, file + '.json'), JSON.stringify(data, null, 2));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('实测 writer 身份和旧 finish，独立回放停止后立即重开时迟到的发布', async () => {
  const session = createEditorSession(createBlankDocument());
  const first = session.beginWriteTask()!;
  expect(session.beginWriteTask()).toBeUndefined();
  expect(session.canWrite(first.writer)).toBe(true);
  first.finish();
  expect(session.canWrite(first.writer)).toBe(false);
  const second = session.beginWriteTask()!;
  const writerReused = session.canWrite(first.writer);
  first.finish();
  const foreignFinish = !session.canWrite(second.writer);
  second.finish();

  const gate = Promise.withResolvers<void>();
  const prepared = Promise.withResolvers<void>();
  const start = (taskId: string) => {
    const task = startEditorTask(
      { windowId, sessionId: 's', session, taskId, targets: 'document' },
      () => {},
      () => { prepared.resolve(); return gate.promise; },
    );
    if (!task.ok) throw new Error(task.error.message);
    return task;
  };
  const old = start('old');
  const delayed = old.submit({ operations });
  await prepared.promise;
  old.stop();
  const next = start('new');
  gate.resolve();
  const result = await delayed;
  if (!result.success) expect(result.error.code).toBe('TASK_INACTIVE');
  const staleWrite = session.getSnapshot().revision === 1;
  expect(result.success).toBe(staleWrite);
  old.stop();
  expect(next.signal.aborted).toBe(foreignFinish);
  next.stop();
  record('session', { writerReused, foreignFinish, staleWrite });
});

// 只接管 IPC 的排队/投递和 Codex 进程。两个标签都已加载，省去 App 的输入框和保存 UI。
async function desktop(file: string, alias: string, omitIdentity = false) {
  let workspace = initialWorkspaceState;
  for (const name of [file, alias]) {
    const result = await readDesignFile(name);
    expect(result.status).toBe('opened');
    // 文件系统可能不提供文件号。单独验证这时目录规范化仍能保证互斥。
    if (omitIdentity && result.status === 'opened') delete result.linkIdentity;
    workspace = applyOpenToWorkspace(workspace, result);
  }
  const first = workspace.projects[0];
  const current = activeProjectOf(workspace)!;
  const target = (tab: typeof first) => ({
    windowId, documentId: tab.id, sessionId: tab.state.sessionId!,
  });
  const start: StartLocalTask = Object.assign(
    ((input, check) => {
      const tab = input.target
        ? workspace.projects.find((p) => p.id === input.target!.documentId)!
        : current;
      if (input.target) expect(input.target).toEqual(expect.objectContaining(target(tab)));
      return startEditorTask(
        { ...input, ...target(tab), session: tab.state.session! }, () => {}, check,
      );
    }) as StartLocalTask,
    { targetFor: (name: string) => {
      const tab = workspace.projects.find((p) => projectPath(p) === name);
      return tab && target(tab);
    } },
  );

  const editor = new McpEditor();
  const queue: TaskRequest[] = [];
  let readSession!: Parameters<DesignAiApi['onEditorRequest']>[0];
  const sender = { send: (_channel: string, request: TaskRequest | EditorRequest) => {
    if (request.command === 'read-session') editor.receive(sender, readSession(request));
    else if (request.command) queue.push(request);
  } };
  editor.attach(sender);
  const access = new McpAccess();
  access.setEnabled(true);
  const client = access.createClient('验证客户端');
  access.grant(client.id, path.dirname(file), 'read-write');
  const identity = access.authenticate(client.token)!;
  const docs = new McpDocuments(access);
  const doc = docs.register(identity, file)!;
  const tasks = new McpTasks(docs, editor.tasks.begin);
  access.onChange((id) => tasks.recheckAccess(id));
  const agents = new AgentAccess();
  let token: string | undefined;
  const runs = new AgentRuns(editor, sender, Promise.resolve({
    address: 'http://127.0.0.1',
    issueAgent: (task) => agents.issue(task),
  }), async (request) => {
    token = request.token;
    await new Promise<void>((done) => request.signal.addEventListener('abort', () => done()));
    return '';
  });
  let receive!: Parameters<DesignAiApi['onTaskRequest']>[0];
  let revokeOnApproval = false;
  let checkedAfterRevoke = false;
  const allowAdoption = Promise.withResolvers<void>();
  vi.stubGlobal('designAi', {
    publicPrompt,
    syncEditor: (sync) => editor.sync(sender, sync),
    onEditorRequest(listener) { readSession = listener; return () => {}; },
    onTaskRequest(listener) { receive = listener; return () => {}; },
    confirmExternalWrite(binding) {
      const approved = editor.tasks.canPublish(sender, binding);
      if (revokeOnApproval && !approved) checkedAfterRevoke = true;
      return approved;
    },
    async canPublishTask(binding) {
      const approved = editor.tasks.canPublish(sender, binding);
      if (revokeOnApproval && approved) {
        access.revoke(client.id);
        expect(editor.tasks.canPublish(sender, binding)).toBe(false);
      }
      return approved;
    },
    runAgent: async (input) => {
      await allowAdoption.promise;
      return runs.run(input);
    },
    stopAgent: async (binding) => runs.stop(binding),
    onAgentProgress: () => () => {},
  } satisfies Partial<DesignAiApi>);

  const hook = renderHook(() => {
    const local = useMcpTasks(windowId, true, workspace, start, () => {
      throw new Error('该回放要求标签已加载');
    });
    useMcpEditor(windowId, workspace, true, local.running);
    return { local, agent: useAgent(workspace, local.beginAgent) };
  });

  async function deliver(command: TaskRequest['command'], deferReply = false) {
    const message = queue.shift()!;
    expect(message.command).toBe(command);
    let reply!: () => void;
    await act(async () => {
      // preload.onTaskRequest 将渲染端的失效异常转换为错误响应。
      const result = await Promise.resolve(receive(message)).catch((error) => {
        expect(error).toMatchObject({ message: 'TASK_INACTIVE' });
        return { error: 'TASK_INACTIVE' };
      });
      reply = () => editor.tasks.receive(sender, {
        requestId: message.requestId, command, windowId,
        taskId: message.payload.taskId, ...result,
      });
      if (!deferReply) reply();
    });
    return reply;
  }
  const begin = () => tasks.begin(identity, doc.documentId, 'document');
  const submit = (taskId: string) =>
    tasks.submit(identity, { taskId, operations, batchId: 'batch' });
  const firstSession = first.state.session!;
  return {
    firstSession, begin, submit, deliver,
    async race() {
      const split = firstSession !== current.state.session;
      // 暂存先到的 MCP 开始回执。在两个本地获取动作之间不交付回执。
      const pending = begin();
      const reply = await deliver('begin-task', true);
      let busy: string | undefined;
      await act(async () => { busy = hook.result.current.agent.send('写入', () => {}); });
      reply();
      const external = await pending;
      if (busy !== undefined) {
        expect(busy).toContain('已有正在进行的任务');
        expect(hook.result.current.local.running.size).toBe(1);
        return { split, bothPublished: false };
      }
      await act(async () => { allowAdoption.resolve(); });
      const grant = agents.authenticate(Buffer.from(token!))!;
      expect(grant.isActive()).toBe(true);
      expect(hook.result.current.local.running.size).toBe(2);
      if (grant.role !== 'coordinator') throw new Error('需要主智能体授权');
      const assignment = await grant.review.delegate({
        task: '写入验证', brief: '创建画框', context: '空白稿', scope: { insertAtRoot: true },
      }, grant.issueWorker);
      expect(assignment.status).toBe('running');
      const worker = agents.authenticate(Buffer.from(token!))!;
      if (worker.role !== 'worker') throw new Error('需要协作者授权');
      expect(worker.scope.assignmentId).toBe(assignment.assignmentId);
      const one = submit(external.taskId);
      worker.beforeBatch();
      const two = worker.batches.submit({
        ...worker.task.session, submit: (ops) => worker.review.submit(ops, worker),
      }, { batchId: 'batch', operations });
      await vi.waitFor(() => expect(queue).toHaveLength(2));
      await deliver('batch-design');
      await deliver('batch-design');
      expect((await one).success).toBe(true);
      expect((await two).success).toBe(true);
      expect(firstSession.getSnapshot().revision).toBe(1);
      expect(current.state.session!.getSnapshot().revision).toBe(1);
      return { split, bothPublished: true };
    },
    async revoke() {
      const pending = begin();
      await deliver('begin-task');
      const { taskId } = await pending;
      revokeOnApproval = true;
      const batch = submit(taskId).catch((error) => {
        expect(error).toMatchObject({ message: 'TASK_INACTIVE' });
        return { success: false };
      });
      await deliver('batch-design');
      expect(tasks.owned(identity, taskId)).toBeUndefined();
      const result = await batch;
      const revision = firstSession.getSnapshot().revision;
      await deliver('end-task');
      expect(firstSession.canWrite()).toBe(true);
      expect(result.success).toBe(revision > 0);
      return { success: result.success, revision, checkedAfterRevoke };
    },
    async stop() {
      await act(async () => {
        for (const tab of workspace.projects) tab.state.session!.stopWriteTask();
        await runs.close();
      });
      editor.detach(sender);
      await tasks.close();
      hook.unmount();
    },
  };
}

async function fixture(run: (folder: string, file: string) => Promise<void>) {
  const folder = mkdtempSync(path.join(tmpdir(), 'lock-files-'));
  try {
    const dir = path.join(folder, 'design');
    mkdirSync(dir);
    const file = path.join(dir, 'draft.json');
    writeFileSync(file, JSON.stringify(createBlankDocument()));
    await run(folder, file);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

it('同一文件的路径与并发写入，逐条实测设备号和文件号', () =>
  fixture(async (folder, file) => {
    const dir = path.dirname(file);
    const junction = path.join(folder, 'alias');
    symlinkSync(dir, junction, 'junction');
    const hardlink = path.join(dir, 'link.json');
    const upper = path.join(dir, 'DRAFT.json');
    const paths = {
      same: file, junction: path.join(junction, 'draft.json'),
      junctionWithoutIdentity: path.join(junction, 'draft.json'),
      ...(existsSync(upper) && { case: upper }), hardlink,
    };
    const routes: Record<string, unknown> = {};
    const identity = (name: string) => {
      const { dev, ino } = statSync(name, { bigint: true });
      expect(ino).not.toBe(0n);
      return [dev, ino];
    };
    for (const [kind, name] of Object.entries(paths)) {
      if (kind === 'hardlink') linkSync(file, hardlink);
      expect(identity(name)).toEqual(identity(file));
      const app = await desktop(file, name, kind === 'junctionWithoutIdentity');
      try { routes[kind] = await app.race(); }
      finally { await app.stop(); }
    }
    record('routes', routes);
  }));

it('主进程已给出允许答复，撤销客户端后再投递答复，最后投递解锁', () =>
  fixture(async (_, file) => {
    const app = await desktop(file, file);
    try { record('revoke', await app.revoke()); }
    finally { await app.stop(); }
  }));

it('开始请求超时、空闲超时、提交超时的收尾消息和立即接替', () =>
  fixture(async (_, file) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const app = await desktop(file, file);
    try {
      const late = expect(app.begin()).rejects.toThrow('超时');
      await vi.advanceTimersByTimeAsync(15000);
      await late;
      await app.deliver('begin-task');
      expect(app.firstSession.canWrite()).toBe(false);
      await app.deliver('end-task');
      expect(app.firstSession.canWrite()).toBe(true);
      const idle = app.begin();
      await app.deliver('begin-task');
      const old = await idle;
      await vi.advanceTimersByTimeAsync(300000);
      await app.deliver('end-task');
      const next = app.begin();
      await app.deliver('begin-task');
      const active = await next;
      await expect(app.submit(old.taskId)).rejects.toThrow('TASK_INACTIVE');
      const timeout = expect(app.submit(active.taskId)).rejects.toMatchObject({
        code: 'BATCH_RESULT_UNKNOWN',
      });
      await vi.advanceTimersByTimeAsync(15000);
      await timeout;
      await app.deliver('batch-design');
      await app.deliver('end-task');
      expect(app.firstSession.canWrite()).toBe(true);
      expect(app.firstSession.getSnapshot().revision).toBe(0);
    } finally { await app.stop(); }
  }));
