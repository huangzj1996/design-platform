import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test/playwright',
  outputDir: './out/test-results',
  workers: 1,
  updateSnapshots: 'none',
  snapshotPathTemplate:
    '{testDir}/snapshots/{testFilePath}/{arg}-{platform}{ext}',
  projects: [
    { name: 'e2e', testMatch: '**/*.e2e.spec.ts' },
    { name: 'visual', testMatch: '**/*.visual.spec.ts' },
  ],
});
