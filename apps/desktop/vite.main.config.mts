import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import { designSkills } from './src/electron-main/design-skills.mjs';

export default defineConfig({
  plugins: [
    {
      name: 'design-skills',
      buildStart() {
        for (const skill of designSkills) {
          const fileName = skill + '/SKILL.md';
          const source = path.join(
            import.meta.dirname,
            'src/electron-main',
            fileName,
          );
          this.addWatchFile(source);
          this.emitFile({
            type: 'asset',
            fileName,
            source: readFileSync(source),
          });
        }
      },
    },
  ],
});
