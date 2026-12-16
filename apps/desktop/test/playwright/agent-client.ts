import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Page } from '@playwright/test';
import { ask, stop } from './agent-ui';
import { expect, test as base } from './desktop';
import { connectClient } from './mcp-client';

async function connect(socket: Socket) {
  const lines = createInterface({ input: socket });
  const [line] = await once(lines, 'line');
  lines.close();
  const { prompt, address, token } = JSON.parse(line) as {
    prompt: string;
    address: string;
    token: string;
  };
  const client = await connectClient(new URL(address), token, 'agent-test');
  function write(value: object) {
    if (!socket.destroyed) socket.write(JSON.stringify(value) + '\n');
  }
  async function call(name: string, args = {}) {
    write({
      event: {
        type: 'item.started',
        item: { type: 'mcp_tool_call', server: 'design', tool: name },
      },
    });
    return client.callTool({ name, arguments: args });
  }
  return {
    client,
    prompt,
    address,
    call,
    async status() {
      const response = await fetch(address, {
        headers: { Authorization: 'Bearer ' + token },
      });
      await response.body?.cancel();
      return response.status;
    },
    async read(name = 'get_editor_state', args = {}) {
      const result = await call(name, args);
      expect(result.isError).toBeFalsy();
      return result.structuredContent;
    },
    async batch(batchId: string, operations: unknown[]) {
      const result = await call('batch_design', { batchId, operations });
      expect(result.structuredContent).toMatchObject({ success: true });
      return result.structuredContent as {
        revision: number;
        references: Record<string, string>;
      };
    },
    message(text: string) {
      write({
        event: {
          type: 'item.completed',
          item: { type: 'agent_message', text },
        },
      });
    },
    finish(reply: string) {
      write({ reply });
    },
    fail() {
      write({ failed: true });
    },
  };
}

export type Round = Awaited<ReturnType<typeof connect>>;

export const test = base.extend<{
  agent: {
    bin: string;
    readonly launches: number;
    start(page: Page, prompt: string, viaKeyboard?: boolean): Promise<Round>;
  };
}>({
  // eslint-disable-next-line no-empty-pattern
  agent: async ({}, use) => {
    const bin = await mkdtemp(path.join(tmpdir(), 'design-agent-'));
    const server = createServer();
    const sockets = new Set<Socket>();
    const rounds: Round[] = [];
    let launches = 0;
    server.on('connection', (socket) => {
      launches++;
      sockets.add(socket);
      socket.on('error', () => socket.destroy());
      socket.on('close', () => sockets.delete(socket));
    });
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('测试进程未启动');
      const fixture = path.resolve(__dirname, '../fixtures/agent-process.mjs');
      await writeFile(path.join(bin, 'config.toml'), 'model = "design-test"');
      const cmd =
        '"' + process.execPath + '" "' + fixture + '" ' + address.port;
      if (process.platform === 'win32')
        await writeFile(
          path.join(bin, 'codex.cmd'),
          '@echo off\r\n' + cmd + ' %*\r\n',
        );
      else
        await writeFile(
          path.join(bin, 'codex'),
          '#!/bin/sh\nexec ' + cmd + ' "$@"\n',
          { mode: 0o700 },
        );
      await use({
        bin,
        get launches() {
          return launches;
        },
        async start(page, prompt, viaKeyboard) {
          const incoming = once(server, 'connection');
          if (viaKeyboard) {
            const input = page.getByRole('textbox', { name: '设计提示词' });
            await input.fill(prompt);
            await input.press('Enter');
          } else await ask(page, prompt);
          await expect(stop(page)).toBeVisible();
          const [socket] = await incoming;
          const round = await connect(socket);
          rounds.push(round);
          expect(round.prompt).toContain(prompt);
          return round;
        },
      });
    } finally {
      await Promise.all(rounds.map((round) => round.client.close()));
      for (const socket of sockets) socket.destroy();
      server.close();
      await rm(bin, { recursive: true, force: true });
    }
  },
  codexBin: async ({ agent }, use) => use(agent.bin),
});
