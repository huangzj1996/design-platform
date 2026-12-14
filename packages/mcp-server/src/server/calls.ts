import type { McpServer } from '@modelcontextprotocol/server';
import type { McpIdentity } from '../auth/access';
import type { McpDocuments } from '../documents';
import type { McpTasks } from '../tasks/tasks';

export interface McpCall {
  timestamp: number;
  durationMs: number;
  client: string;
  tool: string;
  documentName?: string;
  result: 'success' | 'failure';
  error?: string;
}

// Both internal and external credentials are 32 bytes encoded as base64url.
function displayName(name: string) {
  return name.replace(/Bearer\s+\S+|[\w-]{43,}/gi, '[已隐藏]');
}

// SDK diagnostics may quote arbitrary request keys and values.
function failureReason(content: unknown) {
  const message = Array.isArray(content) && content[0]?.text;
  return typeof message === 'string' &&
    message.includes('Input validation error:')
    ? '工具参数不符合要求'
    : '工具执行失败';
}

export class McpCallHistory {
  private readonly calls: McpCall[] = [];

  constructor(
    private readonly documents: McpDocuments,
    private readonly tasks: McpTasks,
  ) {}

  recent() {
    return structuredClone(this.calls);
  }

  observe(server: McpServer, identity: McpIdentity) {
    server.server.use('tools/call', async (request, context, next) => {
      const start = performance.now();
      const call: McpCall = {
        timestamp: Date.now(),
        durationMs: 0,
        client: displayName(identity.name),
        tool: '未知工具',
        result: 'failure',
      };
      try {
        // end_task removes the binding before returning its result.
        const input = request.params?.arguments;
        const taskDocument =
          input &&
          typeof input === 'object' &&
          'taskId' in input &&
          typeof input.taskId === 'string'
            ? this.tasks.owned(identity, input.taskId)?.documentId
            : undefined;
        const response = await next(request, context);
        // A registered tool returns a result even for validation failures.
        // Unknown tool names instead throw and must never be copied.
        call.tool = String(request.params?.name);
        if (response.isError) call.error = failureReason(response.content);
        else call.result = 'success';
        // A created document has its ID in the result. For reads and
        // failed edits, resolve the target ID against current permissions.
        const target = response.structuredContent;
        const documentId =
          target && typeof target === 'object' && 'documentId' in target
            ? target.documentId
            : input && typeof input === 'object' && 'documentId' in input
              ? input.documentId
              : taskDocument;
        if (typeof documentId === 'string') {
          const document = this.documents.resolve(identity, documentId);
          if (document) call.documentName = displayName(document.name);
        }
        return response;
      } catch (error) {
        call.error = '工具不存在或不可用';
        throw error;
      } finally {
        call.durationMs = Math.round(performance.now() - start);
        this.calls.unshift(call);
        if (this.calls.length > 200) this.calls.pop();
      }
    });
  }
}
