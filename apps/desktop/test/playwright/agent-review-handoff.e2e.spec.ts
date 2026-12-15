import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DesignDocument, LayoutBox } from '@design-ai/design-schema';
import { inspectLayout, type LayoutFinding } from '@design-ai/editor-core';
import type { Page } from '@playwright/test';
import {
  buildCanvasScene,
  findSceneNodeBox,
} from '../../src/electron-render/canvas-scene';
import { test, type Round } from './agent-client';
import { save } from './agent-design-ui';
import { evidence, stop } from './agent-ui';
import { expect } from './desktop';
import { decodePng } from './png-canvas';

const rows = [
  ['客户名称', '跟进状态', '负责人'],
  ['东亭食品供应链管理服务有限公司', '洽谈中', '陈楠'],
  ['海棠仓储', '已签约', '李彤'],
];
const fill = (color: string) => [{ type: 'color' as const, color }];
const insert = (ref: string, parentId: string | null, element: object) => ({
  type: 'insert',
  ref,
  parentId,
  element,
});
function label(
  content: string,
  width?: number | 'fill_container',
  fontSize = 16,
) {
  return {
    type: 'text' as const,
    name: content,
    fill: fill('#183531'),
    textStyle: {
      content,
      fontSize,
      lineHeight: 1.5,
      ...(width ? { textGrowth: 'fixed-width' as const, width } : {}),
    },
  };
}

const customerPage = [
  insert('page', null, {
    type: 'frame',
    name: '客户页',
    width: 480,
    height: 252,
    layout: 'vertical',
    gap: 16,
    padding: 16,
    fill: fill('#FFFFFF'),
  }),
  insert('title', '@page', {
    ...label('客户管理', undefined, 24),
    name: '标题',
  }),
  insert('list', '@page', {
    type: 'frame',
    name: '客户列表',
    layout: 'vertical',
    width: 'fill_container',
    height: 'fit_content',
  }),
  ...rows.flatMap(([name, status], i) => [
    insert('row' + i, '@list', {
      type: 'frame',
      name: i ? '记录' + i : '表头',
      width: 'fill_container',
      height: 'fit_content',
      layout: 'horizontal',
      padding: [10, 12],
      gap: 12,
      fill: fill(i ? '#F2F7F5' : '#CCE9DF'),
    }),
    insert('name' + i, '@row' + i, label(name, 'fill_container')),
    insert('status' + i, '@row' + i, label(status, 68)),
  ]),
  insert('pager', '@page', {
    ...label('上一页    1    2    下一页'),
    name: '分页',
  }),
  insert('other', null, {
    type: 'frame',
    name: '附页',
    layout: 'none',
    x: 520,
    width: 140,
    height: 170,
    fill: fill('#FBF2E5'),
  }),
  insert('caption', '@other', { ...label('附页图例'), x: 12, y: 158 }),
];

const region = { x: 0, y: 0, width: 680, height: 280 };
const note = (page: Page) =>
  page.getByTestId('agent-turn').last().getByRole('note');

async function finish(page: Page, run: Round) {
  run.finish('已提交设计结果');
  await expect(stop(page)).toBeHidden();
  await expect(
    page.getByTestId('agent-turn').last().getByRole('status'),
  ).toHaveText('已结束');
}

async function newConversation(page: Page) {
  await page.getByRole('button', { name: '新建对话' }).click();
  await expect(page.getByTestId('agent-title')).toHaveText('新对话');
}

async function inspect(run: Round, revision: number, round = 0, full = false) {
  const check = (await run.read(
    'review_checkpoint',
    round
      ? { action: 'recheck', round }
      : { action: 'start', mode: full ? 'check' : 'repair', full },
  )) as {
    pendingIds: string[];
    version: string;
  };
  expect(check).toMatchObject({
    phase: round ? 'recheck' : 'check',
    revision,
    round,
    version: expect.any(String),
  });
  const layout = (await run.read('inspect_layout', { review: true })) as {
    coveredIds: string[];
    findings: LayoutFinding[];
  };
  expect(layout).toMatchObject({
    revision,
    version: check.version,
    nextCursor: null,
  });
  expect(layout.coveredIds.toSorted()).toEqual(check.pendingIds.toSorted());
  return { ...check, layout };
}

