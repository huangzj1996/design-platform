import { layoutDesignDocument } from '@design-ai/design-schema';
import { expect, it, onTestFinished } from 'vitest';
import { startMcpServer, type AgentToolCall, type McpHost } from '../src';
import { connectAgent, deferred } from './agent-fixture';
import { card } from './batch-fixture';
import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';

async function listen(host: McpHost = {}) {
  const service = await startMcpServer({ preferredPort: 0, ...host });
  onTestFinished(() => service.close());
  return service;
}

it('内置工具只按顶层元素分页，运行中增减选区不影响文字与结构化结果', async () => {
  const editor = createEditorSession({
    ...createBlankDocument(),
    children: ['first', 'second'].map((id) => ({
      id,
      type: 'frame',
      name: '稿'.repeat(30000),
      width: 320,
      height: 180,
      children: [1, 2, 3].map((n) => ({
        id: id + n,
        type: 'rectangle',
        width: 40,
        height: 20,
      })),
    })),
  });
  const agent = await connectAgent(await listen(), '登录', { editor });
  const { tools } = await agent.client.listTools();
  expect(
    tools.find((t) => t.name === 'get_editor_state')?.description,
  ).not.toMatch(/选区|selection/);
  const start = await agent.call('get_editor_state');
  expect(start.structuredContent).toMatchObject({
    total: 2,
    nextCursor: '1',
    topLevelElements: [{ id: 'first' }],
  });
  expect(JSON.stringify(start)).not.toContain('selection');
  for (const elementIds of [['first1'], ['first1', 'first2', 'second3'], []]) {
    editor.dispatch({ type: 'select', elementIds });
    expect(editor.getSnapshot().selectedElementIds).toEqual(elementIds);
    expect(await agent.call('get_editor_state')).toEqual(start);
    const page = await agent.call('get_editor_state', { cursor: '1' });
    expect(page.structuredContent).toMatchObject({
      total: 2,
      nextCursor: null,
      topLevelElements: [{ id: 'second' }],
    });
    expect(JSON.stringify(page)).not.toMatch(/selection|first1|first2|second3/);
  }
});

it('关闭外部访问后只提供 10 个设计工具，拒绝指定稿、任务或访问文件，调用记录无凭据', async () => {
  const service = await listen();
  const a = await connectAgent(service, 'A');
  const b = await connectAgent(service, 'B');
  expect(() => service.issueAgent(a.task)).toThrow('DOCUMENT_BUSY');
  const { tools } = await a.client.listTools();
  expect(tools.map((tool) => tool.name).sort()).toEqual([
    'batch_design',
    'batch_get',
    'get_editor_state',
    'get_schema',
    'get_screenshot',
    'get_variables',
    'inspect_layout',
    'review_checkpoint',
    'search_elements',
    'snapshot_layout',
  ]);
  expect(JSON.stringify(tools)).not.toMatch(/documentId|taskId/);
  const input = tools.find((tool) => tool.name === 'batch_design')!.inputSchema;
  expect(Object.keys(input.properties ?? {}).sort()).toEqual([
    'batchId',
    'operations',
  ]);
  expect(a.activity()).toBe(0);
  for (const { name } of tools) {
    const args =
      name === 'batch_design'
        ? { batchId: '1', operations: [card] }
        : name === 'batch_get'
          ? { elementIds: ['card'] }
          : {};
    for (const injected of [{ documentId: 'B' }, { taskId: b.task.taskId }]) {
      expect((await a.call(name, { ...args, ...injected })).isError, name).toBe(
        true,
      );
      expect(service.recentCalls()[0]).toMatchObject({
        client: '内置 Agent',
        tool: name,
        error: '工具参数不符合要求',
      });
    }
  }
  for (const name of [
    'list_directories',
    'search_documents',
    'create_document',
    'rename_document',
    'begin_task',
    'heartbeat_task',
    'end_task',
  ]) {
    await expect(a.call(name)).rejects.toThrow();
  }
  expect(a.editor.getSnapshot().revision).toBe(0);
  expect(b.editor.getSnapshot().revision).toBe(0);
  expect(b.activity()).toBe(0);
  const state = await a.call('get_editor_state');
  expect(state.structuredContent).toMatchObject({
    name: 'A',
    task: { status: 'running' },
  });
  expect(JSON.stringify(state)).not.toMatch(/documentId|taskId|filePath/);
  await a.call('get_schema', { [a.token]: '保密' });
  const calls = JSON.stringify(service.recentCalls());
  expect(calls).not.toContain(a.token);
  expect(calls).not.toContain(b.task.taskId);
  expect(calls).not.toContain('保密');
});

