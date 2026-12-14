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
    'batch_design',
    {
      description:
        '在当前任务的固定范围内提交一批设计操作。成功表示内存提交，保存状态由编辑器单独报告。',
      inputSchema: z.strictObject({
        taskId: z.string().trim().min(1),
        batchId: z.string().trim().min(1),
        operations: z.array(z.unknown()).min(1),
      }),
    },
    async ({ taskId, operations }) => {
      try {
        const response = await tasks.submit(identity, taskId, operations);
        return { ...result(response), isError: !response.success };
      } catch (cause) {
        const error =
          cause instanceof Error &&
          cause.message.startsWith('BATCH_RESULT_UNKNOWN')
            ? {
                code: 'BATCH_RESULT_UNKNOWN',
                message: '批次提交结果未定，请重新读取设计稿',
              }
            : { code: 'TASK_INACTIVE', message: '设计稿会话或任务已失效' };
        return { ...result({ success: false, error }), isError: true };
      }
    },
  );
  server.registerTool(
    'end_task',
    {
      description: '结束当前客户端的写入任务，保留已提交内容并释放编辑锁',
      inputSchema: z.strictObject({ taskId: z.string().min(1) }),
    },
    async ({ taskId }) => result(await tasks.end(identity, taskId)),
  );
  server.registerTool(
    'heartbeat_task',
    {
      description: '续期当前客户端的写入任务，连续空闲 5 分钟后自动结束',
      inputSchema: z.strictObject({ taskId: z.string().trim().min(1) }),
    },
    async ({ taskId }) => result(tasks.heartbeat(identity, taskId)),
  );
}
