import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import { expect, it, onTestFinished, vi } from 'vitest';
import { startMcpServer } from '../src';
import { agentTask, deferred } from './agent-fixture';
import { connectClient } from './client-fixture';

const page = {
  ref: 'orders',
  name: '订单页',
  x: 0,
  y: 10,
  width: 640,
  height: 480,
  layout: 'vertical',
  padding: [16, 24],
  gap: 8,
};
const regions = [
  { ref: 'body', width: 'fill_container', height: 400, layout: 'vertical' },
  { ref: 'list', parentRef: 'body', width: 540, height: 320 },
  { ref: 'pager', parentRef: 'body', width: 540, height: 40 },
];
const plan = { batchId: 'orders', page, regions };

it('按当前画布和含隐藏元素的完整布局检查空闲位置，旋转和伸出区域的内容也不能覆盖', async () => {
  const document = {
    ...createBlankDocument(),
    children: [
      {
        type: 'frame' as const,
        id: 'customer',
        width: 200,
        height: 100,
        x: 20,
        y: 20,
        layout: 'horizontal' as const,
        children: [
          {
            type: 'rectangle' as const,
            id: 'hidden',
            enabled: false,
            width: 300,
            height: 20,
          },
          { type: 'rectangle' as const, id: 'visible', width: 240, height: 40 },
        ],
      },
      {
        type: 'rectangle' as const,
        id: 'rotated',
        x: 800,
        y: 20,
        rotation: 90,
        width: 20,
        height: 160,
        enabled: false,
      },
    ],
  };
  const editor = createEditorSession(document);
  const { frame } = await coordinator({ editor });
  for (const [x, y] of [
    [40, 40],
    [230, 20],
    [240, 45],
    [285, 20],
    [500, 20],
    [750, 95],
  ]) {
    const response = await frame({
      batchId: 'overlap' + x,
      page: { ...page, x, y, width: 20, height: 20 },
    });
    expect(response.structuredContent).toMatchObject({
      success: false,
      revision: 0,
      error: { code: 'OUT_OF_EDIT_SCOPE' },
    });
    expect(editor.getSnapshot().document).toEqual(document);
  }
  const escaping = await frame({
    batchId: 'outside',
    page: { ...page, layout: 'none', x: 920 },
    regions: [{ ref: 'overflow', x: -200, y: 50, width: 100, height: 60 }],
  });
  expect(escaping.isError).toBe(true);
  const unmeasurable = await frame({
    batchId: 'overflow',
    page: { ...page, x: 920, width: 1e306 },
  });
  expect(unmeasurable.isError).toBe(true);
  expect(editor.getSnapshot().revision).toBe(0);
  const free = await frame({ ...plan, page: { ...page, x: 890 } });
  expect(free.structuredContent).toMatchObject({ success: true, revision: 1 });
  expect(editor.getSnapshot().document.children.slice(0, -1)).toEqual(
    document.children,
  );
});

async function coordinator(options?: Parameters<typeof agentTask>[1]) {
  const server = await startMcpServer({ preferredPort: 0 });
  const { task, editor, activity } = agentTask('订单', options);
  const access = server.issueAgent({
    ...task,
    collaboration: {
      pause: () => ({}),
      sanitizeText: (text) => text,
      delegate: () => ({ subtaskId: 'one' }),
      receive: async () => ({ status: 'completed' }),
      retry: async () => {
        throw new Error('无失败任务');
      },
      busy: () => false,
      allCompleted: () => true,
    },
  });
  const client = await connectClient(
    server.address,
    access.token,
    'coordinator',
  );
  onTestFinished(async () => {
    access.revoke();
    await task.session.end();
    await client.close();
    await server.close();
  });
  const call = (name: string, input: object) =>
    client.callTool({ name, arguments: { ...input } });
  const frame = (input: object) => call('create_page_frame', input);
  return { client, editor, call, frame, activity };
}

it.each([
  ['请检查并修复现有订单列表里的表头裁剪，只允许修改表头。', false],
  ['检查并修复列表的遮挡问题', false],
  ['只修复订单列表的表头', false],
  ['绘制订单列表并检查和修复遮挡', true],
  ['请设计客户管理页，然后检查并修复遮挡', true],
  ['请检查并修复现有设计稿的表头遮挡', false],
  ['请检查并修复已有设计中的表头裁剪', false],
  ['Check and fix the existing design.', false],
  ['只允许修改表头，改成蓝色', true],
] as const)('按需求决定检查前能否分派普通绘制 %s', async (prompt, design) => {
  const initial = {
    ...createBlankDocument(),
    children: [
      {
        id: 'list',
        type: 'frame' as const,
        name: '订单列表',
        width: 400,
        height: 100,
        children: [
          {
            id: 'header',
            type: 'frame' as const,
            name: '表头',
            width: 300,
            height: 20,
          },
        ],
      },
    ],
  };
  const { call, client, editor } = await coordinator({
    editor: createEditorSession(initial),
    review: {
      initial,
      prompt,
      identity: (id) => id,
      origins: () => [],
      cache: new Map(),
    },
  });
  const tools = (await client.listTools()).tools.map((t) => t.name);
  const result = await call('delegate_task', {
    task: '调整列表',
    brief: '简约',
    context: '订单',
    scope: { elementIds: ['list'] },
  });
  expect(!!result.isError).toBe(!design);
  expect(tools.includes('create_page_frame')).toBe(design);
  expect(editor.getSnapshot().document).toEqual(initial);
  expect(
    (await call('review_checkpoint', { action: 'start', mode: 'repair' }))
      .structuredContent,
  ).toMatchObject({
    phase: 'check',
    mayRepair: true,
  });
});

