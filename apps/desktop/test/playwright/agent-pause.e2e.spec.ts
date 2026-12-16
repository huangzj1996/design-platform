import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, type Round } from './agent-client';
import { evidence, stop } from './agent-ui';
import { expect } from './desktop';

const brief = '浅蓝色背景，深蓝色文字，保留客户列表';
const context = '读取最新稿件，核对已提交的表头';
const region = (ref: string, name: string, x: number, y: number) => ({
  type: 'insert',
  parentId: null,
  ref,
  element: {
    type: 'frame',
    layout: 'vertical',
    padding: 12,
    gap: 8,
    name,
    x,
    y,
    width: ref === 'nav' ? 100 : 280,
    height: ref === 'list' ? 168 : 64,
    fill: [{ type: 'color', color: '#EAF0FA' }],
  },
});
const label = (parentId: string, content: string) => ({
  type: 'insert',
  parentId,
  ref: 'label',
  element: {
    type: 'text',
    textStyle: { content, fontSize: 16 },
    fill: [{ type: 'color', color: '#16396F' }],
  },
});
async function prepare(page: Page, setup: Round) {
  const { references: ids } = await setup.batch('base', [
    region('nav', '导航', 0, 0),
    region('bar', '工具栏', 112, 0),
    region('list', '客户列表', 112, 76),
    {
      type: 'insert',
      parentId: '@list',
      ref: 'filter',
      element: {
        type: 'frame',
        name: '筛选按钮',
        layout: 'horizontal',
        padding: 8,
        width: 88,
        height: 40,
        cornerRadius: 8,
        fill: [{ type: 'color', color: '#B4D6FF' }],
      },
    },
    label('@filter', '筛选'),
  ]);
  await setup.finish('已准备客户页');
  await expect(stop(page)).toBeHidden();
  return ids;
}
const draw = (run: Round, task: string, id: string) =>
  run.delegate({ task, brief, context, scope: { frameIds: [id] } });
const moveScope = (ids: Record<string, string>) => ({
  frameIds: [ids.list, ids.bar],
  moveId: ids.filter,
});

