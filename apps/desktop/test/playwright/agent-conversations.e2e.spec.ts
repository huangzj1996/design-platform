import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect } from './desktop';
import { test, type Round } from './agent-client';
import { evidence, expandSubtasks, record, send, stop } from './agent-ui';
import { enableAccess, grantDirectory, connectClient } from './mcp-client';
import { TASK_CAN_PUBLISH } from '../../src/electron-preload/tasks';

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
const input = (page: Page) => page.getByRole('textbox', { name: '设计提示词' });
const limit = (page: Page) =>
  page.getByRole('combobox', { name: '协作者人数上限' });
const title = (page: Page) => page.getByTestId('agent-title');
const history = (page: Page) => page.getByRole('dialog', { name: '对话历史' });
const turns = (page: Page) => page.getByTestId('agent-turn');
const count = (page: Page) => page.getByTestId('agent-running-count');
const tabs = (page: Page) => page.getByTestId('tab-bar').getByRole('tab');
const disk = async (dir: string) =>
  JSON.parse(await readFile(path.join(dir, '未命名.json'), 'utf8'));
const update = (id: string, properties: object) => ({
  type: 'update',
  id,
  properties,
});
const insert = (name: string) => ({
  type: 'insert',
  parentId: null,
  ref: 'card',
  element: {
    type: 'frame',
    name,
    layout: 'none',
    width: 320,
    height: 180,
    fill: [{ type: 'color', color: '#167A56' }],
  },
});
async function finish(page: Page, run: Round, text: string, changed = false) {
  run.finish(text);
  await expect(stop(page)).toBeHidden();
  await expect(turns(page).last()).toContainText(text);
  await expect(turns(page).last()).toContainText(
    changed ? '设计稿已修改' : '设计稿无变化',
  );
}
async function select(page: Page, name: string) {
  await title(page).click();
  await history(page).getByRole('button', { name, exact: true }).click();
  await expect(title(page)).toHaveText(name);
}
async function rename(page: Page, name: string) {
  const current = await title(page).innerText();
  await title(page).click();
  await button(page, '重命名 ' + current).click();
  await page.getByRole('textbox', { name: '对话名称' }).fill(name);
  await button(page, '保存').click();
  await expect(title(page)).toHaveText(name);
}
async function fresh(page: Page) {
  await button(page, '新建对话').click();
  await expect(title(page)).toHaveText('新对话');
  await expect(input(page)).toHaveValue('');
}

test('协作者人数上限由两个输入入口共享，切换和重开各自恢复，设置不改稿', async ({
  desktop,
}, testInfo) => {
  const { page, projectDir } = desktop;
  await page.getByTestId('home-create').click();
  await expect(limit(page)).toBeEnabled();
  await expect(limit(page)).toHaveValue('5');
  const file = path.join(projectDir, '未命名.json');
  const before = await readFile(file);
  await writeFile(testInfo.outputPath('177-before.json'), before);
  await rename(page, '客户页');
  await limit(page).selectOption('2');
  await page.getByTestId('sidebar-tab-layers').click();
  await expect(limit(page)).toHaveValue('2');
  await evidence(page, '177-layers');
  await page.getByTestId('sidebar-tab-agent').click();
  await fresh(page);
  await expect(limit(page)).toHaveValue('5');
  await rename(page, '订单页');
  await page.getByTestId('sidebar-tab-layers').click();
  await limit(page).selectOption('3');
  await page.getByTestId('sidebar-tab-agent').click();
  await expect(limit(page)).toHaveValue('3');
  await select(page, '客户页');
  await expect(limit(page)).toHaveValue('2');
  await expect(turns(page)).toHaveCount(0);
  await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
  await page.getByTestId('file-actions-toggle').click();
  await expect(page.getByTestId('save-status')).toHaveText('已保存');
  await expect(button(page, '撤销')).toBeDisabled();
  await page.getByTestId('file-actions-toggle').click();
  const reopened = await desktop.restart();
  await expect(title(reopened)).toHaveText('客户页');
  await expect(limit(reopened)).toHaveValue('2');
  await select(reopened, '订单页');
  await expect(limit(reopened)).toHaveValue('3');
  await expect(turns(reopened)).toHaveCount(0);
  await evidence(reopened, '177-reopened');
  const after = await readFile(file);
  await writeFile(testInfo.outputPath('177-after.json'), after);
  expect(after).toEqual(before);
});

