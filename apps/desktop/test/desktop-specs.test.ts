import { globSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import config from '../playwright.config';

it('桌面和验收技能中的 spec 文件必须位于 Playwright 的测试目录并匹配项目', () => {
  const root = path.resolve(import.meta.dirname, '../../..');
  const testDir = path.resolve(import.meta.dirname, '..', config.testDir!);
  const files = globSync(
    ['apps/desktop/**/*.spec.*', '.agents/skills/verify-desktop/**/*.spec.*'],
    {
      cwd: root,
      exclude: ['**/node_modules/**', '**/out/**', '**/dist/**', '**/.vite/**'],
    },
  ).filter((file) => statSync(path.join(root, file)).isFile());

  expect(files.length).toBeGreaterThan(0);
  const missed = files.filter((file) => {
    const relative = path.relative(testDir, path.join(root, file));
    if (relative.startsWith('..' + path.sep)) return true;
    return !config.projects?.some(({ testMatch }) =>
      [testMatch]
        .flat()
        .some((pattern) =>
          typeof pattern === 'string'
            ? path.matchesGlob(relative, pattern)
            : pattern?.test(relative),
        ),
    );
  });
  expect(missed, '以下文件不会进入常规桌面测试').toEqual([]);
});
