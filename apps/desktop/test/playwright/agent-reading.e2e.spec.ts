import type { ElectronApplication, Page } from '@playwright/test';
import { test } from './agent-client';
import { evidence, record, stop } from './agent-ui';
import { expect } from './desktop';

const input = (page: Page) => page.getByRole('textbox', { name: '设计提示词' });
const atEnd = (page: Page) =>
  record(page).evaluate(
    (element) =>
      element.scrollHeight - element.clientHeight - element.scrollTop < 2,
  );
const readTop = (page: Page) =>
  record(page).evaluate((element) => element.scrollTop);

async function copied(app: ElectronApplication, expected: string) {
  await expect
    .poll(() =>
      app.evaluate(
        async ({ clipboard }, text) =>
          (await clipboard.readText()).replaceAll('\r\n', '\n') === text,
        expected,
      ),
    )
    .toBe(true);
}

test('图层输入中文组词、八行上限、换行和快捷键，运行中预写不误发', async ({
  desktop: { page },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  await page.getByTestId('sidebar-tab-layers').click();
  await page.getByTestId('tool-frame').click();
  await expect(
    page.getByTestId('canvas-stage').locator('canvas').first(),
  ).toBeVisible();
  await page.mouse.move(500, 280);
  await page.mouse.down();
  await page.mouse.move(700, 420, { steps: 10 });
  await page.mouse.up();
  const frame = page.locator('[data-layer-container="true"]');
  await expect(frame).toHaveAttribute('data-selected', 'true');
  const field = input(page);
  await field.fill('先检查尺寸');
  await field.press('Shift+Enter');
  await page.keyboard.insertText('再优化层次');
  await expect(field).toHaveValue('先检查尺寸\n再优化层次');
  await field.dispatchEvent('compositionstart');
  await field.dispatchEvent('keydown', {
    key: 'Enter',
    code: 'Enter',
    isComposing: true,
  });
  await field.dispatchEvent('compositionend');
  await expect(field).toHaveValue('先检查尺寸\n再优化层次');
  await expect(stop(page)).toHaveCount(0);
  await field.press('=');
  await expect(page.getByTestId('zoom-percentage')).toHaveText('100%');
  await field.press('Control+z');
  await field.press('Delete');
  await expect(frame).toHaveAttribute('data-selected', 'true');
  await expect(page.getByRole('button', { name: '加速 6 倍' })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: '使用本地 Codex 配置' }),
  ).toBeDisabled();
  const limit = page.getByRole('combobox', { name: '协作者人数上限' });
  await expect(limit).toHaveValue('5');
  await limit.selectOption('4');
  const lines = [
    '调整登录按钮',
    '保留标题',
    '背景不变',
    '放大文字',
    '使用蓝色',
    '检查宽度',
    '检查高度',
    '检查圆角',
    '最后核对画框',
  ];
  for (const count of [4, 8, 9]) {
    await field.fill(lines.slice(0, count).join('\n'));
    const { height, scroll, line } = await field.evaluate((element) => ({
      height: element.clientHeight,
      scroll: element.scrollHeight,
      line: parseFloat(getComputedStyle(element).lineHeight),
    }));
    expect(height).toBe(Math.min(count, 8) * line);
    expect(scroll > height).toBe(count > 8);
  }
  await evidence(page, '140-input');
  const opacity = page.getByLabel('不透明度', { exact: true });
  await opacity.fill('130');
  await page.getByRole('button', { name: '发送提示词' }).click();
  await expect(page.getByTestId('input-notice')).toContainText('输入无效');
  await expect(page.getByTestId('sidebar-tab-layers')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(opacity).toHaveValue('130');
  await expect(field).toHaveValue(lines.join('\n'));
  await expect(limit).toHaveValue('4');
  await expect(stop(page)).toHaveCount(0);
  await evidence(page, '148-refused');
  await opacity.fill('80');
  const round = await agent.start(page, lines.join('\n'), true);
  expect(round.prompt).toMatch(/"collaboratorLimit"\s*:\s*4\b/);
  await expect(field).toHaveValue('');
  await expect(page.getByTestId('sidebar-tab-agent')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await field.fill('下一条需求');
  await field.press('Enter');
  await expect(stop(page)).toBeVisible();
  expect(await round.read()).toMatchObject({
    topLevelElements: [{ type: 'frame' }],
  });
  await stop(page).click();
  await expect(record(page)).toContainText('已停止');
  await expect(field).toHaveValue('下一条需求');
  await expect(record(page).getByRole('article')).toHaveCount(1);
  await expect.poll(round.status).toBe(401);
  await evidence(page, '140-draft');
});

test('公开回复安全排版与键盘复制，向上阅读、切稿与回到最新', async ({
  desktop: { page, app },
  agent,
}) => {
  const requested: string[] = [];
  await page.route('https://example.invalid/**', (route) => {
    requested.push(route.request().url());
    return route.abort();
  });
  await page.getByTestId('home-create').click();
  const prompt = '# 登录页 **原样显示**';
  const round = await agent.start(page, prompt);
  const history = record(page);
  await round.read();
  const markdown = [
    '# 登录页',
    '',
    '- **按钮** 使用 `#185ADB`',
    '- 保留标题',
    '',
    '```json',
    '{"cornerRadius": 12}',
    '```',
    '',
    '| 元素 | 宽度 | 圆角 |',
    '|---|---|---|',
    '| 登录按钮 | 160 | 12 |',
    '',
    '<img src="https://example.invalid/raw.png">',
    '',
    '![示意图](https://example.invalid/image.png)',
  ].join('\n');
  round.message(markdown);
  await expect(history.getByText(prompt, { exact: true })).toBeVisible();
  await expect(history.getByRole('heading', { name: '登录页' })).toBeVisible();
  await expect(history.getByRole('listitem')).toHaveCount(2);
  await expect(history.locator('strong')).toHaveText('按钮');
  await expect(history.locator('li code')).toHaveText('#185ADB');
  await expect(history.locator('pre code')).toHaveText('{"cornerRadius": 12}');
  await expect(history.getByRole('cell', { name: '登录按钮' })).toBeVisible();
  await expect(history.locator('img')).toHaveCount(0);
  await input(page).fill('先保留这条草稿');
  await history.getByText(prompt, { exact: true }).hover();
  await history.getByRole('button', { name: '复制需求' }).click();
  await copied(app, prompt);
  const copy = history.getByRole('button', { name: '复制回复' });
  await copy.focus();
  await copy.press('Enter');
  await copied(app, markdown);
  await expect(input(page)).toHaveValue('先保留这条草稿');
  await expect(history.getByRole('article')).toHaveCount(1);
  await evidence(page, '141-markdown');
  const long = '详'.repeat(400);
  round.message(
    [
      '## 核对明细',
      '',
      long,
      '',
      '```',
      long,
      '```',
      '',
      '| 内容 | 结果 |',
      '|---|---|',
      '| ' + long + ' | 一致 |',
    ].join('\n'),
  );
  await expect(
    history.getByRole('heading', { name: '核对明细' }),
  ).toBeAttached();
  await expect.poll(() => atEnd(page)).toBe(true);
  expect(
    await history.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await expect(input(page)).toBeInViewport();
  await history.press('Home');
  await expect.poll(() => readTop(page)).toBe(0);
  await history.getByTestId('agent-tool').click();
  await expect(history.getByTestId('agent-tool-detail')).toContainText('参数');
  expect(await readTop(page)).toBe(0);
  round.message('正在核对按钮');
  const jump = page.getByRole('button', { name: '回到最新' });
  await expect(jump).toBeVisible();
  expect(await readTop(page)).toBe(0);
  await evidence(page, '139-reading');
  await page.getByTestId('tab-create').click();
  await expect(history).not.toContainText(prompt);
  await page.getByRole('tab', { name: '未命名.json', exact: true }).click();
  await expect(history).toContainText(prompt);
  await expect(jump).toBeVisible();
  expect(await readTop(page)).toBe(0);
  await jump.click();
  await expect.poll(() => atEnd(page)).toBe(true);
  await expect(jump).toHaveCount(0);
  round.message('核对完成');
  round.finish('核对完成');
  await expect(stop(page)).toBeHidden();
  await expect(history.getByText('核对完成', { exact: true })).toHaveCount(1);
  await expect.poll(() => atEnd(page)).toBe(true);
  await expect(input(page)).toHaveValue('先保留这条草稿');
  expect(requested).toEqual([]);
});

test('重启后上翻历史保持阅读位置，早期需求完整可复制，追问只带最近记录', async ({
  desktop,
  agent,
}) => {
  test.setTimeout(180_000);
  const { page } = desktop;
  await page.getByTestId('home-create').click();
  const prompts = Array.from(
    { length: 22 },
    (_, i) => '检查第 ' + (i + 1) + ' 组按钮',
  );
  prompts[0] += '，保留原色'.repeat(440);
  for (const [i, prompt] of prompts.entries()) {
    const round = await agent.start(page, prompt);
    if (i === 1) expect(round.prompt).not.toContain(prompts[0]);
    if (i === prompts.length - 1) {
      expect(round.prompt).toContain(prompts[i - 1]);
      expect(round.prompt).not.toContain(prompts[i - 11]);
    }
    round.finish('第 ' + (i + 1) + ' 组已核对');
    await expect(stop(page)).toBeHidden();
    await expect(record(page).getByRole('article').last()).toContainText(
      '设计稿无变化',
    );
  }
  await record(page).press('Home');
  await expect.poll(() => readTop(page)).toBe(0);
  const first = record(page).getByText(prompts[0], { exact: true });
  await expect(first).toBeInViewport();
  await page.getByRole('button', { name: '新建对话', exact: true }).click();
  const title = page.getByTestId('agent-title');
  await expect(title).toHaveText('新对话');
  await title.click();
  await page.getByRole('button', { name: /^检查第 1 组按钮/ }).click();
  await expect(first).toBeInViewport();
  await expect(record(page).getByRole('article')).toHaveCount(prompts.length);
  await input(page).fill('重启后保留这条草稿');
  const reopened = await desktop.restart();
  const history = record(reopened);
  await expect(input(reopened)).toHaveValue('重启后保留这条草稿');
  await expect(stop(reopened)).toHaveCount(0);
  const articles = history.getByRole('article');
  const earlier = history.getByRole('button', { name: '加载更早的消息' });
  await expect(earlier).toBeAttached();
  await history.press('Home');
  await expect.poll(() => readTop(reopened)).toBe(0);
  const before = await articles.count();
  expect(before).toBeLessThan(prompts.length);
  const anchor = history.getByText(prompts[prompts.length - before], {
    exact: true,
  });
  const y = (await anchor.boundingBox())!.y;
  await earlier.click();
  await expect(articles).toHaveCount(prompts.length);
  await expect.poll(async () => (await anchor.boundingBox())!.y).toBe(y);
  await expect(earlier).toHaveCount(0);
  for (const [i, prompt] of prompts.entries()) {
    await expect(articles.nth(i)).toContainText(prompt);
    await expect(articles.nth(i)).toContainText('第 ' + (i + 1) + ' 组已核对');
  }
  await evidence(reopened, '143-history');
  await articles.first().getByRole('button', { name: '复制需求' }).click();
  await copied(desktop.app, prompts[0]);
  await expect(input(reopened)).toHaveValue('重启后保留这条草稿');
  await expect(articles).toHaveCount(prompts.length);
});
