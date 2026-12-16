import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type Instance, type Round } from './agent-client';
import { evidence, stop } from './agent-ui';
import { expect } from './desktop';

const area = (ref: string, name: string, x: number) => ({
  type: 'insert',
  parentId: null,
  ref,
  element: {
    type: 'frame',
    name,
    x,
    y: 0,
    width: 112,
    height: 156,
    layout: 'none',
    fill: [{ type: 'color', color: '#EEF3FF' }],
  },
});
const label = (parentId: string, content: string, y = 20) => ({
  type: 'insert',
  parentId,
  ref: 'label',
  element: {
    type: 'text',
    name: content,
    x: 16,
    y,
    textStyle: { content, fontSize: 16 },
    fill: [{ type: 'color', color: '#16396F' }],
  },
});
const inbox = (client: Instance) => client.read('receive_messages');

test('公共导航由主智能体仅转给客户页和订单页，登录页保持独立，复用后仍可编辑', async ({
  desktop: { page, projectDir },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  const seed = await agent.start(page, '准备已有导航和三个页面区域');
  const { references: ids } = await seed.batch('base', [
    area('nav', '公共导航', 0),
    label('@nav', '工作台'),
    area('customers', '客户页', 128),
    area('orders', '订单页', 256),
    area('login', '登录页', 384),
  ]);
  await seed.finish('初稿完成');
  await expect(stop(page)).toBeHidden();
  const run = await agent.start(
    page,
    '补全公共导航，在客户页和订单页复用。登录页独立设计',
  );
  const draw = (task: string, frame: string) =>
    run.delegate({
      task,
      brief: '统一字号为 16',
      context: '只在指定区域绘制',
      scope: { frameIds: [frame] },
    });
  const nav = await draw('补全公共导航', ids.nav);
  const customers = await draw('客户管理', ids.customers);
  const orders = await draw('订单管理', ids.orders);
  const login = await draw('独立登录', ids.login);
  await nav.worker.batch('navigation', [label(ids.nav, '设置', 52)]);
  const text =
    '复制公共导航画框 ' + ids.nav + ' 中的工作台和设置，保留左边距 16';
  await nav.worker.read('report_progress', { kind: 'result', text });
  const reports = await inbox(run);
  expect(reports).toEqual({
    messages: [{ assignmentId: nav.assignmentId, kind: 'result', text }],
  });
  const recipients = [customers.assignmentId, orders.assignmentId];
  expect(
    await run.read('forward_message', { assignmentIds: recipients, text }),
  ).toEqual({
    delivered: recipients,
  });
  const messages = await Promise.all(
    [customers, orders, login, nav].map(({ worker }) => inbox(worker)),
  );
  expect(messages).toEqual([
    { messages: [{ text }] },
    { messages: [{ text }] },
    { messages: [] },
    { messages: [] },
  ]);
  const denied = await customers.worker.call('batch_design', {
    batchId: 'edit-original',
    operations: [
      label(ids.customers, '不应部分提交'),
      { type: 'update', id: ids.label, properties: { x: 20 } },
    ],
  });
  expect(denied.structuredContent).toMatchObject({
    success: false,
    error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: 1 },
  });
  const copies = [];
  for (const [worker, frame, title] of [
    [customers.worker, ids.customers, '客户管理'],
    [orders.worker, ids.orders, '订单管理'],
  ] as const) {
    const { elements } = (await worker.read('batch_get', {
      elementIds: [ids.nav],
      depth: 1,
    })) as { elements: { children: { id: string }[] }[] };
    expect(elements).toMatchObject([
      {
        children: [{ name: '工作台' }, { name: '设置' }],
      },
    ]);
    const { references } = await worker.batch('reuse', [
      ...elements[0].children.map(({ id }, i) => ({
        type: 'copy',
        id,
        parentId: frame,
        ref: 'item' + i,
      })),
      label(frame, title, 108),
    ]);
    copies.push(references.item0);
  }
  expect(new Set([ids.label, ...copies]).size).toBe(3);
  await login.worker.batch('independent', [label(ids.login, '登录')]);
  for (const { worker, subtaskId } of [nav, customers, orders, login]) {
    worker.finish('完成');
    expect(await run.read('receive_results', { subtaskId })).toMatchObject({
      status: 'completed',
    });
  }
  await run.finish('两个页面已复用导航');
  await expect(stop(page)).toBeHidden();
  await evidence(page, '182-reused');
  await page.getByTestId('sidebar-tab-layers').click();
  await page
    .locator('[data-layer-id="' + copies[0] + '"] .layer-row')
    .first()
    .click();
  const x = page.getByTestId('property-x');
  await expect(x).toHaveValue('16');
  await x.fill('22');
  await x.press('Enter');
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
  const { children } = JSON.parse(
    await readFile(path.join(projectDir, '未命名.json'), 'utf8'),
  );
  expect(children).toMatchObject([
    { id: ids.nav, children: [{ id: ids.label, x: 16 }, { name: '设置' }] },
    {
      id: ids.customers,
      children: [
        { id: copies[0], x: 22 },
        { name: '设置' },
        { name: '客户管理' },
      ],
    },
    {
      id: ids.orders,
      children: [
        { id: copies[1], x: 16 },
        { name: '设置' },
        { name: '订单管理' },
      ],
    },
    { id: ids.login, children: [{ name: '登录' }] },
  ]);
  await evidence(page, '182-edited');
  await writeFile(
    info.outputPath('182-delivery.json'),
    JSON.stringify(
      {
        reports,
        recipients,
        messages,
        denied: denied.structuredContent,
        children,
      },
      null,
      2,
    ),
  );
});

