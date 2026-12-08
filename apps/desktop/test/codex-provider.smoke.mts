import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  CodexProviderError,
  runCodex,
} from '../src/electron-main/codex-provider';
import { verifyCodexCancellation } from './verify-codex-cancellation';

await verifyCodexCancellation();
console.log(
  'PASS: cancellation waited for process exit and temporary resource cleanup',
);
if (!process.argv.includes('--cancel-only')) await verifyLocalCodex();

async function verifyLocalCodex() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'design-ai-codex-smoke-'));
  const request = {
    cwd,
    prompt: 'Return "ready" as the status.\nDo not use any tools.',
    schema: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['ready'] } },
      required: ['status'],
      additionalProperties: false,
    },
  };

  try {
    console.log(`Codex working directory: ${cwd}`);
    const eventTypes = new Set<string>();
    const signal = AbortSignal.timeout(60_000);
    const { value, stderr } = await runCodex({
      ...request,
      signal,
      onEvent(event) {
        eventTypes.add(event.type);
        if (event.type === 'error' && typeof event.message === 'string') {
          console.error(`${event.type}: ${event.message}`);
        } else {
          console.log(event.type);
        }
      },
    });
    if (stderr) process.stderr.write(stderr);
    assert(eventTypes.has('thread.started'));
    assert(eventTypes.has('turn.completed'));
    assert.deepEqual(value, { status: 'ready' });
    console.log(JSON.stringify(value));

    await assert.rejects(
      runCodex({ ...request, cwd: path.join(cwd, 'missing'), signal }),
      (error: unknown) =>
        error instanceof CodexProviderError && error.stage === 'startup',
    );
    console.log(
      'PASS: startup failure test with an intentionally missing directory',
    );
  } catch (error) {
    if (!(error instanceof CodexProviderError)) throw error;
    console.error(`Codex failed at ${error.stage}: ${error.message}`);
    if (error.stderr) process.stderr.write(error.stderr);
    process.exitCode = 1;
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
