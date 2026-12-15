import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import base from '../../../vitest.config.mts';

// 只替换本次测试加载的一个模块。保留原模块 ID，确保相对依赖仍来自工作区。
const source = process.env.LOCK_SOURCE;
const copy = process.env.LOCK_COPY;

export default defineConfig({
  resolve: base.resolve,
  plugins: [
    {
      name: 'editor-lock-scratch',
      enforce: 'pre',
      load(id) {
        if (source && copy && path.resolve(id) === source) {
          return readFileSync(copy, 'utf8');
        }
      },
    },
  ],
  test: {
    include: ['.agents/skills/verify-editor-lock/probe.test.ts'],
    environment: 'jsdom',
    fsModuleCache: false,
    restoreMocks: true,
  },
});