it('按每次调用匹配参数、耗时与结果，校验失败和重试都有记录，设置页只显示摘要', async () => {
  const service = await listen();
  const events: AgentToolCall[] = [];
  const agent = await connectAgent(service, '记录', {
    onTool: (event) => events.push(event),
  });
  const rejected = await agent.batch('invalid', [{ type: 'unknown' }]);
  const accepted = await agent.batch('corrected');
  expect(await agent.batch('corrected')).toEqual(accepted);
  await agent.call('get_schema', { unexpected: 1 });
  await expect(agent.call('begin_task')).rejects.toThrow();
  expect(events).toHaveLength(10);
  expect(new Set(events.map((e) => e.id)).size).toBe(5);
  const entries = [
    ['batch_design', { batchId: 'invalid' }, 'failed', rejected],
    ['batch_design', { batchId: 'corrected' }, 'completed', accepted],
    ['batch_design', { batchId: 'corrected' }, 'completed', accepted],
    ['get_schema', { unexpected: 1 }, 'failed', undefined],
    ['begin_task', {}, 'failed', undefined],
  ] as const;
  for (const [index, [name, args, status, result]] of entries.entries()) {
    const start = events[index * 2];
    const finish = events[index * 2 + 1];
    expect(start).toMatchObject({ name, args, status: 'running' });
    expect(finish).toMatchObject({
      id: start.id,
      name,
      args,
      status,
      result,
      durationMs: expect.any(Number),
      ...(status === 'failed' && { error: expect.any(String) }),
    });
  }
  expect(agent.editor.getSnapshot().revision).toBe(1);
  expect(JSON.stringify(service.recentCalls())).not.toMatch(
    /corrected|登录卡片|unexpected/,
  );
});

it('A 与 B 并行使用相同批次 ID，撤销 A 的访问不影响 B 或 A 的下一轮，同路径重开仍拒绝旧凭据', async () => {
  const service = await listen();
  const a = await connectAgent(service, 'A');
  const b = await connectAgent(service, 'B');
  expect(a.token).not.toBe(b.token);
  const bCard = { ...card, element: { ...card.element, name: 'B 稿' } };
  await Promise.all([
    a.batch('1'),
    b.batch('1', [bCard, { ...bCard, ref: 'second' }]),
  ]);
  const id = b.editor.getSnapshot().document.children[1].id;
  expect((await a.call('get_editor_state')).structuredContent).toMatchObject({
    name: 'A',
    isActive: false,
    revision: 1,
    topLevelElements: [{ name: '登录卡片' }],
  });
  expect((await a.call('batch_get', { elementIds: [id] })).isError).toBe(true);
  expect(await a.batch('2', [{ type: 'delete', id }])).toMatchObject({
    error: { code: 'ELEMENT_NOT_FOUND' },
  });
  a.revoke();
  a.revoke();
  await expect(a.client.listTools()).rejects.toThrow();
  await a.task.session.end();
  const next = await connectAgent(service, 'A', { editor: a.editor });
  expect(await next.batch('1')).toMatchObject({ revision: 2 });
  await expect(a.batch('3')).rejects.toThrow();
  expect(
    await b.batch('2', [
      { type: 'update', id, properties: { cornerRadius: 12 } },
    ]),
  ).toMatchObject({ success: true, revision: 2 });
  expect(
    (await b.call('batch_get', { elementIds: [id] })).structuredContent,
  ).toMatchObject({
    elements: [{ name: 'B 稿', cornerRadius: 12 }],
  });
  await next.task.session.end();
  expect(() => service.issueAgent(a.task)).toThrow('TASK_INACTIVE');
  const reopened = await connectAgent(service, 'A');
  await expect(next.call('get_editor_state')).rejects.toThrow();
  expect(
    (await reopened.call('get_editor_state')).structuredContent,
  ).toMatchObject({ name: 'A', revision: 0, topLevelElements: [] });
});

