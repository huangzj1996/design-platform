import { elementIdSchema } from '@design-ai/design-schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { AgentGrant } from '../auth/agents';
import { result } from './result';

const ids = z.array(elementIdSchema);
const text = z.string().trim().min(1).max(1000);
const issue = z.strictObject({
  elementId: elementIdSchema,
  problem: text,
  evidence: text.describe('本阶段布局测量与场景截图中的可见依据'),
  suggestion: text,
  relatedIds: ids.optional().describe('判断此问题还依赖的元素'),
  targets: ids.optional().describe('申请直接修改的每一个元素 ID'),
  reason: text.optional().describe('修改关联元素的必要性'),
});
const schema = z.strictObject({
  action: z.enum(['start', 'repair', 'recheck', 'finish']),
  scope: z.enum(['conversation', 'elements', 'document']).optional(),
  elementIds: ids.min(1).optional().describe('elements 模式的子树根'),
  mode: z
    .enum(['check', 'repair'])
    .optional()
    .describe('start 时指定。默认 check，只有允许主动修复时使用 repair'),
  restrictTo: ids
    .min(1)
    .optional()
    .describe('设计者明确限定可改动的子树根，start 时固定'),
  full: z.boolean().optional().describe('完整重查指定范围'),
  round: z
    .int()
    .min(0)
    .max(3)
    .optional()
    .describe('除 start 外，传上次返回的当前轮次，初始 0'),
  issues: z
    .array(issue)
    .optional()
    .describe('repair 必填，finish 时列出遗留问题'),
  unverifiedIds: ids.optional(),
  conclusion: text.optional().describe('finish 必填。实际核实的结果及遗留问题'),
});
export type Checkpoint = z.infer<typeof schema>;
export type ReviewIssue = z.infer<typeof issue>;

const checkSchema = schema.extend({
  action: z.enum(['start', 'finish']),
  mode: schema.shape.mode.describe(
    '本轮只检查。即使指定 repair 也不会授权修复',
  ),
  round: z.literal(0).optional(),
});

export function registerReviewTool(server: McpServer, agent: AgentGrant) {
  const readOnly = agent.review.readOnly;
  server.registerTool(
    'review_checkpoint',
    {
      description: readOnly
        ? '只读视觉检查。start 后按 pendingIds 取完整 inspect_layout 和场景截图，finish 提交结论与未核实项。'
        : '正式视觉检查。已有子任务时，须全部成功且末批提交已确认，才能 start 或 recheck。start 后只读取证，repair 按问题申请受限写入，recheck 关闭写入并重新取证，finish 提交结论。每轮按 pendingIds 取完整 inspect_layout 和场景截图。最多三次修复。',
      inputSchema: readOnly ? checkSchema : schema,
    },
    async (input: Checkpoint) => result(await agent.review.checkpoint(input)),
  );
}
