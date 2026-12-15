import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DesignDocument, DesignElement } from '@design-ai/design-schema';
import type { ElectronApplication, Page } from '@playwright/test';
import {
  buildCanvasScene,
  findSceneNodeBox,
} from '../../src/electron-render/canvas-scene';
import { save } from './agent-design-ui';
import { ask, stop } from './agent-ui';
import { expect, test } from './desktop';

const samples = process.env.DESIGN_AI_SAMPLES;
test.skip(!samples, '需要已生成的原生稿和标注的元素 ID');
test.setTimeout(30 * 60_000);

interface Targets {
  crm: {
    file: string;
    title: string;
    add: string;
    list: string;
    company: string;
    rows: string[];
  };
  mobile: { file: string; option: string; buy: string };
  site: { file: string; title: string; action: string };
}

function flatten(items: DesignElement[]): DesignElement[] {
  return items.flatMap((item) => [
    item,
    ...(item.type === 'frame' ? flatten(item.children ?? []) : []),
  ]);
}

function element(doc: DesignDocument, id: string) {
  const item = flatten(doc.children).find((e) => e.id === id);
  if (!item) throw new Error('未找到元素 ' + id);
  return item;
}

function box(doc: DesignDocument, id: string) {
  return findSceneNodeBox(buildCanvasScene(doc), id)!.box;
}

async function open<T extends keyof Targets>(
  {
    app,
    page,
    projectDir,
  }: { app: ElectronApplication; page: Page; projectDir: string },
  scenario: T,
) {
  const targets: Targets = JSON.parse(
    await readFile(path.join(samples!, 'targets.json'), 'utf8'),
  );
  const ids = targets[scenario];
  await mkdir(process.env.DESIGN_AI_EVIDENCE!, { recursive: true });
  await mkdir(projectDir, { recursive: true });
  const file = path.join(projectDir, '未命名.json');
  await copyFile(path.join(samples!, ids.file), file);
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [filePath],
    });
  }, file);
  const window = await app.browserWindow(page);
  await window.evaluate((w) => {
    w.setBackgroundThrottling(false);
    w.setContentSize(2100, 1420);
  });
  await page.getByTestId('home-empty').getByTestId('home-open').click();
  const layers = page.getByTestId('sidebar-tab-layers');
  await layers.click();
  const snapshot = (step: string) =>
    save(page, projectDir, scenario + '-' + step);
  const before = await snapshot('original');
  async function select(id: string) {
    await layers.click();
    const layer = page.locator('[data-layer-id="' + id + '"]');
    await layer.locator('.layer-row').first().click();
    await expect(layer).toHaveAttribute('data-selected', 'true');
  }
  async function editText(
    doc: DesignDocument,
    id: string,
    value: string,
    step = 'edit-' + id,
  ) {
    const item = element(doc, id);
    if (item.type !== 'text') throw new Error('需要文字元素');
    await select(id);
    const stage = page.getByTestId('canvas-stage');
    const bounds = (await stage.boundingBox())!;
    const scene = buildCanvasScene(doc);
    const { x, y, width, height } = box(doc, id);
    const scale =
      parseFloat(await page.getByTestId('zoom-percentage').innerText()) / 100;
    await stage.dblclick({
      position: {
        x: bounds.width / 2 + (x + width / 2 - scene.width / 2) * scale,
        y: bounds.height / 2 + (y + height / 2 - scene.height / 2) * scale,
      },
    });
    const input = page.getByTestId('canvas-text-input');
    await expect(input).toHaveValue(item.textStyle.content);
    await input.fill(value);
    await input.press('Control+Enter');
    const updated = await snapshot(step);
    expect(element(updated, id)).toMatchObject({
      textStyle: { content: value },
    });
    return updated;
  }
  async function property(
    doc: DesignDocument,
    id: string,
    key: 'cornerRadius' | 'gap',
  ) {
    await select(id);
    const input = page.getByTestId('property-' + key);
    const value = Number(await input.inputValue()) + 2;
    await input.fill(String(value));
    await input.press('Enter');
    await layers.click();
    const updated = await snapshot(key);
    const expected = structuredClone(doc);
    Object.assign(element(expected, id), { [key]: value });
    expect(updated).toEqual(expected);
    return updated;
  }
  return { ids, before, snapshot, select, editText, property };
}

test('M5 手机规格换行后购买入口随内容下移', async ({ desktop }) => {
  const { ids, before, editText } = await open(desktop, 'mobile');
  const after = await editText(
    before,
    ids.option,
    '超大容量随行杯 · 适合长途通勤和户外徒步的轻量保温版 750 毫升',
  );
  expect(box(after, ids.option).height).toBeGreaterThan(
    box(before, ids.option).height,
  );
  const buy = box(after, ids.buy);
  const page = box(after, after.children[0].id);
  expect(buy.y).toBeGreaterThan(box(before, ids.buy).y);
  expect(buy.y + buy.height).toBeLessThanOrEqual(page.y + page.height);
});

test('M5 官网标题和主操作分别编辑', async ({ desktop }) => {
  const { ids, before, property, editText } = await open(desktop, 'site');
  const edited = await editText(before, ids.title, '跨时区，约在同一刻');
  expect(element(edited, ids.action)).toEqual(element(before, ids.action));
  await property(edited, ids.action, 'cornerRadius');
});

