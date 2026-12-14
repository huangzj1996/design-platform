import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import type { McpAccess } from '../src';

export function grantWriter(
  access: McpAccess,
  directory: string,
  name: string,
) {
  const client = access.createClient(name);
  access.grant(client.id, directory, 'read-write');
  access.setEnabled(true);
  return client;
}

export async function connectClient(
  address: string,
  token: string,
  name: string,
) {
  const client = new Client({ name, version: '1' });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(address), {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      }),
    );
    return client;
  } catch (error) {
    await client.close();
    throw error;
  }
}
