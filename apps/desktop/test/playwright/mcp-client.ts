import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import type { Locator, Page } from '@playwright/test';
import { expect } from './desktop';

export async function enableAccess(page: Page) {
  await page.getByRole('button', { name: 'MCP 设置' }).click();
  const settings = page.getByRole('dialog', { name: 'MCP 设置' });
  await settings.getByRole('switch').click();
  const address = new URL(await settings.locator('code').innerText());
  return { settings, address };
}

export async function grantDirectory(
  settings: Locator,
  name: string,
  permission: 'read' | 'read-write',
) {
  await settings.getByRole('textbox', { name: '客户端名称' }).fill(name);
  await settings.getByRole('button', { name: '添加客户端' }).click();
  const region = settings.getByRole('region', { name });
  const token = await region.locator('code').innerText();
  await region.getByRole('button', { name: '我已保存' }).click();
  await region.getByRole('button', { name: '添加项目目录' }).click();
  const select = region.getByRole('combobox');
  await expect(select).toHaveValue('read');
  if (permission === 'read-write') {
    await select.selectOption(permission);
    await expect(select).toHaveValue(permission);
  }
  return token;
}

export async function connectClient(
  address: URL,
  token: string,
  name = 'tester',
) {
  const client = new Client({ name, version: '1' });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(address, {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      }),
    );
    return client;
  } catch (error) {
    await client.close();
    throw error;
  }
}

export async function connectReader(page: Page) {
  const { settings, address } = await enableAccess(page);
  const token = await grantDirectory(settings, '查询客户端', 'read');
  await settings.getByRole('button', { name: '关闭设置' }).click();
  return connectClient(address, token);
}