test('上限一人时暂停列表并交接移动，保留表头，重新授权后只补齐列表', async ({
  desktop: { page, projectDir },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  const ids = await prepare(page, await agent.start(page, '准备客户页'));
  const save = async () => {
    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
    return JSON.parse(
      await readFile(path.join(projectDir, '未命名.json'), 'utf8'),
    ).children;
  };
  const before = await save();
  await page
    .getByRole('combobox', { name: '协作者人数上限' })
    .selectOption('1');
  const run = await agent.start(page, '补全客户列表，把筛选按钮移到工具栏');
  const count = page.getByTestId('agent-running-count');
  const progress = page.getByTestId('agent-subtasks').last();
  const { worker, assignmentId, subtaskId, workerId } = await draw(
    run,
    '绘制客户列表',
    ids.list,
  );
  await expect(count).toHaveText('1');
  const header = await worker.batch('header', [
    label(ids.list, '客户名称                  所属行业'),
  ]);
  const move = { type: 'move', id: ids.filter, parentId: ids.bar };
  const denied = await worker.call('batch_design', {
    batchId: 'conflict',
    operations: [move],
  });
  expect(denied.structuredContent).toMatchObject({
    success: false,
    error: { code: 'OUT_OF_EDIT_SCOPE' },
  });
  const request = {
    kind: 'request',
    text: '筛选按钮需要移入工具栏，超出列表权限，请协调移动',
  };
  await worker.read('report_progress', request);
  const reports = await run.read('receive_messages');
  expect(reports).toEqual({ messages: [{ assignmentId, ...request }] });
  const scope = moveScope(ids);
  const paused = await run.read('pause_task', { assignmentId, scope });
  expect(paused).toMatchObject({ subtaskId, assignmentId, status: 'paused' });
  await expect(count).toHaveCount(0);
  await expect(page.getByTestId('tool-frame')).toBeDisabled();
  await expect(progress).toContainText('已完成 0/1');
  await progress.click();
  await expect(page.getByTestId('agent-subtask').last()).toContainText(
    '已暂停',
  );
  expect(await worker.status()).toBe(401);
  expect(await run.read('receive_results', { subtaskId })).toMatchObject({
    status: 'paused',
  });
  expect(
    (await run.call('review_checkpoint', { action: 'start', mode: 'repair' }))
      .isError,
  ).toBe(true);
  await evidence(page, '186-paused');
  const handoff = await run.delegate({
    task: '仅把筛选按钮从列表移到工具栏',
    brief,
    context,
    scope,
  });
  expect(handoff.workerId).toBe(workerId);
  expect(handoff.assignmentId).not.toBe(assignmentId);
  await expect(count).toHaveText('1');
  const mixed = await handoff.worker.call('batch_design', {
    batchId: 'extra',
    operations: [move, { type: 'delete', id: header.references.label }],
  });
  expect(mixed.structuredContent).toMatchObject({
    success: false,
    revision: header.revision,
    error: { code: 'OUT_OF_EDIT_SCOPE', operationIndex: 1 },
  });
  const moved = await handoff.worker.batch('move', [move]);
  expect(moved.revision).toBe(header.revision + 1);
  handoff.worker.finish('按钮已移到工具栏');
  const done = await run.read('receive_results', {
    subtaskId: handoff.subtaskId,
  });
  expect(done).toMatchObject({ status: 'completed' });
  await expect(count).toHaveCount(0);
  await expect(progress).toContainText('已完成 1/2');
  await expect(page.getByTestId('tool-frame')).toBeDisabled();
  const latest = await run.read('batch_get', {
    elementIds: [ids.list, ids.bar],
    depth: 2,
  });
  expect(latest).toMatchObject({
    elements: [
      { id: ids.list, children: [{ id: header.references.label }] },
      {
        id: ids.bar,
        children: [{ id: ids.filter, children: [{ id: ids.label }] }],
      },
    ],
  });
  await evidence(page, '186-moved');
  const resume = {
    subtaskId,
    assignmentId,
    context: '筛选已移走，保留列表表头，只补充数据行',
    scope: { frameIds: [ids.list] },
    revision: moved.revision,
  };
  const stale = await run.call('resume_task', {
    ...resume,
    revision: header.revision,
  });
  expect(stale.isError).toBe(true);
  expect(stale.content).toEqual([
    expect.objectContaining({ text: expect.stringContaining('稿件已更新') }),
  ]);
  const resumed = (await run.read('resume_task', resume)) as {
    assignmentId: string;
  };
  expect(resumed).toMatchObject({ status: 'running', workerId, subtaskId });
  expect(
    new Set([assignmentId, handoff.assignmentId, resumed.assignmentId]).size,
  ).toBe(3);
  await expect(count).toHaveText('1');
  const next = await agent.take(resumed.assignmentId);
  expect(next.prompt).toContain(resume.context);
  expect((await run.call('resume_task', resume)).isError).toBe(true);
  for (const old of [worker, handoff.worker]) {
    await expect(old.batch('late', [move])).rejects.toMatchObject({
      data: { status: 401 },
    });
    await expect(old.call('report_progress', request)).rejects.toMatchObject({
      data: { status: 401 },
    });
  }
  const blind = await next.call('batch_design', {
    batchId: 'blind',
    operations: [label(ids.list, '重复的表头')],
  });
  expect(blind.isError).toBe(true);
  expect(blind.content).toEqual([
    expect.objectContaining({ text: expect.stringContaining('batch_get') }),
  ]);
  const read = await next.read('batch_get', { elementIds: [ids.list] });
  expect(read).toMatchObject({
    revision: moved.revision,
    elements: [{ children: [{ id: header.references.label }] }],
  });
  const outside = await next.call('batch_design', {
    batchId: 'outside',
    operations: [{ type: 'delete', id: ids.filter }],
  });
  expect(outside.structuredContent).toMatchObject({
    success: false,
    revision: moved.revision,
    error: { code: 'OUT_OF_EDIT_SCOPE' },
  });
  const row = await next.batch('row', [
    label(ids.list, '晨光科技                  软件服务'),
  ]);
  next.finish('已补齐列表');
  expect(await run.read('receive_results', { subtaskId })).toMatchObject({
    status: 'completed',
    assignmentId: resumed.assignmentId,
  });
  await expect(count).toHaveCount(0);
  await expect(progress).toContainText('已完成 2/2');
  await page
    .getByTestId('agent-subtask')
    .filter({ hasText: '绘制客户列表' })
    .click();
  const attempts = page.getByTestId('agent-attempt');
  await expect(attempts).toHaveCount(2);
  await expect(attempts.first()).toContainText('已暂停');
  await expect(attempts.last()).toContainText('已完成');
  await expect(attempts.last()).not.toContainText('重试');
  await evidence(page, '186-resumed');
  const review = await run.read('review_checkpoint', {
    action: 'start',
    mode: 'repair',
    scope: 'conversation',
  });
  expect(review).toMatchObject({
    phase: 'check',
    round: 0,
    remaining: 3,
    revision: row.revision,
  });
  await run.finish('列表已补齐，按钮已移动');
  await expect(stop(page)).toBeHidden();
  const saved = await save();
  expect(saved).toMatchObject([
    { id: ids.nav },
    {
      id: ids.bar,
      children: [{ id: ids.filter, children: [{ id: ids.label }] }],
    },
    {
      id: ids.list,
      children: [{ id: header.references.label }, { id: row.references.label }],
    },
  ]);
  await page.keyboard.press('Control+z');
  expect(await save()).toEqual(before);
  await evidence(page, '186-undo');
  await writeFile(
    info.outputPath('186-handoff.json'),
    JSON.stringify(
      {
        workerId,
        header,
        reports,
        paused,
        mixed: mixed.structuredContent,
        moved,
        done,
        latest,
        resumed,
        read,
        row,
        review,
        before,
        saved,
      },
      null,
      2,
    ),
  );
});

test('仅暂停与跨区移动冲突的列表和工具栏，导航仍可写入，停止后不能恢复', async ({
  desktop: { page },
  agent,
}, info) => {
  await page.getByTestId('home-create').click();
  const ids = await prepare(page, await agent.start(page, '准备客户列表'));
  const run = await agent.start(
    page,
    '绘制导航、工具栏与客户列表，把筛选按钮移到工具栏',
  );
  const nav = await draw(run, '绘制导航', ids.nav);
  const bar = await draw(run, '绘制工具栏', ids.bar);
  const list = await draw(run, '绘制列表', ids.list);
  const count = page.getByTestId('agent-running-count');
  await expect(count).toHaveText('3');
  const scope = moveScope(ids);
  const pause = (assignmentId: string) =>
    run.call('pause_task', { assignmentId, scope });
  const denied = await pause(nav.assignmentId);
  expect(denied.isError).toBe(true);
  expect(denied.content).toEqual([
    expect.objectContaining({ text: expect.stringContaining('没有范围冲突') }),
  ]);
  await expect(count).toHaveText('3');
  const listPause = await pause(list.assignmentId);
  expect(listPause.structuredContent).toMatchObject({
    status: 'paused',
    subtaskId: list.subtaskId,
  });
  await expect(count).toHaveText('2');
  expect((await pause(list.assignmentId)).isError).toBe(true);
  const blocked = await run.call('delegate_task', {
    task: '移动筛选按钮',
    context,
    brief,
    scope,
  });
  expect(blocked.isError).toBe(true);
  const barPause = await pause(bar.assignmentId);
  expect(barPause.structuredContent).toMatchObject({
    status: 'paused',
    subtaskId: bar.subtaskId,
  });
  await expect(count).toHaveText('1');
  for (const job of [list, bar]) expect(await job.worker.status()).toBe(401);
  const active = await run.read('receive_results', {
    subtaskId: nav.subtaskId,
    waitMs: 0,
  });
  expect(active).toMatchObject({
    status: 'running',
    assignmentId: nav.assignmentId,
  });
  const inserted = await nav.worker.batch('nav', [label(ids.nav, '客户管理')]);
  const progress = page.getByTestId('agent-subtasks').last();
  await progress.click();
  const jobs = page.getByTestId('agent-subtask');
  await expect(jobs.filter({ hasText: '已暂停' })).toHaveCount(2);
  await evidence(page, '186-only-conflicts');
  const resume = {
    subtaskId: list.subtaskId,
    assignmentId: list.assignmentId,
    context,
    scope: { frameIds: [ids.list] },
    revision: inserted.revision,
  };
  await stop(page).click();
  await expect(count).toHaveCount(0);
  await expect(page.getByTestId('tool-frame')).toBeEnabled();
  await expect(jobs.filter({ hasText: '已停止' })).toHaveCount(3);
  await expect(run.call('resume_task', resume)).rejects.toMatchObject({
    data: { status: 401 },
  });
  const next = await agent.start(page, '将导航标题改为客户');
  const old = await next.call('resume_task', resume);
  expect(old.isError).toBe(true);
  const elements = await next.read('batch_get', {
    elementIds: [ids.nav, ids.list],
  });
  expect(elements).toMatchObject({
    elements: [
      { children: [{ id: inserted.references.label }] },
      { children: [{ id: ids.filter }] },
    ],
  });
  await expect(count).toHaveCount(0);
  await next.finish('保留导航和筛选按钮');
  await expect(stop(page)).toBeHidden();
  await writeFile(
    info.outputPath('186-stop.json'),
    JSON.stringify(
      {
        denied: denied.content,
        list: listPause.structuredContent,
        bar: barPause.structuredContent,
        active,
        inserted,
        old: old.content,
        elements,
      },
      null,
      2,
    ),
  );
});