async function capture(
  page: Page,
  run: Round,
  name: string,
  review: Awaited<ReturnType<typeof inspect>>,
  areas: LayoutBox[],
) {
  const result = await run.call('get_screenshot', { region });
  expect(result.isError).toBeFalsy();
  expect(result.structuredContent).toMatchObject({
    version: review.version,
    bounds: region,
    width: region.width,
    height: region.height,
    incomplete: false,
  });
  const image = result.content.find((item) => item.type === 'image')!;
  expect(image.mimeType).toBe('image/png');
  const dir = process.env.DESIGN_AI_EVIDENCE;
  if (dir) {
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, name + '-scene.png'),
      Buffer.from(image.data, 'base64'),
    );
    await writeFile(
      path.join(dir, name + '-review.json'),
      JSON.stringify(
        { ...review, screenshot: result.structuredContent },
        null,
        2,
      ),
    );
  }
  await using canvas = await decodePng(page, image.data);
  return await canvas.evaluate((ctx, areas) => {
    return areas.map(({ x, y, width, height }) => {
      const pixels = ctx.getImageData(x, y, width, height).data;
      for (let i = 0; i < pixels.length; i += 4)
        if (
          pixels[i + 3] > 180 &&
          pixels[i] < 100 &&
          pixels[i + 1] < 130 &&
          pixels[i + 2] < 130
        )
          return true;
      return false;
    });
  }, areas);
}

async function editTitle(page: Page, doc: DesignDocument, id: string) {
  await page.getByTestId('sidebar-tab-layers').click();
  await page
    .locator('[data-layer-id="' + id + '"] .layer-row')
    .first()
    .click();
  const stage = page.getByTestId('canvas-stage');
  const bounds = (await stage.boundingBox())!;
  const scene = buildCanvasScene(doc);
  const { x, y, width, height } = findSceneNodeBox(scene, id)!.box;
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
  await page.getByTestId('sidebar-tab-agent').click();
  await expect(page.getByTestId('agent-turn')).toHaveCount(1);
  await expect(stop(page)).toBeHidden();
}

function withColumn(manual: DesignDocument, owners: string[], width: number) {
  const expected = structuredClone(manual);
  const customer = expected.children[0];
  if (customer.type !== 'frame') throw new Error('缺少客户页');
  const list = customer.children!.find(
    (element) => element.name === '客户列表',
  );
  if (list?.type !== 'frame') throw new Error('缺少客户列表');
  for (const [i, row] of list.children!.entries()) {
    if (row.type !== 'frame') throw new Error('缺少记录画框');
    row.children!.push({ id: owners[i], ...label(rows[i][2], width) });
  }
  return expected;
}

const wrappedCustomerName = { x: 28, y: 149, width: 140, height: 14 };
const belowPage = { x: 16, y: 253, width: 160, height: 12 };
const originalPagination = { x: 16, y: 216, width: 160, height: 24 };
const textAreas = [wrappedCustomerName, belowPage, originalPagination];

