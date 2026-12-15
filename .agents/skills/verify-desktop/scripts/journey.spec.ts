import { existsSync } from 'node:fs';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '../../../../apps/desktop/test/playwright/desktop';

let workspace: string | undefined;

// desktop 是逐用例夹具，afterAll 在其关闭窗口、清理临时目录后运行。
test.afterAll(() => {
  if (workspace) {
    expect(existsSync(workspace), '临时工作区仍存在 ' + workspace).toBe(false);
    console.log('临时工作区已移除', workspace);
  }
});

test('新建画框，调整宽度，撤销重做，保存并从主页重开', async ({
  desktop,
}, info) => {
  const { app, page, profile, projectDir } = desktop;
  workspace = path.dirname(profile);
  const build = path.resolve('apps/desktop/out/playwright');
  const file = path.join(projectDir, '未命名.json');
  const layer = page.locator('[data-layer-container="true"]');
  const width = page.getByTestId('property-width');
  const height = page.getByTestId('property-height');

  async function capture(name: string) {
    await page.screenshot({
      path: info.outputPath(name + '.png'),
      animations: 'disabled',
    });
    await writeFile(
      info.outputPath(name + '.aria.yml'),
      await page.locator('body').ariaSnapshot(),
    );
  }

  await test.step('只读检查测试构建、临时目录和空主页', async () => {
    const instance = await app.evaluate(({ app }) => ({
      pid: process.pid,
      processIds: app.getAppMetrics().map(({ pid }) => pid),
      entry: process.argv.find((arg) => arg.endsWith('main.cjs')),
      profile: app.getPath('userData'),
      projects: process.env.DESIGN_AI_PROJECT_DIR,
    }));
    console.log('Electron', instance, '证据目录', info.outputDir);
    expect(app.process().exitCode).toBeNull();
    const window = await app.browserWindow(page);
    expect(instance.processIds).toContain(
      await window.evaluate((win) => win.webContents.getOSProcessId()),
    );
    expect(instance).toMatchObject({
      entry: path.join(build, 'build/main.cjs'),
      profile,
      projects: projectDir,
    });
    expect(fileURLToPath(page.url())).toBe(
      path.join(build, 'renderer/main_window/index.html'),
    );
    await expect(page.getByTestId('home-empty')).toBeVisible();
    await expect(page.getByTestId('home-create')).toBeEnabled();
    await capture('01-home');
  });

  const id =
    await test.step('从空主页新建，在画布拖出 200 × 140 的画框', async () => {
      await page.getByTestId('home-create').click();
      await page.getByTestId('sidebar-tab-layers').click();
      await page.getByRole('button', { name: '画框', exact: true }).click();
      await expect(
        page.getByTestId('canvas-stage').locator('canvas').first(),
      ).toBeVisible();
      await page.mouse.move(500, 280);
      await page.mouse.down();
      await page.mouse.move(700, 420, { steps: 10 });
      await page.mouse.up();
      await expect(layer).toHaveAttribute('data-selected', 'true');
      await expect(layer).toHaveAttribute('data-layer-id', /.+/);
      await expect(width).toHaveValue('200');
      await expect(height).toHaveValue('140');
      return (await layer.getAttribute('data-layer-id'))!;
    });

  async function checkFile(expectedWidth: number, name: string) {
    await expect
      .poll(async () => JSON.parse(await readFile(file, 'utf8')), {
        timeout: 10000,
      })
      .toMatchObject({
        children: [{ id, type: 'frame', width: expectedWidth, height: 140 }],
      });
    await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
    await copyFile(file, info.outputPath(name + '.json'));
    await capture(name);
  }

  await test.step('等待自动保存，核对图层 ID 和磁盘尺寸', () =>
    checkFile(200, '02-auto'));
  await test.step('分别从画布和图层树重选，把宽度改为 240', async () => {
    await expect(page.getByTestId('tool-pointer')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.mouse.click(440, 220);
    await expect(layer).toHaveAttribute('data-selected', 'false');
    await page.mouse.click(600, 350);
    await expect(layer).toHaveAttribute('data-selected', 'true');
    await expect(width).toHaveValue('200');
    await page.mouse.click(440, 220);
    await expect(layer).toHaveAttribute('data-selected', 'false');
    await expect(page.getByTestId('property-panel')).toBeHidden();
    await layer.locator('button[aria-pressed]').click();
    await expect(layer).toHaveAttribute('data-selected', 'true');
    await width.fill('240');
    await width.press('Enter');
    await page.getByTestId('sidebar-tab-layers').click();
    await expect(width).toHaveValue('240');
    await capture('03-edit');
  });

  await test.step('快捷键撤销、重做，再从更多操作撤销、重做', async () => {
    await page.keyboard.press('Control+z');
    await expect(width).toHaveValue('200');
    await capture('04-undo');
    await page.keyboard.press('Control+Shift+z');
    await expect(width).toHaveValue('240');
    await page.keyboard.press('Control+z');
    await expect(width).toHaveValue('200');
    await page.keyboard.press('Control+y');
    await expect(width).toHaveValue('240');
    for (const [name, value] of [
      ['撤销', '200'],
      ['重做', '240'],
    ]) {
      await page.getByTestId('file-actions-toggle').click();
      await page.getByRole('button', { name, exact: true }).click();
      await expect(width).toHaveValue(value);
    }
    await expect(page.getByTestId('tab-unsaved')).toBeVisible();
    await page.keyboard.press('Control+s');
    await checkFile(240, '05-saved');
  });

  await test.step('关闭标签，从最近使用重开同一文件并复核画框', async () => {
    await page.getByRole('tab', { selected: true }).hover();
    await page.getByTestId('tab-close').click();
    await expect(page.getByTestId('editor')).toHaveCount(0);
    const recent = page.getByTestId('home-project');
    await expect(recent).toHaveAttribute('data-file-path', file);
    await capture('06-recent');
    await recent.click();
    await page.getByTestId('sidebar-tab-layers').click();
    await expect(layer).toHaveAttribute('data-layer-id', id);
    await layer.locator('button[aria-pressed]').click();
    await expect(layer).toHaveAttribute('data-selected', 'true');
    await expect(width).toHaveValue('240');
    await expect(height).toHaveValue('140');
    await capture('07-reopened');
  });
});
