import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './desktop';

test('搜索与读取已提交的设计稿状态，切换标签或输入草稿不改变查询目标', async ({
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
    const search = await client.callTool({
      name: 'search_documents',
      arguments: {},
    });
    const [first, unopened] = (
      search.structuredContent as { documents: { documentId: string }[] }
    ).documents;
    async function state({ documentId }: { documentId: string }) {
      const result = await client.callTool({
        name: 'get_editor_state',
        arguments: { documentId },
      });
      return result.structuredContent;
    }
    await page.getByTestId('sidebar-tab-layers').click();
    await page.getByRole('button', { name: '画框', exact: true }).click();
    await expect(
      page.getByTestId('canvas-stage').locator('canvas').first(),
    ).toBeVisible();
    await page.mouse.move(500, 280);
    await page.mouse.down();
    await page.mouse.move(700, 420, { steps: 4 });
    await page.mouse.up();
    const active = await state(first);
    expect(
      JSON.parse(await readFile(path.join(projectDir, '未命名.json'), 'utf8'))
        .children,
    ).toEqual([]);
    const id = await page
      .locator('[data-layer-container="true"]')
      .getAttribute('data-layer-id');
    expect(active).toMatchObject({
      isOpen: true,
      isActive: true,
      permission: 'read',
      revision: 1,
      selection: [id],
      topLevelElements: [{ id, type: 'frame', width: 200, height: 140 }],
    });
    await page.getByTestId('tab-create').click();
    const tabs = page.getByTestId('tab-bar').getByRole('tab');
    await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
    expect(await state(first)).toMatchObject({
      isActive: false,
      isOpen: true,
      selection: [id],
      revision: 1,
    });
    expect(await state(unopened)).toMatchObject({
      isOpen: false,
      isActive: false,
      revision: 0,
    });
    await expect(tabs).toHaveCount(3);
    await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
    const [duringSwitch] = await Promise.all([
      state(first),
      tabs.nth(1).click(),
    ]);
    expect(duringSwitch).toMatchObject({
      documentId: first.documentId,
      selection: [id],
      revision: 1,
    });
    expect(await state(first)).toMatchObject({ isActive: true });
    const width = page
      .getByTestId('property-panel')
      .locator('input[aria-label="宽度"]');
    await width.fill('320');
    expect(await state(first)).toMatchObject({
      revision: 1,
      topLevelElements: [{ width: 200 }],
    });
    await expect(width).toBeFocused();
    await expect(width).toHaveValue('320');
    await width.press('Escape');
  } finally {
    await client.close();
  }
});
