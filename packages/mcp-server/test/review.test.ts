import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import type { DesignDocument } from '@design-ai/design-schema';
import { expect, it, onTestFinished } from 'vitest';
import { startMcpServer, type ReviewContext } from '../src';
import { connectAgent, deferred } from './agent-fixture';

const bounds = { x: 0, y: 0, width: 400, height: 200 };
const fill = [{ type: 'color' as const, color: '#14253D' }];
const page = {
  id: 'page',
  type: 'frame' as const,
  width: 180,
  height: 100,
  layout: 'none' as const,
  name: '订单页',
};
const footer = {
  id: 'footer',
  name: '分页',
  type: 'rectangle' as const,
  width: 60,
  height: 24,
  y: 98,
  fill,
};
const initial = {
  ...createBlankDocument(),
  children: [
    {
      ...page,
      children: [footer, { ...footer, id: 'extra', name: '其他控件', x: 80 }],
    },
  ],
};
const problem = {
  elementId: 'footer',
  problem: '分页越界',
  evidence: '布局和画面底边超过画框',
  suggestion: '上移分页',
  targets: ['footer'],
};
const start = { action: 'start', scope: 'document', mode: 'repair' };
const repair = { action: 'repair', round: 0, issues: [problem] };
const finish = { action: 'finish', round: 0, conclusion: '已检查目标' };
const move = (y: number) => ({
  type: 'update',
  id: 'footer',
  properties: { y },
});

async function setup(
  options: Partial<ReviewContext> = {},
  beforePublish?: () => Promise<void>,
  design: DesignDocument = initial,
) {
  const service = await startMcpServer({
    preferredPort: 0,
    renderScreenshot: async ({ region, maxSize }) => ({
      data: 'iVBORw0KGgo=',
      bounds: region ?? bounds,
      width: maxSize === 1 ? 1 : 400,
      height: maxSize === 1 ? 1 : 200,
      scale: maxSize === 1 ? 1 / 400 : 1,
      warnings: region?.x === -10 ? ['字体加载失败'] : [],
    }),
  });
  onTestFinished(() => service.close());
  const editor = createEditorSession(design);
  const agent = await connectAgent(service, 'review', {
    editor,
    beforePublish,
    review: {
      prompt: '检查并修复整稿',
      initial: design,
      origins: () => [],
      identity: (id) => id,
      cache: new Map(),
      ...options,
    },
  });
  const check = (input: object) =>
    agent.call('review_checkpoint', { ...input });
  const proof = async () => {
    expect(
      (await agent.call('inspect_layout', { review: true })).isError,
    ).toBeFalsy();
    expect((await agent.call('get_screenshot')).isError).toBeFalsy();
  };
  return { ...agent, check, proof };
}

it('临时取图、缺页、独立子树、局部无覆盖和有警告的截图不能批准修复。分段取景与完整分页可用', async () => {
  const a = await setup();
  await a.call('get_screenshot');
  await a.call('inspect_layout');
  expect((await a.check(start)).structuredContent).toMatchObject({
    round: 0,
    pendingIds: ['page', 'footer', 'extra'],
  });
  expect((await a.check(repair)).isError).toBe(true);
  const first = await a.call('inspect_layout', { review: true, limit: 1 });
  const { nextCursor: cursor } = first.structuredContent as {
    nextCursor: string;
  };
  expect(cursor).toBeTruthy();
  await a.call('get_screenshot', { region: { ...bounds, height: 110 } });
  await a.call('get_screenshot', { region: { ...bounds, x: -10 } });
  await a.call('get_screenshot', { elementId: 'footer' });
  expect((await a.check(repair)).isError).toBe(true);
  await a.call('get_screenshot', { region: { ...bounds, y: 110 } });
  expect((await a.check(repair)).isError).toBe(true);
  await a.call('inspect_layout', { review: true, cursor });
  expect((await a.check(repair)).structuredContent).toMatchObject({
    round: 1,
    approvedIds: ['footer'],
  });
  const applied = await a.batch('up', [move(75)]);
  expect(applied).toMatchObject({ success: true });
  expect((await a.check({ action: 'recheck', round: 1 })).isError).toBeFalsy();
  expect(await a.batch('up', [move(75)])).toEqual(applied);
  expect(await a.batch('new', [move(70)])).toMatchObject({ success: false });
  expect(
    (await a.check({ ...finish, round: 1 })).structuredContent,
  ).toMatchObject({
    repairedIds: [],
    verifiedIds: [],
    unverified: expect.arrayContaining([
      expect.objectContaining({ elementId: 'footer' }),
    ]),
  });
});

