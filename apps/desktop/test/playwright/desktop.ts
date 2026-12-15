import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createTestProfile } from '../../scripts/test-profile.mjs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  expect,
  test as base,
  type Browser,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

interface Desktop {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly profile: string;
  readonly projectDir: string;
  restart(options?: {
    projectDir?: string;
    executable?: string;
  }): Promise<Page>;
  close(): Promise<void>;
}

export const test = base.extend<{
  desktop: Desktop;
  preferredPort: number | undefined;
  codexBin: string | undefined;
}>({
  preferredPort: [undefined, { option: true }],
  codexBin: [undefined, { option: true }],
  desktop: async ({ playwright, preferredPort, codexBin }, use, testInfo) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'design-ai-playwright-'));
    const profile = path.join(dir, 'profile');
    let projectDir = path.join(dir, 'projects');
    const args = [
      `--user-data-dir=${profile}`,
      '--force-device-scale-factor=1',
    ];
    let app: ElectronApplication | undefined;
    let page: Page | undefined;
    let stop: (() => Promise<void>) | undefined;

    async function close() {
      await stop?.();
      stop = undefined;
      app = undefined;
      page = undefined;
    }

    // Forge disables Node inspection. Attach only to the packaged renderer.
    async function launchPackaged(executable: string, env: NodeJS.ProcessEnv) {
      const endpoint = path.join(profile, 'DevToolsActivePort');
      await rm(endpoint, { force: true });
      const packaged = spawn(
        executable,
        [...args, '--remote-debugging-port=0'],
        {
          env,
          stdio: 'ignore',
        },
      );
      await once(packaged, 'spawn');
      const exited = once(packaged, 'exit');
      let browser: Browser | undefined = undefined;
      stop = async () => {
        try {
          if (page) {
            if (!page.isClosed()) await page.close();
            await expect.poll(() => packaged.exitCode).toBe(0);
          }
        } finally {
          if (packaged.exitCode === null) packaged.kill();
          await exited;
          await browser?.close();
        }
      };
      await expect
        .poll(async () => readFile(endpoint, 'utf8').catch(() => ''), {
          timeout: 15000,
        })
        .toMatch(/^\d+\r?\n\/devtools\/browser\//);
      const [port, socket] = (await readFile(endpoint, 'utf8')).split(/\r?\n/);
      browser = await playwright.chromium.connectOverCDP(
        `ws://127.0.0.1:${port}${socket}`,
      );
      const context = browser.contexts()[0];
      return context.pages()[0] ?? (await context.waitForEvent('page'));
    }

    const restart: Desktop['restart'] = async (options = {}) => {
      await close();
      projectDir = options.projectDir ?? projectDir;
      const env: Record<string, string> = {
        ...process.env,
        DESIGN_AI_PROJECT_DIR: projectDir,
      };
      if (codexBin) {
        const key =
          Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ??
          'PATH';
        env[key] = codexBin + path.delimiter + env[key];
        env.CODEX_HOME = codexBin;
        delete env.CODEX_API_KEY;
        delete env.OPENAI_API_KEY;
      }
      if (options.executable) {
        page = await launchPackaged(options.executable, env);
        return page;
      }
      const launched = await playwright._electron.launch({
        timeout: 15000,
        args: [
          ...args,
          path.resolve(__dirname, '../../out/playwright/build/main.cjs'),
        ],
        env,
      });
      app = launched;
      stop = async () => {
        const child = launched.process();
        if (child.exitCode === null && child.signalCode === null)
          await launched.close();
      };
      page = await launched.firstWindow({ timeout: 10000 });
      expect(
        await launched.evaluate(({ app }) => app.getPath('userData')),
      ).toBe(profile);
      const window = await launched.browserWindow(page);
      await window.evaluate((win) => win.setContentSize(1200, 720));
      expect(
        await window.evaluate((win) => win.webContents.isDevToolsOpened()),
      ).toBe(false);
      return page;
    };

    try {
      await createTestProfile(profile, preferredPort);
      const initial = await restart();
      await expect(initial.getByTestId('home-empty')).toBeVisible();
      await use({
        get app() {
          if (!app) throw new Error('当前窗口未连接 Electron 主进程');
          return app;
        },
        get page() {
          if (!page) throw new Error('桌面窗口已关闭');
          return page;
        },
        get projectDir() {
          return projectDir;
        },
        profile,
        restart,
        close,
      });
    } finally {
      try {
        if (
          testInfo.status !== testInfo.expectedStatus &&
          page &&
          !page.isClosed()
        ) {
          await testInfo.attach('desktop', {
            body: await page.screenshot({
              timeout: 5000,
              mask: [page.getByRole('region').locator('code')],
            }),
            contentType: 'image/png',
          });
        }
      } finally {
        await close().finally(() =>
          rm(dir, { recursive: true, force: true, maxRetries: 5 }),
        );
      }
    }
  },
});

export { expect };