test('协作者不能指定收件人，主智能体可不转发，仅回复请求者且全程脱敏', async ({
  desktop,
  agent,
}, info) => {
  const { page, profile } = desktop;
  await page.getByTestId('home-create').click();
  const run = await agent.start(
    page,
    '绘制两个按钮 Bearer private-input',
    true,
  );
  await expect(page.getByTestId('agent-turn').last()).toContainText(
    '绘制两个按钮 [已隐藏]',
  );
  const draw = (task: string) =>
    run.delegate({
      task,
      brief: '使用 design token: brand.primary，password=private-brief',
      context: '读取最新内容 Bearer private-context',
      scope: { insertAtRoot: true },
    });
  const a = await draw('登录按钮 Bearer private-title');
  const b = await draw('注册按钮');
  const target = { assignmentIds: [b.assignmentId], text: '禁止互发' };
  await expect(a.worker.call('forward_message', target)).rejects.toThrow(
    /not found/,
  );
  const invalid = [
    await a.worker.call('report_progress', { ...target, kind: 'note' }),
    await a.worker.call('report_progress', {
      kind: 'request',
      text: '禁止广播',
      broadcast: true,
    }),
    await a.worker.call('report_progress', {
      kind: 'note',
      text: '禁止冒名',
      assignmentId: b.assignmentId,
    }),
    await a.worker.call('report_progress', {
      kind: 'progress',
      text: '非法消息',
      reasoning: 'private-hidden',
    }),
    await a.worker.call('receive_messages', { assignmentId: b.assignmentId }),
    await run.call('forward_message', { ...target, assignmentIds: [] }),
    await run.call('forward_message', {
      ...target,
      assignmentIds: [b.assignmentId, b.assignmentId],
    }),
  ];
  for (const result of invalid) expect(result.isError).toBe(true);
  expect(await inbox(run)).toEqual({ messages: [] });
  a.worker.reasoning('private-reasoning');
  await a.worker.read('report_progress', {
    kind: 'progress',
    text: '已定位按钮',
  });
  await a.worker.read('report_progress', {
    kind: 'note',
    text: '独立绘制 Bearer private-note',
  });
  await a.worker.read('report_progress', {
    kind: 'request',
    text: '请确认左边距，secret=private-request',
  });
  const reports = await inbox(run);
  expect(reports).toEqual({
    messages: [
      { assignmentId: a.assignmentId, kind: 'progress', text: '已定位按钮' },
      { assignmentId: a.assignmentId, kind: 'note', text: '独立绘制 [已隐藏]' },
      {
        assignmentId: a.assignmentId,
        kind: 'request',
        text: '请确认左边距，[已隐藏]',
      },
    ],
  });
  expect(await inbox(run)).toEqual({ messages: [] });
  expect(
    await run.read('receive_results', { subtaskId: a.subtaskId, waitMs: 0 }),
  ).toMatchObject({ status: 'running' });
  expect(a.worker.prompt).toContain('design token: brand.primary');
  expect(a.worker.prompt).not.toContain('private-');
  await run.read('forward_message', {
    assignmentIds: [a.assignmentId],
    text: '左边距 16 Bearer private-forward',
  });
  const reply = await inbox(a.worker);
  expect(reply).toEqual({ messages: [{ text: '左边距 16 [已隐藏]' }] });
  expect(await inbox(a.worker)).toEqual({ messages: [] });
  const independent = await inbox(b.worker);
  expect(independent).toEqual({ messages: [] });
  await stop(page).click();
  await expect(stop(page)).toBeHidden();
  await desktop.close();
  const stored = await readFile(
    path.join(profile, 'conversations.sqlite'),
    'utf8',
  );
  expect(stored).toContain('请确认左边距');
  expect(stored).not.toContain('private-');
  await writeFile(
    info.outputPath('182-private.json'),
    JSON.stringify(
      {
        reports,
        reply,
        independent,
        rejections: invalid.map((result) => result.isError),
      },
      null,
      2,
    ),
  );
});

