import { mkdir, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './desktop';

async function createSavedDesign(page: Page) {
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
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
}

for (const action of ['移走', '删除'] as const) {
  test(`外部${action}设计稿后，主页删除直接移除旧记录和对应标签，重启不恢复`, async ({
    desktop,
  }, info) => {
    const { app, page, projectDir, profile } = desktop;
    const file = path.join(projectDir, '未命名.json');
    const moved = path.join(projectDir, '归档', '未命名.json');
    await createSavedDesign(page);
    const bytes = await readFile(file);
    if (action === '移走') {
      await page.getByRole('tab', { name: '主页' }).click();
      await expect(page.getByTestId('tab-close')).toHaveCount(1);
      await mkdir(path.dirname(moved));
      await rename(file, moved);
    } else {
      await page.getByTestId('tab-close').press('Enter');
      await page.getByRole('button', { name: '文件', exact: true }).click();
      await page.getByRole('button', { name: '列表视图' }).click();
      await unlink(file);
    }
    const calls = await app.evaluateHandle(({ dialog, shell }) => {
      const counts = { confirmations: 0, trash: 0 };
      dialog.showMessageBox = async () => {
        counts.confirmations++;
        return { response: 0, checkboxChecked: false };
      };
      shell.trashItem = async () => {
        counts.trash++;
      };
      return counts;
    });
    const record = page.getByTestId('home-project');
    await expect(record).toHaveAttribute('data-file-path', file);
    await page.screenshot({ path: info.outputPath('before.png') });
    await page.getByRole('button', { name: '更多操作 未命名.json' }).click();
    await page.getByRole('menuitem', { name: '删除 未命名.json' }).click();
    await expect(record).toHaveCount(0);
    await expect(page.getByTestId('home-empty')).toBeVisible();
    await expect(page.getByTestId('tab-close')).toHaveCount(0);
    await expect(page.locator('[data-sonner-toast], .diagnostics')).toHaveCount(
      0,
    );
    expect(await calls.jsonValue()).toEqual({ confirmations: 0, trash: 0 });
    await expect
      .poll(async () =>
        JSON.parse(
          await readFile(path.join(profile, 'design-session.json'), 'utf8'),
        ),
      )
      .toEqual({ activeTab: 'home', projects: [], recent: [] });
    const restarted = await desktop.restart();
    await expect(restarted.getByTestId('home-empty')).toBeVisible();
    await expect(restarted.getByTestId('tab-close')).toHaveCount(0);
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
    if (action === '移走') expect(await readFile(moved)).toEqual(bytes);
    await restarted.screenshot({ path: info.outputPath('restarted.png') });
  });
}

test('确认期间文件被移走时浮动提示可关闭并自动消失，主页布局和记录保持不变', async ({
  desktop,
}, info) => {
  const { page, projectDir } = desktop;
  const file = path.join(projectDir, '未命名.json');
  await createSavedDesign(page);
  await page.getByTestId('tab-close').press('Enter');
  const recent = page.getByTestId('home-project');
  await expect(recent).toHaveAttribute('data-file-path', file);
  const bytes = await readFile(file);
  await desktop.app.evaluate(({ dialog }, file) => {
    dialog.showMessageBox = async () => {
      await process
        .getBuiltinModule('node:fs/promises')
        .rename(file, file + '.offline');
      return { response: 1, checkboxChecked: false };
    };
  }, file);
  const notice = page
    .locator('[data-sonner-toast]')
    .filter({ hasText: '无法删除设计稿' });
  const dismiss = notice.getByRole('button', { name: '关闭提示' });
  const actions = page.getByRole('button', { name: '更多操作 未命名.json' });
  const remove = async () => {
    const position = await recent.boundingBox();
    await actions.click();
    await page.getByRole('menuitem', { name: '删除 未命名.json' }).click();
    await expect(notice).toBeVisible();
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(notice).toContainText('找不到');
    await expect(dismiss).toBeVisible();
    await expect(page.locator('[role="menu"], .diagnostics')).toHaveCount(0);
    expect(await recent.boundingBox()).toEqual(position);
    await expect(notice.getByText(/ENOENT/)).toBeHidden();
  };
  await remove();
  await page.screenshot({
    path: info.outputPath('missing.png'),
    animations: 'disabled',
  });
  await notice.getByText('查看详情').click();
  await expect(notice.getByText(/ENOENT.*未命名.json/)).toBeVisible();
  await page.screenshot({
    path: info.outputPath('details.png'),
    animations: 'disabled',
  });
  await dismiss.click();
  await expect(notice).toHaveCount(0);
  await rename(file + '.offline', file);
  await page.getByRole('button', { name: '列表视图' }).click();
  await remove();
  await page.getByRole('button', { name: '网格视图' }).click();
  await expect(notice).toBeVisible();
  await expect(notice).toHaveCount(0, { timeout: 8_000 });
  await expect(recent).toHaveAttribute('data-file-path', file);
  expect(await readFile(file + '.offline')).toEqual(bytes);
  await page.screenshot({ path: info.outputPath('dismissed.png') });
});
