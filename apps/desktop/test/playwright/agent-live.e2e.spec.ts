import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { expect, test } from './desktop';
import {
  buildCanvasScene,
  findSceneNodeBox,
} from '../../src/electron-render/canvas-scene';
import { ask, expandSubtasks, record, stop } from './agent-ui';

test.skip(
  process.env.DESIGN_AI_LIVE_CODEX !== '1',
  '需要本机 Codex 和已登录的模型服务',
);
test.setTimeout(20 * 60_000);
const capture = new WeakMap<Page, () => Promise<string>>();
async function evidence(page: Page, name: string) {
  const dir = process.env.DESIGN_AI_EVIDENCE;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.mouse.move(1, 1);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const image = await capture.get(page)!();
  expect(image.length).toBeGreaterThan(1000);
  await writeFile(path.join(dir, name + '.png'), Buffer.from(image, 'base64'));
}
test.beforeEach(async ({ desktop: { app, page } }) => {
  const window = await app.browserWindow(page);
  capture.set(page, () =>
    window.evaluate(async (win) =>
      (
        await win.webContents.capturePage(undefined, {
          stayHidden: true,
          stayAwake: true,
        })
      )
        .toPNG()
        .toString('base64'),
    ),
  );
  await window.evaluate((win) => {
    win.webContents.setBackgroundThrottling(false);
    win.hide();
  });
});

async function complete(
  page: Page,
  prompt: string,
  proof: string,
  changed = true,
) {
  await ask(page, prompt);
  await expect(stop(page)).toBeHidden({ timeout: 720_000 });
  await evidence(page, proof);
  await expect(
    page.getByRole('status').filter({ hasText: '已结束' }),
  ).toBeVisible();
  await expect(page.getByTestId('agent-turn').last()).toContainText(
    changed ? '设计稿已修改' : '设计稿无变化',
  );
  if (changed) await expandSubtasks(page.getByTestId('agent-turn').last());
  await expect(record(page)).toContainText(
    changed ? 'batch_design' : 'get_editor_state',
  );
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
}

test('真实查询当前稿顶层元素并获取规范', async ({ desktop: { page } }) => {
  await page.getByTestId('home-create').click();
  await complete(
    page,
    '请调用 design MCP 的 get_editor_state，回答这份设计稿有哪些顶层元素？再调用 get_schema 查询可用的操作类型。',
    '126-live',
    false,
  );
  await expect(record(page)).toContainText('get_schema');
  await expect(record(page)).toContainText(/没有|为空|空白|0\s*个|无顶层/);
  await expect(record(page)).toContainText(/insert|插入/);
});

const saved = async (dir: string, name = '未命名.json') =>
  JSON.parse(await readFile(path.join(dir, name), 'utf8'));
const layers = (page: Page) => page.getByTestId('sidebar-tab-layers').click();
const layer = (page: Page, id: string) =>
  page.locator('[data-layer-id="' + id + '"]');

test('真实 01 空白稿分批生成登录卡片，清空选区修改圆角', async ({
  desktop: { page, projectDir },
}) => {
  await page.getByTestId('home-create').click();
  await complete(
    page,
    '创建一个带标题和登录按钮的登录卡片。先单独提交名为登录卡片的白色画框，宽 320 高 180，圆角 16。再提交标题文字「欢迎回来」和蓝色登录按钮，按钮用画框包含文字「登录」。不需要其他元素。',
    '136-create',
  );
  expect(
    await record(page).getByText('batch_design', { exact: true }).count(),
  ).toBeGreaterThanOrEqual(2);
  const { children } = await saved(projectDir);
  expect(children).toHaveLength(1);
  const [card] = children;
  expect(card).toMatchObject({
    type: 'frame',
    cornerRadius: 16,
    width: 320,
    height: 180,
  });
  expect(card.children).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: 'text',
        textStyle: expect.objectContaining({ content: '欢迎回来' }),
      }),
      expect.objectContaining({
        type: 'frame',
        children: expect.arrayContaining([
          expect.objectContaining({
            textStyle: expect.objectContaining({ content: '登录' }),
          }),
        ]),
      }),
    ]),
  );
  await layers(page);
  await layer(page, card.id).locator('.layer-row').first().click();
  await expect(
    page.getByTestId('property-panel').locator('input[aria-label="宽度"]'),
  ).toBeEnabled();
  await page
    .getByTestId('canvas-stage')
    .click({ position: { x: 450, y: 155 } });
  await expect(
    page.locator('[data-layer-id][data-selected="true"]'),
  ).toHaveCount(0);
  await complete(page, '将登录卡片的圆角改为 12，其余不变。', '127-live');
  expect((await saved(projectDir)).children).toEqual([
    { ...card, cornerRadius: 12 },
  ]);
});

