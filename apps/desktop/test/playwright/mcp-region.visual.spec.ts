import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test as agentTest } from './agent-client';
import { record, stop } from './agent-ui';
import { expect, test } from './desktop';
import { connectReader } from './mcp-client';
import { capture, fixture } from './mcp-screenshot';

const red = [{ type: 'color', color: '#ff0000' }];
const blue = [{ type: 'color', color: '#0000ff' }];

async function inspectPixels(
  page: Page,
  info: TestInfo,
  name: string,
  { png, meta }: Awaited<ReturnType<typeof capture>>,
  points: number[][],
) {
  await info.attach(name, { body: png, contentType: 'image/png' });
  const pixels = await page.evaluate(
    async ({ src, points }) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return points.map(([x, y]) =>
        Array.from(context.getImageData(x, y, 1, 1).data),
      );
    },
    { src: 'data:image/png;base64,' + png.toString('base64'), points },
  );
  const output = process.env.DESIGN_AI_EVIDENCE;
  if (output) {
    await mkdir(output, { recursive: true });
    await writeFile(path.join(output, name + '.png'), png);
    await writeFile(
      path.join(output, name + '.json'),
      JSON.stringify({ meta, points, pixels }, null, 2),
    );
  }
  await info.attach(name + '-metadata', {
    body: JSON.stringify({ meta, points, pixels }, null, 2),
    contentType: 'application/json',
  });
  return pixels;
}

test('负坐标区域保留祖先翻转、裁剪和遮挡，独立按钮截图仍只含按钮', async ({
  desktop: { page, projectDir },
}, info) => {
  const client = await connectReader(page);
  try {
    const documentId = await fixture(client, projectDir, [
      {
        type: 'frame',
        id: 'page',
        layout: 'none',
        x: -90,
        y: -40,
        width: 100,
        height: 60,
        flipHorizontal: true,
        clip: true,
        children: [
          {
            type: 'rectangle',
            id: 'button',
            x: 40,
            y: 10,
            width: 80,
            height: 40,
            fill: red,
          },
        ],
      },
      {
        type: 'rectangle',
        id: 'overlay',
        x: -55,
        y: -20,
        width: 40,
        height: 40,
        fill: blue,
      },
    ]);
    const layout = await client.callTool({
      name: 'inspect_layout',
      arguments: { documentId },
    });
    expect(layout.isError).toBeFalsy();
    const region = { x: -110, y: -40, width: 140, height: 70 };
    const shot = await capture(client, documentId, {
      region,
      scale: 2,
      background: '#ffffff',
    });
    expect(shot.meta).toMatchObject({
      bounds: region,
      revision: 0,
      version: expect.any(String),
      width: 280,
      height: 140,
      scale: 2,
      warnings: [],
      incomplete: false,
    });
    expect(layout.structuredContent).toMatchObject({
      version: shot.meta.version,
    });
    const white = [255, 255, 255, 255];
    const button = [255, 0, 0, 255];
    const overlay = [0, 0, 255, 255];
    expect(
      await inspectPixels(page, info, '162-overlay', shot, [
        [20, 60],
        [60, 60],
        [140, 60],
        [140, 30],
        [180, 30],
        [170, 60],
      ]),
    ).toEqual([white, button, overlay, button, white, overlay]);
    const isolated = await capture(client, documentId, { elementId: 'button' });
    expect(isolated.meta).toMatchObject({
      width: 80,
      height: 40,
      version: shot.meta.version,
    });
    expect(
      await inspectPixels(page, info, '162-button', isolated, [
        [5, 20],
        [75, 20],
      ]),
    ).toEqual([button, button]);
    for (const invalid of [
      { elementId: 'button', region },
      { region: { ...region, height: 0 } },
      { region: { ...region, width: -1 } },
    ]) {
      const result = await client.callTool({
        name: 'get_screenshot',
        arguments: { documentId, ...invalid },
      });
      expect(result.isError).toBe(true);
    }
    await expect(page.getByTestId('home-empty')).toBeVisible();
  } finally {
    await client.close();
  }
});

