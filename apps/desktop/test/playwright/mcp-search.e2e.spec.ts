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
      const snapshot = await client.callTool({
        name: 'snapshot_layout',
        arguments: { documentId: first.documentId, elementId: id },
      });
      expect(snapshot.structuredContent).toMatchObject({
        revision: 1,
        layout: { id, width: 200, height: 140 },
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

async function referenceId(
  client: Client,
  projectDir: string,
  children: unknown[],
  layoutFallbacks?: Record<string, { width: number }>,
) {
  await writeFile(
    path.join(projectDir, '参考.json'),
    JSON.stringify({
      version: 2,
      layoutFallbacks,
      variables: {
        primary: { type: 'color', value: '#1677FF' },
        label: { type: 'string', value: '登录' },
        inset: { type: 'number', value: 24 },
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
  return documents[0].documentId;
}

test('snapshot_layout 从整稿可见自动布局提取按钮，保留画框内边距和画布坐标', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const documentId = await referenceId(client, projectDir, [
      {
        id: 'card',
        type: 'frame',
        name: '登录卡片',
        x: 100,
        y: 50,
        width: 360,
        height: 240,
        layout: 'vertical',
        padding: '$inset',
        children: [
          { id: 'title', type: 'rectangle', width: 100, height: 144 },
          {
            id: 'hidden',
            type: 'frame',
            enabled: false,
            width: 80,
            height: 30,
            children: [
              { id: 'mark', type: 'rectangle', width: 10, height: 10 },
            ],
          },
          {
            id: 'btn',
            name: '$label',
            type: 'rectangle',
            width: 'fill_container',
            height: 48,
          },
        ],
      },
    ]);
    const button = {
      id: 'btn',
      type: 'rectangle',
      name: '登录',
      rotation: 0,
      x: 24,
      y: 168,
      absoluteX: 124,
      absoluteY: 218,
      width: 312,
      height: 48,
    };
    const layout = (args = {}) =>
      client.callTool({
        name: 'snapshot_layout',
        arguments: { documentId, ...args },
      });
    expect(
      (await layout({ elementId: 'btn' })).structuredContent,
    ).toMatchObject({
      revision: 0,
      layout: button,
      issues: [],
    });
    expect((await layout()).structuredContent).toMatchObject({
      layout: [{ id: 'card', children: [{ id: 'title' }, button] }],
    });
    expect((await layout({ elementId: 'mark' })).isError).toBe(true);
    await expect(page.getByTestId('home-empty')).toBeVisible();
  } finally {
    await client.close();
  }
});

test('snapshot_layout 子树的画布坐标计入负坐标、祖先中心旋转及水平翻转', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const documentId = await referenceId(client, projectDir, [
      {
        type: 'frame',
        id: 'page',
        layout: 'none',
        width: 200,
        height: 100,
        x: -500,
        y: -300,
        rotation: 90,
        children: [
          {
            type: 'frame',
            id: 'card',
            layout: 'none',
            x: 20,
            y: 10,
            width: 80,
            height: 50,
            flipHorizontal: true,
            children: [
              {
                type: 'rectangle',
                id: 'mark',
                width: 12,
                height: 8,
                x: 10,
                y: 5,
                rotation: '$inset',
              },
            ],
          },
        ],
      },
    ]);
    const result = await client.callTool({
      name: 'snapshot_layout',
      arguments: { documentId, elementId: 'card' },
    });
    expect(result.structuredContent).toMatchObject({
      layout: {
        id: 'card',
        x: 20,
        y: 10,
        absoluteX: -360,
        absoluteY: -330,
        children: [
          {
            id: 'mark',
            x: 10,
            y: 5,
            absoluteX: -365,
            absoluteY: -260,
            rotation: 24,
          },
        ],
      },
    });
  } finally {
    await client.close();
  }
});

test('snapshot_layout 默认展开两层，支持改变起点和深度，重叠与隐藏不破坏回退尺寸', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const frame = (id: string, children: unknown[]) => ({
      id,
      type: 'frame',
      width: 100,
      height: 100,
      children,
    });
    const documentId = await referenceId(
      client,
      projectDir,
      [
        frame('root', [
          frame('container', [frame('child', [frame('leaf', [])])]),
        ]),
        {
          ...frame('fallback', [{ ...frame('hidden', []), enabled: false }]),
          width: 'fit_content',
        },
      ],
      { fallback: { width: 96 } },
    );
    const query = (args = {}) =>
      client.callTool({
        name: 'snapshot_layout',
        arguments: { documentId, ...args },
      });
    const response = await query();
    expect(response.structuredContent).toMatchObject({
      issues: [],
      layout: [
        {
          id: 'root',
          children: [{ id: 'container', children: [{ id: 'child' }] }],
        },
        { id: 'fallback', width: 96 },
      ],
    });
    expect(JSON.stringify(response.structuredContent)).not.toContain('leaf');
    const self = await query({ elementId: 'container', depth: 0 });
    expect(self.structuredContent).toMatchObject({
      layout: { id: 'container' },
    });
    expect(self.structuredContent).not.toHaveProperty('layout.children');
    expect((await query({ depth: -1 })).structuredContent).toMatchObject({
      layout: [
        { children: [{ children: [{ children: [{ id: 'leaf' }] }] }] },
        { id: 'fallback' },
      ],
    });
    expect((await query({ depth: -2 })).isError).toBe(true);
  } finally {
    await client.close();
  }
});

