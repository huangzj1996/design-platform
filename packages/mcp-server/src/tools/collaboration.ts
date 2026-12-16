import { elementIdSchema } from '@design-ai/design-schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { AgentGrant } from '../auth/agents';
import { registerPageFrame } from './page-frame';
import { result } from './result';

const text = z.string().trim().min(1).max(8000);
const ids = z.array(elementIdSchema);
const delegation = z.strictObject({
  task: text.describe('这名协作者的具体工作及完成条件'),
  brief: text.describe('统一设计要求'),
  context: text.describe('相关内容、参考对象和注意事项'),
  continueFrom: z
    .string()
    .uuid()
    .optional()
    .describe(
      '需要延续上下文时填写同轮前置子任务的 subtaskId。等待成功后带上其任务和公开回复。省略则独立开始。',
    ),
  scope: z.strictObject({
    elementIds: ids.optional().describe('可直接修改的具体元素，不含其后代'),
    frameIds: ids
      .optional()
      .describe('可以在内部绘制的区域画框，不含画框自身属性'),
    insertAtRoot: z.boolean().optional().describe('允许向顶层增加独立内容'),
  }),
});
export type Delegation = z.infer<typeof delegation>;

export function registerCollaboration(server: McpServer, agent: AgentGrant) {
  const { collaboration } = agent.task;
  if (agent.role !== 'coordinator' || agent.review.readOnly || !collaboration)
    return;
  if (agent.review.canFrame) registerPageFrame(server, agent);
  server.registerTool(
    'delegate_task',
    {
      description:
        '把一项具体绘制或已获准的修复交给协作者。仅指定必要范围的真实 ID。超过人数上限自动排队。用 receive_results 等待公开汇报。',
      inputSchema: delegation,
    },
    async (input) =>
      result(await agent.review.delegate(input, agent.issueWorker)),
  );
  server.registerTool(
    'receive_results',
    {
      description:
        '按子任务等待提交结果与公开汇报。排队或仍在执行时可继续等待。',
      inputSchema: z.strictObject({
        subtaskId: z.string().min(1),
        waitMs: z.int().min(0).max(20000).optional(),
      }),
    },
    async ({ subtaskId, waitMs }) =>
      result(await collaboration.receive(subtaskId, waitMs)),
  );
}
