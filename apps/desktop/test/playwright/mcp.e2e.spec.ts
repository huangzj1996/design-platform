import { test as agentTest } from './agent-client';
import { evidence, stop } from './agent-ui';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type Server } from 'node:net';
import path from 'node:path';
import { expect, test } from './desktop';

agentTest(
  '外部访问默认关闭，仍可通过本机地址用内部凭据查询规范',
  async ({ desktop, agent }) => {
    const { page } = desktop;
    await page.getByTestId('home-create').click();
    const run = await agent.start(page, '查询文字元素和插入操作的规范');
    await page.getByRole('tab', { name: '主页' }).click();
    await page.getByRole('button', { name: 'MCP 设置' }).click();
    const settings = page.getByRole('dialog', { name: 'MCP 设置' });
    await expect(settings).toContainText('运行中');
    await expect(settings).toContainText('外部访问已关闭');
    const address = await settings.locator('code').first().innerText();
    expect(address).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    await expect(settings).toContainText(address);
    expect(run.address).toBe(address);
    const { client } = run;
    try {
      expect(
        (await client.listTools()).tools.map((tool) => tool.name),
      ).toContain('get_schema');
      const result = await client.callTool({
        name: 'get_schema',
        arguments: {},
      });
      expect(result.structuredContent).toMatchObject({ version: 2 });
      const details = await client.callTool({
        name: 'get_schema',
        arguments: { elementTypes: ['text'], operations: ['insert'] },
      });
      expect(details.structuredContent).toMatchObject({
        elements: {
          text: {
            schema: { required: expect.arrayContaining(['id', 'textStyle']) },
          },
        },
        operations: {
          insert: {
            examples: [{ operations: [{ type: 'insert', parentId: null }] }],
          },
        },
      });
      const rejected = await client.callTool({
        name: 'get_editor_state',
        arguments: { privateArgument: '不可展示' },
      });
      expect(rejected.isError).toBe(true);
      const history = settings.getByRole('region', { name: '调用记录' });
      await history.getByRole('button', { name: '刷新调用记录' }).click();
      await expect(history.getByText('成功')).toHaveCount(2);
      await expect(history.getByText('内置 Agent')).toHaveCount(3);
      await history.getByText('失败').click();
      await expect(history).toContainText('工具参数不符合要求');
      await expect(history).not.toContainText('privateArgument');
      await expect(history).not.toContainText('不可展示');
    } finally {
      await evidence(page, '124-tools');
      await settings.getByRole('button', { name: '关闭设置' }).click();
      await page.getByRole('tab', { name: /新建聊天|未命名/ }).click();
      await stop(page).click();
      await expect.poll(run.status).toBe(401);
    }
  },
);

test('再次启动时恢复已有窗口', async ({ desktop: { app, page, profile } }) => {
  const win = await app.browserWindow(page);
  await expect.poll(() => win.evaluate((win) => win.isVisible())).toBe(true);
  await win.evaluate((win) => win.minimize());
  await expect.poll(() => win.evaluate((win) => win.isMinimized())).toBe(true);
  const second = spawn(
    await app.evaluate(() => process.execPath),
    [
      `--user-data-dir=${profile}`,
      path.resolve(__dirname, '../../out/playwright/build/main.cjs'),
    ],
    { stdio: 'ignore' },
  );
  try {
    await expect.poll(() => second.exitCode).toBe(0);
    await expect
      .poll(() => win.evaluate((win) => win.isMinimized()))
      .toBe(false);
    expect(app.windows()).toHaveLength(1);
  } finally {
    if (second.exitCode === null) second.kill();
  }
});

const portTest = test.extend<{ busy: Server }>({
  // Playwright requires destructuring even for a fixture with no dependencies.
  // eslint-disable-next-line no-empty-pattern
  busy: async ({}, use) => {
    const busy = createServer();
    try {
      busy.listen(0, '127.0.0.1');
      await once(busy, 'listening');
      await use(busy);
    } finally {
      if (busy.listening) busy.close();
    }
  },
  preferredPort: async ({ busy }, use) => {
    const bound = busy.address();
    if (!bound || typeof bound === 'string') throw new Error('测试端口未就绪');
    await use(bound.port);
  },
});

portTest(
  '端口冲突时提示更新地址，重启后重新使用首选端口，退出释放端口',
  async ({ desktop, busy, preferredPort }) => {
    const preferredAddress = `http://127.0.0.1:${preferredPort}/mcp`;
    const { page } = desktop;
    await expect(page.getByRole('alert')).toContainText('更新客户端地址');
    await page.getByRole('button', { name: 'MCP 设置' }).click();
    const address = await page
      .getByRole('dialog')
      .locator('code')
      .first()
      .innerText();
    expect(address).not.toBe(preferredAddress);
    expect((await fetch(address)).status).toBe(401);

    busy.close();
    await once(busy, 'close');
    const restarted = await desktop.restart();
    await restarted.getByRole('button', { name: 'MCP 设置' }).click();
    await expect(restarted.getByRole('dialog')).toContainText(preferredAddress);
    expect((await fetch(preferredAddress)).status).toBe(401);
    await desktop.close();
    busy.listen(preferredPort, '127.0.0.1');
    await once(busy, 'listening');
  },
);