test('M5 独立修改记录、按钮和列表间距', async ({ desktop }) => {
  const { ids, before, property, editText } = await open(desktop, 'crm');
  const customer = await editText(before, ids.company, '海风设计');
  expect(element(customer, ids.add)).toEqual(element(before, ids.add));
  const button = await property(customer, ids.add, 'cornerRadius');
  await property(button, ids.list, 'gap');
});

test('M5 长客户名换行后下一条记录顺延，其他列保持对齐', async ({ desktop }) => {
  const { ids, before, editText } = await open(desktop, 'crm');
  const [, first, next] = ids.rows;
  const row = element(before, first);
  if (row.type !== 'frame') throw new Error('首条记录应为画框');
  expect(flatten([row]).map((item) => item.id)).toContain(ids.company);
  const after = await editText(
    before,
    ids.company,
    '杭州澜图科技有限公司华东区智能制造与供应链数字化解决方案事业部',
    'long-name',
  );
  expect(box(after, ids.company).height).toBeGreaterThan(
    box(before, ids.company).height,
  );
  const expanded = box(after, first);
  expect(expanded.height).toBeGreaterThan(box(before, first).height);
  expect(box(after, next).y).toBeGreaterThanOrEqual(
    expanded.y + expanded.height,
  );
  for (const cell of row.children ?? []) {
    expect(box(after, cell.id).x).toBe(box(before, cell.id).x);
  }
  const scene = buildCanvasScene(after);
  const page = box(after, after.children[0].id);
  for (const item of flatten(after.children)) {
    if (item.type !== 'text') continue;
    const text = findSceneNodeBox(scene, item.id)!.box;
    expect(text.y + text.height, item.name).toBeLessThanOrEqual(
      page.y + page.height,
    );
  }
});

test('M5 手改标题后在原列表加列，重开后继续只改原按钮', async ({ desktop }) => {
  test.skip(process.env.DESIGN_AI_LIVE_CODEX !== '1', '需要真实模型');
  const { page } = desktop;
  const { ids, before, snapshot, select, editText } = await open(
    desktop,
    'crm',
  );
  async function send(step: string, prompt: string, changed = true) {
    await ask(page, prompt);
    await expect(stop(page)).toBeHidden({ timeout: 900_000 });
    const turn = page.getByTestId('agent-turn').last();
    await writeFile(
      path.join(process.env.DESIGN_AI_EVIDENCE!, step + '.txt'),
      await turn.innerText(),
    );
    const doc = await snapshot(step);
    await expect(turn).toContainText(changed ? '设计稿已修改' : '设计稿无变化');
    await expect(turn.getByRole('status')).toHaveText('已结束');
    return doc;
  }
  const manual = await editText(before, ids.title, '华东区客户');
  expect(ids.rows.length).toBeGreaterThan(2);
  const rows = ids.rows.map((id) => element(manual, id));
  expect(JSON.stringify(rows)).not.toContain('负责人');
  const after = await send('column', '给客户列表增加一列负责人');
  const expected = structuredClone(manual);
  const positions = rows.map((row, index) => {
    const updated = element(after, row.id);
    if (row.type !== 'frame' || updated.type !== 'frame')
      throw new Error('记录应为独立画框');
    const old = flatten([row]);
    const current = flatten([updated]);
    for (const item of old) {
      const same = element(after, item.id);
      if (item.type === 'text')
        expect(same).toMatchObject({
          textStyle: { content: item.textStyle.content },
        });
    }
    const added = current.filter(
      (item) =>
        item.type === 'text' && !old.some((prev) => prev.id === item.id),
    );
    expect(added).toHaveLength(1);
    const field = added[0];
    if (field.type !== 'text') throw new Error('负责人应为独立文字');
    if (index === 0) expect(field.textStyle.content).toBe('负责人');
    else expect(field.textStyle.content.trim()).not.toBe('');
    Object.assign(element(expected, row.id), updated);
    return box(after, field.id).x;
  });
  expect(new Set(positions).size).toBe(1);
  expect(after).toEqual(expected);
  await page.keyboard.press('Control+z');
  expect(await snapshot('undo')).toEqual(manual);
  await page.keyboard.press('Control+Shift+z');
  expect(await snapshot('redo')).toEqual(after);
  await page.getByTestId('tab-close').first().press('Enter');
  await page
    .getByTestId('home-project')
    .filter({ hasText: '未命名.json' })
    .first()
    .click();
  await page.getByTestId('sidebar-tab-agent').click();
  await expect(page.getByTestId('agent-turn')).toHaveCount(1);
  expect(await snapshot('reopen')).toEqual(after);
  expect(
    await send('query', '新增客户按钮的圆角是多少？只查询。', false),
  ).toEqual(after);
  await select(ids.title);
  const radius = element(after, ids.add).cornerRadius === 13 ? 11 : 13;
  const edited = await send(
    'button',
    '仅把它的圆角改为 ' + radius + '，其他属性和元素不变。',
  );
  const final = structuredClone(after);
  element(final, ids.add).cornerRadius = radius;
  expect(edited).toEqual(final);
});
