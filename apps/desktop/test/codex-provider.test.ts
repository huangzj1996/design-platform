import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import spawnCodex from 'cross-spawn';
import { runCodex } from '../src/electron-main/codex-provider';

vi.mock('cross-spawn', () => ({ default: vi.fn() }));

let cwd: string;

beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), 'design-ai-codex-test-'));
  vi.mocked(spawnCodex).mockReset();
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

const prompt = '请返回 "ready"\n保留换行';
const schema = {
  type: 'object',
  properties: { status: { type: 'string', enum: ['ready'] } },
  required: ['status'],
  additionalProperties: false,
};

function runFixture(source: string) {
  return vi.mocked(spawnCodex).mockImplementation((_command, args, options) =>
    spawn(
      process.execPath,
      [
        '-e',
        `
          const fs = require('node:fs');
          const arg = name => process.argv[process.argv.indexOf(name) + 1];
          const output = arg('--output-last-message');
          ${source}
        `,
        '--',
        ...(args ?? []),
      ],
      options ?? {},
    ),
  );
}

it('passes the original prompt, streams events during execution and returns validated JSON with diagnostics', async () => {
  const fixture = runFixture(`
    process.stdout.write('{"type":"thread.started"}\\n');
    process.stdout.write('{"type":"item.completed","item":');
    setTimeout(() => process.stdout.write('{"text":"你好"}}'), 20);
    const prompt = fs.readFileSync(0, 'utf8');
    const schema = fs.readFileSync(arg('--output-schema'), 'utf8');
    process.stderr.write('ordinary warning\\n');
    fs.writeFileSync(output, JSON.stringify({
      status: prompt === ${JSON.stringify(prompt)}
        && schema === ${JSON.stringify(JSON.stringify(schema))}
        ? 'ready' : 'invalid'
    }));
    const timer = setInterval(() => {
      if (fs.existsSync('event-received')) clearInterval(timer);
    }, 10);
    setTimeout(() => process.exit(9), 2000).unref();
  `);
  const events: string[] = [];
  const result = await runCodex({
    prompt,
    cwd,
    schema,
    onEvent(event) {
      events.push(event.type);
      if (event.type === 'thread.started') {
        writeFileSync(path.join(cwd, 'event-received'), '');
      }
    },
  });
  expect(result).toEqual({
    value: { status: 'ready' },
    stderr: 'ordinary warning\n',
  });
  expect(events).toEqual(['thread.started', 'item.completed']);
  expect(fixture).toHaveBeenCalledWith(
    'codex',
    [
      'exec',
      '--json',
      '--sandbox',
      'read-only',
      '--ephemeral',
      '-c',
      'approval_policy="never"',
      '--skip-git-repo-check',
      '--output-schema',
      expect.any(String),
      '--output-last-message',
      expect.any(String),
      '-',
    ],
    { cwd, stdio: 'pipe', windowsHide: true },
  );
  const args = fixture.mock.calls[0]?.[1] ?? [];
  const schemaPath = args[args.indexOf('--output-schema') + 1];
  await expect(stat(path.dirname(schemaPath))).rejects.toMatchObject({
    code: 'ENOENT',
  });
});

it('reports a missing executable as a startup failure', async () => {
  vi.mocked(spawnCodex).mockImplementation((_command, _args, options) =>
    spawn(path.join(cwd, 'missing-codex'), [], options ?? {}),
  );
  await expect(runCodex({ prompt, cwd, schema })).rejects.toMatchObject({
    stage: 'startup',
    message: expect.stringContaining('ENOENT'),
  });
});

it.each([
  [
    'execution',
    "process.stderr.write('model unavailable'); process.exitCode = 3;",
  ],
  [
    'permission',
    `
    process.stdout.write(JSON.stringify({
      type: 'turn.failed', error: { message: 'Permission denied' },
    }) + '\\n');
    process.exitCode = 1;
  `,
  ],
  [
    'execution',
    "process.stderr.write('2026-12-08T03:00:00Z  WARN Permission denied for an optional resource'); process.exitCode = 3;",
  ],
  [
    'execution',
    `
    process.stdout.write(JSON.stringify({
      type: 'turn.failed', error: { message: 'Model unavailable' },
    }) + '\\n');
    process.stderr.write('Optional logging unavailable: permission denied');
    process.exitCode = 3;
  `,
  ],
  ['jsonl', "process.stdout.write('invalid line\\n'); process.exitCode = 3;"],
  ['jsonl', "process.stdout.write('invalid line\\n');"],
  ['jsonl', 'process.stdout.write(\'{"text":"missing type"}\\n\');'],
  ['missing-output', ''],
  ['missing-output', "fs.writeFileSync(output, '  ');"],
  ['invalid-output', "fs.writeFileSync(output, '{invalid}');"],
  ['validation', 'fs.writeFileSync(output, \'{"status":"unexpected"}\');'],
])('reports %s and cleans temporary files', async (stage, source) => {
  const fixture = runFixture(`fs.readFileSync(0); ${source}`);
  await expect(runCodex({ prompt, cwd, schema })).rejects.toMatchObject({
    stage,
  });
  const args = fixture.mock.calls[0]?.[1] ?? [];
  const outputPath = args[args.indexOf('--output-last-message') + 1];
  await expect(stat(path.dirname(outputPath))).rejects.toMatchObject({
    code: 'ENOENT',
  });
});
