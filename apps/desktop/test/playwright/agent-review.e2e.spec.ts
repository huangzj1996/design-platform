import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { LayoutFinding } from '@design-ai/editor-core';
import { type Page } from '@playwright/test';
import { test, type Round } from './agent-client';
import { expect } from './desktop';
import { evidence, stop } from './agent-ui';
import { connectReader } from './mcp-client';

const checkpoint = 'review_checkpoint';
const fill = (color: string) => [{ type: 'color', color }];
const region = { x: -5, y: -5, width: 310, height: 225 };
const pageFrame = (n: number, missing = false) => ({
  type: 'insert',
  parentId: null,
  ref: 'page' + n,
  element: {
    type: 'frame',
    name: '订单页 ' + n,
    layout: 'none',
    x: n * 340,
    width: 300,
    height: 180,
    fill: missing
      ? [{ type: 'image', url: 'missing-review.png' }]
      : fill('#E9F2FC'),
  },
});
const button = (n: number) => ({
  type: 'insert',
  parentId: '@page' + n,
  ref: 'button' + n,
  element: {
    type: 'rectangle',
    name: '购买按钮 ' + n,
    x: 22,
    y: 152,
    width: 256,
    height: 48,
    cornerRadius: 10,
    fill: fill('#1563C8'),
  },
});
function issue(findings: LayoutFinding[], id: string, name = '购买按钮') {
  const match = findings.find(
    (f) => f.type === 'overflow' && f.elementId === id,
  );
  if (!match || match.type !== 'overflow' || match.overflow.bottom <= 0) {
    throw new Error('未检测到预期的底部越界 ' + id);
  }
  const { y, height } = match.bounds;
  return {
    elementId: id,
    problem: name + '底部越界',
    evidence: `底边位于 ${y + height}，超出画框 ${match.overflow.bottom}`,
    suggestion:
      name === '分页' ? '缩短上方卡片，给分页留出空间' : '向上移动按钮',
    targets: [id],
  };
}
const update = (id: string, y: number) => ({
  type: 'update',
  id,
  properties: { y },
});
const request = (round: number, problem: ReturnType<typeof issue>) => ({
  action: 'repair',
  round,
  issues: [problem],
});
const inspect = async (run: Round, n = 0, expectedVersion?: string) => {
  const layout = (await run.read('inspect_layout', { review: true })) as {
    version: string;
    findings: LayoutFinding[];
  };
  const image = await run.read('get_screenshot', {
    region: { ...region, x: n * 340 - 5 },
  });
  if (expectedVersion) expect(layout.version).toBe(expectedVersion);
  expect(image).toMatchObject({ version: layout.version, incomplete: false });
  return layout.findings;
};
const start = { action: 'start', mode: 'repair', scope: 'conversation' };
const closing = { action: 'finish', round: 0, conclusion: '已核对按钮位置' };
async function end(page: Page, run: Round) {
  run.finish('本轮处理结束');
  await expect(stop(page)).toBeHidden();
  await expect.poll(run.status).toBe(401);
}
async function save(page: Page, dir: string) {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
  return JSON.parse(await readFile(path.join(dir, '未命名.json'), 'utf8'));
}
const note = (page: Page) =>
  page.getByTestId('agent-turn').last().getByRole('note', { name: '视觉检查' });

