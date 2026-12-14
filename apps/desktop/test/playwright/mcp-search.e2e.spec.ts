import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import type { Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './desktop';

async function connectReader(page: Page) {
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

test('get_variables 只读取参考元素绑定，可选隐藏后代，保留未打开的原稿', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const button = {
      primary: { type: 'color', value: '#1677FF' },
      inset: { type: 'number', value: 12 },
      border: { type: 'color', value: '#112233' },
    };
    const label = { type: 'string', value: '$literal' };
    const data = JSON.stringify({
      version: 2,
      variables: {
        ...button,
        label,
        literal: { type: 'string', value: '文案' },
        other: { type: 'string', value: '无关' },
      },
      children: [
        {
          type: 'frame',
          id: 'button',
          width: 200,
          height: 60,
          context: '$literal',
          name: '\\$literal',
          fill: [{ type: 'color', color: '$primary' }],
          stroke: { fill: [{ type: 'color', color: '$border' }] },
          padding: ['$inset', '$inset'],
          children: [
            {
              type: 'text',
              id: 'title',
              enabled: false,
              name: '普通 $literal 文案',
              textStyle: { content: '$label' },
            },
          ],
        },
        {
          type: 'rectangle',
          id: 'aside',
          name: '$other',
          width: 24,
          height: 24,
        },
      ],
    });
    const file = path.join(projectDir, '参考按钮.json');
    await writeFile(file, data);
    const search = await client.callTool({
      name: 'search_documents',
      arguments: { query: '参考按钮' },
    });
    const { documents } = search.structuredContent as {
      documents: { documentId: string }[];
    };
    const { documentId } = documents[0];
    async function read(elementIds: string[], includeDescendants?: boolean) {
      const response = await client.callTool({
        name: 'get_variables',
        arguments: { documentId, elementIds, includeDescendants },
      });
      expect(response.isError, JSON.stringify(response.content)).toBeFalsy();
      return (response.structuredContent as { variables: unknown }).variables;
    }
    expect(await read(['button'])).toEqual(button);
    expect(await read(['button'], true)).toEqual({ ...button, label });
    expect(await read(['title', 'button'])).toEqual({ ...button, label });
    const state = await client.callTool({
      name: 'get_editor_state',
      arguments: { documentId },
    });
    expect(state.structuredContent).toMatchObject({
      isOpen: false,
      revision: 0,
    });
    expect(await readFile(file, 'utf8')).toBe(data);
  } finally {
    await client.close();
  }
});

