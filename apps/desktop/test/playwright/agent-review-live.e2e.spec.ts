import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { parse } from 'smol-toml';
import { inspectLayout } from '@design-ai/editor-core';
import type { DesignDocument } from '@design-ai/design-schema';
import { ask, expandSubtasks, stop } from './agent-ui';
import { save } from './agent-design-ui';
import { expect, test } from './desktop';
import { m5Sample } from './m5-sample';

test.skip(process.env.DESIGN_AI_LIVE_CODEX !== '1', '需要已登录的本机 Codex');
test.setTimeout(20 * 60_000);
const prompts = {
  crm: '请检查并修复整个客户管理页的分页越界。保留全部客户数据、业务文案和标志，复查分页及最后一行。',
  mobile:
    '检查并修复整个手机商品页的规格文字可读性，保留业务原文、品牌构图和购买入口。复查实际换行。',
  controls:
    '检查并修复整个订单页，找出购买按钮被浮层遮住、标题截断和列表对齐问题。左上叠放的标志、右侧有意溢出并裁剪的装饰和零宽描边请保留。不要改业务文案。',
};
const fill = (color: string) => [{ type: 'color', color }];
function controls() {
  const text = { type: 'text', fill: fill('#17253E') };
  const box = { type: 'rectangle', fill: fill('#1560DE') };
  return JSON.stringify({
    version: 2,
    variables: {},
    children: [
      {
        type: 'frame',
        id: 'page',
        name: '订单页',
        layout: 'none',
        clip: true,
        width: 540,
        height: 480,
        fill: fill('#FFFFFF'),
        children: [
          {
            ...box,
            id: 'brand1',
            name: '品牌左环',
            x: 26,
            y: 24,
            type: 'ellipse',
            width: 36,
            height: 36,
          },
          {
            ...box,
            id: 'brand2',
            name: '品牌右环',
            x: 46,
            y: 24,
            type: 'ellipse',
            width: 36,
            height: 36,
            opacity: 0.6,
          },
          {
            ...box,
            id: 'decor',
            name: '右上装饰',
            x: 448,
            y: -50,
            width: 160,
            height: 160,
            type: 'ellipse',
            fill: fill('#E6F0FF'),
          },
          {
            ...box,
            id: 'rule',
            name: '竖分隔线',
            x: 300,
            y: 168,
            width: 0,
            height: 124,
            stroke: { width: 2, alignment: 'center', fill: fill('#A0B1CA') },
          },
          {
            ...text,
            id: 'title',
            name: '标题',
            x: 26,
            y: 91,
            clip: true,
            textStyle: {
              content: '请核对订单和收货地址',
              textGrowth: 'fixed-width-height',
              width: 128,
              height: 32,
              fontSize: 24,
            },
          },
          ...['商品金额', '运费', '实付金额'].map((content, i) => ({
            ...text,
            id: 'row' + i,
            name: content,
            x: i === 1 ? 87 : 26,
            y: 166 + i * 48,
            textStyle: { content, fontSize: 18 },
          })),
          {
            ...box,
            id: 'button',
            name: '购买按钮',
            x: 26,
            y: 374,
            width: 488,
            height: 62,
            cornerRadius: 12,
          },
          {
            ...text,
            id: 'buy',
            name: '购买文案',
            x: 226,
            y: 391,
            textStyle: { content: '立即购买', fontSize: 21 },
            fill: fill('#FFFFFF'),
          },
          {
            ...box,
            id: 'overlay',
            name: '优惠浮层',
            x: 254,
            y: 376,
            width: 170,
            height: 58,
            cornerRadius: 12,
            fill: fill('#FFA946'),
          },
        ],
      },
    ],
  });
}

function texts(document: DesignDocument) {
  return inspectLayout(document)
    .elements.flatMap(({ element }) =>
      element.type === 'text' ? [element.textStyle.content] : [],
    )
    .sort();
}