const color = (value: string) => [{ type: 'color', color: value }];

async function openLogin(app: ElectronApplication, page: Page, dir: string) {
  const file = path.join(dir, '登录.json');
  const card = {
    id: 'card',
    type: 'frame',
    name: '页面背景',
    layout: 'none',
    width: 320,
    height: 180,
    cornerRadius: 16,
    fill: color('#FFFFFF'),
    children: [
      {
        type: 'text',
        id: 'title',
        name: '标题',
        x: 24,
        y: 28,
        textStyle: { content: '欢迎回来', fontSize: 24 },
        fill: color('#172335'),
      },
      {
        type: 'frame',
        id: 'button',
        name: '登录按钮',
        x: 24,
        y: 108,
        width: 272,
        height: 48,
        layout: 'none',
        cornerRadius: 4,
        fill: color('#596474'),
        children: [
          {
            type: 'text',
            name: '按钮文字',
            id: 'caption',
            x: 118,
            y: 12,
            textStyle: { content: '登录', fontSize: 16 },
            fill: color('#FFFFFF'),
          },
        ],
      },
    ],
  };
  await mkdir(dir, { recursive: true });
  await writeFile(
    file,
    JSON.stringify({ version: 2, variables: {}, children: [card] }),
  );
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [filePath],
    });
  }, file);
  await page.getByTestId('home-empty').getByTestId('home-open').click();
  await expect(
    page.getByRole('tab', { name: '登录.json', selected: true }),
  ).toBeVisible();
  await layers(page);
  await expect(layer(page, 'button')).toBeVisible();
  return async () => (await saved(dir, '登录.json')).children[0];
}

test('真实 02 发送时选中按钮，再保留选区改变背景和标题', async ({
  desktop: { app, page, projectDir },
}) => {
  const read = await openLogin(app, page, projectDir);
  await layer(page, 'button').locator('.layer-row').first().click();
  await expect(layer(page, 'button')).toHaveAttribute('data-selected', 'true');
  await complete(
    page,
    '把登录按钮改成蓝色 #185ADB，圆角设为 12，文字改为提交。只改这三项。',
    '128-button',
  );
  const first = await read();
  expect(first).toMatchObject({
    fill: color('#FFFFFF'),
    children: [
      {
        id: 'title',
        fill: color('#172335'),
        textStyle: { content: '欢迎回来' },
      },
      {
        id: 'button',
        cornerRadius: 12,
        fill: color('#185ADB'),
        children: [{ id: 'caption', textStyle: { content: '提交' } }],
      },
    ],
  });
  await layers(page);
  await expect(layer(page, 'button')).toHaveAttribute('data-selected', 'true');
  await complete(
    page,
    '把页面背景改成黑色 #000000，标题改成白色 #FFFFFF。其余不变。',
    '128-background',
  );
  const second = await read();
  expect(second).toMatchObject({
    fill: color('#000000'),
    children: [{ id: 'title', fill: color('#FFFFFF') }, { id: 'button' }],
  });
  expect(second.children[1]).toEqual(first.children[1]);
});

