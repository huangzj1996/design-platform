import { mkdir, readFile } from 'node:fs/promises';
import type { DesignDocument } from '@design-ai/design-schema';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';

export const record = (page: Page) =>
  page.getByRole('region', { name: 'Codex 运行记录' });
export const stop = (page: Page) =>
  page.getByRole('button', { name: '停止', exact: true });
export const send = (page: Page) =>
  page.getByRole('button', { name: '发送提示词' });

export async function saveDesign(
  page: Page,
  projectDir: string,
): Promise<DesignDocument> {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
  return JSON.parse(
    await readFile(path.join(projectDir, '未命名.json'), 'utf8'),
  );
}

export async function expandSubtasks(turn: Locator) {
  await turn.getByTestId('agent-subtasks').click();
  const tasks = turn.getByTestId('agent-subtask');
  await expect(tasks.first()).toBeVisible();
  for (const task of await tasks.all()) await task.click();
}

export async function ask(page: Page, text: string) {
  await page.getByRole('textbox', { name: '设计提示词' }).fill(text);
  await send(page).click();
  await expect(record(page)).toContainText(text);
}

export async function evidence(
  page: Page,
  name: string,
  dir = process.env.DESIGN_AI_EVIDENCE,
) {
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.mouse.move(1, 1);
  await page.screenshot({
    path: path.join(dir, name + '.png'),
    animations: 'disabled',
    mask: [page.getByRole('dialog').locator('code')],
  });
}