for (const restricted of [false, true]) {
  const prompt = restricted
    ? '只给客户列表加列，其他地方不要动'
    : '给客户列表增加一列负责人';
  test(
    '手改标题后切换对话，' + prompt,
    async ({ desktop: { app, page, projectDir }, agent }) => {
      test.setTimeout(60_000);
      const win = await app.browserWindow(page);
      await win.evaluate((w) => w.setContentSize(1500, 800));
      const prefix = restricted ? '171-restricted-' : '171-handoff-';
      const dir = process.env.DESIGN_AI_EVIDENCE ?? path.dirname(projectDir);
      const snapshot = (name: string) =>
        save(page, projectDir, prefix + name, '未命名.json', dir);
      await page.getByTestId('home-create').click();
      const a = await agent.start(page, '生成客户页和附页，附页图例跨出底边');
      const created = await a.batch('customers', customerPage);
      const ids = created.references;
      const initial = await inspect(a, created.revision);
      expect(initial.pendingIds.toSorted()).toEqual(Object.values(ids).sort());
      expect(initial.layout.findings).toMatchObject([
        { type: 'overflow', elementId: ids.caption },
      ]);
      expect(
        await capture(page, a, prefix + 'initial', initial, textAreas),
      ).toEqual([false, false, true]);
      expect(
        await a.read('review_checkpoint', {
          action: 'finish',
          round: 0,
          conclusion: '分页在页内，附页图例按要求跨出底边。',
        }),
      ).toMatchObject({ unverified: [], repairedIds: [] });
      await finish(page, a);
      await expect(note(page)).toContainText('已核实');
      const before = await snapshot('initial');
      await editTitle(page, before, ids.title);
      const manual = await snapshot('manual');
      const title = inspectLayout(manual).elements.find(
        (n) => n.id === ids.title,
      )!.element;
      expect(title).toMatchObject({ textStyle: { content: '华东区客户' } });

      await newConversation(page);
      const b = await agent.start(page, prompt);
      const added = await b.batch(
        'column',
        rows.map(([, , owner], i) =>
          insert('owner' + i, ids['row' + i], label(owner, 192)),
        ),
      );
      const owners = rows.map((_, i) => added.references['owner' + i]);
      const wrapped = await snapshot('wrapped');
      expect(wrapped).toEqual(withColumn(manual, owners, 192));
      const box = (doc: DesignDocument, id: string) =>
        inspectLayout(doc).elements.find((n) => n.id === id)!.bounds;
      expect(box(manual, ids.name1).height).toBe(24);
      expect(box(wrapped, ids.name1).height).toBe(48);
      expect(box(wrapped, ids.pager).y).toBe(box(manual, ids.pager).y + 24);
      const preview = await b.read('get_screenshot', { region });
      const check = await inspect(b, added.revision);
      expect(preview).toMatchObject({ version: check.version });
      expect(check.pendingIds).toEqual(
        expect.arrayContaining([
          ids.page,
          ids.list,
          ids.name1,
          ids.pager,
          ...owners,
        ]),
      );
      for (const id of [ids.title, ids.other, ids.caption])
        expect(check.pendingIds).not.toContain(id);
      expect(check.layout.findings).toMatchObject([
        {
          type: 'overflow',
          elementId: ids.pager,
          containerId: ids.page,
          overflow: { bottom: 12 },
        },
      ]);
      const issue = {
        elementId: ids.pager,
        problem: '分页越界',
        evidence: '长客户名换行，分页超出页面底边 12',
        suggestion: '收窄负责人列',
      };
      const request = {
        action: 'repair',
        round: 0,
        issues: [
          {
            ...issue,
            targets: owners,
            reason: '仅缩小新增列宽，让客户名恢复单行并保持表头和记录对齐',
          },
        ],
      };
      const missing = await b.call('review_checkpoint', request);
      expect(missing.isError).toBe(true);
      expect(JSON.stringify(missing.content)).toContain('截图');
      expect(
        await capture(page, b, prefix + 'wrapped', check, textAreas),
      ).toEqual([true, true, false]);

      if (restricted) {
        const denied = await b.call('review_checkpoint', {
          action: 'repair',
          round: 0,
          issues: [{ ...issue, targets: [ids.pager] }],
        });
        expect(denied.isError).toBe(true);
        expect(JSON.stringify(denied.content)).toContain('限定范围');
        expect(
          await b.read('review_checkpoint', {
            action: 'finish',
            round: 0,
            issues: [issue],
            conclusion: '已加列，未调整列表以外的元素。',
          }),
        ).toMatchObject({ unverified: [], repairedIds: [], issues: [issue] });
        await finish(page, b);
        await expect(note(page)).toContainText('分页越界');
        expect(await snapshot('reported')).toEqual(wrapped);
        return;
      }

      const repair = (await b.read('review_checkpoint', request)) as {
        approvedIds: string[];
        round: number;
      };
      expect(repair.approvedIds.toSorted()).toEqual(owners.toSorted());
      const fixed = await b.batch(
        'narrow',
        owners.map((id) => ({
          type: 'update',
          id,
          properties: { textStyle: { width: 64 } },
        })),
      );
      const recheck = await inspect(b, fixed.revision, repair.round);
      expect(recheck.version).not.toBe(check.version);
      expect(recheck.pendingIds).toEqual(
        expect.arrayContaining([ids.pager, ids.name1, ...owners]),
      );
      expect(recheck.layout.findings).toEqual([]);
      expect(
        await capture(page, b, prefix + 'fixed', recheck, textAreas),
      ).toEqual([false, false, true]);
      expect(
        await b.read('review_checkpoint', {
          action: 'finish',
          round: repair.round,
          conclusion: '负责人列已对齐，分页恢复到页内。',
        }),
      ).toMatchObject({ round: 1, unverified: [], repairedIds: [ids.pager] });
      await finish(page, b);
      await expect(note(page)).toContainText('复查确认 1 项');
      const after = await snapshot('fixed');
      expect(after).toEqual(withColumn(manual, owners, 64));
      expect(box(after, ids.pager)).toEqual(box(manual, ids.pager));
      expect(box(after, ids.name1).height).toBe(24);
      for (const column of [
        owners,
        rows.map((_, i) => ids['status' + i]),
        rows.map((_, i) => ids['name' + i]),
      ]) {
        expect(new Set(column.map((id) => box(after, id).x)).size).toBe(1);
      }
      await page.keyboard.press('Control+z');
      expect(await snapshot('undo')).toEqual(manual);
      await page.keyboard.press('Control+Shift+z');
      expect(await snapshot('redo')).toEqual(after);
      await page.getByTestId('tab-close').press('Enter');
      await page
        .getByTestId('home-project')
        .filter({ hasText: '未命名.json' })
        .first()
        .click();
      await page.getByTestId('sidebar-tab-agent').click();
      await expect(page.getByTestId('agent-title')).toHaveText(prompt);
      expect(await snapshot('reopen')).toEqual(after);
      const verify = await agent.start(page, '只检查当前对话生成的内容');
      const state = (await verify.read()) as { revision: number };
      const reopened = await inspect(verify, state.revision, 0, true);
      expect(reopened.pendingIds.toSorted()).toEqual(owners.toSorted());
      expect(
        await capture(page, verify, prefix + 'reopen', reopened, textAreas),
      ).toEqual([false, false, true]);
      expect(
        await verify.read('review_checkpoint', {
          action: 'finish',
          round: 0,
          conclusion: '新增列对齐。',
        }),
      ).toMatchObject({ unverified: [] });
      await finish(page, verify);
    },
  );
}

