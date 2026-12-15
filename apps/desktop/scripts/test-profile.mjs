import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';

// Use a real settings file so restarts and the packaged app use the same port.
export async function createTestProfile(profile, preferredPort) {
  await mkdir(profile);
  if (preferredPort === undefined) {
    const server = createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      preferredPort = server.address().port;
    } finally {
      await server[Symbol.asyncDispose]();
    }
  }
  await writeFile(
    path.join(profile, 'mcp-settings.json'),
    JSON.stringify({ preferredPort }),
  );
}
