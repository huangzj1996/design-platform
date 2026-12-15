import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

const fileName = 'design/SKILL.md';
const source = path.join(import.meta.dirname, 'src/electron-main', fileName);

export default defineConfig({
  plugins: [
    {
      name: 'design-skill',
      buildStart() {
        this.addWatchFile(source);
        this.emitFile({
          type: 'asset',
          fileName,
          source: readFileSync(source),
        });
      },
    },
  ],
});
