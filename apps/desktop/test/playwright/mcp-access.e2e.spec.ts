import type { Client } from '@modelcontextprotocol/client';
import { enableAccess, grantDirectory, connectClient } from './mcp-client';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './desktop';

test('设置页的外部客户端授权在重启后仍可用，撤权只影响对应客户端', async ({
  desktop,
}) => {
  const { settings: initial } = await enableAccess(desktop.page);
  const tokens = [
    await grantDirectory(initial, '设计工具', 'read-write'),
    await grantDirectory(initial, '校对工具', 'read'),
  ];
  await desktop.close();
  const { profile } = desktop;
  const saved = await readFile(path.join(profile, 'mcp-settings.json'), 'utf8');
  for (const token of tokens) expect(saved.includes(token)).toBe(false);

  const page = await desktop.restart();
  const clients: Client[] = [];
  try {
    await page.getByRole('button', { name: 'MCP 设置' }).click();
    const settings = page.getByRole('dialog', { name: 'MCP 设置' });
    await expect(settings.getByRole('switch')).toBeChecked();
    await expect(settings.locator('code')).toHaveCount(1);
    const address = new URL(await settings.locator('code').innerText());
    for (const token of tokens) {
      clients.push(await connectClient(address, token));
    }
    const list = async (client: Client) =>
      (await client.callTool({ name: 'list_directories', arguments: {} }))
        .structuredContent;
    expect(await list(clients[0])).toMatchObject({
      directories: [{ name: 'projects', permission: 'read-write' }],
    });
    expect(await list(clients[1])).toMatchObject({
      directories: [{ name: 'projects', permission: 'read' }],
    });
    const region = settings.getByRole('region', { name: '设计工具' });
    await region.getByRole('button', { name: '撤销授权' }).click();
    await expect(region).toHaveCount(0);
    await expect(list(clients[0])).rejects.toThrow();
    expect(await list(clients[1])).toMatchObject({
      directories: [{ name: 'projects' }],
    });
  } finally {
    await Promise.all(clients.map((client) => client.close()));
  }
});
