import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseDesignDocument } from '@design-ai/design-schema';
import type { Page } from '@playwright/test';
import { buildCanvasScene } from '../../src/electron-render/canvas-scene';
import { evidence } from './agent-ui';
import { expect } from './desktop';

export async function save(
  page: Page,
  projectDir: string,
  name: string,
  file: string | { portable: true } = '未命名.json',
  dir = process.env.DESIGN_AI_EVIDENCE!,
) {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
  const portable = typeof file !== 'string';
  const raw = await readFile(
    path.join(projectDir, portable ? '未命名.json' : file),
    'utf8',
  );

  const result = parseDesignDocument(raw);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const doc = result.document;
  await writeFile(
    path.join(dir, name + '.json'),
    portable ? JSON.stringify({ ...doc, filePath: undefined }, null, 2) : raw,
  );
  const scene = buildCanvasScene(doc);
  const bounds = (await page.getByTestId('canvas').boundingBox())!;
  const zoom = page.getByTestId('zoom-percentage');
  const fit = Math.min(
    (bounds.width - 620) / scene.width,
    (bounds.height - 120) / scene.height,
  );
  while (parseFloat(await zoom.innerText()) / 100 > Math.max(fit, 0.125)) {
    const previous = await zoom.innerText();
    await page.getByTestId('zoom-out').click();
    if ((await zoom.innerText()) === previous) break;
  }
  await evidence(page, name, dir);
  return doc;
}
