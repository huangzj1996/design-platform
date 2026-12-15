import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  layoutDesignDocument,
  type DesignDocument,
  type LayoutNode,
} from '@design-ai/design-schema';
import { save as saveDesign } from './agent-design-ui';
import { ask, stop } from './agent-ui';
import { customers } from './customer-page';
import { expect, test } from './desktop';

test.skip(
  process.env.DESIGN_AI_LIVE_CODEX !== '1',
  '需要本机 Codex 和已登录的模型服务',
);
test.setTimeout(40 * 60_000);

function addedPage(before: DesignDocument, after: DesignDocument) {
  const ids = new Set(before.children.map((element) => element.id));
  const existing = after.children.filter((element) => ids.has(element.id));
  expect({ ...after, children: existing }).toEqual(before);
  expect(after.children).toHaveLength(before.children.length + 1);
  const { roots } = layoutDesignDocument(after);
  const added = roots.find((node) => !ids.has(node.element.id))!;
  expect(added?.element.type).toBe('frame');
  const page = added.box;
  for (const { element, box } of roots) {
    if (!ids.has(element.id)) continue;
    expect(
      page.x >= box.x + box.width ||
        page.y >= box.y + box.height ||
        box.x >= page.x + page.width ||
        box.y >= page.y + page.height,
      '新增页覆盖了' + element.name,
    ).toBe(true);
  }
  return added;
}

function visible(node: LayoutNode): LayoutNode[] {
  return [node, ...node.children.flatMap(visible)];
}

function checkStyle(orders: LayoutNode) {
  const nodes = visible(orders);
  const navigation = nodes.find(
    ({ box, element }) =>
      element.type === 'frame' &&
      box.height === 72 &&
      element.gap === 28 &&
      element.fill?.some((f) => f.type === 'color' && f.color === '$brand'),
  );
  expect(navigation, '沿用公共导航的高度、间距和品牌色绑定').toBeDefined();
  const labels = visible(navigation!).flatMap(({ element }) =>
    element.type === 'text' ? [element.textStyle] : [],
  );
  expect(labels).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ content: '青禾商贸', fontSize: 22 }),
      expect.objectContaining({ content: '客户管理', fontSize: 16 }),
      expect.objectContaining({ content: '订单管理', fontSize: 16 }),
    ]),
  );
  expect(nodes.some(({ element }) => element.cornerRadius === '$radius')).toBe(
    true,
  );
  expect(
    nodes.some(
      ({ element }) =>
        element.type === 'text' &&
        /订单号|订单编号|金额|实付|发货|收款/.test(element.textStyle.content),
    ),
  ).toBe(true);
}

test('M5 同稿新增订单页、继承最新样式、指定不同版本并澄清参考页', async ({
  desktop: { app, page, projectDir },
}, info) => {
  const file = path.join(projectDir, '商贸后台.json');
  const dir = process.env.DESIGN_AI_EVIDENCE ?? info.outputDir;
  await mkdir(dir, { recursive: true });
  await mkdir(projectDir, { recursive: true });
  await writeFile(file, JSON.stringify(customers));
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [filePath],
    });
  }, file);
  const window = await app.browserWindow(page);
  await window.evaluate((win) => {
    win.webContents.setBackgroundThrottling(false);
    win.setContentSize(2100, 1420);
  });
  await page.getByTestId('home-empty').getByTestId('home-open').click();
  const layers = page.getByTestId('sidebar-tab-layers');
  const width = page.getByTestId('property-width');
  const layer = (id: string) => page.locator('[data-layer-id="' + id + '"]');

  async function select(id: string) {
    await layers.click();
    await layer(id).locator('.layer-row').first().click();
    await expect(layer(id)).toHaveAttribute('data-selected', 'true');
  }

  const save = (step: string) =>
    saveDesign(page, projectDir, '156-' + step, '商贸后台.json', dir);

  async function send(step: string, prompt: string, changed = true) {
    await ask(page, prompt);
    await expect(stop(page)).toBeHidden({ timeout: 720_000 });
    const turn = page.getByTestId('agent-turn').last();
    const doc = await save(step);
    await writeFile(
      path.join(dir, '156-' + step + '.txt'),
      await turn.innerText(),
    );
    await expect(turn.getByRole('status')).toHaveText('已结束');
    await expect(turn).toContainText(changed ? '设计稿已修改' : '设计稿无变化');
    return doc;
  }

  await select('customers');
  await expect(width).toHaveValue('1040');
  await width.fill('1088');
  await width.press('Enter');
  await layers.click();
  const before = await save('01-manual');
  expect(before.children[0]).toMatchObject({ id: 'customers', width: 1088 });
  const after = await send('02-orders', '再做一页订单管理');
  const orders = addedPage(before, after);
  expect(orders.box).toMatchObject({ width: 1088, height: 768 });
  checkStyle(orders);
  await select(orders.element.id);
  await expect(width).toHaveValue('1088');
  await page.keyboard.press('Control+z');
  await expect(layer(orders.element.id)).toHaveCount(0);
  expect(await save('03-undo')).toEqual(before);
  await page.keyboard.press('Control+Shift+z');
  await expect(layer(orders.element.id)).toBeVisible();
  expect(await save('04-redo')).toEqual(after);

  await page.getByTestId('tab-close').first().press('Enter');
  const recent = page.getByTestId('home-project');
  await expect(recent).toHaveAttribute('data-file-path', file);
  await recent.click();
  await select('customers');
  await expect(width).toHaveValue('1088');
  await expect(layer('swatch')).toBeVisible();
  await select(orders.element.id);
  await expect(width).toHaveValue('1088');
  expect(await save('05-reopened')).toEqual(after);
  await width.fill('1104');
  await width.press('Enter');
  await layers.click();
  const edited = await save('06-edited');
  expect(edited.children).toEqual(
    after.children.map((element) =>
      element.id === orders.element.id ? { ...element, width: 1104 } : element,
    ),
  );

  const alternate = await send(
    '07-dark',
    '再新增一版平板订单管理页，宽 768 高 1024，深色风格，页面画框底色为 #101828。',
  );
  const tablet = addedPage(edited, alternate);
  expect(tablet.box).toMatchObject({ width: 768, height: 1024 });
  expect(tablet.element.fill).toContainEqual(
    expect.objectContaining({ type: 'color', color: '#101828' }),
  );
  await page.getByRole('button', { name: '新建对话', exact: true }).click();
  await expect(page.getByTestId('agent-turn')).toHaveCount(0);
  const clarified = await send(
    '08-clarify',
    '从现有两版订单管理页中沿用我选定的那一版，给它新增一个订单详情页，风格和尺寸必须跟那一版一致。',
    false,
  );
  expect(clarified).toEqual(alternate);
});
