import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { parse } from 'smol-toml';

import { save } from './agent-design-ui';
import { ask, record, stop } from './agent-ui';
import { expect, test } from './desktop';

test.skip(process.env.DESIGN_AI_LIVE_CODEX !== '1', '需要真实模型');
test.setTimeout(35 * 60_000);

const scenarios = {
  crm: '帮我设计一个 CRM 客户管理页面。',
  mobile: '为一款可选容量和颜色的随行杯设计手机端商品详情页。',
  site: '为帮助跨时区团队找共同空档的排班产品设计官网首页。',
};
const arm = process.env.DESIGN_AI_WITHOUT_DESIGN === '1' ? 'control' : 'design';

const extra = process.env.DESIGN_AI_EXTRA_PROMPT;
const requests = extra ? { extra } : scenarios;

test(
  extra ? 'M5 页面生成 extra' : 'M5 页面生成 crm mobile site',
  async ({ desktop: { app, page, projectDir } }) => {
    const win = await app.browserWindow(page);
    await win.evaluate((w) => {
      w.setBackgroundThrottling(false);
      w.setContentSize(2100, 1420);
    });
    const dir = process.env.DESIGN_AI_EVIDENCE;
    if (!dir) throw new Error('请设置 DESIGN_AI_EVIDENCE，保留原始结果');
    await mkdir(dir, { recursive: true });
    const home = process.env.CODEX_HOME || path.join(homedir(), '.codex');
    const config = parse(
      await readFile(path.join(home, 'config.toml'), 'utf8'),
    );
    const hash = async (file: string) =>
      createHash('sha256')
        .update(
          await readFile(
            path.resolve(__dirname, '../../out/playwright/build', file),
          ),
        )
        .digest('hex');
    const build = {
      arm,
      model: config.model,
      effort: config.model_reasoning_effort,
      main: await hash('main.cjs'),
      guide: arm === 'design' ? await hash('design/SKILL.md') : null,
    };
    const drafts = Object.entries(requests).map(
      ([scenario, prompt], index) => ({
        name: scenario + '-' + arm,
        prompt,
        file: index === 0 ? '未命名.json' : '未命名-' + (index + 1) + '.json',
      }),
    );
    const tabs = page.getByTestId('tab-bar').getByRole('tab');
    for (const [index, { name, prompt }] of drafts.entries()) {
      await writeFile(
        path.join(dir, name + '.request.json'),
        JSON.stringify({ prompt, ...build }, null, 2),
        { flag: 'wx' },
      );
      await page
        .getByTestId(index === 0 ? 'home-create' : 'tab-create')
        .click();
      await expect(tabs.nth(index + 1)).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page.getByTestId('agent-turn')).toHaveCount(0);
      await ask(page, prompt);
      await expect(stop(page)).toBeVisible();
    }
    const failures: unknown[] = [];
    for (const [index, { name, prompt, file }] of drafts.entries()) {
      await test
        .step(name, async () => {
          await tabs.nth(index + 1).click();
          await page.getByTestId('sidebar-tab-agent').click();
          await expect(record(page)).toContainText(prompt);
          await expect(stop(page)).toBeHidden({ timeout: 25 * 60_000 });
          await writeFile(
            path.join(dir, name + '.txt'),
            await record(page).innerText(),
          );
          const doc = await save(page, projectDir, name, file);
          await expect(
            page.getByRole('status').filter({ hasText: '已结束' }),
          ).toBeVisible();
          await expect(page.getByTestId('agent-turn').last()).toContainText(
            '设计稿已修改',
          );
          expect(doc.children).toHaveLength(1);
          expect(doc.children[0].type).toBe('frame');
        })
        .catch((error: unknown) => failures.push(error));
    }
    for (const [index, { file, name }] of [...drafts.entries()].reverse()) {
      await test
        .step(name + ' 重开', async () => {
          await page.getByTestId('tab-close').nth(index).press('Enter');
          await page.getByRole('tab', { name: '主页' }).click();
          await page
            .getByTestId('home-project')
            .filter({ hasText: file })
            .first()
            .click();
          await page.getByTestId('sidebar-tab-layers').click();
          const doc = JSON.parse(
            await readFile(path.join(dir, name + '.json'), 'utf8'),
          );
          await expect(
            page.locator('[data-layer-id="' + doc.children[0].id + '"]'),
          ).toBeVisible();
          expect(await save(page, projectDir, name + '-reopen', file)).toEqual(
            doc,
          );
        })
        .catch((error: unknown) => failures.push(error));
    }
    if (failures.length)
      throw new AggregateError(failures, '页面生成或重开验收失败');
  },
);
