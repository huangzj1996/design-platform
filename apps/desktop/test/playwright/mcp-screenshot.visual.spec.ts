import type { Client } from '@modelcontextprotocol/client';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './desktop';
import { connectReader } from './mcp-client';

async function fixture(
  client: Client,
  projectDir: string,
  children: unknown[],
) {
  await writeFile(
    path.join(projectDir, '截图.json'),
    JSON.stringify({ version: 2, children }),
  );
  const search = await client.callTool({
    name: 'search_documents',
    arguments: { query: '截图' },
  });
  const { documents } = search.structuredContent as {
    documents: { documentId: string }[];
  };
  expect(documents).toHaveLength(1);
  return documents[0].documentId;
}

async function capture(client: Client, documentId: string, options = {}) {
  const result = await client.callTool({
    name: 'get_screenshot',
    arguments: { documentId, ...options },
  });
  expect(result.isError).toBeFalsy();
  const block = result.content.find((item) => item.type === 'image');
  expect(block?.mimeType).toBe('image/png');
  const png = Buffer.from(block!.data, 'base64');
  expect(result.structuredContent).toMatchObject({
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
  });
  return { png, meta: result.structuredContent as Record<string, unknown> };
}

const red = [{ type: 'color', color: '#ff0000' }];
const blue = [{ type: 'color', color: '#0000ff' }];

test('按可见绘制边界截取未打开的整稿，保留负坐标与透明间隙', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const id = await fixture(client, projectDir, [
      {
        type: 'rectangle',
        id: 'left',
        x: -200,
        width: 200,
        height: 1080,
        fill: red,
      },
      {
        type: 'rectangle',
        id: 'right',
        x: 1600,
        y: 980,
        width: 120,
        height: 100,
        fill: blue,
      },
      {
        type: 'rectangle',
        id: 'hidden',
        enabled: false,
        x: -400,
        width: 2400,
        height: 1400,
        fill: red,
      },
      {
        type: 'rectangle',
        id: 'empty',
        x: -400,
        width: 0,
        height: 10,
        fill: red,
      },
    ]);
    const { png, meta } = await capture(client, id);
    expect(meta).toMatchObject({
      width: 1440,
      height: 810,
      scale: 0.75,
      incomplete: false,
      warnings: [],
    });
    expect(png).toMatchSnapshot('whole.png');
    await expect(page.getByTestId('home-empty')).toBeVisible();
  } finally {
    await client.close();
  }
});

test('截图等待文字使用的字体，字体损坏时返回替代字体与警告', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    await page.evaluate(() => {
      document.fonts.add(
        new FontFace('BrokenPreview', 'url(data:font/woff2;base64,YQ==)'),
      );
    });
    const id = await fixture(client, projectDir, [
      {
        type: 'text',
        id: 'title',
        textStyle: {
          content: 'Hello',
          fontFamily: 'BrokenPreview',
          fontSize: 24,
        },
        fill: blue,
      },
    ]);
    const { meta } = await capture(client, id);
    expect(meta).toMatchObject({
      incomplete: true,
      warnings: [expect.stringContaining('字体')],
    });
  } finally {
    await client.close();
  }
});

test('本机字体缺失时截图仍返回 PNG，仅对使用替代字体的子树报告警告', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const text = (id: string, fontFamily: string) => ({
      type: 'text',
      id,
      textStyle: { content: 'Hello', fontFamily, fontSize: 24 },
      fill: blue,
    });
    const id = await fixture(client, projectDir, [
      text('missing', 'MissingLocalPreviewFont102'),
      text('generic', 'sans-serif'),
      text('bundled', 'Inter'),
      text('local', process.platform === 'linux' ? 'DejaVu Sans' : 'Arial'),
    ]);
    for (const elementId of ['generic', 'bundled', 'local']) {
      const { meta } = await capture(client, id, { elementId });
      expect(meta).toMatchObject({ incomplete: false, warnings: [] });
    }
    const { meta } = await capture(client, id, { elementId: 'missing' });
    expect(meta).toMatchObject({
      incomplete: true,
      warnings: [expect.stringContaining('字体')],
    });
    expect(JSON.stringify(meta)).not.toContain('MissingLocalPreviewFont102');
  } finally {
    await client.close();
  }
});

test('图片和着色器目录链接不能扩大读取范围', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const outside = path.join(path.dirname(projectDir), 'outside');
    await mkdir(outside);
    await writeFile(
      path.join(outside, 'private.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="red"/></svg>',
    );
    await writeFile(
      path.join(outside, 'private.glsl'),
      'void main(){gl_FragColor=vec4(1.,0.,0.,1.);}',
    );
    await symlink(outside, path.join(projectDir, 'linked'), 'junction');
    const id = await fixture(client, projectDir, [
      {
        type: 'rectangle',
        id: 'image',
        width: 32,
        height: 32,
        fill: [{ type: 'image', url: 'linked/private.svg' }],
      },
      {
        type: 'rectangle',
        id: 'shader',
        x: 32,
        width: 32,
        height: 32,
        fill: [{ type: 'shader', url: 'linked/private.glsl' }],
      },
    ]);
    const { meta } = await capture(client, id);
    expect(meta?.warnings).toHaveLength(2);
  } finally {
    await client.close();
  }
});

