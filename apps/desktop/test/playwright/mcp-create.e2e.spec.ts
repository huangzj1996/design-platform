import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './desktop';

test('客户端在授权空目录创建首份设计稿，桌面端可直接打开', async ({
  desktop: { app, page, projectDir },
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
  const client = new Client({ name: 'tester', version: '1' });
  const file = path.join(projectDir, '登录.json');
  try {
    await client.connect(
      new StreamableHTTPClientTransport(address, {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      }),
    );
    expect(await readdir(projectDir)).toEqual([]);
    const list = await client.callTool({
      name: 'list_directories',
      arguments: {},
    });
    const { directories } = list.structuredContent as {
      directories: { id: string }[];
    };
    const request = {
      name: 'create_document',
      arguments: { directoryId: directories[0].id, name: '登录' },
    };
    const created = await client.callTool(request);
    expect(created.structuredContent).toEqual({
      documentId: expect.any(String),
      name: '登录',
      relativePath: '登录.json',
    });
    const search = await client.callTool({
      name: 'search_documents',
      arguments: {},
    });
    expect(search.structuredContent).toMatchObject({
      documents: [created.structuredContent],
    });
    const original = await readFile(file, 'utf8');
    expect(JSON.parse(original)).toMatchObject({ version: 2, children: [] });
    expect((await client.callTool(request)).isError).toBe(true);
    expect(await readFile(file, 'utf8')).toBe(original);
    await settings.getByRole('button', { name: '刷新调用记录' }).click();
    const success = settings
      .getByRole('listitem')
      .filter({ hasText: 'create_document' })
      .filter({ hasText: '成功' });
    await expect(success).toContainText('登录');
  } finally {
    await client.close();
  }
  await settings.getByRole('button', { name: '关闭设置' }).click();
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, file);
  await page.getByTestId('home-empty').getByTestId('home-open').click();
  await expect(
    page.getByRole('tab', { name: '登录.json', selected: true }),
  ).toBeVisible();
  await expect(page.getByText('空白设计稿', { exact: true })).toBeVisible();
});