test('真实 06 手动改标题后多批编辑，整轮撤销重做并保存重开', async ({
  desktop: { app, page, projectDir },
}) => {
  const read = await openLogin(app, page, projectDir);
  await layer(page, 'title').click();
  const canvas = page.getByTestId('canvas-stage');
  const box = await canvas.boundingBox();
  await canvas.dblclick({
    position: { x: box!.width / 2 - 124, y: box!.height / 2 - 50 },
  });
  const input = page.getByTestId('canvas-text-input');
  await expect(input).toHaveValue('欢迎回来');
  await input.fill('手动标题');
  await input.press('Control+Enter');
  await page.keyboard.press('Control+s');
  await expect.poll(read).toMatchObject({
    children: [
      { id: 'title', textStyle: { content: '手动标题' } },
      { id: 'button' },
    ],
  });
  const before = await read();
  await complete(
    page,
    '保留手动标题。分两次调用 batch_design，第一批把登录按钮的圆角改为 18，第二批将外层页面背景改成浅蓝色 #DAECFF。只修改这两项。',
    '131-edited',
  );
  expect(
    await record(page).getByText('batch_design', { exact: true }).count(),
  ).toBeGreaterThanOrEqual(2);
  const after = await read();
  expect(after).toMatchObject({
    fill: color('#DAECFF'),
    children: [{ textStyle: { content: '手动标题' } }, { cornerRadius: 18 }],
  });
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+s');
  await expect.poll(read).toEqual(before);
  await evidence(page, '131-undo');
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('Control+s');
  await expect.poll(read).toEqual(after);
  await page.getByTestId('tab-close').first().press('Enter');
  await expect(page.getByRole('tab', { name: '登录.json' })).toHaveCount(0);
  await page
    .getByTestId('home-project')
    .filter({ hasText: '登录.json' })
    .first()
    .click();
  await layers(page);
  await layer(page, 'title').click();
  await canvas.dblclick({
    position: { x: box!.width / 2 - 124, y: box!.height / 2 - 50 },
  });
  await expect(input).toHaveValue('手动标题');
  await input.press('Escape');
  await expect.poll(read).toEqual(after);
  await evidence(page, '131-reopen');
});

const createInStages =
  '分批创建一张名为登录卡片的画框，白色，320 × 180。第一批只提交空画框。返回后单独调用 snapshot_layout 测量宽度，再用另一批添加标题「旧轮标题」。';

async function stopAfterFrame(page: Page) {
  await ask(page, createInStages);
  await layers(page);
  const frame = page.locator('[data-layer-container="true"]').first();
  await expect(frame).toBeVisible({ timeout: 360_000 });
  await expect(stop(page)).toBeVisible();
  await stop(page).click();
  await expect(page.locator('[data-layer-id]')).toHaveCount(1);
  return frame;
}

test('真实 03 首批后停止并立即手动修改', async ({
  desktop: { page, projectDir },
}) => {
  await page.getByTestId('home-create').click();
  const frame = await stopAfterFrame(page);
  await frame.click();
  const width = page
    .getByTestId('property-panel')
    .locator('input[aria-label="宽度"]');
  await expect(width).toHaveValue('320');
  await width.fill('360');
  await width.press('Enter');
  await page.getByTestId('sidebar-tab-agent').click();
  await expect(record(page)).toContainText('已保留本轮已提交的修改');
  await page.keyboard.press('Control+s');
  await expect
    .poll(() => saved(projectDir))
    .toMatchObject({ children: [{ width: 360 }] });
  expect((await saved(projectDir)).children[0].children ?? []).toHaveLength(0);
  await evidence(page, '132-manual');
});

test('真实 04 停止后立即重发并保留新结果', async ({
  desktop: { page, projectDir },
}) => {
  await page.getByTestId('home-create').click();
  await stopAfterFrame(page);
  await complete(
    page,
    '只在已有登录卡片内新增一项标题文字「重新出发」，坐标 (24, 32)，字号 24，深蓝色。',
    '132-resend',
  );
  await expect(page.getByTestId('agent-turn').last()).not.toContainText(
    '旧轮标题',
  );
  expect((await saved(projectDir)).children).toMatchObject([
    { children: [{ textStyle: { content: '重新出发' } }] },
  ]);
});

