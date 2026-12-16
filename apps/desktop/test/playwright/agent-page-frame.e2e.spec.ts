import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DesignDocument } from '@design-ai/design-schema';
import { test, type Round } from './agent-client';
import { evidence, stop } from './agent-ui';
import { expect } from './desktop';

const frame = 'create_page_frame';
const fill = (color: string) => [{ type: 'color', color }];
const update = (id: string, properties: object) => ({
  type: 'update',
  id,
  properties,
});
const text = (
  parentId: string,
  ref: string,
  content: string,
  fontSize = 15,
) => ({
  type: 'insert',
  ref,
  parentId,
  element: {
    type: 'text',
    name: ref,
    textStyle: { content, fontSize },
    fill: fill('#193660'),
  },
});
const base = {
  x: 0,
  y: 0,
  width: 248,
  height: 208,
  layout: 'vertical',
  padding: 12,
  gap: 8,
};
const orders = {
  batchId: 'orders',
  page: { ...base, ref: 'orders', name: '订单管理页', x: 304 },
  regions: [
    {
      ref: 'nav',
      name: '公共导航',
      width: 'fill_container',
      height: 40,
      padding: 8,
    },
    {
      ref: 'list',
      name: '列表',
      width: 'fill_container',
      height: 92,
      layout: 'vertical',
      gap: 10,
      padding: 8,
    },
    {
      ref: 'pager',
      name: '分页',
      width: 'fill_container',
      height: 36,
      padding: 8,
    },
  ],
};
type Plan = { revision: number; references: Record<string, string> };

async function complete(
  run: Round,
  job: Awaited<ReturnType<Round['delegate']>>,
) {
  job.worker.finish('已提交');
  expect(
    await run.read('receive_results', { subtaskId: job.subtaskId }),
  ).toMatchObject({ status: 'completed' });
}

