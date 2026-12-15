import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseArgs } from 'node:util';

const root = path.resolve(import.meta.dirname, '../../../..');
const desktop = path.join(root, 'apps/desktop');
const { positionals: specs, values } = parseArgs({
  allowPositionals: true,
  options: { grep: { type: 'string', short: 'g' } },
});
for (const spec of specs) {
  if (
    !/^[\w-]+\.(e2e|visual)\.spec\.ts$/.test(spec) ||
    !existsSync(path.join(desktop, 'test/playwright', spec))
  ) {
    throw new Error('未找到桌面用例文件 ' + spec);
  }
  if (spec === 'agent-live.e2e.spec.ts') {
    throw new Error(
      '真实模型会对外发送数据，请按 docs/desktop-testing.md 单独验收',
    );
  }
}

const base = path.join(desktop, 'out/verify-desktop');
mkdirSync(base, { recursive: true });
const dir = mkdtempSync(
  path.join(base, new Date().toISOString().replaceAll(':', '-') + '-'),
);
console.log('本次证据', dir);
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const args = [
  'test',
  '-c',
  specs.length
    ? 'apps/desktop/playwright.config.ts'
    : '.agents/skills/verify-desktop/scripts',
  '--workers=1',
  '--reporter=list',
  '--output',
  path.join(dir, 'results'),
  // 只有无凭据的空白稿流程开启追踪，避免记录 MCP 设置里的令牌。
  specs.length ? '--trace=off' : '--trace=on',
  ...specs.map((name) => name.replaceAll('.', '\\.') + '$'),
  ...(values.grep ? ['-g', values.grep] : []),
];
const git = (...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const revision = git('rev-parse', 'HEAD');
const dirty = Boolean(git('status', '--porcelain'));
const env = {
  ...process.env,
  DESIGN_AI_EVIDENCE: path.join(dir, 'screenshots'),
};
delete env.DESIGN_AI_LIVE_CODEX;
delete env.DESIGN_AI_FORGE_EXECUTABLE;

const result = spawnSync(process.execPath, [cli, ...args], {
  cwd: root,
  env,
  encoding: 'utf8',
  maxBuffer: 16 * 1024 * 1024,
});
writeFileSync(path.join(dir, 'stdout.log'), result.stdout ?? '');
writeFileSync(path.join(dir, 'stderr.log'), result.stderr ?? '');
writeFileSync(
  path.join(dir, 'run.json'),
  JSON.stringify(
    {
      revision,
      dirty,
      node: process.version,
      args: process.argv.slice(2),
      exitCode: result.status,
      signal: result.signal,
    },
    null,
    2,
  ) + '\n',
);
process.stdout.write(result.stdout ?? '');
process.stderr.write(result.stderr ?? '');
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
