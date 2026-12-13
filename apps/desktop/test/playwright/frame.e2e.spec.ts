import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './desktop';

test('新建设计稿，拖出画框并自动保存', async ({ desktop }) => {
  const { page, projectDir } = desktop;
  await page.getByTestId('home-create').click();
  await page.getByTestId('sidebar-tab-layers').click();
  await page.getByRole('button', { name: '画框', exact: true }).click();
  const stage = page.getByTestId('canvas-stage');
  await expect(stage.locator('canvas').first()).toBeVisible();
  await page.mouse.move(500, 280);
  await page.mouse.down();
  await page.mouse.move(700, 420, { steps: 10 });
  await page.mouse.up();

  const frame = page.locator('[data-layer-container="true"]');
  await expect(frame).toBeVisible();
  await expect(frame).toHaveAttribute('data-selected', 'true');
  const id = await frame.getAttribute('data-layer-id');
  const file = path.join(projectDir, '未命名.json');
  await expect
    .poll(async () => JSON.parse(await readFile(file, 'utf8')), {
      timeout: 10000,
    })
    .toMatchObject({
      children: [{ id, type: 'frame', width: 200, height: 140 }],
    });
});
