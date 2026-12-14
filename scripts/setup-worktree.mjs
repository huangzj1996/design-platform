import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';

// A worktree on C: can reuse the main checkout's pnpm store on D:.
const useLocalStore =
  process.platform === 'win32' && existsSync('D:/.pnpm-store');

console.log(process.version);
try {
  execSync('pnpm -v', { stdio: 'inherit' });
  execSync(
    useLocalStore
      ? 'pnpm install --frozen-lockfile --offline --store-dir D:/.pnpm-store'
      : 'pnpm install --frozen-lockfile --prefer-offline',
    { stdio: 'inherit' },
  );
  execSync('pnpm build', { stdio: 'inherit' });
} catch (error) {
  console.error(error.message);
  process.exitCode = error.status ?? 1;
}
