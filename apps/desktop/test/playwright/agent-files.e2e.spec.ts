import { copyFile, readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, type Round } from './agent-client';
import { evidence, record, stop } from './agent-ui';
import { expect } from './desktop';
import { connectClient, enableAccess, grantDirectory } from './mcp-client';

const prompt = (page: Page) =>
  page.getByRole('textbox', { name: '设计提示词' });
const recent = (page: Page, name: string) =>
  page.getByTestId('home-project').filter({ hasText: name + '.json' });

async function closeFile(page: Page, name: string) {
  await page
    .getByRole('button', { name: '关闭 ' + name + '.json' })
    .press('Enter');
  await expect(page.getByRole('tab', { name: name + '.json' })).toHaveCount(0);
  await expect(page.getByTestId('home')).toBeVisible();
}

async function finish(page: Page, round: Round, reply: string) {
  round.finish(reply);
  await expect(stop(page)).toHaveCount(0);
  await expect(record(page)).toContainText(reply);
}

async function blankHistory(page: Page) {
  await expect(page.getByTestId('agent-title')).toBeEnabled();
  await expect(page.getByTestId('agent-title')).toHaveText('新对话');
  await expect(prompt(page)).toHaveValue('');
  await expect(record(page).getByTestId('agent-turn')).toHaveCount(0);
}

async function writer(page: Page) {
  const { settings, address } = await enableAccess(page);
  const token = await grantDirectory(settings, '设计工具', 'read-write');
  await settings.getByRole('button', { name: '关闭设置' }).click();
  const client = await connectClient(address, token);
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).toBeFalsy();
    return result.structuredContent!;
  }
  return {
    close: () => client.close(),
    rename: (documentId: string, newName: string) =>
      call('rename_document', { documentId, newName }),
    async create(name: string) {
      const { directories } = (await call('list_directories')) as {
        directories: { id: string }[];
      };
      const { documentId } = (await call('create_document', {
        directoryId: directories[0].id,
        name,
      })) as { documentId: string };
      const { taskId } = (await call('begin_task', {
        documentId,
        scope: 'document',
      })) as { taskId: string };
      expect(
        await call('batch_design', {
          taskId,
          batchId: 'insert',
          operations: [
            {
              type: 'insert',
              parentId: null,
              element: {
                type: 'frame',
                name: '登录卡片',
                width: 320,
                height: 180,
                cornerRadius: 14,
                fill: [{ type: 'color', color: '#C8E2FF' }],
              },
            },
          ],
        }),
      ).toMatchObject({ success: true });
      await call('end_task', { taskId });
      await page.getByRole('tab', { name: name + '.json' }).click();
      await blankHistory(page);
      return documentId;
    },
  };
}