test('未打开的长页可分段放大，缺失资源仅使所涉区域不完整，前台视口和选区不变', async ({
  desktop: { page, projectDir },
}, info) => {
  const client = await connectReader(page);
  try {
    const documentId = await fixture(client, projectDir, [
      {
        type: 'frame',
        id: 'page',
        layout: 'none',
        clip: true,
        width: 240,
        height: 6000,
        children: [
          {
            type: 'rectangle',
            id: 'header',
            width: 240,
            height: 50,
            fill: red,
          },
          {
            type: 'rectangle',
            id: 'photo',
            y: 2700,
            width: 32,
            height: 32,
            fill: [{ type: 'image', url: 'secret-missing.png' }],
          },
          {
            type: 'text',
            id: 'label',
            x: 80,
            y: 2700,
            textStyle: {
              content: 'Photo',
              fontFamily: 'SecretMissingFont162',
              fontSize: 18,
            },
          },
          {
            type: 'rectangle',
            id: 'footer',
            y: 5950,
            width: 240,
            height: 50,
            fill: blue,
          },
        ],
      },
    ]);
    const file = path.join(projectDir, '截图.json');
    const original = await readFile(file, 'utf8');
    await page.getByTestId('home-create').click();
    await page.getByTestId('sidebar-tab-layers').click();
    await page.getByRole('button', { name: '画框', exact: true }).click();
    await expect(
      page.getByTestId('canvas-stage').locator('canvas').first(),
    ).toBeVisible();
    await page.mouse.move(500, 280);
    await page.mouse.down();
    await page.mouse.move(700, 420, { steps: 4 });
    await page.mouse.up();
    await page.mouse.move(0, 0);
    await expect(page.locator('[data-layer-container="true"]')).toHaveCount(1);
    const view = () =>
      page.screenshot({ clip: { x: 360, y: 200, width: 480, height: 320 } });
    const before = await view();
    const top = await capture(client, documentId, {
      region: { x: 0, y: 0, width: 240, height: 100 },
      scale: 2,
    });
    expect(top.meta).toMatchObject({
      width: 480,
      height: 200,
      scale: 2,
      incomplete: false,
      warnings: [],
    });
    expect(
      await inspectPixels(page, info, '162-top', top, [
        [120, 40],
        [120, 140],
      ]),
    ).toEqual([
      [255, 0, 0, 255],
      [0, 0, 0, 0],
    ]);
    const middle = await capture(client, documentId, {
      region: { x: 0, y: 2650, width: 240, height: 200 },
    });
    expect(middle.meta).toMatchObject({
      version: top.meta.version,
      incomplete: true,
      warnings: [
        expect.stringContaining('图片'),
        expect.stringContaining('字体'),
      ],
    });
    expect(JSON.stringify(middle.meta)).not.toMatch(/secret|data:image/i);
    await inspectPixels(page, info, '162-incomplete', middle, [[5, 55]]);
    const bottom = await capture(client, documentId, {
      region: { x: 0, y: 5800, width: 240, height: 200 },
      scale: 2,
      maxSize: 360,
    });
    expect(bottom.meta).toMatchObject({
      width: 360,
      height: 300,
      scale: 1.5,
      version: top.meta.version,
      incomplete: false,
      warnings: [],
    });
    expect(
      await inspectPixels(page, info, '162-bottom', bottom, [
        [120, 50],
        [120, 270],
      ]),
    ).toEqual([
      [0, 0, 0, 0],
      [0, 0, 255, 255],
    ]);
    await expect(page.getByTestId('tab-bar').getByRole('tab')).toHaveCount(2);
    expect(await view()).toEqual(before);
    expect(await readFile(file, 'utf8')).toEqual(original);
  } finally {
    await client.close();
  }
});

agentTest(
  '后台稿区域预览随原稿关闭释放，重开后保留取景和版本',
  async ({ desktop, agent }, info) => {
    const { page, profile } = desktop;
    await page.getByTestId('home-create').click();
    const run = await agent.start(page, '创建蓝色卡片并查看局部');
    await run.batch('card', [
      {
        type: 'insert',
        parentId: null,
        element: { type: 'rectangle', width: 120, height: 90, fill: blue },
      },
    ]);
    await page.getByTestId('tab-create').click();
    const front = page.getByTestId('tab-bar').getByRole('tab').nth(2);
    await expect(front).toHaveAttribute('aria-selected', 'true');
    const region = { x: -10, y: -10, width: 80, height: 64 };
    const result = await run.call('get_screenshot', { region });
    expect(result.structuredContent).toMatchObject({
      revision: 1,
      version: expect.any(String),
      bounds: region,
      width: 80,
      height: 64,
    });
    const { version } = result.structuredContent as { version: string };
    const png = result.content.find((item) => item.type === 'image');
    expect(png?.mimeType).toBe('image/png');
    await expect(front).toHaveAttribute('aria-selected', 'true');
    run.finish('卡片已添加。');
    const original = page.getByTestId('tab-bar').getByRole('tab').nth(1);
    await original.click();
    await expect(stop(page)).toBeHidden();
    const tool = record(page)
      .getByTestId('agent-tool')
      .filter({ hasText: 'get_screenshot' });
    const detail = record(page).getByTestId('agent-tool-detail');
    const image = detail.getByRole('img', { name: '工具截图', exact: true });
    await tool.click();
    await expect(image).toHaveAttribute(
      'src',
      'data:image/png;base64,' + png!.data,
    );
    await info.attach('162-preview', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.getByTestId('tab-close').first().press('Enter');
    await page.getByRole('tab', { name: '主页' }).click();
    await page
      .getByTestId('home-project')
      .filter({ hasText: '未命名.json' })
      .first()
      .click();
    await tool.click();
    await expect(detail).toContainText('截图未保留');
    await expect(detail).toContainText('"region"');
    await expect(detail).toContainText(version);
    await expect(image).toHaveCount(0);
    await info.attach('162-reopened', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await desktop.close();
    const stored = await readFile(
      path.join(profile, 'conversations.sqlite'),
      'utf8',
    );
    expect(stored).toContain(version);
    expect(stored).not.toMatch(/data:image|iVBORw0KGgo/);
  },
);