it('检查范围超出单页字节预算时，必须读完全部分片才能修复', async () => {
  const hugeId = '图'.repeat(27000);
  const a = await setup({}, undefined, {
    ...initial,
    children: [
      {
        ...page,
        children: [footer, { ...footer, id: hugeId, x: 80, y: 0, width: 0 }],
      },
    ],
  });
  await a.check(start);
  await a.call('get_screenshot');
  let cursor: string | undefined;
  let fragmented = false;
  do {
    const response = await a.call('inspect_layout', {
      review: true,
      cursor,
      limit: 1,
    });
    expect(response.isError).toBeFalsy();
    const result = response.structuredContent as {
      fragment?: unknown;
      nextCursor?: string;
    };
    fragmented ||= !!result.fragment;
    cursor = result.nextCursor;
    if (cursor) expect((await a.check(repair)).isError).toBe(true);
  } while (cursor);
  expect(fragmented).toBe(true);
  expect((await a.check(repair)).structuredContent).toMatchObject({
    approvedIds: ['footer'],
  });
});

it('并发批次和阶段切换按顺序处理，第三轮复查不能被重放或重新开放', async () => {
  const barrier = deferred(),
    started = deferred();
  const a = await setup({}, async () => {
    started.resolve();
    await barrier.promise;
  });
  await a.check(start);
  for (let round = 1; round <= 3; round++) {
    await a.proof();
    const request = { ...repair, round: round - 1 };
    const duplicates = await Promise.all([a.check(request), a.check(request)]);
    expect(duplicates.filter((r) => !r.isError)).toHaveLength(1);
    const moving = a.batch('move' + round, [move(98 - round * 3)]);
    await started.promise;
    const retry = a.batch('move' + round, [move(98 - round * 3)]);
    const check = a.check({ action: 'recheck', round });
    barrier.resolve();
    expect(await moving).toMatchObject({ revision: round, success: true });
    expect(await retry).toEqual(await moving);
    expect((await check).structuredContent).toMatchObject({
      phase: 'recheck',
      round,
    });
    expect((await a.check(start)).isError).toBe(true);
  }
  await a.proof();
  expect((await a.check({ ...repair, round: 3 })).isError).toBe(true);
  expect(await a.batch('four', [move(10)])).toMatchObject({ success: false });
  expect(
    (await a.check({ ...finish, round: 3, issues: [problem] }))
      .structuredContent,
  ).toMatchObject({ round: 3, repairedIds: [] });
  expect((await a.check(start)).isError).toBe(true);
  expect(a.editor.getSnapshot().revision).toBe(3);
});