test('真实 05 双稿并行，停止 A 后 B 继续提交', async ({
  desktop: { page, projectDir },
}) => {
  await page.getByTestId('home-create').click();
  await ask(page, createInStages);
  await expect(stop(page)).toBeVisible();
  await page.getByTestId('tab-create').click();
  const tabs = page.getByTestId('tab-bar').getByRole('tab');
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
  await ask(
    page,
    '在 B 稿中创建绿色卡片，宽 320 高 180，填充 #C8F5DF。先创建画框，再查询布局，然后分批创建标题文字「独立执行」，字号 24，坐标 (24, 28)。',
  );
  await expect(stop(page)).toBeVisible();
  await tabs.nth(1).click();
  await expect(record(page)).toContainText(createInStages);
  await expect(record(page)).not.toContainText('独立执行');
  await expect(
    page.getByRole('button', { name: /停止 内置 Agent 对/ }),
  ).toHaveCount(2);
  await evidence(page, '136-parallel');
  await stop(page).click();
  await tabs.nth(2).click();
  await expect(stop(page)).toBeVisible();
  await expect(record(page)).toContainText('在 B 稿');
  await expect(record(page)).not.toContainText('旧轮标题');
  await expect(stop(page)).toBeHidden({ timeout: 360_000 });
  await expect(record(page)).toContainText('设计稿已修改');
  await page.keyboard.press('Control+s');
  await expect
    .poll(() => saved(projectDir, '未命名-2.json'))
    .toMatchObject({
      children: [{ children: [{ textStyle: { content: '独立执行' } }] }],
    });
  await evidence(page, '136-b');
  await tabs.nth(1).click();
  await expect(
    page.getByRole('status').filter({ hasText: '已停止' }),
  ).toBeVisible();
  expect((await saved(projectDir)).children).toHaveLength(0);
});

