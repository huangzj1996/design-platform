import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect } from './desktop';
import { test, type Round } from './agent-client';
import { evidence, record, send, stop } from './agent-ui';
import { connectClient, enableAccess, grantDirectory } from './mcp-client';

const fill = (color: string) => [{ type: 'color', color }];
const card = (name = '登录卡片', color = '#FFFFFF') => ({
  type: 'insert',
  parentId: null,
  ref: 'card',
  element: {
    type: 'frame',
    name,
    width: 320,
    height: 180,
    layout: 'none',
    cornerRadius: 16,
    fill: fill(color),
  },
});
const text = (parentId: string | null, content = '欢迎回来') => ({
  type: 'insert',
  parentId,
  ref: 'title',
  element: {
    type: 'text',
    name: '标题',
    x: 24,
    y: 28,
    textStyle: { content, fontSize: 24 },
    fill: fill('#142235'),
  },
});
const button = (parentId: string) => ({
  type: 'insert',
  parentId,
  ref: 'button',
  element: {
    type: 'frame',
    name: '登录按钮',
    layout: 'none',
    x: 24,
    y: 108,
    width: 272,
    height: 48,
    fill: fill('#485F79'),
    cornerRadius: 4,
    children: [
      {
        type: 'text',
        name: '按钮文字',
        x: 118,
        y: 12,
        textStyle: { content: '登录', fontSize: 16 },
        fill: fill('#FFFFFF'),
      },
    ],
  },
});
const update = (id: string, properties: object) => ({
  type: 'update',
  id,
  properties,
});
const tabs = (page: Page) => page.getByTestId('tab-bar').getByRole('tab');
const layer = (page: Page, id: string) =>
  page.locator('[data-layer-id="' + id + '"]');
const disk = async (dir: string, name = '未命名.json') =>
  JSON.parse(await readFile(path.join(dir, name), 'utf8'));
async function finish(page: Page, run: Round, reply: string, changed = true) {
  run.finish(reply);
  await expect(stop(page)).toBeHidden();
  await expect(page.getByTestId('agent-turn').last()).toContainText(reply);
  await expect(page.getByTestId('agent-turn').last()).toContainText(
    changed ? '设计稿已修改' : '设计稿无变化',
  );
  await expect.poll(run.status).toBe(401);
}

