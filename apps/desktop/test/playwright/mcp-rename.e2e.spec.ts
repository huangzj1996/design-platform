import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './desktop';

test('改名保留选区和待保存修改，关闭后通过最近记录重开，主页改名沿用原 ID', async ({
  desktop: { page, projectDir },
}) => {
  await page.getByRole('button', { name: 'MCP 设置' }).click();
  const settings = page.getByRole('dialog', { name: 'MCP 设置' });
  await settings.getByRole('switch').click();
  await settings.getByRole('textbox', { name: '客户端名称' }).fill('设计工具');
  await settings.getByRole('button', { name: '添加客户端' }).click();
  const region = settings.getByRole('region', { name: '设计工具' });
  const token = await region.locator('code').innerText();
  await region.getByRole('button', { name: '我已保存' }).click();
  await region.getByRole('button', { name: '添加项目目录' }).click();
  await region.getByRole('combobox').selectOption('read-write');
  await expect(region.getByRole('combobox')).toHaveValue('read-write');
  const address = new URL(await settings.locator('code').innerText());
  await settings.getByRole('button', { name: '关闭设置' }).click();
  await page.getByTestId('home-create').click();
  await page.getByTestId('sidebar-tab-layers').click();
  const client = new Client({ name: 'tester', version: '1' });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(address, {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      }),
    );
    const search = await client.callTool({
      name: 'search_documents',
      arguments: {},
    });
    const [{ documentId }] = (
      search.structuredContent as { documents: { documentId: string }[] }
    ).documents;
    const rename = (newName: string) =>
      client.callTool({
        name: 'rename_document',
        arguments: { documentId, newName },
      });
    const state = async () =>
      (
        await client.callTool({
          name: 'get_editor_state',
          arguments: { documentId },
        })
      ).structuredContent;
    await writeFile(path.join(projectDir, '已有.json'), '保留');
    expect((await rename('已有')).isError).toBe(true);
    await expect(
      page.getByRole('tab', { name: '新建聊天', selected: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: '画框', exact: true }).click();
    await expect(
      page.getByTestId('canvas-stage').locator('canvas').first(),
    ).toBeVisible();
    await page.mouse.move(500, 280);
    await page.mouse.down();
    await page.mouse.move(700, 420, { steps: 4 });
    await page.mouse.up();
    const started = await client.callTool({
      name: 'begin_task',
      arguments: { documentId, scope: 'document' },
    });
    const { taskId } = started.structuredContent as { taskId: string };
    const before = (await state()) as Record<string, unknown>;
    expect(before).toMatchObject({
      task: { status: 'running' },
      revision: 1,
      selection: [expect.any(String)],
    });
    expect((await rename('登录')).structuredContent).toMatchObject({
      documentId,
      name: '登录',
    });
    const tab = page.getByRole('tab', { name: '登录.json', selected: true });
    await expect(tab).toBeVisible();
    expect(await state()).toEqual({ ...before, name: '登录' });
    await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
    const ended = await client.callTool({
      name: 'end_task',
      arguments: { taskId },
    });
    expect(ended.structuredContent).toMatchObject({ taskId, status: 'ended' });
    // Reusing the original name must not reuse its pre-rename save fingerprint.
    expect((await rename('未命名')).structuredContent).toMatchObject({
      documentId,
    });
    await page.keyboard.press('Control+z');
    await expect.poll(state).toMatchObject({ topLevelElements: [] });
    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
    expect(
      JSON.parse(await readFile(path.join(projectDir, '未命名.json'), 'utf8'))
        .children,
    ).toEqual([]);
    await page.keyboard.press('Control+Shift+z');
    await expect
      .poll(state)
      .toMatchObject({ topLevelElements: [{ type: 'frame' }] });
    expect((await rename('登录')).structuredContent).toMatchObject({
      documentId,
    });
    await tab.hover();
    await page.getByTestId('tab-close').click();
    const recent = page.getByTestId('home-project');
    await expect(recent).toHaveAttribute(
      'data-file-path',
      path.join(projectDir, '登录.json'),
    );
    expect((await rename('欢迎')).structuredContent).toMatchObject({
      documentId,
      name: '欢迎',
    });
    await expect(recent).toHaveAttribute(
      'data-file-path',
      path.join(projectDir, '欢迎.json'),
    );
    expect(await state()).toMatchObject({
      isOpen: false,
      topLevelElements: [{ type: 'frame' }],
    });
    await page.getByTestId('home-file-actions-toggle').click();
    await page.getByRole('menuitem', { name: /重命名/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox').fill('首页');
    await dialog.getByRole('button', { name: '保存' }).click();
    await expect(recent).toHaveAttribute(
      'data-file-path',
      path.join(projectDir, '首页.json'),
    );
    expect(await state()).toMatchObject({ name: '首页', isOpen: false });
    expect((await readdir(projectDir)).sort()).toEqual([
      '已有.json',
      '首页.json',
    ]);
    await recent.click();
    await expect(
      page.getByRole('tab', { name: '首页.json', selected: true }),
    ).toBeVisible();
    expect(await state()).toMatchObject({
      isActive: true,
      topLevelElements: [{ type: 'frame' }],
    });
  } finally {
    await client.close();
  }
});
