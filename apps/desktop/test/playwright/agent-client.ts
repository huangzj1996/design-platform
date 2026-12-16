import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Delegation } from '@design-ai/mcp-server';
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
    reasoning(text: string) {
      write({
        event: {
          type: 'item.completed',
          item: { type: 'reasoning', text },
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

export type Instance = Awaited<ReturnType<typeof connect>>;
type Ticket = { subtaskId: string; assignmentId: string; workerId: string };

function coordinator(
  parent: Instance,
  take: (marker: string) => Promise<Instance>,
) {
  async function delegate(input: Delegation) {
    const ticket = (await parent.read('delegate_task', input)) as Ticket;
    return { ...ticket, worker: await take(ticket.assignmentId) };
  }
  // Existing sequential scenarios use one actual worker per drawing or repair phase.
  let approvedIds: string[] | undefined;
  async function drawing() {
    if (approvedIds)
      return delegate({
        task: '按获准对象执行修复',
        brief: '保留手动编辑，沿用本稿风格',
        context: '读取最新稿件，只修改批准的对象',
        scope: { elementIds: approvedIds },
      });
    const { topLevelElements } = (await parent.read()) as {
      topLevelElements: { id: string; type: string }[];
    };
    return delegate({
      task: '按需求绘制当前内容',
      brief: '保留手动编辑，沿用本稿风格',
      context: '读取最新稿件，再分批修改',
      scope: {
        elementIds: topLevelElements.map((e) => e.id),
        frameIds: topLevelElements
          .filter((e) => e.type === 'frame')
          .map((e) => e.id),
        insertAtRoot: true,
      },
    });
  }
  let pending: ReturnType<typeof drawing> | undefined;
  async function worker() {
    return (await (pending ??= drawing())).worker;
  }
  async function settle() {
    if (!pending) return;
    const { subtaskId, worker } = await pending;
    worker.finish('已提交');
    expect(await parent.read('receive_results', { subtaskId })).toMatchObject({
      status: 'completed',
    });
    pending = undefined;
    return worker;
  }
  return {
    ...parent,
    delegate,
    settle,
    async batch(batchId: string, operations: unknown[]) {
      return (await worker()).batch(batchId, operations);
    },
    async submit(input: object) {
      return (await worker()).call('batch_design', input);
    },
    async read(name?: string, args = {}) {
      if (name === 'review_checkpoint') await settle();
      const response = await parent.read(name, args);
      if (name === 'review_checkpoint')
        approvedIds = (response as { approvedIds?: string[] }).approvedIds;
      return response;
    },
    async finish(reply: string) {
      await settle();
      parent.finish(reply);
    },
  };
}

export type Round = ReturnType<typeof coordinator>;

export const test = base.extend<{
  agent: {
    bin: string;
    readonly launches: number;
    take(marker: string): Promise<Instance>;
    start(page: Page, prompt: string, viaKeyboard?: boolean): Promise<Round>;
  };
}>({
  // eslint-disable-next-line no-empty-pattern
  agent: async ({}, use) => {
    const bin = await mkdtemp(path.join(tmpdir(), 'design-agent-'));
    const server = createServer();
    const sockets = new Set<Socket>();
    const rounds: Instance[] = [];
    const ready: Instance[] = [];
    const waiting: {
      marker: string;
      resolve: (round: Instance) => void;
      reject: (error: unknown) => void;
    }[] = [];
    const take = (marker: string) => {
      const index = ready.findIndex((round) => round.prompt.includes(marker));
      if (index >= 0) return Promise.resolve(ready.splice(index, 1)[0]);
      return new Promise<Instance>((resolve, reject) =>
        waiting.push({ marker, resolve, reject }),
      );
    };
    let launches = 0;
    server.on('connection', (socket) => {
      launches++;
      sockets.add(socket);
      void connect(socket).then(
        (round) => {
          rounds.push(round);
          const index = waiting.findIndex((w) =>
            round.prompt.includes(w.marker),
          );
          if (index >= 0) waiting.splice(index, 1)[0].resolve(round);
          else ready.push(round);
        },
        (error) => waiting.shift()?.reject(error),
      );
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
        take,
        get launches() {
          return launches;
        },
        async start(page, prompt, viaKeyboard) {
          const incoming = take(prompt);
          if (viaKeyboard) {
            const input = page.getByRole('textbox', { name: '设计提示词' });
            await input.fill(prompt);
            await input.press('Enter');
          } else await ask(page, prompt);
          await expect(stop(page)).toBeVisible();
          const round = await incoming;
          expect(round.prompt).toContain(prompt);
          return coordinator(round, take);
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
