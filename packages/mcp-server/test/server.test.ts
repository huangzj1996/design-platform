import { expect, it } from 'vitest';
import { startMcpServer } from '../src';
import { agentTask } from './agent-fixture';
import { connectClient } from './client-fixture';

it('lets an active agent discover the DSL with external access disabled', async ({
  onTestFinished,
}) => {
  const service = await startMcpServer({ preferredPort: 0 });
  onTestFinished(() => service.close());
  const client = await connectClient(
    service.address,
    service.issueAgent(agentTask().task).token,
    'editor',
  );
  onTestFinished(() => client.close());
  expect((await client.listTools()).tools.map((tool) => tool.name)).toContain(
    'get_schema',
  );
  const result = await client.callTool({ name: 'get_schema', arguments: {} });
  expect(result.structuredContent).toMatchObject({
    version: 2,
    elementTypes: ['frame', 'rectangle', 'ellipse', 'polygon', 'icon', 'text'],
    operations: ['insert', 'update', 'copy', 'replace', 'move', 'delete'],
  });
});

it('rejects requests outside the local endpoint or without its own credential', async ({
  onTestFinished,
}) => {
  const service = await startMcpServer({ preferredPort: 0 });
  onTestFinished(() => service.close());
  const authorization = `Bearer ${service.issueAgent(agentTask().task).token}`;
  const status = async (
    headers: Record<string, string>,
    url = service.address,
  ) => (await fetch(url, { method: 'POST', headers })).status;

  expect(await status({})).toBe(401);
  expect(await status({ authorization: 'Bearer wrong' })).toBe(401);
  expect(await status({ authorization, origin: 'https://example.org' })).toBe(
    403,
  );
  expect(await status({ authorization, origin: 'null' })).toBe(403);
  expect(await status({ authorization }, service.address + '/other')).toBe(404);
});

it('falls back only for this run and rejects the previous internal credential after restart', async () => {
  const first = await startMcpServer({ preferredPort: 0 });
  const { token } = first.issueAgent(agentTask().task);
  const preferredPort = Number(new URL(first.address).port);
  try {
    const second = await startMcpServer({ preferredPort });
    try {
      expect(second.address).not.toBe(first.address);
      expect(second.preferredPort).toBe(preferredPort);
    } finally {
      await second.close();
    }
  } finally {
    await first.close();
  }
  const restarted = await startMcpServer({ preferredPort });
  try {
    expect(restarted.address).toBe(first.address);
    const response = await fetch(restarted.address, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(401);
  } finally {
    await restarted.close();
  }
});
