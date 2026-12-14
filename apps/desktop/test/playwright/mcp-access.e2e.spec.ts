import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './desktop';

test('设置页的外部客户端授权在重启后仍可用，撤权只影响对应客户端', async ({
  playwright,
}, testInfo) => {
  const profile = testInfo.outputPath('profile');
  const launch = () =>
    playwright._electron.launch({
      args: [
        `--user-data-dir=${profile}`,
        path.resolve(__dirname, '../../out/playwright/build/main.cjs'),
      ],
      env: {
        ...process.env,
        DESIGN_AI_PROJECT_DIR: testInfo.outputPath('projects'),
      },
    });
  const app = await launch();
  const tokens: string[] = [];
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'MCP 设置' }).click();
    await page.getByRole('switch').click();
    for (const name of ['设计工具', '校对工具']) {
      await page.getByRole('textbox', { name: '客户端名称' }).fill(name);
      await page.getByRole('button', { name: '添加客户端' }).click();
      const region = page.getByRole('region', { name });
      tokens.push(await region.locator('code').innerText());
      await region.getByRole('button', { name: '我已保存' }).click();
      await region.getByRole('button', { name: '添加项目目录' }).click();
      await expect(region.getByRole('combobox')).toHaveValue('read');
      if (name === '设计工具') {
        await region.getByRole('combobox').selectOption('read-write');
        await expect(region.getByRole('combobox')).toHaveValue('read-write');
      }
    }
  } finally {
    await app.close();
  }
  const saved = await readFile(path.join(profile, 'mcp-settings.json'), 'utf8');
  for (const token of tokens) expect(saved.includes(token)).toBe(false);

  const restarted = await launch();
  const clients: Client[] = [];
  try {
    const page = await restarted.firstWindow();
    await page.getByRole('button', { name: 'MCP 设置' }).click();
    const settings = page.getByRole('dialog', { name: 'MCP 设置' });
    await expect(settings.getByRole('switch')).toBeChecked();
    await expect(settings.locator('code')).toHaveCount(1);
    const address = new URL(await settings.locator('code').innerText());
    for (const token of tokens) {
      const client = new Client({ name: 'tester', version: '1' });
      clients.push(client);
      await client.connect(
        new StreamableHTTPClientTransport(address, {
          requestInit: { headers: { authorization: 'Bearer ' + token } },
        }),
      );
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
    await restarted.close();
  }
});