test('等待远程图片解码和图标加载，缺失或损坏的资源逐项占位并报告脱敏警告', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  const server = createServer(async (_request, response) => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    response
      .writeHead(200, { 'Content-Type': 'image/svg+xml' })
      .end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#00ff00"/></svg>',
      );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('图片服务器启动失败');
    const rect = (x: number, type: string, url: string) => ({
      type: 'rectangle',
      id: 'r' + x,
      x,
      width: 32,
      height: 32,
      fill: [{ type, url }],
    });
    const id = await fixture(client, projectDir, [
      rect(0, 'image', 'http://127.0.0.1:' + address.port + '/green.svg'),
      rect(32, 'image', 'secret-missing.png'),
      rect(64, 'image', 'data:image/png;base64,YQ=='),
      rect(96, 'shader', 'secret-missing.glsl'),
      {
        type: 'icon',
        id: 'ok',
        library: 'lucide',
        icon: 'check',
        width: 32,
        height: 32,
        x: 128,
      },
      {
        type: 'icon',
        id: 'broken',
        library: 'lucide',
        icon: 'secret-missing-icon',
        width: 32,
        height: 32,
        x: 160,
      },
      {
        type: 'rectangle',
        id: 'solid',
        width: 32,
        height: 32,
        x: 192,
        fill: blue,
      },
    ]);
    const { png, meta } = await capture(client, id);
    expect(meta).toMatchObject({ incomplete: true, scale: 1 });
    expect(meta?.warnings).toHaveLength(4);
    expect(JSON.stringify(meta)).not.toMatch(/secret|data:image/);
    expect(png).toMatchSnapshot('resources.png');
  } finally {
    server.close();
    await client.close();
  }
});

test('只绘制目标子树，支持指定背景与倍率，保留当前选区和视口', async ({
  desktop: { page, projectDir },
}) => {
  const client = await connectReader(page);
  try {
    const id = await fixture(client, projectDir, [
      {
        type: 'frame',
        id: 'parent',
        width: 400,
        height: 240,
        fill: blue,
        children: [
          {
            type: 'frame',
            id: 'child',
            layout: 'none',
            x: 20,
            y: 30,
            width: 120,
            height: 80,
            children: [
              {
                type: 'rectangle',
                id: 'mark',
                x: 10,
                y: 10,
                width: 40,
                height: 20,
                fill: red,
              },
              {
                type: 'rectangle',
                id: 'hidden',
                enabled: false,
                width: 120,
                height: 80,
                fill: blue,
              },
            ],
          },
          {
            type: 'rectangle',
            id: 'sibling',
            x: 20,
            y: 30,
            width: 120,
            height: 80,
            fill: blue,
          },
        ],
      },
    ]);
    await page.getByTestId('home-create').click();
    await page.getByTestId('sidebar-tab-layers').click();
    await page.getByRole('button', { name: '画框', exact: true }).click();
    const canvas = page.getByTestId('canvas-stage');
    await expect(canvas.locator('canvas').first()).toBeVisible();
    await page.mouse.move(500, 280);
    await page.mouse.down();
    await page.mouse.move(700, 420, { steps: 4 });
    await page.mouse.up();
    await page.mouse.move(0, 0);
    const selection = page.locator('[data-layer-container="true"]');
    await expect(selection).toHaveCount(1);
    const current = () =>
      page.screenshot({ clip: { x: 360, y: 200, width: 480, height: 320 } });
    const before = await current();
    const search = await client.callTool({
      name: 'search_documents',
      arguments: { query: '未命名' },
    });
    const { documents } = search.structuredContent as {
      documents: { documentId: string }[];
    };
    const activeId = documents[0].documentId;
    const width = page
      .getByTestId('property-panel')
      .locator('input[aria-label="宽度"]');
    await width.fill('320');
    expect((await capture(client, activeId)).meta).toMatchObject({
      revision: 1,
      width: 200,
      height: 140,
    });
    await expect(width).toBeFocused();
    await expect(width).toHaveValue('320');
    await width.press('Escape');
    const { png, meta } = await capture(client, id, {
      elementId: 'child',
      scale: 2,
      background: '#00ff00',
    });
    expect(meta).toMatchObject({ width: 240, height: 160, scale: 2 });
    expect(png).toMatchSnapshot('child.png');
    expect(
      (
        await capture(client, id, {
          elementId: 'child',
          scale: 2,
          maxSize: 180,
        })
      ).meta,
    ).toMatchObject({ width: 180, height: 120, scale: 1.5 });
    for (const options of [
      { elementId: 'hidden' },
      { scale: 3 },
      { maxSize: 2049 },
      { background: 'url(bad)' },
    ]) {
      const result = await client.callTool({
        name: 'get_screenshot',
        arguments: { documentId: id, ...options },
      });
      expect(result.isError).toBe(true);
    }
    await expect(page.getByTestId('tab-bar').getByRole('tab')).toHaveCount(2);
    expect((await current()).equals(before)).toBe(true);
  } finally {
    await client.close();
  }
});