test('snapshot_layout 截断超过 256 KB 的子树，续读保留父级和画布坐标', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const documentId = await referenceId(client, projectDir, [
      {
        id: 'root',
        type: 'frame',
        x: 100,
        width: 120,
        height: 50,
        layout: 'horizontal',
        children: ['a', 'b', 'c'].map((id) => ({
          id,
          type: 'frame',
          children:
            id === 'b'
              ? [{ id: 'nested', type: 'rectangle', width: 10, height: 10 }]
              : [],
          width: 40,
          height: 50,
          name: '字'.repeat(30000),
        })),
      },
    ]);
    async function read(cursor?: unknown) {
      const response = await client.callTool({
        name: 'snapshot_layout',
        arguments: { documentId, elementId: 'root', cursor },
      });
      expect(response.isError).toBeFalsy();
      expect(
        Buffer.byteLength(JSON.stringify(response.structuredContent)),
      ).toBeLessThanOrEqual(256 * 1024);
      return response.structuredContent as Record<string, unknown>;
    }
    const first = await read();
    expect(first).toMatchObject({
      layout: { id: 'root', children: [{ id: 'a' }] },
      total: 5,
      truncated: true,
      nextCursor: expect.any(String),
    });
    expect(await read(first.nextCursor)).toMatchObject({
      layout: [
        {
          id: 'b',
          parentId: 'root',
          absoluteX: 140,
          children: [{ id: 'nested' }],
        },
        { id: 'c', parentId: 'root', absoluteX: 180 },
      ],
      truncated: false,
      nextCursor: null,
    });
  } finally {
    await client.close();
  }
});

async function reference(
  client: Client,
  projectDir: string,
  children: unknown[],
) {
  const documentId = await referenceId(client, projectDir, children);
  async function read(name: string, options: Record<string, unknown>) {
    const response = await client.callTool({
      name,
      arguments: { documentId, ...options },
    });
    expect(
      response.isError,
      JSON.stringify(response.content).slice(0, 300),
    ).toBeFalsy();
    expect(
      Buffer.byteLength(JSON.stringify(response.structuredContent)),
    ).toBeLessThanOrEqual(256 * 1024);
    return response.structuredContent as Record<string, unknown>;
  }
  return {
    get: (elementIds: string[], options = {}) =>
      read('batch_get', { elementIds, ...options }),
    search: (options = {}) => read('search_elements', options),
  };
}

test('search_elements 在隐藏祖先内按解析后的名称和文案定位同名元素', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const label = {
      type: 'text',
      name: '$label',
      textStyle: { content: '$label' },
    };
    const frame = { type: 'frame', width: 120, height: 80 };
    const { search } = await reference(client, projectDir, [
      {
        ...frame,
        id: 'page',
        name: '$label',
        enabled: false,
        children: [
          {
            ...frame,
            id: 'card',
            name: '卡片',
            children: [
              { ...label, id: 'title' },
              { ...label, id: 'action', textStyle: { content: '立即登录' } },
              { ...label, id: 'other', name: '提示' },
            ],
          },
        ],
      },
      { ...label, id: 'outside' },
    ]);
    const query = {
      parentId: 'card',
      name: '登录',
      text: '登录',
      match: 'exact',
    };
    expect(await search(query)).toMatchObject({
      total: 1,
      nextCursor: null,
      results: [
        {
          id: 'title',
          type: 'text',
          name: '登录',
          text: '登录',
          parentId: 'card',
          path: ['登录', '卡片'],
          childCount: 0,
          enabled: true,
          isVisible: false,
          hiddenBy: 'page',
        },
      ],
    });
    expect(await search({ ...query, includeHidden: false })).toMatchObject({
      total: 0,
      results: [],
    });
    expect(
      await search({ ...query, match: 'fuzzy', types: ['text'] }),
    ).toMatchObject({
      total: 2,
      results: [
        { id: 'title', text: '登录' },
        { id: 'action', text: '立即登录' },
      ],
    });
  } finally {
    await client.close();
  }
});

test('search_elements 按条数和 UTF-8 字节数连续分页，无重复或遗漏', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const labels = Array.from({ length: 251 }, (_, index) => ({
      id: String(index),
      type: 'text',
      textStyle: { content: index < 249 ? '$label' : '登录'.repeat(22500) },
    }));
    const { search } = await reference(client, projectDir, labels);
    async function read(options = {}) {
      const result = await search({ text: '登录', ...options });
      expect(result.total).toBe(251);
      expect(result.results).not.toHaveLength(0);
      expect(result.truncated).toBe(result.nextCursor !== null);
      return result as { results: { id: string }[]; nextCursor: string | null };
    }
    expect((await read()).results).toHaveLength(50);
    const ids: string[] = [];
    let part = await read({ limit: 200 });
    expect(part.results).toHaveLength(200);
    for (;;) {
      ids.push(...part.results.map(({ id }) => id));
      if (part.nextCursor === null) break;
      expect(ids.length).toBeLessThan(251);
      part = await read({ limit: 200, cursor: part.nextCursor });
    }
    expect(ids).toEqual(labels.map(({ id }) => id));
  } finally {
    await client.close();
  }
});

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
    const { get } = await reference(client, projectDir, [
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
    const { get } = await reference(client, projectDir, [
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
    const { get } = await reference(client, projectDir, [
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