test('主智能体只检查订单页，切换对话和稿件不改变绑定，停止后拒绝旧凭据', async ({
  desktop: { page, projectDir },
  agent,
}, info) => {
  const reader = await connectReader(page);
  try {
    const external = (name: string) => reader.callTool({ name, arguments: {} });
    expect((await external('list_directories')).isError).toBeFalsy();
    await page.getByTestId('home-create').click();
    const seed = await agent.start(page, '创建订单页');
    const { references: ids } = await seed.batch('seed', [
      pageFrame(0),
      button(0),
    ]);
    await end(page, seed);
    const original = await save(page, projectDir);
    const before = agent.launches;
    const query = await agent.start(page, '只检查订单页');
    expect(query.prompt).toContain('主智能体');
    expect(query.prompt).not.toContain('batch_design');
    const tools = (await query.client.listTools()).tools.map(
      (tool) => tool.name,
    );
    expect(tools).not.toContain('batch_design');
    for (const name of [
      'create_page_frame',
      'delegate_task',
      'pause_task',
      'resume_task',
      'retry_task',
      'forward_message',
      'receive_messages',
      'report_progress',
    ]) {
      expect(tools).not.toContain(name);
      await expect(query.call(name)).rejects.toThrow(/not found/);
      await expect(external(name)).rejects.toThrow(/not found/);
    }
    await expect(external(checkpoint)).rejects.toThrow(/not found/);
    await page.getByRole('button', { name: '新建对话' }).click();
    await expect(page.getByTestId('agent-title')).toHaveText('新对话');
    await page.getByTestId('tab-create').click();
    const tabs = page.getByTestId('tab-bar').getByRole('tab');
    await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
    const { documents } = (await external('search_documents'))
      .structuredContent as {
      documents: { documentId: string; name: string }[];
    };
    expect(documents).toHaveLength(2);
    for (const { documentId } of documents) {
      expect(
        (await query.call('get_editor_state', { documentId })).isError,
      ).toBe(true);
    }
    expect(await query.read()).toMatchObject({
      isActive: false,
      permission: 'read',
      topLevelElements: [{ id: ids.page0 }],
    });
    expect(await query.read('get_variables')).toMatchObject({ variables: {} });
    expect(
      await query.read('batch_get', { elementIds: [ids.button0] }),
    ).toMatchObject({
      elements: [{ id: ids.button0, y: 152 }],
    });
    const check = await query.read(checkpoint, {
      action: 'start',
      mode: 'check',
      scope: 'elements',
      elementIds: [ids.page0],
    });
    expect(check).toMatchObject({
      pendingIds: [ids.page0, ids.button0],
      mayRepair: false,
    });
    const problem = issue(await inspect(query), ids.button0);
    const report = await query.read(checkpoint, {
      ...closing,
      issues: [problem],
    });
    expect(report).toMatchObject({
      verifiedIds: [ids.page0, ids.button0],
      repairedIds: [],
    });
    await writeFile(
      info.outputPath('176-review.json'),
      JSON.stringify({ tools, check, report }, null, 2),
    );
    query.finish('购买按钮底部超出画框 20 像素。');
    await expect.poll(query.status).toBe(401);
    expect(agent.launches).toBe(before + 1);
    await expect(page.getByTestId('agent-turn')).toHaveCount(0);
    await tabs.nth(1).click();
    await expect(page.getByTestId('agent-title')).toHaveText('新对话');
    await expect(page.getByTestId('agent-turn')).toHaveCount(0);
    await page.getByTestId('agent-title').click();
    await page.getByRole('button', { name: '创建订单页', exact: true }).click();
    await expect(note(page)).toContainText('超出画框 20');
    await expect(page.getByTestId('agent-turn').last()).toContainText(
      '设计稿无变化',
    );
    await evidence(page, '176-review');
    const retry = await agent.start(page, '只检查当前对话生成的内容');
    expect(
      await retry.read(checkpoint, { ...start, mode: 'check' }),
    ).toMatchObject({
      pendingIds: [ids.button0],
      reusedIds: [ids.page0],
    });
    await stop(page).click();
    await expect.poll(retry.status).toBe(401);
    await expect(retry.call(checkpoint, closing)).rejects.toThrow();
    expect(await save(page, projectDir)).toEqual(original);
    await evidence(page, '176-stopped');
    await page.keyboard.press('Control+z');
    expect((await save(page, projectDir)).children).toEqual([]);
  } finally {
    await reader.close();
  }
});

