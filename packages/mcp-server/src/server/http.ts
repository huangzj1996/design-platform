import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { McpServer } from '@modelcontextprotocol/server';
import { registerCollaboration } from '../tools/collaboration';
import { registerSchemaTool } from '../tools/schema';
import { registerInspectTool } from '../tools/inspect';
import { registerReviewTool } from '../tools/review';
import { registerLayoutTool, type MeasureLayout } from '../tools/layout';
import {
  registerScreenshotTool,
  type RenderScreenshot,
} from '../tools/screenshot';
import { McpAccess } from '../auth/access';
import { AgentAccess, type AgentTask } from '../auth/agents';
import { registerDirectoryTool } from '../tools/directories';
import { McpDocuments } from '../documents';
import { registerDocumentTools, registerFileTools } from '../tools/documents';
import { agentQuery, externalQuery } from '../tools/document-query';
import type { ReadSession, WithRename } from '../contracts/editor';
import { McpCallHistory } from './calls';
import type { BeginTask } from '../contracts/tasks';
import { McpTasks } from '../tasks/tasks';
import { registerAgentBatch, registerTaskTools } from '../tools/tasks';

export interface McpHost {
  preferredPort?: number;
  access?: McpAccess;
  openDocumentState?: (filePath: string) => 'idle' | 'running' | undefined;
  readSession?: ReadSession;
  withRename?: WithRename;
  renderScreenshot?: RenderScreenshot;
  measureLayout?: MeasureLayout;
  beginTask?: BeginTask;
}

export async function startMcpServer({
  preferredPort = 17890,
  access = new McpAccess(),
  openDocumentState,
  readSession,
  withRename,
  renderScreenshot,
  measureLayout,
  beginTask,
}: McpHost = {}) {
  const documents = new McpDocuments(
    access,
    openDocumentState,
    readSession,
    withRename,
  );
  const agents = new AgentAccess();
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
    const client =
      agents.authenticate(token) ?? access.authenticate(token.toString());
    if (!client) {
      response.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
      return;
    }
    const server = new McpServer({ name: 'design-ai', version: '1.0.0' });
    response.once('close', () => void server.close());
    try {
      let query;
      const review =
        'task' in client && client.role !== 'worker'
          ? client.review
          : undefined;
      if ('task' in client) {
        const agent = client;
        history.observe(server);
        query = agentQuery(agent);
        server.server.use('tools/call', async (call, context, next) => {
          if (!agent.isActive()) throw new Error('TASK_INACTIVE');
          agent.task.onActivity();
          const { onTool } = agent.task;
          const contentOnly =
            call.params?.name === 'get_screenshot' &&
            request.headers['x-design-screenshot-format'] === 'content';
          if (!onTool && !contentOnly) return next(call, context);
          const started = performance.now();
          const entry = {
            id: randomUUID(),
            name: String(call.params?.name),
            args: call.params?.arguments ?? {},
          };
          onTool?.({ ...entry, status: 'running' });
          let response;
          try {
            response = await next(call, context);
            // Codex prefers structuredContent over the PNG and metadata in content.
            if (contentOnly && !response.isError)
              return { ...response, structuredContent: undefined };
            return response;
          } finally {
            if (agent.isActive()) {
              const failed = !response || response.isError;
              const content = Array.isArray(response?.content)
                ? response.content
                : [];
              onTool?.({
                ...entry,
                status: failed ? 'failed' : 'completed',
                durationMs: Math.round(performance.now() - started),
                result: response?.structuredContent,
                error: failed
                  ? (content.find((item) => item.type === 'text')?.text ??
                    '工具不存在或不可用')
                  : undefined,
                png:
                  !failed && entry.name === 'get_screenshot'
                    ? content.find((item) => item.type === 'image')?.data
                    : undefined,
              });
            }
          }
        });
        registerAgentBatch(server, agent);
        registerCollaboration(server, agent);
        if (agent.role !== 'worker') registerReviewTool(server, agent);
        registerInspectTool(server, query, review);
      } else {
        const identity = client;
        history.observe(server, identity);
        query = externalQuery(documents, identity);
        registerInspectTool(server, query);
        registerDirectoryTool(server, access, identity);
        registerFileTools(server, documents, identity);
        registerTaskTools(server, tasks, identity);
      }
      registerSchemaTool(server);
      registerDocumentTools(server, query);
      registerScreenshotTool(server, query, renderScreenshot, review);
      registerLayoutTool(server, query, measureLayout);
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
    issueAgent: (task: AgentTask) => agents.issue(task),
    recentCalls: () => history.recent(),
    documentDeleted: (filePath: string) => documents.deleted(filePath),
    documentRenamed: (previousPath: string, filePath: string) =>
      documents.renamed(previousPath, filePath),
    async close() {
      agents.close();
      unsubscribe();
      const closed = once(http, 'close');
      http.close();
      http.closeAllConnections();
      await Promise.all([closed, tasks.close()]);
    },
  };
}