test('协作者人数上限在发送时确定，运行中从五人改为两人只影响下一轮', async ({
  desktop: { page },
  agent,
}, testInfo) => {
  await page.getByTestId('home-create').click();
  const first = await agent.start(page, '看看有哪些页面');
  await limit(page).selectOption('2');
  await expect(stop(page)).toBeVisible();
  await expect(limit(page)).toHaveValue('2');
  await evidence(page, '177-running');
  expect(await first.read()).toMatchObject({
    revision: 0,
    topLevelElements: [],
  });
  await finish(page, first, '当前为空');
  await page.getByTestId('sidebar-tab-layers').click();
  await expect(limit(page)).toHaveValue('2');
  const second = await agent.start(page, '再核对一次', true);
  expect(await second.read()).toMatchObject({
    revision: 0,
    topLevelElements: [],
  });
  await finish(page, second, '仍为空');
  await expect(turns(page)).toHaveCount(2);
  const received = [first, second].map(({ prompt }) =>
    [...prompt.matchAll(/"collaboratorLimit"\s*:\s*(\d+)/g)].map(([, value]) =>
      Number(value),
    ),
  );
  await writeFile(
    testInfo.outputPath('177-limits.json'),
    JSON.stringify(received),
  );
  expect(received).toEqual([[5], [2]]);
});