test('搜索与读取已提交的设计稿状态，切换标签或输入草稿不改变查询目标', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    await writeFile(
      path.join(projectDir, '未打开.json'),
      '{"version":2,"children":[]}',
    );
    await page.getByTestId('home-create').click();
    await expect(page.getByRole('tab', { name: '新建聊天' })).toBeVisible();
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
    async function readFrame() {
      const response = await client.callTool({
        name: 'batch_get',
        arguments: { documentId: first.documentId, elementIds: [id] },
      });
      expect(response.structuredContent).toMatchObject({
        revision: 1,
        elements: [{ id, type: 'frame', width: 200, height: 140 }],
      });
      const bindings = await client.callTool({
        name: 'get_variables',
        arguments: { documentId: first.documentId, elementIds: [id] },
      });
      expect(bindings.structuredContent).toMatchObject({
        revision: 1,
        total: 0,
        variables: {},
      });
    }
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
    await readFrame();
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
    await readFrame();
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

async function reference(
  client: Client,
  projectDir: string,
  children: unknown[],
) {
  await writeFile(
    path.join(projectDir, '参考.json'),
    JSON.stringify({
      version: 2,
      variables: {
        primary: { type: 'color', value: '#1677FF' },
        label: { type: 'string', value: '登录' },
      },
      children,
    }),
  );
  const search = await client.callTool({
    name: 'search_documents',
    arguments: { query: '参考' },
  });
  const { documents } = search.structuredContent as {
    documents: { documentId: string }[];
  };
  expect(documents).toHaveLength(1);
  const { documentId } = documents[0];
  return async (elementIds: string[], options = {}) => {
    const response = await client.callTool({
      name: 'batch_get',
      arguments: { documentId, elementIds, ...options },
    });
    expect(
      response.isError,
      JSON.stringify(response.content).slice(0, 300),
    ).toBeFalsy();
    expect(
      Buffer.byteLength(JSON.stringify(response.structuredContent)),
    ).toBeLessThanOrEqual(256 * 1024);
    return response.structuredContent as Record<string, unknown>;
  };
}

test('batch_get 在只读目录按请求顺序展开多个起点，区分自身显隐和祖先隐藏', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const button = {
      type: 'rectangle',
      id: 'button',
      name: '$label',
      width: 'fill_container',
      height: 32,
      fill: [{ type: 'color', color: '$primary' }],
    };
    const get = await reference(client, projectDir, [
      {
        id: 'page',
        type: 'frame',
        width: 200,
        height: 300,
        children: [
          {
            id: 'panel',
            type: 'frame',
            width: 150,
            height: 40,
            layout: 'vertical',
            enabled: false,
            children: [button],
          },
          { id: 'visible', type: 'ellipse', width: 20, height: 20 },
        ],
      },
    ]);
    const hidden = {
      ...button,
      enabled: true,
      isVisible: false,
      hiddenBy: 'panel',
    };
    const panel = {
      id: 'panel',
      childCount: 1,
      enabled: false,
      isVisible: false,
      hiddenBy: 'panel',
    };
    const visible = { id: 'visible', isVisible: true };
    const first = await get(['button', 'page']);
    expect(first.elements).toMatchObject([
      hidden,
      { id: 'page', children: [panel, visible] },
    ]);
    expect(first.elements).not.toHaveProperty('1.children.0.children');
    expect((await get(['page'], { depth: 0 })).elements).toEqual([
      expect.objectContaining({ id: 'page', childCount: 2 }),
    ]);
    expect((await get(['page'], { depth: 2 })).elements).toMatchObject([
      { children: [{ children: [hidden] }, visible] },
    ]);
    expect(
      (await get(['button', 'page'], { includeHidden: false, depth: -1 }))
        .elements,
    ).toMatchObject([{ id: 'page', children: [visible] }]);
    const resolved = await get(['button'], {
      resolveVariables: true,
      fields: ['width', 'fill'],
    });
    expect(resolved.elements).toEqual([
      {
        id: 'button',
        type: 'rectangle',
        name: '登录',
        enabled: true,
        isVisible: false,
        hiddenBy: 'panel',
        width: 'fill_container',
        fill: [{ type: 'color', color: '#1677FF' }],
      },
    ]);
    expect((await get(['button'])).elements).toMatchObject([button]);
    await expect(page.getByRole('tab', { name: '参考' })).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test('batch_get 将起点和后代一并计入 500 个元素，续页保留父子关系', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const get = await reference(client, projectDir, [
      {
        id: 'root',
        type: 'frame',
        width: 500,
        height: 200,
        children: Array.from({ length: 501 }, (_, index) => ({
          id: String(index),
          type: 'rectangle',
          width: 1,
          height: 1,
        })),
      },
    ]);
    const first = await get(['root'], { depth: -1 });
    expect(first).toMatchObject({
      truncated: true,
      nextCursor: expect.any(String),
      elements: [{ id: 'root', childCount: 501 }],
    });
    const [root] = first.elements as { children: { id: string }[] }[];
    expect(root.children).toHaveLength(499);
    expect(root.children.at(-1)?.id).toBe('498');
    expect(
      await get(['root'], { depth: -1, cursor: first.nextCursor }),
    ).toMatchObject({
      truncated: false,
      nextCursor: null,
      elements: [
        { id: '499', parentId: 'root' },
        { id: '500', parentId: 'root' },
      ],
    });
  } finally {
    await client.close();
  }
});

test('batch_get 单个元素超出 256 KB 时无损拼接分片，再继续读取其他元素', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const name = '画"🎨\n'.repeat(30000);
    const get = await reference(client, projectDir, [
      { id: 'huge', type: 'frame', name, width: 1, height: 1 },
      { id: 'tail', type: 'frame', width: 1, height: 1 },
    ]);
    const ids = ['huge', 'tail'];
    let cursor: unknown;
    let json = '';
    for (;;) {
      const part = await get(ids, { cursor });
      expect(part).toMatchObject({
        fragment: { data: expect.any(String), last: expect.any(Boolean) },
        nextCursor: expect.any(String),
        truncated: true,
      });
      const fragment = part.fragment as { data: string; last: boolean };
      expect(part.nextCursor).not.toBe(cursor);
      cursor = part.nextCursor;
      json += fragment.data;
      if (fragment.last) break;
    }
    expect(JSON.parse(json)).toMatchObject({
      revision: 0,
      elements: [{ id: 'huge', name }],
    });
    expect(await get(ids, { cursor })).toMatchObject({
      elements: [{ id: 'tail' }],
      nextCursor: null,
      truncated: false,
    });
  } finally {
    await client.close();
  }
});