test('原稿经桌面和 MCP 改名后继续原对话，副本有独立历史', async ({
  desktop: { app, page, projectDir },
  agent,
}) => {
  const client = await writer(page);
  try {
    const documentId = await client.create('原稿');
    const first = await agent.start(page, '查看原稿里的卡片');
    expect(await first.read()).toMatchObject({
      topLevelElements: [{ name: '登录卡片' }],
    });
    await finish(page, first, '原稿有一张登录卡片');
    await prompt(page).fill('这条草稿跟随原稿');
    await closeFile(page, '原稿');
    await page.getByRole('button', { name: '更多操作 原稿.json' }).click();
    await page.getByRole('menuitem', { name: '重命名 原稿.json' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox').fill('登录?');
    await dialog.getByRole('button', { name: '保存' }).click();
    await expect(dialog.getByRole('alert')).toContainText('文件名不能包含');
    await expect(dialog.getByRole('textbox')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(page.locator('[data-sonner-toast], .diagnostics')).toHaveCount(
      0,
    );
    await evidence(page, 'rename-error');
    await dialog.getByRole('textbox').fill('登录');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await dialog.getByRole('button', { name: '保存' }).click();
    await recent(page, '登录').click();
    await expect(prompt(page)).toHaveValue('这条草稿跟随原稿');
    await expect(record(page)).toContainText('原稿有一张登录卡片');
    expect(await client.rename(documentId, '欢迎')).toMatchObject({
      documentId,
      name: '欢迎',
    });
    await page.keyboard.press('Control+s');
    await closeFile(page, '欢迎');
    await recent(page, '欢迎').click();
    await expect(prompt(page)).toHaveValue('这条草稿跟随原稿');
    const follow = await agent.start(page, '改名后再看一下');
    expect(follow.prompt).toContain('原稿有一张登录卡片');
    expect(await follow.read()).toMatchObject({
      topLevelElements: [{ name: '登录卡片' }],
    });
    await finish(page, follow, '改名后登录卡片仍在');
    await prompt(page).fill('下一步检查圆角');
    await evidence(page, '145-renamed');
    await closeFile(page, '欢迎');

    const copy = path.join(projectDir, '副本.json');
    await copyFile(path.join(projectDir, '欢迎.json'), copy);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, copy);
    await page.getByTestId('home-open').click();
    await blankHistory(page);
    const query = await agent.start(page, '查看复制的文件');
    expect(query.prompt).not.toContain('原稿有一张登录卡片');
    expect(query.prompt).not.toContain('改名后登录卡片仍在');
    expect(await query.read()).toMatchObject({
      topLevelElements: [{ name: '登录卡片' }],
    });
    await finish(page, query, '副本独立');
    await closeFile(page, '副本');
    await recent(page, '欢迎').click();
    await expect(record(page)).toContainText('改名后登录卡片仍在');
    await expect(record(page)).not.toContainText('副本独立');
    await expect(prompt(page)).toHaveValue('下一步检查圆角');
  } finally {
    await client.close();
  }
});

test('取消、删除失败和外部失联保留两稿记录，成功删除后同路径重建与恢复均无旧对话', async ({
  desktop: { app, page, projectDir },
  agent,
}) => {
  test.setTimeout(60_000);
  const client = await writer(page);
  const file = path.join(projectDir, '登录.json');
  try {
    const original = await client.create('登录');
    const before = await agent.start(page, '检查原稿');
    await before.read();
    await finish(page, before, '删除前的独有回复');
    await prompt(page).fill('原稿未发出的草稿');
    await closeFile(page, '登录');
    const bytes = await readFile(file, 'utf8');
    expect(JSON.parse(bytes)).toMatchObject({
      children: [{ name: '登录卡片' }],
    });
    expect(bytes).not.toContain('独有回复');
    await client.create('账户');
    const other = await agent.start(page, '检查账户页');
    await finish(page, other, '账户稿独立记录');
    await prompt(page).fill('仅账户稿可见');
    await closeFile(page, '账户');

    const trash = await app.evaluateHandle(({ dialog, shell }) => {
      const state = { mode: 'cancel', notice: '', attempts: 0 };
      dialog.showMessageBox = async (
        first: Electron.BaseWindow | Electron.MessageBoxOptions,
        second?: Electron.MessageBoxOptions,
      ) => {
        const options = second ?? first;
        if ('detail' in options) state.notice = options.detail ?? '';
        return {
          response: state.mode === 'cancel' ? 0 : 1,
          checkboxChecked: false,
        };
      };
      shell.trashItem = async (target) => {
        state.attempts++;
        if (state.mode === 'fail') throw new Error('回收站不可用');
        await process
          .getBuiltinModule('node:fs/promises')
          .rename(target, target + '.trashed');
      };
      return state;
    });
    const remove = async (mode: string, attempts: number) => {
      await trash.evaluate((state, mode) => {
        state.mode = mode;
        state.notice = '';
      }, mode);
      await page.getByRole('button', { name: '更多操作 登录.json' }).click();
      await page.getByRole('menuitem', { name: '删除 登录.json' }).click();
      await expect
        .poll(() => trash.jsonValue())
        .toMatchObject({
          attempts,
          notice:
            '设计稿将移到系统回收站。此稿的对话记录和草稿将永久删除，恢复文件也无法找回。',
        });
    };
    const retained = async (entry = recent(page, '登录')) => {
      await entry.click();
      await expect(record(page)).toContainText('删除前的独有回复');
      await expect(prompt(page)).toHaveValue('原稿未发出的草稿');
      await closeFile(page, '登录');
    };
    await remove('cancel', 0);
    await retained();
    await remove('fail', 1);
    const deleteError = page
      .locator('[data-sonner-toast]')
      .filter({ hasText: '无法删除设计稿' });
    await expect(deleteError).toBeVisible();
    await expect(deleteError).toBeInViewport({ ratio: 1 });
    await expect(deleteError).toContainText('回收站不可用');
    await evidence(page, '145-delete-error');
    await deleteError.getByRole('button', { name: '关闭提示' }).click();
    await expect(deleteError).toBeHidden();
    await retained();
    await rename(file, file + '.offline');
    await recent(page, '登录').click();
    const openError = page
      .locator('[data-sonner-toast]')
      .filter({ hasText: '无法打开设计稿' });
    await expect(openError).toBeVisible();
    await expect(openError).toBeInViewport({ ratio: 1 });
    await evidence(page, '145-open-error');
    await openError.getByRole('button', { name: '关闭提示' }).click();
    await expect(openError).toBeHidden();
    await page.getByRole('button', { name: '更多操作 登录.json' }).click();
    await page.getByRole('menuitem', { name: '删除 登录.json' }).click();
    await expect(recent(page, '登录')).toHaveCount(0);
    await expect(recent(page, '账户')).toBeVisible();
    expect(await trash.jsonValue()).toMatchObject({ attempts: 1 });
    await evidence(page, '145-record-removed');
    await rename(file + '.offline', file);
    await app.evaluate(({ dialog }, restored) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [restored],
      });
    }, file);
    await retained(page.getByTestId('home-open'));

    await remove('delete', 2);
    await expect(recent(page, '登录')).toHaveCount(0);
    expect(await readFile(file + '.trashed', 'utf8')).toBe(bytes);
    const rebuilt = await client.create('登录');
    expect(rebuilt).not.toBe(original);
    await closeFile(page, '登录');
    expect(await readFile(file, 'utf8')).toBe(bytes);
    await recent(page, '登录').click();
    await blankHistory(page);
    const query = await agent.start(page, '同路径新建后还能看到什么？');
    expect(query.prompt).not.toContain('删除前的独有回复');
    expect(query.prompt).not.toContain('检查原稿');
    expect(await query.read()).toMatchObject({
      topLevelElements: [{ name: '登录卡片' }],
    });
    await finish(page, query, '重建稿里只有一张登录卡片');
    await evidence(page, '145-recreated');
    await closeFile(page, '登录');

    await rename(file, file + '.rebuilt');
    await rename(file + '.trashed', file);
    await recent(page, '登录').click();
    await blankHistory(page);
    const restored = await agent.start(page, '恢复后请检查画布');
    expect(restored.prompt).not.toContain('删除前的独有回复');
    expect(restored.prompt).not.toContain('重建稿里');
    expect(await restored.read()).toMatchObject({
      topLevelElements: [{ name: '登录卡片' }],
    });
    await finish(page, restored, '已核对恢复的文件');
    await closeFile(page, '登录');
    await recent(page, '账户').click();
    await expect(record(page)).toContainText('账户稿独立记录');
    await expect(prompt(page)).toHaveValue('仅账户稿可见');
    await evidence(page, '145-unaffected');
  } finally {
    await client.close();
  }
});
