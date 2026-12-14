import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { McpServer } from '@modelcontextprotocol/server';
import { registerSchemaTool } from '../tools/schema';

export interface McpHost {
  preferredPort?: number;
}

export async function startMcpServer({ preferredPort = 17890 }: McpHost = {}) {
  const internalToken = randomBytes(32).toString('base64url');
  const http = createServer(async (request, response) => {
    if (request.url !== '/mcp') {
      response.writeHead(404).end();
      return;
    }
    const host = `127.0.0.1:${request.socket.localPort}`;
    const { origin, authorization } = request.headers;
    if (
      request.headers.host !== host ||
      (origin !== undefined && origin !== 'http://' + host)
    ) {
      response.writeHead(403).end();
      return;
    }
    const token = Buffer.from(
      /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1] ?? '',
    );
    if (
      token.length !== internalToken.length ||
      !timingSafeEqual(token, Buffer.from(internalToken))
    ) {
      response.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
      return;
    }
    const server = new McpServer({ name: 'design-ai', version: '1.0.0' });
    response.once('close', () => void server.close());
    try {
      registerSchemaTool(server);
      const transport = new NodeStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await server.connect(transport);
      await transport.handleRequest(request, response);
    } catch {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    }
  });
  http.listen(preferredPort, '127.0.0.1');
  try {
    await once(http, 'listening');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
  }
  const bound = http.address();
  if (!bound || typeof bound === 'string')
    throw new Error('MCP 未监听 TCP 端口');
  return {
    address: `http://127.0.0.1:${bound.port}/mcp`,
    preferredPort,
    internalToken,
    async close() {
      const closed = once(http, 'close');
      http.close();
      http.closeAllConnections();
      await closed;
    },
  };
}
