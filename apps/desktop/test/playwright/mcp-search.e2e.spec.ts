import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './desktop';

test('搜索反映当前标签页，未打开的设计稿也可查到', async ({
  desktop: { page, projectDir },
}) => {
  await page.getByRole('button', { name: 'MCP 设置' }).click();
  const settings = page.getByRole('dialog', { name: 'MCP 设置' });
  await settings.getByRole('switch').click();
  await settings
    .getByRole('textbox', { name: '客户端名称' })
    .fill('查询客户端');
  await settings.getByRole('button', { name: '添加客户端' }).click();
  const region = settings.getByRole('region', { name: '查询客户端' });
  const token = await region.locator('code').innerText();
  await region.getByRole('button', { name: '我已保存' }).click();
  await region.getByRole('button', { name: '添加项目目录' }).click();
  await expect(region.getByRole('combobox')).toHaveValue('read');
  const address = new URL(await settings.locator('code').innerText());
  await settings.getByRole('button', { name: '关闭设置' }).click();
  await writeFile(
    path.join(projectDir, '未打开.json'),
    '{"version":2,"children":[]}',
  );
  await page.getByTestId('home-create').click();
  await expect(page.getByRole('tab', { name: '新建聊天' })).toBeVisible();
  const client = new Client({ name: 'tester', version: '1' });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(address, {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      }),
    );
    await expect
      .poll(
        async () =>
          (await client.callTool({ name: 'search_documents', arguments: {} }))
            .structuredContent,
      )
      .toMatchObject({
        documents: [
          { name: '未命名', isOpen: true },
          { name: '未打开', isOpen: false },
        ],
      });
  } finally {
    await client.close();
  }
});
