import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { McpServer } from '@modelcontextprotocol/server';
import { registerSchemaTool } from '../tools/schema';
import { registerLayoutTool, type MeasureLayout } from '../tools/layout';
import {
  registerScreenshotTool,
  type RenderScreenshot,
} from '../tools/screenshot';
import { McpAccess, type McpIdentity } from '../auth/access';
import { registerDirectoryTool } from '../tools/directories';
import { McpDocuments } from '../documents';
import { registerDocumentTools } from '../tools/documents';
import type { ReadSession, WithRename } from '../contracts/editor';
import { McpCallHistory } from './calls';
import type { BeginTask } from '../contracts/tasks';
import { McpTasks } from '../tasks/tasks';
import { registerTaskTools } from '../tools/tasks';

export interface McpHost {
  preferredPort?: number;
  access?: McpAccess;
  openDocumentPaths?: () => readonly string[];
  readSession?: ReadSession;
  withRename?: WithRename;
  renderScreenshot?: RenderScreenshot;
  measureLayout?: MeasureLayout;
  beginTask?: BeginTask;
}

export async function startMcpServer({
  preferredPort = 17890,
  access = new McpAccess(),
  openDocumentPaths,
  readSession,
  withRename,
  renderScreenshot,
  measureLayout,
  beginTask,
}: McpHost = {}) {
  const documents = new McpDocuments(
    access,
    openDocumentPaths,
    readSession,
    withRename,
  );
  const internalToken = randomBytes(32).toString('base64url');
  const tasks = new McpTasks(documents, beginTask);
  const history = new McpCallHistory(documents, tasks);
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
    const identity: McpIdentity | undefined =
      token.length === internalToken.length &&
      timingSafeEqual(token, Buffer.from(internalToken))
        ? {
            kind: 'internal',
            id: 'internal',
            name: '内置 Agent',
            credentialId: 'internal',
          }
        : access.authenticate(token.toString());
    if (!identity) {
      response.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
      return;
    }
    const server = new McpServer({ name: 'design-ai', version: '1.0.0' });
    response.once('close', () => void server.close());
    try {
      history.observe(server, identity);
      registerSchemaTool(server);
      registerDirectoryTool(server, access, identity);
      registerDocumentTools(server, documents, identity);
      registerScreenshotTool(server, documents, identity, renderScreenshot);
      registerLayoutTool(server, documents, identity, measureLayout);
      registerTaskTools(server, tasks, identity);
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
  const unsubscribe = access.onChange((id) => tasks.recheckAccess(id));
  return {
    address: `http://127.0.0.1:${bound.port}/mcp`,
    preferredPort,
    internalToken,
    recentCalls: () => history.recent(),
    documentDeleted: (filePath: string) => documents.deleted(filePath),
    documentRenamed: (previousPath: string, filePath: string) =>
      documents.renamed(previousPath, filePath),
    async close() {
      unsubscribe();
      const closed = once(http, 'close');
      http.close();
      http.closeAllConnections();
      await Promise.all([closed, tasks.close()]);
    },
  };
}
