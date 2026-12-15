import type { Client } from '@modelcontextprotocol/client';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from './desktop';

export async function fixture(
  client: Client,
  projectDir: string,
  children: unknown[],
) {
  await writeFile(
    path.join(projectDir, '截图.json'),
    JSON.stringify({ version: 2, children }),
  );
  const search = await client.callTool({
    name: 'search_documents',
    arguments: { query: '截图' },
  });
  const { documents } = search.structuredContent as {
    documents: { documentId: string }[];
  };
  expect(documents).toHaveLength(1);
  return documents[0].documentId;
}

export async function capture(
  client: Client,
  documentId: string,
  options = {},
) {
  const result = await client.callTool({
    name: 'get_screenshot',
    arguments: { documentId, ...options },
  });
  expect(result.isError).toBeFalsy();
  const block = result.content.find((item) => item.type === 'image');
  expect(block?.mimeType).toBe('image/png');
  const png = Buffer.from(block!.data, 'base64');
  expect(result.structuredContent).toMatchObject({
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
  });
  return { png, meta: result.structuredContent as Record<string, unknown> };
}