test('指定按钮只读检查不受选区影响，保留整稿与重做历史，歧义或证据不足不会改稿', async ({
  desktop: { page, projectDir },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  const seed = await agent.start(page, '创建两张订单页');
  const { references: ids } = await seed.batch('seed', [
    pageFrame(0),
    button(0),
    pageFrame(1),
    button(1),
  ]);
  await end(page, seed);
  await expect(note(page)).toContainText('未完成');
  const original = await save(page, projectDir);
  const edit = await agent.start(page, '将第一个购买按钮向上移');
  await edit.batch('move', [update(ids.button0, 112)]);
  await end(page, edit);
  await page.keyboard.press('Control+z');
  expect(await save(page, projectDir)).toEqual(original);
  await page.getByTestId('sidebar-tab-layers').click();
  await page
    .locator('[data-layer-id="' + ids.page1 + '"] .layer-row')
    .first()
    .click();
  await page.getByTestId('sidebar-tab-agent').click();
  const query = await agent.start(page, '只检查第一张订单页的购买按钮');
  expect(
    (
      await query.call('batch_design', {
        batchId: 'write',
        operations: [update(ids.button0, 17)],
      })
    ).isError,
  ).toBe(true);
  expect(
    await query.read(checkpoint, {
      ...start,
      scope: 'elements',
      elementIds: [ids.button0],
    }),
  ).toMatchObject({ pendingIds: [ids.button0], mayRepair: false });
  const problem = issue(await inspect(query), ids.button0);
  expect((await query.call(checkpoint, request(0, problem))).isError).toBe(
    true,
  );
  expect(
    await query.read(checkpoint, { ...closing, issues: [problem] }),
  ).toMatchObject({ verifiedIds: [ids.button0], repairedIds: [] });
  await end(page, query);
  await expect(note(page)).toContainText('购买按钮底部越界');
  await expect(note(page)).toContainText('向上移动按钮');
  await evidence(page, '164-check');
  expect(await save(page, projectDir)).toEqual(original);
  const ambiguous = await agent.start(page, '帮我检查一下');
  expect(await ambiguous.read()).toMatchObject({ total: 2 });
  ambiguous.finish('想检查哪一张订单页？');
  await expect(stop(page)).toBeHidden();
  expect(await save(page, projectDir)).toEqual(original);
  const insufficient = await agent.start(page, '只检查整个设计稿');
  await insufficient.read('get_screenshot');
  await insufficient.read(checkpoint, {
    ...start,
    scope: 'document',
    full: true,
  });
  await insufficient.read('inspect_layout', { review: true });
  expect(await insufficient.read(checkpoint, closing)).toMatchObject({
    verifiedIds: [],
  });
  await end(page, insufficient);
  await expect(note(page)).toContainText('未核实');
  await evidence(page, '164-unverified');
  await page.keyboard.press('Control+Shift+z');
  expect((await save(page, projectDir)).children[0].children[0].y).toBe(112);
  await page.keyboard.press('Control+z');
  expect(await save(page, projectDir)).toEqual(original);
});

test('三轮多批修复均需复查，第四次申请和迟到批次被拒，整轮可撤销', async ({
  desktop: { page, projectDir },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  const run = await agent.start(page, '生成订单页并修复越界');
  const count = page.getByTestId('agent-running-count');
  const {
    references: { button0: id, page0: root },
  } = await run.batch('seed', [pageFrame(0), button(0)]);
  await expect(count).toHaveText('1');
  const initial = (await run.read(checkpoint, start)) as { version: string };
  const rounds = [];
  let findings = await inspect(run, 0, initial.version);
  let version = initial.version;
  await expect(count).toHaveCount(0);
  for (let n = 1; n <= 3; n++) {
    const ask = request(n - 1, issue(findings, id));
    expect(await run.read(checkpoint, ask)).toMatchObject({
      round: n,
      approvedIds: [id],
    });
    expect((await run.call(checkpoint, ask)).isError).toBe(true);
    expect(
      (await run.call(checkpoint, { action: 'recheck', round: n })).isError,
    ).toBe(true);
    await expect(count).toHaveCount(0);
    const ops = [update(id, 153 - n * 4)];
    const batch = await run.batch('step' + n, ops);
    await expect(count).toHaveText('1');
    if (n === 1) await evidence(page, '184-repair');
    expect(await run.batch('step' + n, ops)).toEqual(batch);
    expect(
      (
        await run.submit({
          batchId: 'denied' + n,
          operations: [update(id, 50), update(root, 22)],
        })
      ).structuredContent,
    ).toMatchObject({
      success: false,
      error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: 1 },
    });
    expect(await run.read('batch_get', { elementIds: [id] })).toMatchObject({
      elements: [{ y: 153 - n * 4 }],
    });
    const adjusted = await run.batch('adjust' + n, [update(id, 152 - n * 4)]);
    expect(await run.batch('step' + n, ops)).toEqual(batch);
    const previous = await run.settle();
    const check = (await run.read(checkpoint, {
      action: 'recheck',
      round: n,
    })) as { version: string };
    expect(check).toMatchObject({
      phase: 'recheck',
      round: n,
      remaining: 3 - n,
      revision: adjusted.revision,
      mayRepair: n < 3,
    });
    expect(check.version).not.toBe(version);
    version = check.version;
    await expect(count).toHaveCount(0);
    if (n === 1) await evidence(page, '184-recheck');
    await expect(previous!.batch('step' + n, ops)).rejects.toMatchObject({
      data: { status: 401 },
    });
    expect(
      (await run.call('batch_design', { batchId: 'late' + n, operations: ops }))
        .isError,
    ).toBe(true);
    expect((await run.call(checkpoint, { ...ask, round: n })).isError).toBe(
      true,
    );
    findings = await inspect(run, 0, version);
    rounds.push({ check, findings });
  }
  const remaining = issue(findings, id);
  const fourth = await run.call(checkpoint, request(3, remaining));
  expect(fourth.isError).toBe(true);
  const report = await run.read(checkpoint, {
    ...closing,
    round: 3,
    issues: [remaining],
  });
  expect(report).toMatchObject({
    repairedIds: [],
    round: 3,
    verifiedIds: [root, id],
    unverified: [],
    issues: [remaining],
  });
  await writeFile(
    info.outputPath('189-rounds.json'),
    JSON.stringify(
      {
        initial,
        rounds,
        fourth: fourth.content,
        report,
      },
      null,
      2,
    ),
  );
  await end(page, run);
  await expect(note(page)).toContainText('修复 3 轮');
  await expect(note(page)).toContainText('底边位于 188');
  await evidence(page, '169-rounds');
  const final = await save(page, projectDir);
  expect(final.children[0].children[0].y).toBe(140);
  await page.keyboard.press('Control+z');
  expect((await save(page, projectDir)).children).toEqual([]);
  await page.keyboard.press('Control+Shift+z');
  expect(await save(page, projectDir)).toEqual(final);
  const abort = await agent.start(page, '修复当前对话的购买按钮越界');
  const launches = agent.launches;
  expect(
    (
      await abort.call('delegate_task', {
        task: '上移购买按钮',
        brief: '保留页面布局',
        context: '当前对话',
        scope: { elementIds: [id] },
      })
    ).isError,
  ).toBe(true);
  expect(agent.launches).toBe(launches);
  expect(await save(page, projectDir)).toEqual(final);
  await abort.read(checkpoint, start);
  const unresolved = issue(await inspect(abort), id);
  await abort.read(checkpoint, request(0, unresolved));
  await abort.batch('one', [update(id, 130)]);
  await expect(count).toHaveText('1');
  await stop(page).click();
  await expect.poll(abort.status).toBe(401);
  await expect(count).toHaveCount(0);
  await expect(
    abort.call(checkpoint, { action: 'recheck', round: 1 }),
  ).rejects.toThrow();
  await expect(abort.batch('after', [update(id, 17)])).rejects.toThrow();
  expect((await save(page, projectDir)).children[0].children[0].y).toBe(130);
  await evidence(page, '169-stopped');
  await page.keyboard.press('Control+z');
  expect(await save(page, projectDir)).toEqual(final);
});

test('三页一处资源缺失，独立修复两页，跳过第三页和依赖该页的问题', async ({
  desktop: { page, projectDir },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  const run = await agent.start(page, '创建三个页面并修复按钮越界');
  const { references: ids } = await run.batch(
    'seed',
    [0, 1, 2].flatMap((n) => [pageFrame(n, n === 2), button(n)]),
  );
  await run.read(checkpoint, start);
  const proof = async () => {
    const findings = await inspect(run, 0);
    await inspect(run, 1);
    expect(
      await run.read('get_screenshot', { region: { ...region, x: 675 } }),
    ).toMatchObject({
      incomplete: true,
      warnings: expect.arrayContaining([expect.any(String)]),
    });
    return findings;
  };
  const initial = await proof();
  const issues = [
    issue(initial, ids.button0),
    issue(initial, ids.button1),
    issue(initial, ids.button2),
    {
      ...issue(initial, ids.button0),
      elementId: ids.page0,
      targets: [ids.page0],
      relatedIds: [ids.button2],
    },
  ];
  expect(
    await run.read(checkpoint, { action: 'repair', round: 0, issues }),
  ).toMatchObject({
    approvedIds: [ids.button0, ids.button1],
    rejected: [{ elementId: ids.button2 }, { elementId: ids.page0 }],
  });
  expect(
    (
      await run.submit({
        batchId: 'third',
        operations: [update(ids.button2, 100)],
      })
    ).isError,
  ).toBe(true);
  await run.batch('fix', [update(ids.button0, 104), update(ids.button1, 104)]);
  await run.read(checkpoint, { action: 'recheck', round: 1 });
  const rechecked = await proof();
  expect(
    await run.read(checkpoint, {
      ...closing,
      round: 1,
      issues: [issue(rechecked, ids.button2)],
    }),
  ).toMatchObject({
    repairedIds: [ids.button0, ids.button1],
    unverified: [{ elementId: ids.page2 }, { elementId: ids.button2 }],
    issues: [],
  });
  await end(page, run);
  await expect(note(page)).toContainText('复查确认 2 项');
  await expect(note(page)).toContainText('截图资源不完整');
  await expect(note(page)).not.toContainText('购买按钮底部越界');
  await evidence(page, '170-partial');
  const after = await save(page, projectDir);
  expect(
    after.children.map((n: { children: { y: number }[] }) => n.children[0].y),
  ).toEqual([104, 104, 152]);
  await page.getByTestId('tab-close').press('Enter');
  await page
    .getByTestId('home-project')
    .filter({ hasText: '未命名.json' })
    .first()
    .click();
  await page.getByTestId('sidebar-tab-agent').click();
  await expect(note(page)).toContainText('截图资源不完整');
  expect(await save(page, projectDir)).toEqual(after);
});

async function ordersPage(run: Round) {
  const { references: ids } = (await run.read('create_page_frame', {
    batchId: 'plan',
    page: {
      ref: 'orders',
      name: '订单',
      x: 0,
      y: 0,
      width: 300,
      height: 180,
      layout: 'vertical',
    },
    regions: [
      { ref: 'list', name: '列表', width: 300, height: 136, padding: 16 },
      {
        ref: 'pager',
        name: '分页',
        width: 300,
        height: 44,
        padding: [12, 24],
      },
    ],
  })) as { references: Record<string, string> };
  return ids;
}
const draw = (id: string, color: string, content: string) => [
  { type: 'update', id, properties: { fill: fill(color) } },
  {
    type: 'insert',
    parentId: id,
    element: {
      type: 'text',
      name: content,
      fill: fill('#183531'),
      textStyle: { content, fontSize: 15 },
    },
  },
];

test('一人绘制订单页后接手两项修复，主智能体复查列表和分页', async ({
  desktop: { page, projectDir },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  const limit = page.getByRole('combobox', { name: '协作者人数上限' });
  const count = page.getByTestId('agent-running-count');
  await limit.selectOption('1');
  const run = await agent.start(page, '新增订单页，保留高度，修复分页裁剪');
  const ids = await ordersPage(run);
  const brief = '列表下方保留完整分页';
  const context = '页面高度 180，保留原文';
  const drawing = await run.delegate({
    task: '绘制订单列表和分页',
    brief,
    context,
    scope: { elementIds: Object.values(ids), frameIds: [ids.list, ids.pager] },
  });
  const resize = (id: string, height: number) => ({
    type: 'update',
    id,
    properties: { height },
  });
  const items =
    '订单编号                 状态\n\n供应链服务订单\nQH-109                 配送中';
  const title = draw(ids.list, '#EBF3FA', items);
  const created = await drawing.worker.batch('draw', [
    { type: 'update', id: ids.orders, properties: { clip: true } },
    title[0],
    { ...title[1], ref: 'row' },
    resize(ids.list, 156),
    ...draw(ids.pager, '#BCE9DE', '上一页      1    2    3      下一页'),
  ]);
  await expect(count).toHaveText('1');
  await limit.selectOption('5');
  drawing.worker.finish('列表和分页已绘制');
  const result = (subtaskId: string) =>
    run.read('receive_results', { subtaskId });
  expect(await result(drawing.subtaskId)).toMatchObject({
    status: 'completed',
  });
  const check = await run.read(checkpoint, start);
  await expect(count).toHaveCount(0);
  const findings = await inspect(run);
  const problem = {
    ...issue(findings, ids.pager, '分页'),
    targets: [ids.list, ids.pager],
  };
  expect(problem.evidence).toContain('超出画框 20');
  await evidence(page, '189-clipped');
  const withoutReason = await run.call(checkpoint, request(0, problem));
  expect(withoutReason.isError).toBe(true);
  const justified = {
    ...problem,
    reason: '上方列表将分页推到页外，分别压缩列表和分页留白',
  };
  const repair = await run.read(checkpoint, request(0, justified));
  expect(repair).toMatchObject({
    round: 1,
    approvedIds: [ids.list, ids.pager],
  });
  const unrelated = await run.call('delegate_task', {
    task: '修改订单名称',
    brief,
    context,
    scope: { elementIds: [created.references.row] },
  });
  expect(unrelated.isError).toBe(true);
  const move = await run.call('delegate_task', {
    task: '将订单名称移到分页',
    brief,
    context,
    scope: { frameIds: [ids.list, ids.pager], moveId: created.references.row },
  });
  expect(move.isError).toBe(true);
  const list = await run.delegate({
    task: '列表收窄至 140 高',
    brief,
    context,
    scope: { elementIds: [ids.list], frameIds: [ids.list] },
    continueFrom: drawing.subtaskId,
  });
  expect(list.workerId).toBe(drawing.workerId);
  expect(list.assignmentId).not.toBe(drawing.assignmentId);
  await expect.poll(drawing.worker.status).toBe(401);
  const pagination = {
    task: '分页收窄至 40 高',
    brief,
    context,
    scope: { elementIds: [ids.pager] },
  };
  const queued = (await run.read('delegate_task', pagination)) as {
    subtaskId: string;
  };
  expect(queued).toMatchObject({ status: 'queued' });
  await expect(count).toHaveText('1');
  await evidence(page, '189-repair');
  const again = { action: 'recheck', round: 1 };
  const tools = (await list.worker.client.listTools()).tools;
  expect(
    tools.find((tool) => tool.name === 'inspect_layout')?.inputSchema
      .properties,
  ).not.toHaveProperty('review');
  await expect(list.worker.call(checkpoint, again)).rejects.toThrow(
    /not found/,
  );
  const direct = await run.call('batch_design', {
    batchId: 'coordinator',
    operations: [resize(ids.pager, 40)],
  });
  expect(direct.isError).toBe(true);
  const denied = [];
  for (const operation of [
    resize(ids.pager, 40),
    {
      type: 'update',
      id: created.references.row,
      properties: { name: '不应变化' },
    },
  ]) {
    const batch = await list.worker.call('batch_design', {
      batchId: 'mixed-' + operation.id,
      operations: [resize(ids.list, 140), operation],
    });
    expect(batch.structuredContent).toMatchObject({
      revision: created.revision,
      success: false,
      error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: 1 },
    });
    denied.push(batch.structuredContent);
  }
  expect(
    await run.read('batch_get', { elementIds: [ids.list, ids.pager] }),
  ).toMatchObject({
    elements: [{ height: 156 }, { height: 44 }],
  });
  await list.worker.batch('height', [resize(ids.list, 146)]);
  await list.worker.batch('fit', [resize(ids.list, 140)]);
  expect((await run.call(checkpoint, again)).isError).toBe(true);
  list.worker.finish('已调整列表留白');
  expect(await result(list.subtaskId)).toMatchObject({ status: 'completed' });
  const worker = await agent.take(pagination.task);
  const active = (await run.read('receive_results', {
    subtaskId: queued.subtaskId,
    waitMs: 0,
  })) as { assignmentId: string };
  expect(active).toMatchObject({
    status: 'running',
    workerId: drawing.workerId,
  });
  await expect.poll(list.worker.status).toBe(401);
  await expect(count).toHaveText('1');
  const first = await worker.batch('height', [resize(ids.pager, 42)]);
  worker.fail();
  const failed = await result(queued.subtaskId);
  expect(failed).toMatchObject({ status: 'failed', retriesRemaining: 2 });
  await expect.poll(worker.status).toBe(401);
  expect((await run.call(checkpoint, again)).isError).toBe(true);
  const retry = (await run.read('retry_task', {
    subtaskId: queued.subtaskId,
    assignmentId: active.assignmentId,
    mode: 'same',
  })) as { assignmentId: string };
  expect(retry).toMatchObject({
    status: 'running',
    workerId: drawing.workerId,
  });
  expect(retry.assignmentId).not.toBe(active.assignmentId);
  const replacement = await agent.take(retry.assignmentId);
  expect(
    await replacement.read('batch_get', { elementIds: [ids.pager], depth: -1 }),
  ).toMatchObject({
    revision: first.revision,
    elements: [{ id: ids.pager, height: 42 }],
  });
  const last = await replacement.batch('height', [resize(ids.pager, 40)]);
  expect((await run.call(checkpoint, again)).isError).toBe(true);
  replacement.finish('已调整分页留白');
  expect(await result(queued.subtaskId)).toMatchObject({ status: 'completed' });
  await expect.poll(replacement.status).toBe(401);
  const recheck = await run.read(checkpoint, again);
  expect(recheck).toMatchObject({
    round: 1,
    remaining: 2,
    revision: last.revision,
    pendingIds: expect.arrayContaining([
      ids.list,
      ids.pager,
      created.references.row,
    ]),
  });
  await expect(count).toHaveCount(0);
  expect((await run.call('delegate_task', pagination)).isError).toBe(true);
  expect(await inspect(run)).toEqual([]);
  const report = await run.read(checkpoint, {
    ...closing,
    round: 1,
    conclusion: '列表和分页均在页内',
  });
  expect(report).toMatchObject({ repairedIds: [ids.pager], unverified: [] });
  await end(page, run);
  await expect(note(page)).toContainText('复查确认 1 项');
  const after = await save(page, projectDir);
  expect(after.children).toMatchObject([
    {
      height: 180,
      children: [{ height: 140, children: [{ name: items }] }, { height: 40 }],
    },
  ]);
  await evidence(page, '189-rechecked');
  await page.keyboard.press('Control+z');
  expect((await save(page, projectDir)).children).toEqual([]);
  await evidence(page, '189-undo');
  await page.keyboard.press('Control+Shift+z');
  expect(await save(page, projectDir)).toEqual(after);
  await writeFile(
    info.outputPath('189-repair.json'),
    JSON.stringify(
      {
        check,
        findings,
        repair,
        unrelated: unrelated.content,
        move: move.content,
        queued,
        denied,
        active,
        failed,
        retry,
        last,
        recheck,
        report,
        children: after.children,
      },
      null,
      2,
    ),
  );
});

for (const clipped of [false, true]) {
  const label = clipped ? '最终仍裁剪' : '最终恢复';
  test(
    '列表绘制期间分页暂时越界，全部提交后统一检查，' + label,
    async ({ desktop: { page, projectDir }, agent }, info) => {
      await page.getByTestId('home-create').click();
      const run = await agent.start(page, '新增订单页，保留页面高度，检查分页');
      const ids = await ordersPage(run);
      await run.batch('style', [
        {
          type: 'update',
          id: ids.orders,
          properties: { clip: true, fill: fill('#FFFFFF') },
        },
      ]);
      await run.settle();
      const assignment = (id: string, task: string) => ({
        task,
        brief: '保持页面高度 180',
        context: '列表下方显示分页',
        scope: { frameIds: [id], elementIds: [id] },
      });
      const list = await run.delegate(assignment(ids.list, '绘制列表'));
      const pager = await run.delegate(assignment(ids.pager, '绘制分页'));
      await pager.worker.batch(
        'pager',
        draw(ids.pager, '#BCE9DE', '上一页       1    2    3       下一页'),
      );
      pager.worker.finish('已绘制分页');
      expect(
        await run.read('receive_results', { subtaskId: pager.subtaskId }),
      ).toMatchObject({ status: 'completed' });
      const resize = (height: number) => ({
        type: 'update',
        id: ids.list,
        properties: { height },
      });
      await list.worker.batch('list', [
        ...draw(
          ids.list,
          '#EBF3FA',
          '订单编号                    状态\n\nQH-108                    已发货\n\nQH-109                    配送中',
        ),
        resize(156),
      ]);
      const preview = (await list.worker.read('inspect_layout')) as {
        version: string;
        findings: LayoutFinding[];
      };
      const tentative = issue(preview.findings, ids.pager, '分页');
      expect(tentative.evidence).toContain('超出画框 20');
      expect(
        await list.worker.read('get_screenshot', { region }),
      ).toMatchObject({ version: preview.version, incomplete: false });
      await expect(list.worker.call(checkpoint, start)).rejects.toThrow(
        /not found/,
      );
      await expect(
        list.worker.call(checkpoint, request(0, tentative)),
      ).rejects.toThrow(/not found/);
      const early = await run.call(checkpoint, start);
      const premature = await run.call(checkpoint, request(0, tentative));
      expect(early.isError).toBe(true);
      expect(premature.isError).toBe(true);
      const name = clipped ? '188-clipped' : '188-restored';
      await evidence(page, name + '-drawing');
      if (!clipped) await list.worker.batch('fit', [resize(136)]);
      list.worker.finish('已绘制列表');
      expect(
        await run.read('receive_results', { subtaskId: list.subtaskId }),
      ).toMatchObject({ status: 'completed' });
      const check = await run.read(checkpoint, start);
      expect(check).toMatchObject({
        phase: 'check',
        revision: clipped ? 4 : 5,
        round: 0,
        pendingIds: expect.arrayContaining([ids.orders, ids.list, ids.pager]),
      });
      await expect(page.getByTestId('agent-running-count')).toHaveCount(0);
      expect(
        (await run.call('delegate_task', assignment(ids.orders, '加高页面')))
          .isError,
      ).toBe(true);
      await expect(
        list.worker.batch('late', [resize(200)]),
      ).rejects.toMatchObject({ data: { status: 401 } });
      expect((await run.call(checkpoint, request(0, tentative))).isError).toBe(
        true,
      );
      const findings = await inspect(run);
      if (clipped)
        expect(findings).toContainEqual(
          expect.objectContaining({ type: 'clipping', elementId: ids.pager }),
        );
      else expect(findings).toEqual([]);
      const issues = clipped ? [issue(findings, ids.pager, '分页')] : [];
      const report = await run.read(checkpoint, {
        action: 'finish',
        round: 0,
        issues,
        conclusion: '已核对列表和分页，保留页面高度。',
      });
      expect(report).toMatchObject({
        round: 0,
        issues,
        unverified: [],
        repairedIds: [],
      });
      expect(
        (await run.call('delegate_task', assignment(ids.orders, '继续绘制')))
          .isError,
      ).toBe(true);
      await run.finish('已新增订单页并绘制列表和分页。');
      await expect(stop(page)).toBeHidden();
      if (clipped)
        await expect(note(page)).toContainText('底边位于 200，超出画框 20');
      else await expect(note(page)).not.toContainText('越界');
      const saved = await save(page, projectDir);
      expect(saved.children).toMatchObject([
        {
          id: ids.orders,
          height: 180,
          clip: true,
          children: [
            { id: ids.list, height: clipped ? 156 : 136 },
            { id: ids.pager, height: 44 },
          ],
        },
      ]);
      await evidence(page, name);
      await writeFile(
        info.outputPath(name + '.json'),
        JSON.stringify(
          {
            preview,
            early: early.content,
            premature: premature.content,
            check,
            findings,
            report,
            children: saved.children,
          },
          null,
          2,
        ),
      );
    },
  );
}

test('十页只重查变动的卡片、被推移的分页和上次缺图的页面，完整重查覆盖全部十页', async ({
  desktop: { page },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  const seed = await agent.start(page, '创建十张订单页并核实布局');
  const finishPages = { ...closing, conclusion: '已核对分页位置' };
  const pages = Array.from({ length: 10 }, (_, i) => i);
  const { references: ids } = await seed.batch(
    'seed',
    pages.flatMap((n) => [
      {
        ...pageFrame(n),
        element: { ...pageFrame(n).element, layout: 'vertical' },
      },
      {
        type: 'insert',
        ref: 'card' + n,
        parentId: '@page' + n,
        element: {
          type: 'rectangle',
          name: '卡片',
          width: 280,
          height: 120,
          fill: fill('#C0D8FB'),
        },
      },
      { ...button(n), element: { ...button(n).element, name: '分页' } },
    ]),
  );
  const first = (await seed.read(checkpoint, start)) as {
    pendingIds: string[];
  };
  expect(first.pendingIds).toHaveLength(30);
  await seed.read('inspect_layout', { review: true });
  await seed.read('get_screenshot', { region: { ...region, width: 340 * 9 } });
  const last = [ids.page9, ids.card9, ids.button9];
  expect(await seed.read(checkpoint, finishPages)).toMatchObject({
    unverified: last.map((elementId) => ({ elementId })),
  });
  await end(page, seed);
  const change = await agent.start(page, '把第一张卡片高度改为 150');
  await change.batch('height', [
    { type: 'update', id: ids.card0, properties: { height: 150 } },
  ]);
  const next = (await change.read(checkpoint, start)) as {
    pendingIds: string[];
    reusedIds: string[];
  };
  expect(next.pendingIds.toSorted()).toEqual(
    [ids.page0, ids.card0, ids.button0, ...last].toSorted(),
  );
  expect(next.reusedIds).toHaveLength(24);
  const report = (await change.read('inspect_layout', { review: true })) as {
    coveredIds: string[];
    findings: LayoutFinding[];
  };
  expect(report.coveredIds).toEqual(next.pendingIds);
  expect(report.findings).toContainEqual(
    expect.objectContaining({
      type: 'overflow',
      elementId: ids.button0,
      overflow: expect.objectContaining({ bottom: 18 }),
    }),
  );
  for (const n of [0, 9])
    await change.read('get_screenshot', {
      region: { ...region, x: n * 340 - 5 },
    });
  expect(
    await change.read(checkpoint, {
      ...finishPages,
      issues: [issue(report.findings, ids.button0, '分页')],
    }),
  ).toMatchObject({ unverified: [] });
  await end(page, change);
  await expect(note(page)).toContainText('分页底部越界');
  await expect(note(page)).toContainText('底边位于 198');
  await expect(note(page)).not.toContainText('按钮');
  await evidence(page, '172-incremental');
  const full = await agent.start(page, '完整重查当前对话生成的全部页面');
  const result = (await full.read(checkpoint, {
    ...start,
    mode: 'check',
    full: true,
  })) as { pendingIds: string[]; reusedIds: string[] };
  expect(result.pendingIds).toHaveLength(30);
  expect(result.reusedIds).toEqual([]);
  const all = (await full.read('inspect_layout', { review: true })) as {
    findings: LayoutFinding[];
  };
  await full.read('get_screenshot', { region: { ...region, width: 3400 } });
  expect(
    await full.read(checkpoint, {
      ...finishPages,
      issues: [issue(all.findings, ids.button0, '分页')],
    }),
  ).toMatchObject({
    unverified: [],
  });
  await end(page, full);
  await expect(note(page)).toContainText('分页底部越界');
  await expect(note(page)).toContainText('底边位于 198');
  await expect(note(page)).not.toContainText('按钮');
  await evidence(page, '172-full');
});