test('新增页面遮住旧页按钮，只移动新页面并复查露出区域', async ({
  desktop: { page, projectDir },
  agent,
}) => {
  await page.getByTestId('home-create').click();
  const dir = process.env.DESIGN_AI_EVIDENCE ?? path.dirname(projectDir);
  await mkdir(dir, { recursive: true });
  const snapshot = (name: string) =>
    save(page, projectDir, '171-overlay-' + name, '未命名.json', dir);
  const frame = {
    type: 'frame' as const,
    width: 300,
    height: 160,
    layout: 'none' as const,
    fill: fill('#FFFFFF'),
  };
  const a = await agent.start(page, '生成客户页和保存按钮');
  const {
    references: { old, button },
  } = await a.batch('page', [
    insert('old', null, { ...frame, name: '客户页' }),
    insert('button', '@old', {
      type: 'rectangle',
      name: '保存按钮',
      x: 204,
      y: 96,
      width: 80,
      height: 44,
      fill: fill('#096458'),
    }),
  ]);
  await a.read('get_screenshot', { region });
  await finish(page, a);
  await expect(note(page)).toContainText('视觉检查未完成');
  await evidence(page, '171-preview-only');
  const round = await agent.start(page, '把保存按钮圆角改成 8');
  await round.batch('radius', [
    { type: 'update', id: button, properties: { cornerRadius: 8 } },
  ]);
  await finish(page, round);
  await expect(note(page)).toHaveCount(0);
  const move = await agent.start(page, '保存按钮向左移动 4');
  await move.batch('move', [
    { type: 'update', id: button, properties: { x: 200 } },
  ]);
  await finish(page, move);
  await expect(note(page)).toContainText('视觉检查未完成');
  await evidence(page, '171-layout-without-review');
  const before = await snapshot('before');
  const query = await agent.start(page, '查询保存按钮的圆角');
  expect(await query.read('batch_get', { elementIds: [button] })).toMatchObject(
    { elements: [{ id: button, x: 200, cornerRadius: 8 }] },
  );
  await finish(page, query);
  await expect(note(page)).toHaveCount(0);
  expect(await snapshot('query')).toEqual(before);
  await newConversation(page);
  const b = await agent.start(page, '生成订单页，只改订单页');
  const order = { ...frame, name: '订单页', x: 180, fill: fill('#D0E7FF') };
  const added = await b.batch('new-page', [insert('order', null, order)]);
  const id = added.references.order;
  const check = await inspect(b, added.revision);
  expect(check.pendingIds.toSorted()).toEqual([old, button, id].sort());
  const cover = check.layout.findings.find(
    (item) => item.type === 'overlap' && item.elementId === button,
  );
  if (cover?.type !== 'overlap') throw new Error('未检测到保存按钮被遮挡');
  expect(cover.relatedIds).toEqual([id]);
  expect(cover.bounds).toEqual({ x: 200, y: 96, width: 80, height: 44 });
  expect(cover.area).toBeCloseTo(80 * 44 - (4 - Math.PI) * 8 ** 2, 0);
  const area = [{ x: 210, y: 106, width: 60, height: 24 }];
  expect(await capture(page, b, '171-overlay-covered', check, area)).toEqual([
    false,
  ]);
  expect(await snapshot('covered')).toEqual({
    ...before,
    children: [...before.children, { id, ...order }],
  });
  const issue = {
    elementId: button,
    problem: '保存按钮被挡',
    evidence: '新页覆盖整个按钮',
    suggestion: '向右移动订单页',
    reason: '只有新增页面遮挡按钮',
  };
  const repair = await b.read('review_checkpoint', {
    action: 'repair',
    round: 0,
    issues: [{ ...issue, targets: [id] }],
  });
  expect(repair).toMatchObject({ round: 1, approvedIds: [id] });
  const moved = await b.batch('separate', [
    { type: 'update', id, properties: { x: 340 } },
  ]);
  const recheck = await inspect(b, moved.revision, 1);
  expect(recheck.pendingIds).toContain(button);
  expect(recheck.layout.findings).toEqual([]);
  expect(await capture(page, b, '171-overlay-visible', recheck, area)).toEqual([
    true,
  ]);
  expect(
    await b.read('review_checkpoint', {
      action: 'finish',
      round: 1,
      conclusion: '保存按钮恢复可见。',
    }),
  ).toMatchObject({ repairedIds: [button], unverified: [] });
  await finish(page, b);
  await expect(note(page)).toContainText('复查确认 1 项');
  expect(await snapshot('visible')).toEqual({
    ...before,
    children: [...before.children, { id, ...order, x: 340 }],
  });
});