for (const scenario of ['crm', 'mobile', 'controls'] as const) {
  test(
    'M6 真实检查与修复 ' + scenario,
    async ({ desktop: { app, page, projectDir } }) => {
      const dir = process.env.DESIGN_AI_EVIDENCE!;
      const prompt = prompts[scenario];
      await mkdir(dir, { recursive: true });
      await mkdir(projectDir, { recursive: true });
      const config = parse(
        await readFile(
          path.join(
            process.env.CODEX_HOME || path.join(homedir(), '.codex'),
            'config.toml',
          ),
          'utf8',
        ),
      );
      const file = path.join(projectDir, '未命名.json');
      const raw =
        scenario === 'controls' ? controls() : await m5Sample(scenario);
      await writeFile(file, raw);
      await writeFile(
        path.join(dir, scenario + '.request.json'),
        JSON.stringify(
          {
            prompt,
            model: config.model,
            effort: config.model_reasoning_effort,
          },
          null,
          2,
        ),
        { flag: 'wx' },
      );
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [filePath],
        });
      }, file);
      const win = await app.browserWindow(page);
      await win.evaluate((w) => {
        w.setBackgroundThrottling(false);
        w.setContentSize(2050, 1340);
        w.blur();
      });
      await page.getByTestId('home-empty').getByTestId('home-open').click();
      await expect(page.getByTestId('canvas-stage')).toBeVisible();
      const before = await save(page, projectDir, scenario + '-before');
      await ask(page, prompt);
      await expect(stop(page)).toBeVisible();
      await expect(stop(page)).toBeHidden({ timeout: 900_000 });
      const turn = page.getByTestId('agent-turn').last();
      await expandSubtasks(turn);
      await writeFile(
        path.join(dir, scenario + '.txt'),
        await turn.innerText(),
      );
      const after = await save(page, projectDir, scenario + '-after');
      const log = [];
      for (const tool of await turn.getByTestId('agent-tool').all()) {
        const name = await tool.innerText();
        if (
          !/review_checkpoint|inspect_layout|get_screenshot|batch_design/.test(
            name,
          )
        )
          continue;
        await tool.click();
        const detail = turn.getByTestId('agent-tool-detail');
        await expect(detail).toBeVisible();
        log.push({
          name,
          details: await detail.locator('pre').allTextContents(),
        });
        await tool.click();
        await expect(detail).toHaveCount(0);
      }
      await writeFile(
        path.join(dir, scenario + '.tools.json'),
        JSON.stringify(log, null, 2),
      );
      await expect(turn.getByRole('status')).toHaveText('已结束');
      await expect(turn.getByRole('note')).toContainText(/复查确认 [1-9]/);
      expect(texts(after)).toEqual(texts(before));
      const { elements, findings } = inspectLayout(after);
      const item = (id: string) => elements.find((e) => e.id === id)!;
      if (scenario === 'crm') {
        expect(
          findings.filter(
            (f) =>
              f.type === 'overflow' &&
              f.containerId === 'frame-1' &&
              f.elementId.startsWith('text-'),
          ),
        ).toEqual([]);
        expect(
          item('text-33').bounds.y + item('text-33').bounds.height,
        ).toBeLessThanOrEqual(item('frame-1').bounds.height + 0.001);
      } else if (scenario === 'mobile') {
        expect(item('text-20').bounds.width).toBeGreaterThan(56);
        expect(item('text-20').bounds.height).toBeLessThan(156.8);
        expect(item('text-12').bounds.y).toBeGreaterThan(
          item('text-20').bounds.y,
        );
        for (const id of ['text-3', 'text-4'])
          expect(item(id).element).toEqual(
            inspectLayout(before).elements.find((e) => e.id === id)?.element,
          );
      } else {
        for (const id of ['brand1', 'brand2', 'decor', 'rule'])
          expect(item(id).element).toEqual(
            inspectLayout(before).elements.find((e) => e.id === id)?.element,
          );
        expect(item('row1').bounds.x).toBe(item('row0').bounds.x);
        expect(
          findings.filter(
            (f) =>
              (f.elementId === 'buy' && f.relatedIds.includes('overlay')) ||
              (f.elementId === 'title' && f.type === 'text_overflow'),
          ),
        ).toEqual([]);
      }
      await page.getByTestId('tab-close').press('Enter');
      await page
        .getByTestId('home-project')
        .filter({ hasText: '未命名.json' })
        .first()
        .click();
      await page.getByTestId('sidebar-tab-layers').click();
      await expect(
        page.locator('[data-layer-id="' + after.children[0].id + '"]'),
      ).toBeVisible();
      expect(await save(page, projectDir, scenario + '-reopen')).toEqual(after);
    },
  );
}