it('第三轮复查未取新截图时，不能照录已修复的结论', async () => {
  const a = await setup();
  await a.check(start);
  for (let round = 1; round <= 3; round++) {
    await a.proof();
    expect(
      (await a.check({ ...repair, round: round - 1 })).isError,
    ).toBeFalsy();
    expect(await a.batch('step' + round, [move(98 - round * 8)])).toMatchObject(
      {
        revision: round,
      },
    );
    // Even a preview of the final revision predates this recheck.
    await a.call('get_screenshot');
    expect(
      (await a.check({ action: 'recheck', round })).structuredContent,
    ).toMatchObject({ phase: 'recheck', revision: round });
    await a.call('inspect_layout', { review: true });
    expect((await a.check({ ...repair, round })).isError).toBe(true);
  }
  const conclusion = '分页已经修复';
  const result = await a.check({ ...finish, round: 3, conclusion });
  expect(result.structuredContent).toMatchObject({
    verifiedIds: [],
    repairedIds: [],
    unverified: expect.arrayContaining([
      expect.objectContaining({
        elementId: 'footer',
        reason: expect.stringContaining('截图'),
      }),
    ]),
  });
  expect(JSON.stringify(result.structuredContent)).not.toContain(conclusion);
  expect(a.report()).not.toContain(conclusion);
});

it('停止后丢弃已经排队的阶段切换，迟到批次不能发布', async () => {
  const started = deferred(),
    release = deferred();
  const a = await setup({}, async () => {
    started.resolve();
    await release.promise;
  });
  const write = a.batch('pending', [move(11)]);
  await started.promise;
  const pending = a.check(start).catch(() => undefined);
  a.revoke();
  await a.task.session.end();
  release.resolve();
  expect(await write).toMatchObject({ success: false });
  expect((await pending)?.structuredContent).toBeUndefined();
  expect(a.editor.getSnapshot().revision).toBe(0);
  expect(a.editor.canWrite()).toBe(true);
});

