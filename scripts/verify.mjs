import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { pr: { type: 'boolean' } } });
const mode = values.pr ? 'pr' : 'full';
const out = path.resolve('apps/desktop/out');
const folder = path.join(out, `design-ai-${process.platform}-${process.arch}`);
const executable = path.join(
  folder,
  process.platform === 'win32'
    ? 'design-ai.exe'
    : process.platform === 'darwin'
      ? 'design-ai.app/Contents/MacOS/design-ai'
      : 'design-ai',
);
const report = {
  mode,
  commit: execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim(),
  dirty: Boolean(
    execSync('git status --porcelain', { encoding: 'utf8' }).trim(),
  ),
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  startedAt: new Date().toISOString(),
  steps: [],
  passed: false,
};
const env = { ...process.env };
delete env.DESIGN_AI_FORGE_EXECUTABLE;
delete env.DESIGN_AI_LIVE_CODEX;

function run(command, extraEnv = {}) {
  console.log(`\n>>> ${command}`);
  const step = { command, passed: false };
  report.steps.push(step);
  const start = Date.now();
  try {
    execSync(command, { stdio: 'inherit', env: { ...env, ...extraEnv } });
    step.passed = true;
  } finally {
    step.durationMs = Date.now() - start;
  }
}

function verifyPackage() {
  run('pnpm test:driver');
  run('pnpm package', { DESIGN_AI_VERIFY_PACKAGE: '1' });
  if (!existsSync(executable))
    throw new Error(`找不到 Forge 成品 ${executable}`);
  run(
    'pnpm --dir apps/desktop exec playwright test --project=e2e mcp-login --workers=1 --output=out/test-results-forge',
    {
      DESIGN_AI_FORGE_EXECUTABLE: executable,
    },
  );
}

try {
  run('pnpm lint');
  run('pnpm format:check');
  run('pnpm spellcheck');
  run('pnpm typecheck');
  run('pnpm test --maxWorkers=2 --testTimeout=30000 --allowOnly=false');
  run('pnpm --dir apps/desktop run test:desktop --workers=1 --forbid-only');
  if (mode === 'full') verifyPackage();
  report.passed = true;
} catch (error) {
  report.failure = error.message;
  console.error(error.message);
  process.exitCode = error.status || 1;
} finally {
  mkdirSync(out, { recursive: true });
  const file = path.join(
    out,
    mode === 'pr' ? 'verification-pr.json' : 'verification.json',
  );
  writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  console.log(`验收${report.passed ? '通过' : '失败'}，记录见 ${file}`);
}
