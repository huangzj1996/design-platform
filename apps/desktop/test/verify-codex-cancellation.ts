import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { getEventListeners } from 'node:events';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  CodexProviderError,
  runDesignCodex,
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
  fs.writeFileSync(path.join(__dirname, 'late-reply.json'), reply);
}
if (process.platform === 'win32') {
  const timer = setInterval(() => {
    if (fs.existsSync(path.join(__dirname, 'caller-aborted'))) {
      clearInterval(timer);
      writeLateReply();
    }
  }, 10);
} else {
  process.on('SIGTERM', writeLateReply);
}
descendant.stdout.once('data', () => {
  fs.writeFileSync(path.join(__dirname,'execution.json'),JSON.stringify({
    pid: process.pid, descendant: descendant.pid,
    directory: path.dirname(output),
  }));
  process.stdout.write('{"type":"thread.started"}\\n');
});
`;

export async function verifyCodexCancellation() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'design-ai-codex-cancel-'));
  const pathKey =
    Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ??
    'PATH';
  const originalPath = process.env[pathKey];
  const originalHome = process.env.CODEX_HOME;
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
    await writeFile(path.join(cwd, 'config.toml'), 'model="design-test"');
    await writeFile(
      path.join(cwd, windows ? 'codex.cmd' : 'codex'),
      windows
        ? '@echo off\r\n"' + process.execPath + '" "%~dp0fixture.cjs" %*\r\n'
        : '#!/bin/sh\nexec "' +
            process.execPath +
            '" "$(dirname "$0")/fixture.cjs" "$@"\n',
      { mode: 0o755 },
    );
    process.env[pathKey] = `${cwd}${path.delimiter}${originalPath ?? ''}`;
    process.env.CODEX_HOME = cwd;
    await assert.rejects(
      runDesignCodex({
        address: 'http://127.0.0.1:17890/mcp',
        token: 'test-token',
        prompt: 'Return ready.',
        onProgress() {},
        signal: controller.signal,
        onActivity() {
          const { pid, descendant, directory } = JSON.parse(
            readFileSync(path.join(cwd, 'execution.json'), 'utf8'),
          );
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
    if (originalHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = originalHome;
    await rm(cwd, { recursive: true, force: true });
  }
}
