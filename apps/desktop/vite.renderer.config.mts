import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  plugins: [tailwindcss()],
  // Static and dynamic Lucide imports otherwise split the dev entry into one request per icon.
  optimizeDeps: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'lucide-icons',
              test: /lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/,
            },
          ],
        },
      },
    },
  },
  resolve: {
    tsconfigPaths: true,
    // Forge preserves symlinks by default. Resolve workspace links in dev
    // so Vite watches rebuilt packages as source instead of caching them.
    ...(command === 'serve' ? { preserveSymlinks: false } : {}),
  },
  server: {
    // WSL forwards the IPv4 loopback to the Windows Electron process.
    host: process.env.WSL_DISTRO_NAME ? '127.0.0.1' : undefined,
  },
}));