it('拒绝夹带内容、越权定位和重复引用，失败后没有部分框架', async () => {
  const { editor, frame } = await coordinator();
  const bad = [
    { type: 'icon', icon: 'user' },
    { name: '按钮', fill: [{ type: 'color', color: '#FF0000' }] },
    { children: [{ type: 'text', textStyle: { content: '客户' } }] },
    { id: 'old' },
    { enabled: false },
    { parentId: 'old' },
    { parentRef: '@old' },
    { parentRef: 'old' },
    { ref: 'orders' },
  ];
  for (const [index, fields] of bad.entries()) {
    const outside = { ...regions[2], ...fields };
    const response = await frame({
      ...plan,
      batchId: 'rejected' + index,
      regions: [...regions.slice(0, 2), outside],
    });
    expect(response.isError).toBe(true);
  }
  expect(
    (
      await frame({
        ...plan,
        page: { ...page, textStyle: { content: '客户' } },
      })
    ).isError,
  ).toBe(true);
  expect(
    (await frame({ ...plan, operations: [{ type: 'delete', id: 'old' }] }))
      .isError,
  ).toBe(true);
  expect(editor.getSnapshot()).toMatchObject({
    revision: 0,
    document: { children: [] },
  });
});

it('排在分派之后的并发建框即使已经通过工具发现，也不能提交', async () => {
  const entered = deferred();
  const release = deferred();
  const { editor, frame, call, activity } = await coordinator({
    async beforePublish() {
      entered.resolve();
      await release.promise;
    },
  });
  const first = frame(plan);
  await entered.promise;
  const next = call('delegate_task', {
    task: '填充',
    brief: '简洁',
    context: '保留分页',
    scope: { insertAtRoot: true },
  });
  await vi.waitFor(() => expect(activity()).toBe(2));
  const late = frame({ batchId: 'late', page: { ...page, x: 700 } });
  await vi.waitFor(() => expect(activity()).toBe(3));
  release.resolve();
  expect((await first).structuredContent).toMatchObject({ success: true });
  expect((await next).isError).toBeFalsy();
  expect((await late).structuredContent).toMatchObject({
    success: false,
    revision: 1,
    error: { code: 'OUT_OF_EDIT_SCOPE' },
  });
  expect(editor.getSnapshot().revision).toBe(1);
});

it('建框提交结果未定时的检查请求不排队生效，收到结果后可重新申请', async () => {
  const entered = deferred();
  const release = deferred();
  const { frame, call, activity } = await coordinator({
    async beforePublish() {
      entered.resolve();
      await release.promise;
    },
  });
  const first = frame(plan);
  await entered.promise;
  const check = () => call('review_checkpoint', { action: 'start' });
  const early = check();
  await vi.waitFor(() => expect(activity()).toBe(2));
  release.resolve();
  expect((await first).structuredContent).toMatchObject({ success: true });
  expect((await early).isError).toBe(true);
  expect((await check()).structuredContent).toMatchObject({
    phase: 'check',
    revision: 1,
  });
});

it.each(['delegate_task', 'review_checkpoint'])(
  '允许规划多页，%s 成功后永久关闭建框',
  async (tool) => {
    const { editor, frame, client, call } = await coordinator();
    const first = await frame(plan);
    expect(first.structuredContent).toMatchObject({ success: true });
    const next = (x: number) => ({ batchId: 'more' + x, page: { ...page, x } });
    expect((await frame(next(640))).structuredContent).toMatchObject({
      success: true,
      revision: 2,
    });
    const { references } = first.structuredContent as {
      references: Record<string, string>;
    };
    const args =
      tool === 'delegate_task'
        ? {
            task: '填充订单列表',
            brief: '简洁',
            context: '保留分页',
            scope: { frameIds: [references.list] },
          }
        : { action: 'start', mode: 'check' };
    expect((await call(tool, args)).isError).toBeFalsy();
    expect(
      (await client.listTools()).tools.map(({ name }) => name),
    ).not.toContain('create_page_frame');
    await expect(frame(next(1280))).rejects.toThrow(/not found/);
    expect(editor.getSnapshot().revision).toBe(2);
  },
);

it('新页面和嵌套区域一次创建并返回真实 ID，重发相同批次仍只有一页', async () => {
  const { editor, frame } = await coordinator();
  const response = await frame(plan);
  expect(response.structuredContent).toMatchObject({
    success: true,
    revision: 1,
    summary: { created: 4, updated: 0, deleted: 0 },
    references: {
      orders: expect.any(String),
      body: expect.any(String),
      list: expect.any(String),
      pager: expect.any(String),
    },
  });
  const { references: ids } = response.structuredContent as {
    references: Record<string, string>;
  };
  expect((await frame(plan)).structuredContent).toEqual(
    response.structuredContent,
  );
  expect(editor.getSnapshot().document.children).toEqual([
    {
      id: ids.orders,
      type: 'frame',
      name: '订单页',
      x: 0,
      y: 10,
      width: 640,
      height: 480,
      layout: 'vertical',
      padding: [16, 24],
      gap: 8,
      children: [
        {
          id: ids.body,
          type: 'frame',
          width: 'fill_container',
          height: 400,
          layout: 'vertical',
          children: [
            { id: ids.list, type: 'frame', width: 540, height: 320 },
            { id: ids.pager, type: 'frame', width: 540, height: 40 },
          ],
        },
      ],
    },
  ]);
});