test('对话复用、图层发送、改名删除、双稿并行、关稿重启', async ({
  desktop,
  agent,
}) => {
  const { page, projectDir } = desktop;
  await page.getByTestId('home-create').click();
  await fresh(page);
  await fresh(page);
  await title(page).click();
  await expect(history(page).getByRole('listitem')).toHaveCount(1);
  await page.keyboard.press('Escape');
  const draft = '另一条未发送的草稿';
  await input(page).fill(draft);
  await fresh(page);
  await page.getByTestId('sidebar-tab-layers').click();
  await expect(page.getByRole('region', { name: '提示词面板' })).toContainText(
    '新对话',
  );
  const prompt = '请把登录按钮的主色改成绿色，位置放在登录卡片里。';
  const a = await agent.start(page, prompt, true);
  await expect(title(page)).toHaveText([...prompt].slice(0, 20).join(''));
  await expect(count(page)).toHaveCount(0);
  await expect(input(page)).toHaveValue('');
  await rename(page, '登录页');
  await title(page).click();
  await expect(button(page, '删除 登录页')).toBeDisabled();
  await history(page)
    .getByRole('button', { name: '新对话', exact: true })
    .click();
  await expect(input(page)).toHaveValue(draft);
  await rename(page, '注册流程');
  await input(page).press('Enter');
  await expect(send(page)).toBeDisabled();
  await expect(turns(page)).toHaveCount(0);
  await a.batch('a', [insert('登录卡片')]);
  await expect(count(page)).toHaveText('1');
  a.message('已创建登录卡片');
  await evidence(page, '148-draft');
  await page.getByTestId('tab-create').click();
  await expect(tabs(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  const b = await agent.start(page, '另稿独立检查');
  await expect(count(page)).toHaveCount(0);
  expect(await a.read()).toMatchObject({ isActive: false, revision: 1 });
  await input(page).fill('第二稿的独立草稿');
  await tabs(page).nth(1).click();
  await expect(button(page, '返回运行中的对话')).toBeVisible();
  await expect(count(page)).toHaveText('1');
  expect(await b.read()).toMatchObject({ isActive: false, revision: 0 });
  await expect(record(page)).not.toContainText('已创建登录卡片');
  await expect(input(page)).toHaveValue(draft);
  await evidence(page, '149-parallel');
  await button(page, '返回运行中的对话').click();
  await expect(record(page)).toContainText('已创建登录卡片');
  await input(page).fill('下一轮手动发送');
  await stop(page).click();
  await expect(input(page)).toHaveValue('下一轮手动发送');
  await expect(count(page)).toHaveCount(0);
  expect(await b.read()).toMatchObject({ isActive: false, revision: 0 });
  await expect(record(page)).toContainText('已保留本轮已提交的修改');
  const retry = await agent.start(page, '核实当前内容');
  await expect.poll(a.status).toBe(401);
  expect(await retry.read()).toMatchObject({
    revision: 1,
    topLevelElements: [{ name: '登录卡片' }],
  });
  await finish(page, retry, '只有登录卡片');
  await expect(count(page)).toHaveCount(0);
  await tabs(page).nth(2).click();
  await expect(input(page)).toHaveValue('第二稿的独立草稿');
  expect(await b.read()).toMatchObject({ revision: 0, topLevelElements: [] });
  await finish(page, b, '另稿为空');
  await expect(count(page)).toHaveCount(0);
  await tabs(page).nth(1).click();
  await select(page, '注册流程');
  const c = await agent.start(page, '查询注册入口');
  expect(c.prompt).not.toMatch(/只有登录卡片|核实当前内容/);
  await finish(page, c, '没有注册入口');
  await input(page).fill(draft);
  await title(page).click();
  await expect(history(page).getByRole('listitem')).toHaveCount(2);
  await evidence(page, '147-history');
  await button(page, '删除 登录页').click();
  await button(page, '取消').click();
  await expect(button(page, '删除 登录页')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect
    .poll(() => disk(projectDir))
    .toMatchObject({ children: [{ name: '登录卡片' }] });
  expect(JSON.stringify(await disk(projectDir))).not.toMatch(
    /对话|草稿|核实当前内容|没有注册入口|conversation|taskId/,
  );
  const reopened = await desktop.restart();
  await expect(title(reopened)).toHaveText('注册流程');
  await expect(input(reopened)).toHaveValue(draft);
  await expect(turns(reopened)).toHaveCount(1);
  await expect(record(reopened)).toContainText('没有注册入口');
  await expect(count(reopened)).toHaveCount(0);
  await tabs(reopened).nth(2).click();
  await expect(input(reopened)).toHaveValue('第二稿的独立草稿');
  await expect(record(reopened)).toContainText('另稿为空');
  await tabs(reopened).nth(1).click();
  await select(reopened, '登录页');
  await expect(turns(reopened)).toHaveCount(2);
  await expect(turns(reopened).first()).toContainText('已停止');
  await evidence(reopened, '143-reopened');
  for (const name of ['注册流程', '登录页']) {
    await title(reopened).click();
    await button(reopened, '删除 ' + name).click();
    await button(reopened, '确认删除').click();
    await expect(history(reopened)).toBeHidden();
  }
  await expect(title(reopened)).toHaveText('新对话');
  await expect(input(reopened)).toHaveValue('');
  await expect(turns(reopened)).toHaveCount(0);
  const empty = await agent.start(reopened, '再次核对');
  expect(empty.prompt).not.toMatch(/核实当前内容|没有注册入口/);
  expect(await empty.read()).toMatchObject({
    topLevelElements: [{ name: '登录卡片' }],
  });
  await finish(reopened, empty, '原画布仍在');
});

test('多选超过顶层数量，内外部查询、前值、手动编辑与整轮撤销', async ({
  desktop: { page, projectDir },
  agent,
}) => {
  const { address, settings } = await enableAccess(page);
  const token = await grantDirectory(settings, '测试客户端', 'read-write');
  await button(page, '关闭设置').click();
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
    const external = () =>
      client.callTool({ name: 'get_editor_state', arguments: { documentId } });
    const seed = await agent.start(page, '创建登录卡片和两个按钮');
    const card = insert('登录卡片');
    const color = (color: string) => [{ type: 'color', color }];
    const {
      references: { card: parent },
    } = await seed.batch('frame', [
      { ...card, element: { ...card.element, fill: color('#ffffff') } },
    ]);
    const {
      references: { login, register, heading },
    } = await seed.batch('buttons', [
      {
        type: 'insert',
        ref: 'heading',
        parentId: parent,
        element: {
          type: 'text',
          name: '标题',
          x: 24,
          y: 28,
          textStyle: { content: '欢迎回来', fontSize: 24 },
        },
      },
      ...['登录', '注册'].map((name, i) => ({
        type: 'insert',
        parentId: parent,
        ref: i ? 'register' : 'login',
        element: {
          type: 'frame',
          name: name + '按钮',
          x: 24 + i * 144,
          y: 108,
          width: 120,
          height: 40,
          layout: 'none',
          fill: color(i ? '#21B878' : '#CCCCCC'),
          cornerRadius: 6,
        },
      })),
    ]);
    await finish(page, seed, '登录页创建完成', true);
    const layers = () => page.getByTestId('sidebar-tab-layers').click();
    const row = (id: string) =>
      page.locator('[data-layer-id="' + id + '"] .layer-row').first();
    await layers();
    await row(login).click();
    await row(register).click({ modifiers: ['Shift'] });
    expect((await external()).structuredContent).toMatchObject({
      selection: expect.arrayContaining([login, register]),
      total: 2,
    });
    const paint = await agent.start(page, '把注册按钮改成蓝色');
    expect(paint.prompt).not.toMatch(/选区|selection/);
    for (const id of [undefined, login]) {
      if (id) {
        await layers();
        await row(id).click();
      }
      const state = await paint.call('get_editor_state');
      expect(JSON.stringify(state.content)).not.toContain('selection');
      expect(state.structuredContent).not.toHaveProperty('selection');
      expect(state.structuredContent).toMatchObject({
        total: 1,
        nextCursor: null,
        truncated: false,
      });
    }
    expect((await external()).structuredContent).toMatchObject({
      selection: [login],
    });
    await paint.batch('paint', [update(register, { fill: color('#176DF1') })]);
    await page.getByTestId('sidebar-tab-agent').click();
    await finish(page, paint, '已改为蓝色', true);
    await layers();
    await row(heading).click();
    const stage = page.getByTestId('canvas-stage');
    const box = (await stage.boundingBox())!;
    await stage.dblclick({
      position: { x: box.width / 2 - 124, y: box.height / 2 - 50 },
    });
    const text = page.getByTestId('canvas-text-input');
    await expect(text).toHaveValue('欢迎回来');
    await text.fill('手动标题');
    await text.press('Control+Enter');
    await row(login).click();
    const bigger = await agent.start(page, '再大一点');
    expect(bigger.prompt).toContain('把注册按钮改成蓝色');
    const latest = await bigger.read('batch_get', {
      elementIds: [heading, register],
    });
    expect(latest).toMatchObject({
      elements: [
        { textStyle: { content: '手动标题' } },
        { id: register, fill: color('#176DF1') },
      ],
    });
    await bigger.batch('resize', [update(register, { width: 134 })]);
    await finish(page, bigger, '已放大注册按钮', true);
    await evidence(page, '138-selection');
    const back = await agent.start(page, '颜色恢复成之前的');
    expect(back.prompt).toContain('#21B878');
    expect(back.prompt).toContain('再大一点');
    await back.batch('restore', [update(register, { fill: color('#21B878') })]);
    await finish(page, back, '只恢复了颜色', true);
    const saved = async () => (await disk(projectDir)).children[0].children;
    const check = async (hex: string) => {
      await page.keyboard.press('Control+s');
      await expect
        .poll(saved)
        .toMatchObject([
          { textStyle: { content: '手动标题' } },
          { id: login, width: 120, fill: color('#CCCCCC') },
          { id: register, width: 134, fill: color(hex) },
        ]);
    };
    await check('#21B878');
    await evidence(page, '142-context');
    await page.keyboard.press('Control+z');
    await check('#176DF1');
    const noop = await agent.start(page, '改动后还原');
    await noop.batch('up', [update(register, { width: 140 })]);
    await noop.batch('down', [update(register, { width: 134 })]);
    await finish(page, noop, '已改回原样');
    await evidence(page, '139-no-change');
    await page.keyboard.press('Control+Shift+z');
    await check('#21B878');
  } finally {
    await client.close();
  }
});

test('渲染页重载后显示已中断，保留已落盘的批次', async ({
  desktop: { page, projectDir },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  const run = await agent.start(page, '添加卡片');
  await run.batch('saved', [insert('已保存卡片')]);
  await page.keyboard.press('Control+s');
  await expect
    .poll(() => disk(projectDir))
    .toMatchObject({
      children: [{ name: '已保存卡片' }],
    });
  await page.reload();
  await expect(record(page)).toContainText('添加卡片');
  await expect(record(page)).toContainText('已中断');
  await expect(record(page)).not.toContainText('设计稿无变化');
  await expect(stop(page)).toHaveCount(0);
  const next = await agent.start(page, '重新核对');
  expect(await next.read()).toMatchObject({
    topLevelElements: [{ name: '已保存卡片' }],
  });
  await finish(page, next, '已核对');
});

test('异常退出后保留已保存批次，未确认批次不重放，手改后继续', async ({
  desktop,
  agent,
}) => {
  const { page, app, projectDir } = desktop;
  await page.getByTestId('home-create').click();
  await page.getByTestId('tab-create').click();
  await expect(tabs(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  const other = await agent.start(page, '独立的已结束任务');
  await finish(page, other, '独立稿查询结束');
  await tabs(page).nth(1).click();
  const first = await agent.start(page, '分两批创建卡片');
  first.message('先提交第一批');
  await first.batch('saved', [insert('已保存卡片')]);
  await page.keyboard.press('Control+s');
  await expect
    .poll(() => disk(projectDir))
    .toMatchObject({ children: [{ name: '已保存卡片' }] });
  const win = await app.browserWindow(page);
  const waiting = await win.evaluateHandle(({ webContents }, channel) => {
    let entered!: () => void;
    const pending = new Promise<void>((resolve) => {
      entered = resolve;
    });
    webContents.ipc.removeHandler(channel);
    webContents.ipc.handle(channel, () => {
      entered();
      return new Promise(() => {});
    });
    return { pending };
  }, TASK_CAN_PUBLISH);
  const pending = first
    .submit({
      batchId: 'unconfirmed',
      operations: [insert('不能重放')],
    })
    .catch(() => undefined);
  await waiting.evaluate((value) => value.pending);
  await evidence(page, '146-before');
  const child = app.process();
  const main = await app.evaluate(({ app }) => ({
    pid: process.pid,
    dir: app.getPath('userData'),
  }));
  expect(main.dir).toBe(desktop.profile);
  const exited = once(child, 'exit');
  expect(process.kill(main.pid, 'SIGKILL')).toBe(true);
  await exited;
  expect(child.exitCode).not.toBe(0);
  first.fail();
  await first.client.close();
  await pending;
  const reopened = await desktop.restart();
  await expect(turns(reopened)).toHaveCount(1);
  await expect(record(reopened)).toContainText('已中断');
  await expect(record(reopened)).toContainText('先提交第一批');
  await expandSubtasks(turns(reopened));
  await expect(turns(reopened).getByTestId('agent-attempt')).toContainText(
    '已中断',
  );
  const tools = turns(reopened).getByTestId('agent-tool');
  await expect(tools.filter({ hasText: 'batch_design' })).toHaveCount(2);
  await expect(tools).toHaveCount(4);
  await expect(stop(reopened)).toHaveCount(0);
  await evidence(reopened, '146-interrupted');
  await reopened.getByTestId('sidebar-tab-layers').click();
  await reopened
    .locator('[data-layer-container=true] .layer-row')
    .first()
    .click();
  const width = reopened
    .getByTestId('property-panel')
    .locator('input[aria-label="宽度"]');
  await width.fill('360');
  await width.press('Enter');
  const next = await agent.start(reopened, '按当前宽度继续');
  expect(await next.read()).toMatchObject({
    revision: 1,
    topLevelElements: [{ name: '已保存卡片' }],
  });
  const state = (await next.read()) as { topLevelElements: { id: string }[] };
  expect(
    await next.read('batch_get', {
      elementIds: [state.topLevelElements[0].id],
    }),
  ).toMatchObject({ elements: [{ width: 360 }] });
  await finish(reopened, next, '宽度 360');
  await reopened.keyboard.press('Control+s');
  await expect
    .poll(() => disk(projectDir))
    .toMatchObject({ children: [{ width: 360 }] });
  const last = await desktop.restart();
  await expect(turns(last)).toHaveCount(2);
  await expect(turns(last).first()).toContainText('已中断');
  await expect(turns(last).last()).toContainText('宽度 360');
  await tabs(last).nth(2).click();
  await expect(turns(last)).toHaveCount(1);
  await expect(record(last)).toContainText('独立稿查询结束');
  await expect(record(last)).not.toContainText('已中断');
});
