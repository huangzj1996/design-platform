import { elementIdSchema } from '@design-ai/design-schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { McpIdentity } from '../auth/access';
import { WriteResultUnknown } from '../contracts/write-result';
import type { McpTasks } from '../tasks/tasks';
import { result } from './result';

const taskIdSchema = z.string().regex(/\S/);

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
          z.array(elementIdSchema).min(1),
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
        '在当前任务的固定范围内提交一批设计操作。每批最多 100 条操作、新增 500 个元素（含复制及后代），完整工具参数的紧凑 JSON（UTF-8）最多 512 KB。原样重试可复用 batchId，修正或拆分时请换新 ID。成功表示内存提交，保存状态由编辑器单独报告。',
      inputSchema: z.strictObject({
        taskId: taskIdSchema,
        batchId: z.string().regex(/\S/),
        // Advertise the constraint, but let the editor reject empty batches
        // after ownership checks and batch ID registration.
        operations: z.array(z.unknown()).meta({ minItems: 1 }),
      }),
    },
    async (batch) => {
      try {
        const response = await tasks.submit(identity, batch);
        return { ...result(response), isError: !response.success };
      } catch (cause) {
        const error =
          cause instanceof WriteResultUnknown
            ? { code: cause.code, message: cause.message }
            : { code: 'TASK_INACTIVE', message: '设计稿会话或任务已失效' };
        return { ...result({ success: false, error }), isError: true };
      }
    },
  );
  server.registerTool(
    'end_task',
    {
      description: '结束当前客户端的写入任务，保留已提交内容并释放编辑锁',
      inputSchema: z.strictObject({ taskId: taskIdSchema }),
    },
    async ({ taskId }) => result(await tasks.end(identity, taskId)),
  );
  server.registerTool(
    'heartbeat_task',
    {
      description: '续期当前客户端的写入任务，连续空闲 5 分钟后自动结束',
      inputSchema: z.strictObject({ taskId: taskIdSchema }),
    },
    async ({ taskId }) => result(tasks.heartbeat(identity, taskId)),
  );
}
