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
    moveId: elementIdSchema
      .optional()
      .describe(
        '跨区移动时只填要移动的元素 ID 与 frameIds [原父画框, 目标画框]，只能提交该 move 操作',
      ),
    insertAtRoot: z.boolean().optional().describe('允许向顶层增加独立内容'),
  }),
});
export type Delegation = z.infer<typeof delegation>;
const resume = z.strictObject({
  subtaskId: z.uuid(),
  assignmentId: z.uuid().describe('最近暂停的分派 ID'),
  revision: z
    .int()
    .nonnegative()
    .describe('重新读取已提交设计稿时返回的 revision'),
  context: text.describe('已完成的内容、剩余工作和参考对象'),
  scope: delegation.shape.scope,
});
export type ResumeTask = z.infer<typeof resume>;

function registerMessages(server: McpServer, agent: AgentGrant) {
  if (agent.role === 'designer' || !agent.messages) return;
  const { messages } = agent;
  server.registerTool(
    'receive_messages',
    {
      description:
        agent.role === 'worker'
          ? '取出主智能体发给本次分派的未读说明。消息不改变编辑权限。'
          : '取出本轮协作者的未读公开汇报和协调请求。按来源 assignmentId 核对当前分工。',
      inputSchema: z.strictObject({}),
    },
    () => {
      if (!agent.isActive()) throw new Error('TASK_INACTIVE');
      return result(messages.receive());
    },
  );
  if (agent.role === 'worker') {
    server.registerTool(
      'report_progress',
      {
        description:
          '只向主智能体汇报进度、结果、说明或协调请求。仅含公开信息，不结束任务。',
        inputSchema: z.strictObject({
          kind: z.enum(['progress', 'result', 'note', 'request']),
          text,
        }),
      },
      (input) => {
        if (!agent.isActive()) throw new Error('TASK_INACTIVE');
        return result(agent.messages.report(input));
      },
    );
    return;
  }
  const coordinator = agent.messages;
  server.registerTool(
    'forward_message',
    {
      description:
        '只给需要此信息的执行中分派转达公开说明，列出准确的 assignmentIds。可不转发。',
      inputSchema: z.strictObject({
        assignmentIds: z.array(z.string().min(1)).min(1).max(5),
        text,
      }),
    },
    ({ assignmentIds, text }) => {
      if (!agent.isActive()) throw new Error('TASK_INACTIVE');
      return result(coordinator.forward(assignmentIds, text));
    },
  );
}

export function registerCollaboration(server: McpServer, agent: AgentGrant) {
  registerMessages(server, agent);
  const { collaboration } = agent.task;
  if (agent.role !== 'coordinator' || !agent.messages || !collaboration) return;
  const { publicText } = agent.messages;
  if (agent.review.canFrame) registerPageFrame(server, agent);
  server.registerTool(
    'pause_task',
    {
      description:
        '仅暂停与设计者明确要求的跨区操作冲突的绘制分派。scope 为跨区操作所需的范围。撤权并释放名额，不启动检查。',
      inputSchema: z.strictObject({
        assignmentId: z.uuid(),
        scope: delegation.shape.scope,
      }),
    },
    async ({ assignmentId, scope }) =>
      result(await agent.review.pause(assignmentId, scope)),
  );
  server.registerTool(
    'resume_task',
    {
      description:
        '跨区操作完成后，按最新稿重新指定范围，恢复已暂停的子任务并签发新授权。不消耗重试次数。',
      inputSchema: resume,
    },
    async (input) =>
      result(
        await agent.review.delegate(
          { ...input, context: publicText(input.context) },
          agent.issueWorker,
        ),
      ),
  );
  server.registerTool(
    'delegate_task',
    {
      description:
        '把一项具体绘制或已获准的修复交给协作者。仅指定必要范围的真实 ID。修复阶段仅分派本轮 approvedIds 内的对象，用 elementIds 指定直接修改的元素。超过人数上限自动排队。用 receive_results 等待公开汇报。',
      inputSchema: delegation,
    },
    async (input) =>
      result(
        await agent.review.delegate(
          {
            ...input,
            task: publicText(input.task),
            brief: publicText(input.brief),
            context: publicText(input.context),
          },
          agent.issueWorker,
        ),
      ),
  );
  server.registerTool(
    'retry_task',
    {
      description:
        '仅重试本轮已失败的子任务，沿用工作和范围。传最近失败的 assignmentId。same 由原协作者重试，reassign 由另一人接手。合计最多两次，没有合适空位时等待。',
      inputSchema: z.strictObject({
        subtaskId: z.string().uuid(),
        assignmentId: z.string().uuid(),
        mode: z.enum(['same', 'reassign']),
      }),
    },
    async ({ subtaskId, assignmentId, mode }) =>
      result(await collaboration.retry(subtaskId, assignmentId, mode)),
  );
  server.registerTool(
    'receive_results',
    {
      description:
        '按子任务等待提交结果与公开汇报。waitMs 可省略，也可指定 0 到 20000 毫秒。排队或仍在执行时可继续等待。',
      inputSchema: z.strictObject({
        subtaskId: z.string().min(1),
        waitMs: z.int().min(0).max(20000).optional(),
      }),
    },
    async ({ subtaskId, waitMs }) =>
      result(await collaboration.receive(subtaskId, waitMs)),
  );
}
