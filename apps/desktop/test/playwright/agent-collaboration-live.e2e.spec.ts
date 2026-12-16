import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inspectLayout } from '@design-ai/editor-core';
import type { DesignDocument } from '@design-ai/design-schema';
import type { ElectronApplication, Page } from '@playwright/test';
import {
  buildCanvasScene,
  findSceneNodeBox,
} from '../../src/electron-render/canvas-scene';
import { save } from './agent-design-ui';
import { liveRequest, liveTurn, checkDrawing } from './agent-live-evidence';
import { customers } from './customer-page';
import {
  addedPage,
  checkStyle,
  checkOrderSections,
} from './customer-page-checks';
import { expect, test } from './desktop';

test.skip(process.env.DESIGN_AI_LIVE_CODEX !== '1', '需要已登录的本机 Codex');
test.setTimeout(25 * 60_000);

async function open(
  {
    app,
    page,
    projectDir,
  }: { app: ElectronApplication; page: Page; projectDir: string },
  doc?: DesignDocument,
) {
  const win = await app.browserWindow(page);
  await win.evaluate((w) => {
    w.setBackgroundThrottling(false);
    w.setContentSize(2100, 1420);
  });
  if (doc) {
    await mkdir(projectDir, { recursive: true });
    const file = path.join(projectDir, '未命名.json');
    await writeFile(file, JSON.stringify({ ...doc, filePath: file }));
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [filePath],
      });
    }, file);
    await page.getByTestId('home-empty').getByTestId('home-open').click();
    await expect(page.getByTestId('canvas-stage')).toBeVisible();
  } else {
    await page.getByTestId('home-create').click();
    await expect(page.getByTestId('canvas')).toHaveAttribute(
      'data-empty',
      'true',
    );
  }
  return (step: string) => save(page, projectDir, step, { portable: true });
}

test('M7 在手改客户页右侧并行新增订单管理页', async ({ desktop }) => {
  const { page } = desktop;
  const prompt = '在客户页右侧新增订单管理页，沿用导航，保留我手改的标题';
  await liveRequest('orders', prompt);
  const doc = structuredClone(customers);
  doc.children.push({
    id: 'hidden',
    type: 'rectangle',
    name: '已隐藏色样',
    enabled: false,
    x: 1200,
    y: 128,
    width: 96,
    height: 96,
  });
  const snapshot = await open(desktop, doc);
  const layers = page.getByTestId('sidebar-tab-layers');
  const layer = (id: string) => page.locator('[data-layer-id="' + id + '"]');
  await layers.click();
  const original = await snapshot('orders-original');
  await layer('heading').locator('.layer-row').first().click();
  const scene = buildCanvasScene(original);
  const { x, y, width, height } = findSceneNodeBox(scene, 'heading')!.box;
  const stage = page.getByTestId('canvas-stage');
  const bounds = (await stage.boundingBox())!;
  const scale =
    parseFloat(await page.getByTestId('zoom-percentage').innerText()) / 100;
  await stage.dblclick({
    position: {
      x: bounds.width / 2 + (x + width / 2 - scene.width / 2) * scale,
      y: bounds.height / 2 + (y + height / 2 - scene.height / 2) * scale,
    },
  });
  const input = page.getByTestId('canvas-text-input');
  await expect(input).toHaveValue('客户管理');
  await input.fill('华东区客户');
  await input.press('Control+Enter');
  const before = await snapshot('orders-manual');
  expect(
    inspectLayout(before).elements.find((item) => item.id === 'heading')
      ?.element,
  ).toMatchObject({ textStyle: { content: '华东区客户' } });
  expect(before.children.at(-1)).toMatchObject({
    id: 'hidden',
    enabled: false,
  });
  const { turn, log, peak } = await liveTurn(page, 'orders', prompt);
  const after = await snapshot('orders-after');
  await expect(turn.getByRole('status')).toHaveText('已结束');
  const orders = addedPage(before, after);
  expect(orders.box.x).toBeGreaterThanOrEqual(1296);
  await layers.click();
  const added = layer(orders.element.id);
  await added.locator('.layer-row').first().click();
  await page.keyboard.press('Control+z');
  await expect(added).toHaveCount(0);
  expect(await snapshot('orders-undo')).toEqual(before);
  await page.keyboard.press('Control+Shift+z');
  await expect(added).toBeVisible();
  expect(await snapshot('orders-redo')).toEqual(after);
  await page.getByTestId('tab-close').press('Enter');
  await page
    .getByTestId('home-project')
    .filter({ hasText: '未命名.json' })
    .first()
    .click();
  await layers.click();
  await added.locator('.layer-row').first().click();
  expect(await snapshot('orders-reopen')).toEqual(after);
  const property = page.getByTestId('property-width');
  const editedWidth = orders.box.width + 32;
  await property.fill(String(editedWidth));
  await property.press('Enter');
  await layers.click();
  const edited = await snapshot('orders-edited');
  expect(edited.children).toEqual(
    after.children.map((item) =>
      item.id === orders.element.id ? { ...item, width: editedWidth } : item,
    ),
  );
  checkStyle(orders);
  checkOrderSections(after, orders);
  expect(peak).toBeGreaterThanOrEqual(2);
  checkDrawing(log);
});