test('换岗、跨稿及下一轮都不能投递旧消息，转发混入无效分派时无人收到', async ({
  desktop: { page },
  agent,
}, info) => {
  const assign = (run: Round, task: string) =>
    run.delegate({
      task,
      brief: '统一字号',
      context: '读取本稿',
      scope: { insertAtRoot: true },
    });
  const message = (...assignmentIds: string[]) => ({
    assignmentIds,
    text: '只交给原分派',
  });
  const invalid = async (run: Round, ...ids: string[]) => {
    const result = await run.call('forward_message', message(...ids));
    expect(result.isError).toBe(true);
    return result.content;
  };
  const late = async (worker: Instance) => {
    await expect(
      worker.call('report_progress', { kind: 'result', text: '迟到状态' }),
    ).rejects.toMatchObject({ data: { status: 401 } });
    await expect(worker.call('receive_messages')).rejects.toMatchObject({
      data: { status: 401 },
    });
  };
  await page.getByTestId('home-create').click();
  await page
    .getByRole('combobox', { name: '协作者人数上限' })
    .selectOption('1');
  const first = await agent.start(page, '第一稿分别绘制表格及分页');
  const table = await assign(first, '表格');
  await first.read('forward_message', message(table.assignmentId));
  table.worker.finish('已提交表格');
  expect(
    await first.read('receive_results', { subtaskId: table.subtaskId }),
  ).toMatchObject({ status: 'completed' });
  const footer = await assign(first, '分页');
  expect(footer.workerId).toBe(table.workerId);
  expect(footer.assignmentId).not.toBe(table.assignmentId);
  await late(table.worker);
  const expired = await invalid(first, footer.assignmentId, table.assignmentId);
  await invalid(first, footer.workerId);
  await invalid(first, footer.subtaskId);
  await page.getByTestId('tab-create').click();
  const tabs = page.getByTestId('tab-bar').getByRole('tab');
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
  const limit = page.getByRole('combobox', { name: '协作者人数上限' });
  await expect(limit).toBeEnabled();
  await expect(limit).toHaveValue('5');
  const second = await agent.start(page, '第二稿绘制封面');
  const cover = await assign(second, '封面');
  const unrelated = await invalid(
    first,
    footer.assignmentId,
    cover.assignmentId,
  );
  expect(await inbox(cover.worker)).toEqual({ messages: [] });
  expect(await inbox(footer.worker)).toEqual({ messages: [] });
  expect(await inbox(first)).toEqual({ messages: [] });
  await cover.worker.read('report_progress', {
    kind: 'note',
    text: '旧轮未读说明',
  });
  await stop(page).click();
  await expect(stop(page)).toBeHidden();
  const next = await agent.start(page, '第二稿改画标题');
  const title = await assign(next, '标题');
  await late(cover.worker);
  await expect(
    second.call('forward_message', message(title.assignmentId)),
  ).rejects.toMatchObject({ data: { status: 401 } });
  const stopped = await invalid(next, title.assignmentId, cover.assignmentId);
  expect(await inbox(next)).toEqual({ messages: [] });
  expect(await inbox(title.worker)).toEqual({ messages: [] });
  expect(
    await next.read('receive_results', {
      subtaskId: title.subtaskId,
      waitMs: 0,
    }),
  ).toMatchObject({ status: 'running' });
  await first.read('forward_message', message(footer.assignmentId));
  const active = await inbox(footer.worker);
  expect(active).toEqual({ messages: [{ text: '只交给原分派' }] });
  await stop(page).click();
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await stop(page).click();
  await expect.poll(footer.worker.status).toBe(401);
  await writeFile(
    info.outputPath('182-isolation.json'),
    JSON.stringify({ expired, unrelated, stopped, active }, null, 2),
  );
});
