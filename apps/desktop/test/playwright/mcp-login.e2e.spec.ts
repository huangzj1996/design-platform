import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './desktop';

async function grantAccess(page: Page) {
  await page.getByRole('button', { name: 'MCP 设置' }).click();
  const settings = page.getByRole('dialog', { name: 'MCP 设置' });
  await settings.getByRole('switch').click();
  await settings.getByRole('textbox', { name: '客户端名称' }).fill('商城设计');
  await settings.getByRole('button', { name: '添加客户端' }).click();
  const region = settings.getByRole('region', { name: '商城设计' });
  const token = await region.locator('code').innerText();
  await region.getByRole('button', { name: '我已保存' }).click();
  await region.getByRole('button', { name: '添加项目目录' }).click();
  await region.getByRole('combobox').selectOption('read-write');
  await expect(region.getByRole('combobox')).toHaveValue('read-write');
  return token;
}

test('登录卡片从后台创建到手动接手，重开保留样式和标题', async ({
  desktop,
  playwright,
}) => {
  test.setTimeout(60000);
  const { app, projectDir } = desktop;
  const profile = await app.evaluate(({ app }) => app.getPath('userData'));
  const token = await grantAccess(desktop.page).finally(() => app.close());

  // Only the still-empty shopping project was granted. Create A in a different folder.
  const args = [`--user-data-dir=${profile}`, '--force-device-scale-factor=1'];
  const env = {
    ...process.env,
    DESIGN_AI_PROJECT_DIR: path.join(projectDir, '..', 'other'),
  };
  const executable = process.env.DESIGN_AI_FORGE_EXECUTABLE;
  if (!executable) {
    const restarted = await playwright._electron.launch({
      args: [
        ...args,
        path.resolve(__dirname, '../../out/playwright/build/main.cjs'),
      ],
      env,
    });
    try {
      await loginCard(await restarted.firstWindow(), token, projectDir);
    } finally {
      await restarted.close();
    }
    return;
  }

  // Forge disables Node inspection. Attach Playwright only to the packaged renderer.
  const endpoint = path.join(profile, 'DevToolsActivePort');
  await rm(endpoint, { force: true });
  const packaged = spawn(executable, [...args, '--remote-debugging-port=0'], {
    env,
    stdio: 'ignore',
  });
  await once(packaged, 'spawn');
  const exited = once(packaged, 'exit');
  try {
    await expect
      .poll(async () => readFile(endpoint, 'utf8').catch(() => ''), {
        timeout: 15000,
      })
      .toMatch(/^\d+\r?\n\/devtools\/browser\//);
    const [port, socket] = (await readFile(endpoint, 'utf8')).split(/\r?\n/);
    const browser = await playwright.chromium.connectOverCDP(
      `ws://127.0.0.1:${port}${socket}`,
    );
    try {
      const context = browser.contexts()[0];
      const page = context.pages()[0] ?? (await context.waitForEvent('page'));
      await loginCard(page, token, projectDir);
      await page.close();
      await expect.poll(() => packaged.exitCode).toBe(0);
    } finally {
      await browser.close();
    }
  } finally {
    if (packaged.exitCode === null) packaged.kill();
    await exited;
  }
});

async function loginCard(page: Page, token: string, projectDir: string) {
  await page.getByRole('button', { name: 'MCP 设置' }).click();
  const settings = page.getByRole('dialog', { name: 'MCP 设置' });
  await expect(settings.getByRole('switch')).toBeChecked();
  const address = new URL(await settings.locator('code').innerText());
  expect(address.href).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  expect(
    (await fetch(address, { headers: { Authorization: 'Bearer invalid' } }))
      .status,
  ).toBe(401);
  await settings.getByRole('button', { name: '关闭设置' }).click();
  await page.getByTestId('home-create').click();
  const active = page.getByRole('tab', { name: '新建聊天', selected: true });
  await expect(active).toBeVisible();

  const client = new Client({ name: 'login-card', version: '1' });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(address, {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      }),
    );
    const tools = (await client.listTools()).tools.map((tool) => tool.name);
    expect(tools).toHaveLength(15);
    const called = new Set<string>();
    async function call(name: string, args = {}) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, name).toBeFalsy();
      called.add(name);
      return result.structuredContent;
    }

    expect(await call('get_schema')).toMatchObject({ version: 2 });
    const { directories } = (await call('list_directories')) as {
      directories: { id: string }[];
    };
    expect(directories).toMatchObject([
      { name: 'projects', permission: 'read-write' },
    ]);
    expect(await readdir(projectDir)).toEqual([]);
    const { documentId } = (await call('create_document', {
      directoryId: directories[0].id,
      name: '草稿',
    })) as { documentId: string };
    expect(
      await call('search_documents', { query: '草稿', match: 'exact' }),
    ).toMatchObject({
      documents: [{ documentId, isOpen: false }],
    });
    const { taskId } = (await call('begin_task', {
      documentId,
      scope: 'document',
    })) as { taskId: string };
    await expect(
      page.getByRole('button', { name: '停止 商城设计 对 草稿.json 的写入' }),
    ).toBeVisible();
    await expect(active).toBeVisible();
    expect(await call('heartbeat_task', { taskId })).toMatchObject({ taskId });
    const fill = (color: string) => [{ type: 'color', color }];
    const batch = async (batchId: string, operations: unknown[]) =>
      (await call('batch_design', { taskId, batchId, operations })) as {
        revision: number;
        references: Record<string, string>;
      };
    const insert = [
      {
        type: 'insert',
        parentId: null,
        ref: 'card',
        element: {
          type: 'frame',
          name: '登录卡片',
          width: 320,
          height: 180,
          layout: 'none',
          fill: fill('#FFFFFF'),
          cornerRadius: 16,
        },
      },
    ];
    const first = await batch('card', insert);
    const { card } = first.references;
    expect(
      await call('rename_document', { documentId, newName: '登录' }),
    ).toMatchObject({ documentId, name: '登录' });
    await expect(
      page.getByRole('button', { name: '停止 商城设计 对 登录.json 的写入' }),
    ).toBeVisible();
    const second = await batch('content', [
      {
        type: 'insert',
        ref: 'title',
        parentId: card,
        element: {
          type: 'text',
          name: '标题',
          x: 24,
          y: 32,
          textStyle: { content: '欢迎回来', fontSize: 22 },
          fill: fill('#162132'),
        },
      },
      {
        type: 'insert',
        ref: 'button',
        parentId: card,
        element: {
          type: 'frame',
          name: '登录按钮',
          layout: 'none',
          x: 24,
          y: 108,
          width: 272,
          height: 48,
          fill: fill('#667085'),
          cornerRadius: 4,
          children: [
            {
              type: 'text',
              name: '按钮文字',
              x: 104,
              y: 14,
              textStyle: { content: '立即登录', fontSize: 16 },
              fill: fill('#FFFFFF'),
            },
          ],
        },
      },
    ]);
    const { title, button } = second.references;
    expect(await batch('card', insert)).toEqual(first);
    const state = () => call('get_editor_state', { documentId });
    expect(await state()).toMatchObject({
      revision: 2,
      isActive: false,
      task: { status: 'running' },
      topLevelElements: [{ id: card, childCount: 2 }],
    });
    expect(
      await call('search_elements', {
        documentId,
        parentId: card,
        text: '登录',
        types: ['text'],
      }),
    ).toMatchObject({
      results: [{ parentId: button, text: '立即登录' }],
    });
    expect(
      await call('get_variables', {
        documentId,
        elementIds: [card],
        includeDescendants: true,
      }),
    ).toMatchObject({ variables: {} });
    expect(
      await call('snapshot_layout', { documentId, elementId: button }),
    ).toMatchObject({
      layout: {
        id: button,
        absoluteX: 24,
        absoluteY: 108,
        width: 272,
        height: 48,
      },
    });
    const screenshot = await client.callTool({
      name: 'get_screenshot',
      arguments: { documentId },
    });
    expect(screenshot.structuredContent).toMatchObject({
      width: 320,
      height: 180,
      incomplete: false,
    });
    const image = screenshot.content.find((block) => block.type === 'image');
    expect(image?.mimeType).toBe('image/png');
    expect(Buffer.from(image!.data, 'base64').subarray(1, 4).toString()).toBe(
      'PNG',
    );
    called.add('get_screenshot');

    const style = { fill: fill('#185ADB'), cornerRadius: 12 };
    const update = { type: 'update', id: button, properties: style };
    const rejected = await client.callTool({
      name: 'batch_design',
      arguments: {
        taskId,
        batchId: 'bad',
        operations: [
          update,
          {
            type: 'insert',
            parentId: card,
            element: { type: 'rectangle', width: '$missing', height: 10 },
          },
        ],
      },
    });
    expect(rejected.structuredContent).toMatchObject({
      success: false,
      error: { code: 'INVALID_DOCUMENT', operationIndex: 1 },
    });
    const read = () =>
      call('batch_get', { documentId, elementIds: [title, button], depth: 0 });
    expect(await read()).toMatchObject({
      revision: 2,
      elements: [{ id: title }, { id: button, cornerRadius: 4 }],
    });
    expect(await batch('style', [update])).toMatchObject({ revision: 3 });
    expect(await call('end_task', { taskId })).toMatchObject({
      status: 'ended',
    });
    expect([...called].sort()).toEqual(tools.sort());
    await expect(active).toBeVisible();

    const tab = page.getByRole('tab', { name: /登录.json/ });
    await tab.click();
    await page.getByTestId('sidebar-tab-layers').click();
    const titleLayer = page.locator(`[data-layer-id="${title}"]`);
    await expect(titleLayer).toBeVisible();
    await page.keyboard.press('Control+z');
    await expect(page.getByText('空白设计稿', { exact: true })).toBeVisible();
    await expect.poll(state).toMatchObject({ topLevelElements: [] });
    await page.keyboard.press('Control+Shift+z');
    await expect(titleLayer).toBeVisible();
    const content = (text: string) => ({
      elements: [
        { id: title, textStyle: { content: text } },
        { id: button, ...style },
      ],
    });
    expect(await read()).toMatchObject(content('欢迎回来'));
    await titleLayer.click();
    const stage = page.getByTestId('canvas-stage');
    await expect(stage.locator('canvas').first()).toBeVisible();
    const bounds = await stage.boundingBox();
    // At 100% zoom the 320 × 180 card is centered. Double-click inside the selected title.
    await stage.dblclick({
      position: {
        x: bounds!.width / 2 - 160 + 36,
        y: bounds!.height / 2 - 90 + 43,
      },
    });
    const input = page.getByTestId('canvas-text-input');
    await expect(input).toHaveValue('欢迎回来');
    await input.fill('登录商城');
    await input.press('Control+Enter');
    await expect.poll(read).toMatchObject(content('登录商城'));
    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
    await page.getByRole('button', { name: '关闭 登录.json' }).press('Enter');
    await expect(tab).toHaveCount(0);
    expect(await readdir(projectDir)).toEqual(['登录.json']);
    await page.getByRole('tab', { name: '主页' }).click();
    await page.getByRole('button', { name: 'MCP 设置' }).click();
    const history = settings.getByRole('region', { name: '调用记录' });
    await expect(history.getByText('get_screenshot')).toBeVisible();
    const log = await history.textContent();
    for (const value of [
      token,
      taskId,
      image!.data.slice(0, 32),
      '欢迎回来',
      '$missing',
    ]) {
      expect(log?.includes(value)).toBe(false);
    }
    await settings.getByRole('button', { name: '关闭设置' }).click();
    await page.getByTestId('home-project').filter({ hasText: '登录' }).click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect
      .poll(state)
      .toMatchObject({ documentId, isActive: true, task: { status: 'idle' } });
    expect(await read()).toMatchObject(content('登录商城'));
  } finally {
    await client.close();
  }
}