test('M7 只改登录按钮颜色', async ({ desktop }) => {
  const { page } = desktop;
  const prompt = '只把登录按钮的底色改成蓝色 #2563EB。';
  await liveRequest('color', prompt);
  const snapshot = await open(desktop, {
    version: 2,
    variables: {},
    children: [
      {
        type: 'frame',
        id: 'login',
        name: '登录按钮',
        width: 240,
        height: 48,
        cornerRadius: 8,
        justifyContent: 'center',
        alignItems: 'center',
        fill: [{ type: 'color', color: '#16804F' }],
        children: [
          {
            type: 'text',
            id: 'caption',
            name: '登录文案',
            textStyle: { content: '登录', fontSize: 16 },
            fill: [{ type: 'color', color: '#FFFFFF' }],
          },
        ],
      },
    ],
  });
  const before = await snapshot('color-before');
  const { turn, log, peak } = await liveTurn(page, 'color', prompt);
  const after = await snapshot('color-after');
  await expect(turn.getByRole('status')).toHaveText('已结束');
  expect(peak).toBe(1);
  await expect(turn.getByTestId('agent-subtask')).toHaveCount(1);
  expect(
    log
      .filter((item) => item.name.includes('batch_design'))
      .map((item) => item.actor),
  ).toEqual([expect.stringContaining('协作者')]);
  const expected = structuredClone(before);
  expected.children[0].fill = [{ type: 'color', color: '#2563EB' }];
  expect(after).toEqual(expected);
  await page.getByTestId('sidebar-tab-layers').click();
  await page.keyboard.press('Control+z');
  expect(await snapshot('color-undo')).toEqual(before);
});

test('M7 空白稿创建首页', async ({ desktop }) => {
  const { page } = desktop;
  const prompt =
    '为青禾商贸画一张简洁的桌面首页，顶部有品牌导航，中间是欢迎标题和进入订单管理的按钮，底部有联系方式。' +
    (process.env.DESIGN_AI_SIMPLE_HOME === '1'
      ? '用白底、纯色文字和按钮，不需要插画、图片或其他装饰。'
      : '');
  await liveRequest('home', prompt);
  const snapshot = await open(desktop);
  const { turn, log } = await liveTurn(page, 'home', prompt);
  const after = await snapshot('home-after');
  await expect(turn.getByRole('status')).toHaveText('已结束');
  expect(after.children).toHaveLength(1);
  expect(after.children[0].type).toBe('frame');
  expect(JSON.stringify(after.children[0])).toContain('青禾商贸');
  expect(JSON.stringify(after.children[0])).toContain('订单');
  checkDrawing(log);

  await page.getByTestId('sidebar-tab-layers').click();
  await page.keyboard.press('Control+z');
  expect((await snapshot('home-undo')).children).toEqual([]);
  await page.keyboard.press('Control+Shift+z');
  expect(await snapshot('home-redo')).toEqual(after);
});
