import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import type { Page } from '@playwright/test';
import { expect } from './desktop';

export async function connectReader(page: Page) {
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
  const client = new Client({ name: 'tester', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(address, {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  );
  return client;
}
