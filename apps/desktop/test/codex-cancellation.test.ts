import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { runDesignCodex } from '../src/electron-main/codex-provider';
import { verifyCodexCancellation } from './verify-codex-cancellation';

it('waits for the cancelled process tree, discards its late reply and leaves unrelated processes running', async () => {
  const otherProcess = spawn(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)'],
    {
      stdio: 'ignore',
    },
  );
  const closed = once(otherProcess, 'close');
  try {
    await once(otherProcess, 'spawn');
    await verifyCodexCancellation();
    if (otherProcess.pid === undefined)
      throw new Error('Failed to start the unrelated test process');
    expect(process.kill(otherProcess.pid, 0)).toBe(true);
  } finally {
    otherProcess.kill();
    await closed;
  }
}, 15_000);

it('rejects an already cancelled request without publishing the abort reason', async () => {
  const reason = new Error('deadline reached');
  await expect(
    runDesignCodex({
      address: 'http://127.0.0.1:17890/mcp',
      token: 'test-token',
      prompt: 'Return ready.',
      onProgress() {},
      onActivity() {},
      signal: AbortSignal.abort(reason),
    }),
  ).rejects.toMatchObject({
    stage: 'cancelled',
    message: expect.not.stringContaining(reason.message),
  });
});
