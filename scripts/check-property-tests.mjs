import { globSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { createVitest } from 'vitest/node';

// Look outside Vitest's include patterns too: Playwright specs can otherwise
// contain fast-check properties that the property suite never discovers.
const candidates = globSync(
  [
    '{apps,packages}/*/test/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
    '{apps,packages}/*/**/*.property.test.*',
  ],
  { exclude: ['**/node_modules/**', '**/dist/**', '**/out/**', '**/.vite/**'] },
);
const vitest = await createVitest('test', { watch: false });
try {
  const specs = await vitest.globTestSpecifications(['.property.test.ts']);
  const discovered = new Set(
    specs.map(({ moduleId }) => path.relative(process.cwd(), moduleId)),
  );
  if (!discovered.size) throw new Error('Vitest 未发现属性测试');
  for (const file of new Set(candidates)) {
    if (!statSync(file).isFile()) continue;
    if (file.endsWith('.property.test.ts') && discovered.has(file)) continue;
    const { importedFiles } = ts.preProcessFile(
      readFileSync(file, 'utf8'),
      true,
      true,
    );
    if (
      file.includes('.property.test.') ||
      importedFiles.some(({ fileName }) => fileName === 'fast-check')
    ) {
      console.error(
        `${file} 不会被属性测试命令执行，请将属性用例放在对应包的 test/**/*.property.test.ts 中。`,
      );
      process.exitCode = 1;
    }
  }
  if (!process.exitCode)
    console.log(`Vitest 已发现 ${discovered.size} 个属性测试文件。`);
} finally {
  await vitest.close();
}
