import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { expect, it } from 'vitest';
import { startMcpServer } from '../src';

it('lets the internal client discover the DSL without opening a design', async ({
  onTestFinished,
}) => {
  const service = await startMcpServer({ preferredPort: 0 });
  onTestFinished(() => service.close());
  const client = new Client({ name: 'editor', version: '1' });
  onTestFinished(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(new URL(service.address), {
      requestInit: {
        headers: { Authorization: `Bearer ${service.internalToken}` },
      },
    }),
  );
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
  const authorization = `Bearer ${service.internalToken}`;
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
      headers: { authorization: `Bearer ${first.internalToken}` },
    });
    expect(response.status).toBe(401);
  } finally {
    await restarted.close();
  }
});
