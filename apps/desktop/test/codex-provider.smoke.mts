import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  CodexProviderError,
  runCodex,
} from '../src/electron-main/codex-provider';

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
  await assert.rejects(
    runCodex({ ...request, cwd: path.join(cwd, 'missing') }),
    (error: unknown) =>
      error instanceof CodexProviderError && error.stage === 'startup',
  );
  console.log('Confirmed startup error for a missing working directory');

  const eventTypes = new Set<string>();
  const { value, stderr } = await runCodex({
    ...request,
    onEvent(event) {
      eventTypes.add(event.type);
      console.log(event.type);
    },
  });
  if (stderr) process.stderr.write(stderr);
  assert(eventTypes.has('thread.started'));
  assert(eventTypes.has('turn.completed'));
  assert.deepEqual(value, { status: 'ready' });
  console.log(JSON.stringify(value));
} finally {
  await rm(cwd, { recursive: true, force: true });
}
