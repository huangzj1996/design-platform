import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { getEventListeners } from 'node:events';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  CodexProviderError,
  runCodex,
} from '../src/electron-main/codex-provider';

const fixture = `
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const output = process.argv[process.argv.indexOf('--output-last-message') + 1];
const descendant = spawn(process.execPath, ['-e', \`
  process.on('SIGTERM', () => setTimeout(() => process.exit(0), 100));
  process.stdout.write('ready');
  setTimeout(() => process.exit(), 8000);
\`], { detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'ignore'] });
function writeLateReply() {
  const reply = '{"status":"ready"}';
  fs.writeFileSync(output, reply);
  fs.writeFileSync('late-reply.json', reply);
}
if (process.platform === 'win32') {
  const timer = setInterval(() => {
    if (fs.existsSync('caller-aborted')) {
      clearInterval(timer);
      writeLateReply();
    }
  }, 10);
} else {
  process.on('SIGTERM', writeLateReply);
}
descendant.stdout.once('data', () => {
  process.stdout.write(JSON.stringify({
    type: 'thread.started', pid: process.pid, descendant: descendant.pid,
    directory: path.dirname(output),
  }) + '\\n');
});
`;

export async function verifyCodexCancellation() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'design-ai-codex-cancel-'));
  const pathKey =
    Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ??
    'PATH';
  const originalPath = process.env[pathKey];
  const originalNode = process.env.DESIGN_AI_FIXTURE_NODE;
  const controller = new AbortController();
  const listenerCount = getEventListeners(controller.signal, 'abort').length;
  const windows = process.platform === 'win32';
  const abort = () => {
    controller.abort();
    if (windows) writeFileSync(path.join(cwd, 'caller-aborted'), '');
  };
  let deadline = setTimeout(abort, 5000);
  let execution:
    | { pid: number; descendant: number; directory: string }
    | undefined;
  try {
    await writeFile(path.join(cwd, 'fixture.cjs'), fixture);
    await writeFile(
      path.join(cwd, windows ? 'codex.cmd' : 'codex'),
      windows
        ? '@echo off\r\n"%DESIGN_AI_FIXTURE_NODE%" "%~dp0fixture.cjs" %*\r\n'
        : '#!/bin/sh\nexec "$DESIGN_AI_FIXTURE_NODE" "$(dirname "$0")/fixture.cjs" "$@"\n',
      { mode: 0o755 },
    );
    process.env[pathKey] = `${cwd}${path.delimiter}${originalPath ?? ''}`;
    process.env.DESIGN_AI_FIXTURE_NODE = process.execPath;
    await assert.rejects(
      runCodex({
        cwd,
        prompt: 'Return ready.',
        schema: {
          type: 'object',
          properties: { status: { const: 'ready' } },
          required: ['status'],
          additionalProperties: false,
        },
        signal: controller.signal,
        onEvent(event) {
          if (event.type !== 'thread.started') return;
          const { pid, descendant, directory } = event;
          assert(typeof pid === 'number');
          assert(typeof descendant === 'number');
          assert(typeof directory === 'string');
          assert(process.kill(pid, 0));
          assert(process.kill(descendant, 0));
          execution = { pid, descendant, directory };
          clearTimeout(deadline);
          deadline = setTimeout(abort, 100);
        },
      }),
      (error: unknown) =>
        error instanceof CodexProviderError && error.stage === 'cancelled',
    );
    assert(execution, 'The fixture must be running when the deadline expires');
    for (const pid of [execution.pid, execution.descendant]) {
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    }
    await assert.rejects(stat(execution.directory), { code: 'ENOENT' });
    assert.equal(
      getEventListeners(controller.signal, 'abort').length,
      listenerCount,
    );
    const lateReply = await readFile(path.join(cwd, 'late-reply.json'), 'utf8');
    assert.deepEqual(JSON.parse(lateReply), { status: 'ready' });
  } finally {
    clearTimeout(deadline);
    if (originalPath === undefined) delete process.env[pathKey];
    else process.env[pathKey] = originalPath;
    if (originalNode === undefined) delete process.env.DESIGN_AI_FIXTURE_NODE;
    else process.env.DESIGN_AI_FIXTURE_NODE = originalNode;
    await rm(cwd, { recursive: true, force: true });
  }
}