test('空白稿建框后手改客户标题，再建订单页并先填分页，整轮撤销与重做保留创建来源', async ({
  desktop: { page, projectDir },
  agent,
}, info) => {
  const layers = page.getByTestId('sidebar-tab-layers');
  const layer = (id: string) => page.locator('[data-layer-id="' + id + '"]');
  async function save(step: string) {
    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
    const document: DesignDocument = JSON.parse(
      await readFile(path.join(projectDir, '未命名.json'), 'utf8'),
    );
    delete document.filePath;
    await writeFile(
      info.outputPath('179-' + step + '.json'),
      JSON.stringify(document, null, 2),
    );
    await evidence(page, '179-' + step);
    return document;
  }
  await page.getByTestId('home-create').click();
  const seed = await agent.start(page, '创建客户页和一个隐藏的色块');
  const first = (await seed.read(frame, {
    batchId: 'first',
    page: { ...base, name: '客户管理页', ref: 'customers' },
  })) as Plan;
  const customers = first.references.customers;
  const initial = await seed.batch('content', [
    update(customers, { fill: fill('#EEF4FD') }),
    text(customers, 'title', '客户管理', 20),
    text(customers, 'intro', '青禾商贸'),
    {
      type: 'insert',
      parentId: null,
      ref: 'hidden',
      element: {
        type: 'rectangle',
        name: '隐藏色块',
        enabled: false,
        x: 264,
        y: 0,
        width: 24,
        height: 24,
      },
    },
  ]);
  await seed.finish('已完成客户页');
  await expect(stop(page)).toBeHidden();
  await layers.click();
  await layer(initial.references.title).locator('.layer-row').first().click();
  const stage = page.getByTestId('canvas-stage');
  const box = (await stage.boundingBox())!;
  await stage.dblclick({
    position: { x: box.width / 2 - 72, y: box.height / 2 - 80 },
  });
  const input = page.getByTestId('canvas-text-input');
  await expect(input).toHaveValue('客户管理');
  await input.fill('华东客户管理');
  await input.press('Control+Enter');
  await stage.click({
    position: { x: box.width / 2, y: box.height / 2 + 160 },
  });
  const before = await save('customer');
  expect(before.children).toMatchObject([
    {
      id: customers,
      children: [
        { textStyle: { content: '华东客户管理' } },
        { id: initial.references.intro },
      ],
    },
    { id: initial.references.hidden, enabled: false },
  ]);
  await page.getByTestId('sidebar-tab-agent').click();
  await page.getByRole('button', { name: '新建对话' }).click();
  await expect(page.getByTestId('agent-title')).toHaveText('新对话');
  const run = await agent.start(
    page,
    '在客户页右侧新增订单管理页，保留手改标题',
  );
  const invalid = await run.call(frame, {
    ...orders,
    regions: [
      ...orders.regions,
      {
        ...orders.regions[0],
        ref: 'content',
        children: [{ type: 'icon', icon: 'menu' }],
      },
    ],
  });
  expect(invalid.isError).toBe(true);
  const conflict = await run.call(frame, {
    ...orders,
    batchId: 'hidden',
    page: { ...orders.page, x: 252 },
  });
  expect(conflict.structuredContent).toMatchObject({
    success: false,
    error: { code: 'OUT_OF_EDIT_SCOPE' },
  });
  expect(await run.read()).toMatchObject({ revision: 3, total: 2 });
  const created = (await run.read(frame, orders)) as Plan;
  const ids = created.references;
  expect(created).toMatchObject({
    revision: 4,
    summary: { created: 4, updated: 0, deleted: 0 },
  });
  const skeleton = await run.read('batch_get', { elementIds: [ids.orders] });
  expect(skeleton).toMatchObject({
    elements: [
      {
        id: ids.orders,
        x: 304,
        children: [{ id: ids.nav }, { id: ids.list }, { id: ids.pager }],
      },
    ],
  });
  const resize = update(ids.pager, { height: 48 });
  const direct = await run.call('batch_design', {
    batchId: 'direct',
    operations: [resize],
  });
  expect(direct.structuredContent).toMatchObject({
    success: false,
    error: { code: 'OUT_OF_EDIT_SCOPE' },
  });
  const shared = { brief: '沿用蓝色和 8 像素间距', context: '与客户页同宽' };
  const pager = await run.delegate({
    ...shared,
    task: '绘制分页',
    scope: { frameIds: [ids.pager] },
  });
  const closed = await run
    .call(frame, orders)
    .catch((error: Error) => error.message);
  const forbidden = await pager.worker
    .call(frame, orders)
    .catch((error: Error) => error.message);
  expect(closed).toMatch(/not found/);
  expect(forbidden).toMatch(/not found/);
  const number = text(ids.pager, 'number', '第 1 页   /   共 3 页');
  const mixed = await pager.worker.call('batch_design', {
    batchId: 'mixed',
    operations: [number, resize],
  });
  expect(mixed.structuredContent).toMatchObject({
    success: false,
    revision: 4,
    error: { code: 'OUT_OF_EDIT_SCOPE' },
  });
  expect(await run.read('batch_get', { elementIds: [ids.orders] })).toEqual(
    skeleton,
  );
  const footer = await pager.worker.batch('footer', [number]);
  await complete(run, pager);
  await evidence(page, '179-footer');
  const list = await run.delegate({
    ...shared,
    task: '绘制订单列表',
    scope: { frameIds: [ids.list] },
  });
  const rows = await list.worker.batch('rows', [
    text(ids.list, 'heading', '订单编号             状态'),
    text(ids.list, 'row', 'QH-108                 已发货'),
  ]);
  await complete(run, list);
  const nav = await run.delegate({
    ...shared,
    task: '绘制公共导航和页面底色',
    scope: { frameIds: [ids.nav], elementIds: [ids.nav, ids.orders] },
  });
  const styled = await nav.worker.batch('navigation', [
    update(ids.orders, { fill: fill('#EEF4FD') }),
    update(ids.nav, { fill: fill('#BADAFF') }),
    text(ids.nav, 'brand', '青禾商贸    订单管理', 18),
  ]);
  await complete(run, nav);
  await expect(run.call(frame, orders)).rejects.toThrow(/not found/);
  const layout = await run.read('snapshot_layout', {
    elementId: ids.orders,
    depth: -1,
  });
  expect(layout).toMatchObject({
    layout: {
      children: [
        { id: ids.nav, absoluteY: 12 },
        { id: ids.list, absoluteY: 60, height: 92 },
        { id: ids.pager, absoluteY: 160, height: 36 },
      ],
    },
  });
  await run.finish('已新增订单管理页');
  await expect(stop(page)).toBeHidden();
  await layers.click();
  await expect(layer(ids.orders)).toBeVisible();
  const after = await save('orders');
  expect({ ...after, children: after.children.slice(0, -1) }).toEqual(before);
  expect(after.children.at(-1)).toMatchObject({
    id: ids.orders,
    children: [
      { id: ids.nav, children: [{ id: styled.references.brand }] },
      {
        id: ids.list,
        children: [
          { id: rows.references.heading },
          { id: rows.references.row },
        ],
      },
      { id: ids.pager, children: [{ id: footer.references.number }] },
    ],
  });
  await page.keyboard.press('Control+z');
  await expect(layer(ids.orders)).toHaveCount(0);
  expect(await save('undo')).toEqual(before);
  await page.keyboard.press('Control+Shift+z');
  await expect(layer(ids.orders)).toBeVisible();
  expect(await save('redo')).toEqual(after);
  await page.getByTestId('sidebar-tab-agent').click();
  const check = await agent.start(page, '只检查当前对话生成的内容');
  const review = (await check.read('review_checkpoint', {
    action: 'start',
    scope: 'conversation',
    full: true,
  })) as { pendingIds: string[] };
  const owned = {
    ...ids,
    ...footer.references,
    ...rows.references,
    ...styled.references,
  };
  expect(review.pendingIds.toSorted()).toEqual(Object.values(owned).toSorted());
  await check.finish('已核对检查范围');
  await expect(stop(page)).toBeHidden();
  await writeFile(
    info.outputPath('179-tools.json'),
    JSON.stringify(
      {
        first,
        invalid: invalid.isError,
        conflict: conflict.structuredContent,
        created,
        skeleton,
        direct: direct.structuredContent,
        closed,
        forbidden,
        mixed: mixed.structuredContent,
        footer,
        rows,
        styled,
        layout,
        review,
      },
      null,
      2,
    ),
  );
  expect(run.prompt).toContain(frame);
});
