import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  expect,
  test as base,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

interface Desktop {
  app: ElectronApplication;
  page: Page;
  projectDir: string;
}

export const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ playwright }, use, testInfo) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'design-ai-playwright-'));
    const profile = path.join(dir, 'profile');
    const projectDir = path.join(dir, 'projects');
    let app: ElectronApplication | undefined;
    try {
      app = await playwright._electron.launch({
        timeout: 15000,
        args: [
          `--user-data-dir=${profile}`,
          '--force-device-scale-factor=1',
          path.resolve(__dirname, '../../out/playwright/build/main.cjs'),
        ],
        env: { ...process.env, DESIGN_AI_PROJECT_DIR: projectDir },
      });
      const page = await app.firstWindow({ timeout: 10000 });
      expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(
        profile,
      );
      const window = await app.browserWindow(page);
      await window.evaluate((win) => win.setContentSize(1200, 720));
      await expect(page.getByTestId('home-empty')).toBeVisible();
      expect(
        await window.evaluate((win) => win.webContents.isDevToolsOpened()),
      ).toBe(false);
      await use({ app, page, projectDir });
      if (testInfo.status !== testInfo.expectedStatus && !page.isClosed()) {
        await testInfo.attach('desktop', {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      }
    } finally {
      try {
        await app?.close();
      } finally {
        await rm(dir, { recursive: true, force: true, maxRetries: 5 });
      }
    }
  },
});

export { expect };