test('M4 真实连续追问、属性恢复和重开', async ({
  desktop: { page, projectDir },
}) => {
  await page.getByTestId('home-create').click();
  type Item = {
    type: string;
    id: string;
    name?: string;
    textStyle?: { content: string };
    children?: Item[];
    fill?: { color?: string; stops?: { color: string }[] }[];
    cornerRadius?: number;
  };
  function flatten(items: Item[]): Item[] {
    return items.flatMap((item) => [item, ...flatten(item.children ?? [])]);
  }
  const create =
    '创建一个有标题和绿色登录按钮的登录页面。登录按钮初始圆角为 6。';
  await complete(page, create, '144-01-create');
  const original = await saved(projectDir);
  const items = flatten(original.children);
  const button =
    items.find(
      (item) =>
        item.type === 'frame' &&
        item.children?.some((child) =>
          /^\s*登\s*录\s*$/.test(child.textStyle?.content ?? ''),
        ),
    ) ??
    items.find(
      (item) => item.type !== 'text' && /登录按钮/.test(item.name ?? ''),
    );
  expect(button).toBeTruthy();
  const labels = items.filter(
    (item) => item.type === 'text' && !flatten([button!]).includes(item),
  );
  const title =
    labels.find(
      (item) =>
        /标题|欢迎/.test(item.name ?? '') && !/副标题/.test(item.name ?? ''),
    ) ??
    labels.sort(
      (a, b) =>
        findSceneNodeBox(buildCanvasScene(original), b.id)!.box.height -
        findSceneNodeBox(buildCanvasScene(original), a.id)!.box.height,
    )[0];
  expect(title).toBeTruthy();
  const inspect = async (step: string) => {
    const doc = await saved(projectDir);
    const nodes = flatten(doc.children);
    const frame = nodes.find((item) => item.id === button!.id)!;
    const caption = nodes.find((item) => item.id === title.id)!;
    const { width, height } = findSceneNodeBox(
      buildCanvasScene(doc),
      frame.id,
    )!.box;
    const value = {
      width,
      height,
      fill: frame.fill,
      radius: frame.cornerRadius,
      title: caption.textStyle?.content,
    };
    console.log(step, JSON.stringify(value));
    const dir = process.env.DESIGN_AI_EVIDENCE;
    if (dir)
      await writeFile(
        path.join(dir, step + '.json'),
        JSON.stringify(doc, null, 2),
      );
    return value;
  };
  function checkColor(fill: Item['fill'], channel: number) {
    const colors = fill!.flatMap(
      (item) => item.stops?.map((stop) => stop.color) ?? [item.color!],
    );
    expect(colors.length).toBeGreaterThan(0);
    for (const hex of colors) {
      expect(hex).toMatch(/^#[0-9a-f]{6,8}$/i);
      const rgb = [1, 3, 5].map((index) =>
        parseInt(hex.slice(index, index + 2), 16),
      );
      expect(rgb[channel]).toBeGreaterThan(
        Math.max(...rgb.filter((_, i) => i !== channel)),
      );
    }
  }
  const green = await inspect('144-01-create');
  checkColor(green.fill, 1);
  expect(green.radius).toBe(6);
  await complete(page, '把登录按钮改成蓝色', '144-02-blue');
  const blue = await inspect('144-02-blue');
  checkColor(blue.fill, 2);
  await layers(page);
  await layer(page, title.id).click();
  const scene = buildCanvasScene(await saved(projectDir));
  const { box } = findSceneNodeBox(scene, title.id)!;
  const stage = page.getByTestId('canvas-stage');
  const bounds = (await stage.boundingBox())!;
  const zoom = page.getByTestId('zoom-percentage');
  const fit = Math.min(
    (bounds.width - 40) / scene.width,
    (bounds.height - 90) / scene.height,
  );
  while (parseFloat(await zoom.innerText()) / 100 > Math.max(fit, 0.125)) {
    const previous = await zoom.innerText();
    await page.getByTestId('zoom-out').click();
    if ((await zoom.innerText()) === previous) break;
  }
  const scale = parseFloat(await zoom.innerText()) / 100;
  const position = {
    x: bounds.width / 2 + (box.x + box.width / 2 - scene.width / 2) * scale,
    y: bounds.height / 2 + (box.y + box.height / 2 - scene.height / 2) * scale,
  };
  await stage.dblclick({ position });
  const input = page.getByTestId('canvas-text-input');
  await expect(input).toHaveValue(title.textStyle!.content);
  const manual = '手动标题';
  await input.fill(manual);
  await input.press('Control+Enter');
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
  expect((await inspect('144-03-manual')).title).toEqual(manual);
  await evidence(page, '144-03-manual');
  await complete(page, '再大一点', '144-04-larger');
  const larger = await inspect('144-04-larger');
  expect(larger.title).toBe(manual);
  expect(larger.fill).toEqual(blue.fill);
  expect(larger.width * larger.height).toBeGreaterThan(
    blue.width * blue.height,
  );
  await complete(page, '颜色恢复成之前的', '144-05-restored');
  const restored = await inspect('144-05-restored');
  expect(restored).toEqual({ ...larger, fill: green.fill });
  await page.getByTestId('tab-close').first().press('Enter');
  await page
    .getByTestId('home-project')
    .filter({ hasText: '未命名.json' })
    .first()
    .click();
  await page.getByTestId('sidebar-tab-agent').click();
  await expect(page.getByTestId('agent-turn')).toHaveCount(4);
  await expect(stop(page)).toHaveCount(0);
  await expect(record(page)).toContainText(create);
  expect(restored.radius).toBe(6);
  await complete(page, '把它的圆角改为 12', '144-06-radius');
  expect(await inspect('144-06-radius')).toEqual({ ...restored, radius: 12 });
  await expect(page.getByTestId('agent-turn')).toHaveCount(5);
});
