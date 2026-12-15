import { isBuiltin } from 'node:module';
import { build } from 'vite';

// Keep the test bundles separate from Forge's running dev server in .vite.
for (const target of ['main', 'preload']) {
  await build({
    configFile: `vite.${target}.config.mts`,
    define: {
      MAIN_WINDOW_VITE_DEV_SERVER_URL: 'undefined',
      MAIN_WINDOW_VITE_NAME: JSON.stringify('main_window'),
      DESIGN_AI_PLAYWRIGHT: 'true',
    },
    resolve: { conditions: ['node'], mainFields: ['module', 'main'] },
    build: {
      outDir: 'out/playwright/build',
      emptyOutDir: target === 'main',
      copyPublicDir: false,
      lib: {
        entry:
          target === 'main'
            ? 'src/electron-main/main.ts'
            : 'src/electron-preload/preload.ts',
        formats: ['cjs'],
        fileName: () => `${target}.cjs`,
      },
      rollupOptions: {
        external: (id) => isBuiltin(id) || id === 'electron',
      },
    },
  });
}

await build({
  configFile: 'vite.renderer.config.mts',
  logLevel: 'error',
  base: './',
  build: { outDir: 'out/playwright/renderer/main_window' },
});
