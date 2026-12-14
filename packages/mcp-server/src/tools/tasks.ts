import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { McpIdentity } from '../auth/access';
import type { McpTasks } from '../tasks/tasks';

function result(value: Record<string, unknown>) {
  return {
    structuredContent: value,
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  };
}

export function registerTaskTools(
  server: McpServer,
  tasks: McpTasks,
  identity: McpIdentity,
) {
  server.registerTool(
    'begin_task',
    {
      description:
        '开始独占写入任务。scope 为 document 或至少一个目标元素 ID 的数组，包含目标子树。',
      inputSchema: z.strictObject({
        documentId: z.string().min(1),
        scope: z.union([
          z.literal('document'),
          z.array(z.string().min(1)).min(1),
        ]),
      }),
    },
    async ({ documentId, scope }) =>
      result(await tasks.begin(identity, documentId, scope)),
  );
  server.registerTool(
    'end_task',
    {
      description: '结束当前客户端的写入任务，保留已提交内容并释放编辑锁',
      inputSchema: z.strictObject({ taskId: z.string().min(1) }),
    },
    async ({ taskId }) => result(await tasks.end(identity, taskId)),
  );
}