it('按原会话读取后台稿最新元素、变量、布局和图像，查询不写稿，渲染途中撤权不返回图像', async () => {
  const started = deferred();
  const release = deferred();
  const service = await listen({
    async measureLayout({ document }) {
      const { roots, issues } = layoutDesignDocument(document);
      return {
        entries: roots.map(({ box, element }) => ({
          id: element.id,
          type: element.type,
          ...box,
          absoluteX: box.x,
          absoluteY: box.y,
          rotation: 0,
        })),
        issues,
      };
    },
    async renderScreenshot({ document, elementId }) {
      const first = document.children[0];
      if (elementId) {
        started.resolve();
        await release.promise;
      }
      return {
        width: 320,
        height: 180,
        bounds: { x: 0, y: 0, width: 320, height: 180 },
        scale: 1,
        data: Buffer.from(first.id).toString('base64'),
        warnings: ['缺少资源'],
      };
    },
  });
  const events: AgentToolCall[] = [];
  const agent = await connectAgent(service, '登录', {
    onTool: (event) => events.push(event),
  });
  await agent.batch('1');
  const snapshot = agent.editor.getSnapshot();
  const id = snapshot.document.children[0].id;
  for (const [tool, args, expected] of [
    ['get_schema', {}, { version: 2 }],
    ['get_editor_state', {}, { revision: 1, topLevelElements: [{ id }] }],
    [
      'batch_get',
      { elementIds: [id] },
      { revision: 1, elements: [{ id, name: '登录卡片' }] },
    ],
    ['search_elements', { name: '登录' }, { revision: 1, results: [{ id }] }],
    ['get_variables', {}, { revision: 1, variables: {} }],
    ['snapshot_layout', {}, { revision: 1, layout: [{ id, width: 320 }] }],
    [
      'snapshot_layout',
      { elementId: id },
      { revision: 1, layout: { id, height: 180 } },
    ],
  ] as const) {
    const before = agent.activity();
    expect(
      (await agent.call(tool, args)).structuredContent,
      tool,
    ).toMatchObject(expected);
    expect(agent.activity()).toBeGreaterThan(before);
  }
  const image = await agent.call('get_screenshot');
  expect(image.structuredContent).toMatchObject({
    revision: 1,
    incomplete: true,
    warnings: ['缺少资源'],
  });
  expect(image.content[0]).toEqual({
    type: 'image',
    mimeType: 'image/png',
    data: Buffer.from(id).toString('base64'),
  });
  expect(events.at(-1)).toMatchObject({
    name: 'get_screenshot',
    status: 'completed',
    result: image.structuredContent,
    png: Buffer.from(id).toString('base64'),
  });
  expect(agent.editor.getSnapshot()).toEqual(snapshot);
  const pending = agent.call('get_screenshot', { elementId: id });
  await started.promise;
  expect(events.at(-1)).toMatchObject({
    status: 'running',
    name: 'get_screenshot',
    args: { elementId: id },
  });
  const pendingCount = events.length;
  agent.revoke();
  release.resolve();
  const stale = await pending;
  expect(stale.isError).toBe(true);
  expect(events).toHaveLength(pendingCount);
  expect(stale.content).toMatchObject([
    { type: 'text', text: 'TASK_INACTIVE' },
  ]);
  expect(service.recentCalls()[0]).toMatchObject({
    tool: 'get_screenshot',
    result: 'failure',
    error: 'TASK_INACTIVE',
  });
  expect(stale.content.some((block) => block.type === 'image')).toBe(false);
  await agent.task.session.end();
  agent.editor.dispatch({ type: 'undo' });
  expect(agent.editor.getSnapshot().document.children).toEqual([]);
  expect(agent.editor.canUndo()).toBe(false);
});