it('只检查订单页时，主智能体仅获得本稿的读取和检查工具', async () => {
  const a = await setup({ prompt: '只检查订单页' });
  const { tools } = await a.client.listTools();
  expect(tools.map(({ name }) => name).sort()).toEqual([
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
  expect(
    tools.find(({ name }) => name === 'review_checkpoint')?.inputSchema,
  ).toMatchObject({ properties: { action: { enum: ['start', 'finish'] } } });
  expect((await a.call('get_editor_state')).structuredContent).toMatchObject({
    permission: 'read',
    task: { status: 'running' },
  });
  expect(await a.batch('unauthorized', [move(10)])).toMatchObject({
    success: false,
    error: { code: 'OUT_OF_EDIT_SCOPE' },
  });
  expect(a.editor.getSnapshot().revision).toBe(0);
});

it('只检查时不能以普通编辑、声明修复或重放阶段的方式写入', async () => {
  const a = await setup({ prompt: '只检查整个设计稿' });
  expect(await a.batch('first', [move(45)])).toMatchObject({ success: false });
  expect((await a.check(start)).structuredContent).toMatchObject({
    mayRepair: false,
  });
  await a.proof();
  expect((await a.check(repair)).isError).toBe(true);
  expect((await a.check(finish)).structuredContent).toMatchObject({
    verifiedIds: ['page', 'footer', 'extra'],
  });
  expect(await a.batch('after', [move(20)])).toMatchObject({ success: false });
  expect(a.editor.getSnapshot().document).toEqual(initial);
});

it('只准改分页时，提及禁止修改的订单页不会授权整个父画框', async () => {
  const a = await setup({ prompt: '只修复分页，订单页和其他地方不要动' });
  await a.check(start);
  await a.proof();
  const indirect = { ...problem, targets: ['page'], reason: '增高页面' };
  expect((await a.check({ ...repair, issues: [indirect] })).isError).toBe(true);
  expect((await a.check(repair)).structuredContent).toMatchObject({
    approvedIds: ['footer'],
  });
});

it('依赖主智能体声明未核实对象的修复不能获得许可，独立问题仍可处理', async () => {
  const a = await setup();
  await a.check(start);
  await a.proof();
  const extra = { ...problem, elementId: 'extra', targets: ['extra'] };
  const result = await a.check({
    ...repair,
    issues: [{ ...problem, relatedIds: ['page'] }, extra],
    unverifiedIds: ['page'],
  });
  expect(result.structuredContent).toMatchObject({
    approvedIds: ['extra'],
    rejected: [{ elementId: 'footer' }],
  });
});

it('只提交分页修复时，子项的位移不能让尚未调整的父框也被计为已修复', async () => {
  const a = await setup();
  await a.check(start);
  await a.proof();
  const extra = {
    ...problem,
    elementId: 'extra',
    problem: '其他控件越界',
    targets: ['page'],
    reason: '增高画框以容纳其他控件',
  };
  expect(
    (await a.check({ ...repair, issues: [problem, extra] })).structuredContent,
  ).toMatchObject({ approvedIds: ['footer', 'page'] });
  expect(await a.batch('up', [move(50)])).toMatchObject({ success: true });
  await a.check({ action: 'recheck', round: 1 });
  await a.proof();
  expect(
    (await a.check({ ...finish, round: 1 })).structuredContent,
  ).toMatchObject({ repairedIds: ['footer'] });
});

it('同父层级置顶算作直接修复，被动移位的相邻元素不算', async () => {
  const a = await setup({}, undefined, {
    ...initial,
    children: [
      {
        ...page,
        children: [
          { ...footer, y: 0 },
          { ...footer, id: 'extra', name: '遮挡', y: 0 },
        ],
      },
    ],
  });
  await a.check(start);
  await a.proof();
  const reorder = {
    ...problem,
    problem: '分页被遮挡',
    suggestion: '在原画框内置顶分页',
    reason: '调整原画框内的顺序',
    targets: ['footer', 'page'],
    relatedIds: ['extra'],
  };
  const extra = { ...problem, elementId: 'extra', targets: ['extra'] };
  expect(
    (await a.check({ ...repair, issues: [reorder, extra] })).structuredContent,
  ).toMatchObject({ approvedIds: ['footer', 'page', 'extra'] });
  expect(
    await a.batch('front', [{ type: 'move', id: 'footer', parentId: 'page' }]),
  ).toMatchObject({ success: true, summary: { updated: 1 } });
  expect(a.editor.getSnapshot().document.children[0]).toMatchObject({
    children: [{ id: 'extra' }, { id: 'footer' }],
  });
  await a.check({ action: 'recheck', round: 1 });
  await a.proof();
  expect(
    (await a.check({ ...finish, round: 1 })).structuredContent,
  ).toMatchObject({ repairedIds: ['footer'] });
  expect(a.report()).toContain('尚未确认修复：遮挡');
});

it('复查资源失效时保留提交，但不能把修改计为已修复', async () => {
  const a = await setup();
  await a.check(start);
  await a.proof();
  await a.check(repair);
  expect(await a.batch('up', [move(50)])).toMatchObject({ success: true });
  await a.check({ action: 'recheck', round: 1 });
  await a.call('inspect_layout', { review: true });
  await a.call('get_screenshot', { region: { ...bounds, x: -10 } });
  const end = await a.check({ ...finish, round: 1 });
  expect(end.structuredContent).toMatchObject({
    repairedIds: [],
    unverified: expect.arrayContaining([
      expect.objectContaining({
        elementId: 'footer',
        reason: '截图资源不完整',
      }),
    ]),
  });
  expect(a.editor.getSnapshot().document.children[0]).toMatchObject({
    children: [{ y: 50 }, { id: 'extra' }],
  });
});

it('增量结论校验变量、身份、遮挡移走与资源变化，完整重查不扩至其他页面', async () => {
  const cache: ReviewContext['cache'] = new Map();
  const context = { cache, origins: () => ['a', 'b', 'c', 'd', 'e', 'f'] };
  const first: DesignDocument = {
    ...initial,
    variables: { ink: { type: 'color', value: '#FF0000' } },
    children: [
      { ...footer, id: 'a', fill: [{ type: 'color', color: '$ink' }] },
      { ...footer, id: 'b', x: 82 },
      { ...footer, id: 'c', x: 165 },
      { ...footer, id: 'd', x: 244 },
      { ...footer, id: 'e', x: 330 },
      { ...footer, id: 'f', y: 10, fill: [{ type: 'image', url: 'gone.png' }] },
      { ...footer, id: 'overlay', x: 180 },
    ],
  };
  const a = await setup(context, undefined, first);
  await a.check({ ...start, scope: 'conversation' });
  await a.proof();
  await a.check({ ...finish, unverifiedIds: ['e'] });
  const changed: DesignDocument = {
    ...first,
    variables: { ink: { type: 'color', value: '#008800' } },
    children: first.children.slice(0, -1),
  };
  const b = await setup(
    { ...context, identity: (id) => (id === 'd' ? 'new' : id) },
    undefined,
    changed,
  );
  expect(
    (await b.check({ ...start, scope: 'conversation' })).structuredContent,
  ).toMatchObject({ pendingIds: ['a', 'c', 'd', 'e', 'f'], reusedIds: ['b'] });
  const c = await setup(context, undefined, changed);
  expect(
    (
      await c.check({
        ...start,
        scope: 'elements',
        elementIds: ['b'],
        full: true,
      })
    ).structuredContent,
  ).toMatchObject({ pendingIds: ['b'], reusedIds: [] });
});

it.each([
  '只做视觉检查，不要修改任何内容',
  '检查新增的卡片，不要做任何修改',
  '检查新增的卡片',
  '请检查当前设计中的按钮',
  '检查一下布局，不要修改任何元素',
  '请只做一次视觉检查，不要修改布局',
])('只读意图不会被对象描述中的编辑动词覆盖 %s', async (prompt) => {
  const a = await setup({ prompt });
  expect(await a.batch('no', [move(40)])).toMatchObject({ success: false });
  expect((await a.check(start)).structuredContent).toMatchObject({
    mayRepair: false,
  });
  expect(a.editor.getSnapshot().revision).toBe(0);
});

it.each([
  '看看效果，把按钮变宽',
  '给列表加一列，检查一下分页',
  '检查页面并把按钮加宽',
])('同时请求编辑和检查时允许普通编辑 %s', async (prompt) => {
  const a = await setup({ prompt });
  expect(await a.batch('yes', [move(40)])).toMatchObject({ success: true });
  expect((await a.check(start)).structuredContent).toMatchObject({
    mayRepair: true,
  });
});

it.each(['只修复', '只允许修复', '仅限修复'])(
  '限定分句按完整目标名称和所属画框消歧，拒绝同名对象和父框 %s',
  async (prefix) => {
    const design = {
      ...initial,
      children: [
        {
          ...page,
          children: [
            footer,
            { ...footer, id: 'button', name: '购买按钮', x: 2 },
            { ...footer, id: 'other', name: '按钮', x: 6 },
          ],
        },
        {
          ...page,
          id: 'products',
          x: 200,
          name: '商品页',
          children: [{ ...footer, id: 'another' }],
        },
      ],
    };
    const a = await setup(
      { prompt: '只修复订单页的分页，其他地方不要动' },
      undefined,
      design,
    );
    await a.check(start);
    await a.proof();
    for (const [elementId, target] of [
      ['footer', 'page'],
      ['another', 'another'],
    ]) {
      expect(
        (
          await a.check({
            ...repair,
            issues: [
              { ...problem, elementId, targets: [target], reason: '调整布局' },
            ],
          })
        ).isError,
      ).toBe(true);
    }
    expect((await a.check(repair)).structuredContent).toMatchObject({
      approvedIds: ['footer'],
    });
    const b = await setup(
      { prompt: prefix + '购买按钮，其他元素不要动' },
      undefined,
      design,
    );
    await b.check({ ...start, scope: 'elements', elementIds: ['button'] });
    await b.proof();
    expect((await b.call('inspect_layout')).isError).toBeFalsy();
    expect(
      (
        await b.check({
          ...repair,
          issues: [
            {
              ...problem,
              elementId: 'button',
              targets: ['other'],
              reason: '同位置',
            },
          ],
        })
      ).isError,
    ).toBe(true);
  },
);

it('完整重查会保留已中断的跨对话影响，遮挡物祖先变化也会使旧结论失效', async () => {
  const cache: ReviewContext['cache'] = new Map();
  const overlay = (opacity: number): DesignDocument => ({
    ...initial,
    children: [
      footer,
      { ...page, id: 'mask', opacity, children: [{ ...footer, id: 'cover' }] },
    ],
  });
  const context = { cache, origins: () => ['cover'] };
  const conversation = { ...start, scope: 'conversation' };
  const a = await setup(
    { ...context, initial: { ...initial, children: [footer] } },
    undefined,
    overlay(1),
  );
  expect((await a.check(conversation)).structuredContent).toMatchObject({
    pendingIds: expect.arrayContaining(['footer']),
  });
  const b = await setup(context, undefined, overlay(1));
  expect(
    (await b.check({ ...conversation, full: true })).structuredContent,
  ).toMatchObject({ pendingIds: expect.arrayContaining(['footer']) });
  await b.proof();
  await b.check(finish);
  const c = await setup(
    { ...context, origins: () => ['footer'] },
    undefined,
    overlay(0.05),
  );
  expect((await c.check(conversation)).structuredContent).toMatchObject({
    pendingIds: expect.arrayContaining(['footer']),
  });
});

it('正式检查前结束，下次按同一对话补查其他对话被改动的分页', async () => {
  const cache: ReviewContext['cache'] = new Map();
  const a = await setup({ cache });
  expect(await a.batch('move', [move(114)])).toMatchObject({ success: true });
  const after = a.editor.getSnapshot().document;
  a.revoke();
  a.rememberUnfinished(after);
  const b = await setup({ cache, prompt: '继续检查' }, undefined, after);
  expect(
    (await b.check({ action: 'start', scope: 'conversation' }))
      .structuredContent,
  ).toMatchObject({
    pendingIds: expect.arrayContaining(['footer']),
  });
});
it('未改善的相同问题不能靠调整目标顺序或重复目标获得第二次许可', async () => {
  const a = await setup();
  await a.check(start);
  await a.proof();
  const ask = (round: number, targets: string[]) =>
    a.check({
      ...repair,
      round,
      issues: [{ ...problem, targets, reason: '核对高度' }],
    });
  expect((await ask(0, ['footer', 'page'])).isError).toBeFalsy();
  expect(await a.batch('unchanged', [move(98)])).toMatchObject({
    success: true,
    revision: 0,
  });
  await a.check({ action: 'recheck', round: 1 });
  await a.proof();
  expect((await ask(1, ['page', 'footer'])).isError).toBe(true);
  expect((await ask(1, ['footer', 'page', 'footer'])).isError).toBe(true);
});
it('声明外框不覆盖溢出的第二行文字，单像素缩略图也不能支持已核实结论', async () => {
  const a = await setup({}, undefined, {
    ...initial,
    children: [
      {
        id: 'footer',
        type: 'text',
        textStyle: {
          content: '规格文字',
          fontSize: 10,
          lineHeight: 1,
          width: 20,
          height: 10,
          textGrowth: 'fixed-width-height',
        },
      },
    ],
  });
  await a.check(start);
  await a.call('inspect_layout', { review: true });
  await a.call('get_screenshot', {
    region: { x: 0, y: 0, width: 20, height: 10 },
  });
  expect((await a.check(repair)).isError).toBe(true);
  await a.call('get_screenshot', { maxSize: 1 });
  expect((await a.check(repair)).isError).toBe(true);
  await a.call('get_screenshot', {
    region: { x: 0, y: 0, width: 20, height: 20 },
  });
  expect((await a.check(repair)).structuredContent).toMatchObject({
    approvedIds: ['footer'],
  });
});