test('按轮授权，后台查询不串稿，停止 A 后 B 继续提交，重开拒绝旧凭据', async ({
  desktop: { page, projectDir },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  const a = await agent.start(page, '在 A 稿创建蓝色卡片');
  const tools = (await a.client.listTools()).tools;
  expect(tools.map((tool) => tool.name).sort()).toEqual([
    'batch_get',
    'create_page_frame',
    'delegate_task',
    'forward_message',
    'get_editor_state',
    'get_schema',
    'get_screenshot',
    'get_variables',
    'inspect_layout',
    'pause_task',
    'receive_messages',
    'receive_results',
    'resume_task',
    'retry_task',
    'review_checkpoint',
    'search_elements',
    'snapshot_layout',
  ]);
  for (const tool of tools) {
    expect(tool.inputSchema.properties).not.toHaveProperty('documentId');
    expect(tool.inputSchema.properties).not.toHaveProperty('taskId');
  }
  expect(await a.read()).toMatchObject({
    isActive: true,
    topLevelElements: [],
  });
  await page.getByTestId('tab-create').click();
  await expect(tabs(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  const b = await agent.start(page, '在 B 稿创建绿色卡片');
  const one = await a.batch('first', [card('蓝色卡片', '#D6E7FF')]);
  const two = await b.batch('first', [card('绿色卡片', '#C8F5DF')]);
  expect(await a.read()).toMatchObject({
    isActive: false,
    topLevelElements: [{ name: '蓝色卡片' }],
  });
  expect(await b.read()).toMatchObject({
    isActive: true,
    topLevelElements: [{ name: '绿色卡片' }],
  });
  expect((await a.call('get_editor_state', { documentId: 'B' })).isError).toBe(
    true,
  );
  expect(
    (
      await a.call('batch_design', {
        taskId: 'B',
        batchId: 'evil',
        operations: [card()],
      })
    ).isError,
  ).toBe(true);
  await expect(a.call('list_directories')).rejects.toThrow(/not found/);
  await tabs(page).nth(1).click();
  await expect(record(page)).toContainText('在 A 稿');
  await expect(record(page)).not.toContainText('在 B 稿');
  await evidence(page, '124-bound');
  await stop(page).click();
  await expect.poll(a.status).toBe(401);
  await expect(record(page)).toContainText('已保留本轮已提交的修改');
  const next = await agent.start(page, '再次查询 A 稿');
  expect(await next.read()).toMatchObject({
    revision: 1,
    topLevelElements: [{ id: one.references.card }],
  });
  await tabs(page).nth(2).click();
  await expect(record(page)).toContainText('在 B 稿');
  await b.batch('second', [text(two.references.card, 'B 稿继续执行')]);
  await finish(page, b, 'B 稿已完成');
  await evidence(page, '134-parallel');
  await tabs(page).nth(1).click();
  await finish(page, next, 'A 稿只有蓝色卡片', false);
  await page.getByTestId('tab-close').first().press('Enter');
  await expect(tabs(page)).toHaveCount(2);
  expect(await disk(projectDir)).toMatchObject({
    children: [{ name: '蓝色卡片' }],
  });
  await tabs(page).first().click();
  await page
    .getByTestId('home-project')
    .filter({ hasText: '未命名.json' })
    .first()
    .click();
  await expect(page.getByTestId('canvas-stage')).toBeVisible();
  expect(await a.status()).toBe(401);
  expect(await next.status()).toBe(401);
  await expect(send(page)).toBeEnabled();
});

test('外部任务与内置 Agent 共用写入权，双方不能抢占', async ({
  desktop: { page },
  agent,
}) => {
  const { address, settings } = await enableAccess(page);
  const token = await grantDirectory(settings, '验证客户端', 'read-write');
  await settings.getByRole('button', { name: '关闭设置' }).click();
  await page.getByTestId('home-create').click();
  const client = await connectClient(address, token);
  try {
    const search = await client.callTool({
      name: 'search_documents',
      arguments: {},
    });
    const [{ documentId }] = (
      search.structuredContent as { documents: { documentId: string }[] }
    ).documents;
    const begin = () =>
      client.callTool({
        name: 'begin_task',
        arguments: { documentId, scope: 'document' },
      });
    const external = await begin();
    expect(external.isError).toBeFalsy();
    await expect(send(page)).toBeDisabled();
    await page
      .getByRole('textbox', { name: '设计提示词' })
      .fill('我可以接手吗？');
    await evidence(page, '124-locked');
    const { taskId } = external.structuredContent as { taskId: string };
    await client.callTool({ name: 'end_task', arguments: { taskId } });
    const internal = await agent.start(page, '查询顶层元素');
    expect((await begin()).isError).toBe(true);
    expect(
      (await internal.call('batch_get', { documentId, elementIds: ['a'] }))
        .isError,
    ).toBe(true);
    expect(await internal.read()).toMatchObject({ topLevelElements: [] });
    await finish(page, internal, '当前稿为空', false);
  } finally {
    await client.close();
  }
});

test('分批创建登录卡片，失败整批拒绝，重试去重，读取后台布局与实际截图', async ({
  desktop: { page, projectDir },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  const run = await agent.start(page, '创建一个带标题和登录按钮的登录卡片');
  await run.read();
  const [first, retry] = await Promise.all([
    run.batch('card', [card()]),
    run.batch('card', [card()]),
  ]);
  expect(first).toEqual(retry);
  const id = first.references.card;
  await page.getByTestId('sidebar-tab-layers').click();
  await expect(layer(page, id)).toBeVisible();
  await layer(page, id).click();
  const width = page
    .getByTestId('property-panel')
    .locator('input[aria-label="宽度"]');
  await expect(width).toHaveValue('320');
  await expect(width).toBeDisabled();
  await page.keyboard.press('Control+z');
  await expect(layer(page, id)).toBeVisible();
  const rejected = await run.submit({
    batchId: 'bad',
    operations: [text(id), update('missing', { name: '错误' })],
  });
  expect(rejected.isError).toBe(true);
  expect(rejected.structuredContent).toMatchObject({
    success: false,
    revision: 1,
    error: { operationIndex: 1 },
  });
  expect(await run.read()).toMatchObject({
    revision: 1,
    topLevelElements: [{ id, childCount: 0 }],
  });
  await evidence(page, '130-rejected');
  const second = await run.batch('content', [text(id), button(id)]);
  const { title, button: btn } = second.references;
  expect(second.revision).toBe(2);
  expect(await run.batch('card', [card()])).toEqual(first);
  await expect(layer(page, btn)).toBeVisible();
  await page.keyboard.press('Control+s');
  await expect
    .poll(() => disk(projectDir))
    .toMatchObject({
      children: [{ id, children: [{ id: title }, { id: btn }] }],
    });
  await page.getByTestId('sidebar-tab-agent').click();
  await evidence(page, '130-fixed');
  await finish(page, run, '已修正引用并完成登录卡片');
  await expect(width).toBeEnabled();
  await page
    .getByTestId('canvas-stage')
    .click({ position: { x: 450, y: 155 } });
  const style = await agent.start(page, '将登录卡片的圆角改为 12');
  const state = await style.read();
  expect(state).not.toHaveProperty('selection');
  expect(state).toMatchObject({ revision: 2 });
  await style.batch('style', [update(id, { cornerRadius: 12 })]);
  await finish(page, style, '已将登录卡片的圆角改为 12');
  await evidence(page, '127-card');
  const query = await agent.start(
    page,
    '这张卡片有多宽，标题在什么位置？请查看截图。',
  );
  await page.getByTestId('tab-create').click();
  const front = await tabs(page).nth(2).innerText();
  expect(
    await query.read('snapshot_layout', { elementId: title }),
  ).toMatchObject({ layout: { id: title, absoluteX: 24, absoluteY: 28 } });
  expect(await query.read('snapshot_layout')).toMatchObject({ revision: 3 });
  for (const [args, name, dimensions] of [
    [{}, 'login', [320, 180]],
    [{ elementId: btn }, 'button', [272, 48]],
  ] as const) {
    const capture = await query.call('get_screenshot', args);
    expect(capture.structuredContent).toMatchObject({
      revision: 3,
      width: dimensions[0],
      height: dimensions[1],
    });
    const png = capture.content.find((block) => block.type === 'image');
    expect(png?.mimeType).toBe('image/png');
    expect(Buffer.from(png!.data, 'base64')).toMatchSnapshot(name + '.png');
  }
  await expect(tabs(page).nth(2)).toHaveText(front);
  await expect(tabs(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  await tabs(page).nth(1).click();
  await finish(page, query, '卡片宽 320，标题位于 (24, 28)。', false);
  await evidence(page, '129-layout');
});

test('中途停止与异常退出均保留已提交的卡片，下一轮可立即接手', async ({
  desktop: { page, projectDir },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  const first = await agent.start(page, '创建登录卡片和旧标题');
  const { references } = await first.batch('one', [card()]);
  const rejectLateWrite = (run: Round) =>
    expect(
      run.submit({
        batchId: 'two',
        operations: [text(references.card, '迟到标题')],
      }),
    ).rejects.toMatchObject({ data: { status: 401 } });
  await stop(page).click();
  const next = await agent.start(page, '添加新标题');
  expect(await first.status()).toBe(401);
  await rejectLateWrite(first);
  expect(await next.read()).toMatchObject({
    revision: 1,
    topLevelElements: [{ id: references.card, childCount: 0 }],
  });
  await next.batch('one', [text(references.card, '新标题')]);
  next.fail();
  await expect(record(page)).toContainText('已保留本轮已提交的修改');
  await expect(record(page)).toContainText('本地 Codex 运行失败');
  await expect.poll(next.status).toBe(401);
  await evidence(page, '133-failed');
  const retry = await agent.start(page, '将卡片改为浅蓝色');
  await rejectLateWrite(next);
  expect(await retry.read()).toMatchObject({
    revision: 2,
    topLevelElements: [{ id: references.card, childCount: 1 }],
  });
  await retry.batch('one', [
    update(references.card, { fill: fill('#D6E7FF') }),
  ]);
  await finish(page, retry, '卡片已改为浅蓝色');
  await expect(page.getByTestId('agent-turn').nth(1)).toContainText('运行失败');
  await expect(page.getByTestId('agent-turn').last()).not.toContainText(
    '运行失败',
  );
  await evidence(page, '133-retry');
  await page.keyboard.press('Control+s');
  await expect
    .poll(() => disk(projectDir))
    .toMatchObject({
      children: [
        {
          fill: fill('#D6E7FF'),
          children: [{ textStyle: { content: '新标题' } }],
        },
      ],
    });
});

test('只读查询和无净变化轮次保留手动编辑前后的撤销与重做', async ({
  desktop: { page, projectDir },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  const seed = await agent.start(page, '分批创建登录卡片和标题');
  const { references } = await seed.batch('card', [card()]);
  const id = references.card;
  await stop(page).click();
  await expect(record(page)).toContainText('已保留本轮已提交的修改');
  await evidence(page, '157-stopped');

  const layers = page.getByTestId('sidebar-tab-layers');
  const width = page.getByTestId('property-width');
  await layers.click();
  await layer(page, id).click();
  await expect(width).toHaveValue('320');
  await width.fill('360');
  await width.press('Enter');
  await layers.click();
  await expect(width).toHaveValue('360');
  await evidence(page, '157-manual');
  await page.keyboard.press('Control+z');
  await expect(width).toHaveValue('320');

  const query = await agent.start(page, '卡片有多宽？');
  expect(await query.read('batch_get', { elementIds: [id] })).toMatchObject({
    elements: [{ id, width: 320 }],
  });
  await finish(page, query, '宽度为 320', false);
  const trial = await agent.start(page, '临时加宽卡片，再还原');
  await trial.batch('widen', [update(id, { width: 400 })]);
  await expect(width).toHaveValue('400');
  await trial.batch('restore', [update(id, { width: 320 })]);
  await finish(page, trial, '已还原宽度', false);
  await expect(width).toHaveValue('320');
  await evidence(page, '157-unchanged');

  await layers.click();
  const save = async (name: string, children: object[]) => {
    await page.keyboard.press('Control+s');
    await expect.poll(() => disk(projectDir)).toMatchObject({ children });
    await copyFile(
      path.join(projectDir, '未命名.json'),
      info.outputPath(name + '.json'),
    );
    await evidence(page, name);
  };
  await page.keyboard.press('Control+z');
  await expect(layer(page, id)).toHaveCount(0);
  await save('157-undo', []);
  await page.keyboard.press('Control+Shift+z');
  await save('157-redo-card', [{ id, width: 320 }]);
  await page.keyboard.press('Control+Shift+z');
  await save('157-redo-width', [{ id, width: 360 }]);
});

test('按文字指定元素，单选和多选均不进入内置 Agent 查询', async ({
  desktop: { page, projectDir },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  const seed = await agent.start(page, '创建登录和注册按钮');
  const first = button('');
  const { references } = await seed.batch('seed', [
    {
      ...first,
      parentId: null,
      element: { ...first.element, x: 0, y: 0, cornerRadius: 12 },
    },
    {
      ...first,
      parentId: null,
      ref: 'register',
      element: {
        ...first.element,
        name: '注册按钮',
        x: 0,
        y: 64,
        fill: fill('#777777'),
        children: [
          {
            ...first.element.children[0],
            textStyle: { content: '注册', fontSize: 16 },
          },
        ],
      },
    },
  ]);
  const { button: login, register } = references;
  await finish(page, seed, '已创建登录和注册按钮');
  const row = (id: string) => layer(page, id).locator('.layer-row').first();
  await page.getByTestId('sidebar-tab-layers').click();
  await row(login).click();
  const copy = await agent.start(page, '参考登录按钮修改注册按钮，保留文案');
  expect(copy.prompt).not.toMatch(/选区|选中的元素|selection/);
  expect(await copy.read()).not.toHaveProperty('selection');
  const found = await copy.read('search_elements', { name: '登录按钮' });
  expect(found).toMatchObject({
    results: expect.arrayContaining([expect.objectContaining({ id: login })]),
  });
  const source = (await copy.read('batch_get', {
    elementIds: [login],
    depth: 0,
  })) as { elements: { fill: unknown; cornerRadius: number }[] };
  expect(await copy.read('get_variables')).toMatchObject({ variables: {} });
  const style = source.elements[0];
  await copy.batch('copy-style', [
    update(register, { fill: style.fill, cornerRadius: style.cornerRadius }),
  ]);
  await finish(page, copy, '注册按钮已沿用登录按钮的样式，文案不变');
  await evidence(page, '128-reference');
  await page.getByTestId('sidebar-tab-layers').click();
  await row(register).click({ modifiers: ['Shift'] });
  await expect(
    page.locator('[data-layer-id][data-selected="true"]'),
  ).toHaveCount(2);
  const round = await agent.start(page, '将登录和注册按钮的圆角统一为 20');
  expect(await round.read()).not.toHaveProperty('selection');
  await page.getByTestId('sidebar-tab-layers').click();
  await row(login).click();
  await expect(
    page.locator('[data-layer-id][data-selected="true"]'),
  ).toHaveCount(1);
  const live = await round.call('get_editor_state');
  expect(live.structuredContent).not.toHaveProperty('selection');
  expect(JSON.stringify(live.content)).not.toContain('selection');
  expect(live.structuredContent).toMatchObject({ total: 2, nextCursor: null });
  await round.batch(
    'corners',
    [login, register].map((id) => update(id, { cornerRadius: 20 })),
  );
  await page.getByTestId('sidebar-tab-agent').click();
  await finish(page, round, '两个按钮均已更新');
  await page.keyboard.press('Control+s');
  await expect
    .poll(() => disk(projectDir))
    .toMatchObject({
      children: ['登录', '注册'].map((content) => ({
        fill: fill('#485F79'),
        cornerRadius: 20,
        children: [{ textStyle: { content } }],
      })),
    });
  await evidence(page, '128-multi');
});

test('主智能体委派登录按钮改色，整批拒绝越界，完成或停止即撤权并整轮撤销', async ({
  desktop: { page, projectDir },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  const seed = await agent.start(page, '创建带标题的登录卡片');
  const {
    references: { button: id, title },
  } = await seed.batch('card', [card(), text('@card'), button('@card')]);
  await finish(page, seed, '已创建');
  const prompt = '把登录按钮改成蓝色';
  const request = {
    task: '仅调整登录按钮填充',
    brief: '使用品牌蓝 #185ADB',
    context: '保留登录标题和圆角',
    scope: { elementIds: [id] },
  };
  const count = agent.launches;
  const run = await agent.start(page, prompt);
  const edit = update(id, { fill: fill('#185ADB') });
  const denied = await run.call('batch_design', {
    batchId: 'direct',
    operations: [edit],
  });
  expect(denied.structuredContent).toMatchObject({
    success: false,
    revision: 1,
    error: { code: 'OUT_OF_EDIT_SCOPE' },
  });
  const { worker, subtaskId } = await run.delegate(request);
  expect(agent.launches).toBe(count + 2);
  for (const phrase of [
    prompt,
    request.task,
    request.brief,
    request.context,
    id,
  ])
    expect(worker.prompt).toContain(phrase);
  const tools = (await worker.client.listTools()).tools
    .map((t) => t.name)
    .sort();
  expect(tools).toEqual([
    'batch_design',
    'batch_get',
    'get_editor_state',
    'get_schema',
    'get_screenshot',
    'get_variables',
    'inspect_layout',
    'receive_messages',
    'report_progress',
    'search_elements',
    'snapshot_layout',
  ]);
  for (const role of [
    'review_checkpoint',
    'delegate_task',
    'pause_task',
    'resume_task',
    'retry_task',
    'receive_results',
    'forward_message',
  ])
    await expect(worker.call(role)).rejects.toThrow(/not found/);
  expect(
    (await worker.call('get_editor_state', { documentId: 'other' })).isError,
  ).toBe(true);
  expect(
    (
      await worker.call('batch_design', {
        batchId: 'forged',
        scope: { elementIds: [title] },
        operations: [edit],
      })
    ).isError,
  ).toBe(true);
  const read = () => worker.read('batch_get', { elementIds: [id, title] });
  const before = await read();
  expect(before).toMatchObject({
    elements: [
      { id, fill: fill('#485F79') },
      { id: title, name: '标题' },
    ],
  });
  const mixed = await worker.call('batch_design', {
    batchId: 'mixed',
    operations: [edit, update(title, { name: '越界' })],
  });
  expect(mixed.structuredContent).toMatchObject({
    success: false,
    revision: 1,
    error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: 1 },
  });
  expect(await read()).toEqual(before);
  const applied = await worker.batch('blue', [edit]);
  expect(applied.revision).toBe(2);
  const after = await read();
  expect(after).toMatchObject({
    elements: [
      { id, fill: fill('#185ADB') },
      { id: title, name: '标题' },
    ],
  });
  await evidence(page, '178-blue');
  worker.finish('已经改成品牌蓝。Bearer worker-secret');
  const report = await run.read('receive_results', { subtaskId });
  expect(report).toMatchObject({
    status: 'completed',
    reply: '已经改成品牌蓝。[已隐藏]',
  });
  expect(await worker.status()).toBe(401);
  await expect(worker.batch('late', [edit])).rejects.toMatchObject({
    data: { status: 401 },
  });
  expect(await run.read()).toMatchObject({ revision: 2 });
  await finish(page, run, '已将登录按钮改为蓝色，标题未变');
  await expect(record(page)).not.toContainText('worker-secret');
  await writeFile(
    info.outputPath('178-delegation.json'),
    JSON.stringify(
      {
        tools,
        direct: denied.structuredContent,
        mixed: mixed.structuredContent,
        applied,
        before,
        after,
        report,
      },
      null,
      2,
    ),
  );
  const saved = async (color: string) => {
    await page.keyboard.press('Control+s');
    await expect
      .poll(() => disk(projectDir))
      .toMatchObject({
        children: [
          {
            children: [
              { id: title, name: '标题' },
              { id, fill: fill(color) },
            ],
          },
        ],
      });
  };
  await page.keyboard.press('Control+z');
  await saved('#485F79');
  await evidence(page, '178-undo');
  await page.keyboard.press('Control+Shift+z');
  await saved('#185ADB');
  const next = await agent.start(page, '再调整登录按钮的宽度');
  const second = await next.delegate({ ...request, task: '将宽度改成 250' });
  await second.worker.batch('size', [update(id, { width: 250 })]);
  await page.getByTestId('sidebar-tab-layers').click();
  await layer(page, id).locator('.layer-row').first().click();
  const width = page.getByTestId('property-width');
  await expect(width).toHaveValue('250');
  await expect(width).toBeDisabled();
  await stop(page).click();
  await expect(width).toBeEnabled();
  await width.fill('245');
  await width.press('Enter');
  await expect.poll(second.worker.status).toBe(401);
  expect(await next.status()).toBe(401);
  await expect(
    second.worker.batch('late', [update(id, { width: 240 })]),
  ).rejects.toMatchObject({ data: { status: 401 } });
  await expect(width).toHaveValue('245');
  await evidence(page, '178-manual');
  await page.getByTestId('sidebar-tab-layers').click();
  await page.keyboard.press('Control+z');
  await expect(width).toHaveValue('250');
  await page.keyboard.press('Control+z');
  await expect(width).toHaveValue('272');
});
