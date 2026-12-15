import { createHash } from 'node:crypto';
import { elementIdSchema } from '@design-ai/design-schema';
import { inspectLayout, type LayoutFinding } from '@design-ai/editor-core';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { TaskReview } from '../review/task';
import type { DocumentQuery } from './document-query';
import { paginate, pagination, versionedCursor } from './pagination';
import { documentVersion } from './version';

const types = [
  'overflow',
  'zero_size',
  'clipping',
  'overlap',
  'text_overflow',
] as const satisfies readonly LayoutFinding['type'][];

export function registerInspectTool(
  server: McpServer,
  query: DocumentQuery,
  taskReview?: TaskReview,
) {
  server.registerTool(
    'inspect_layout',
    {
      description:
        '只读检查可见布局。省略范围时检查整稿。bounds 为画布坐标，overflow 按画框局部方向计算。overlap 的 relatedIds 在 elementId 上方，面积只反映几何相交。estimated 表示估算。需结合截图和设计意图核实，含正常换行等未报告的阅读问题。',
      inputSchema: z.strictObject({
        ...query.fields,
        elementId: elementIdSchema
          .optional()
          .describe('检查目标和可见后代，包含与范围外元素的相交'),
        ...(taskReview && {
          review: z
            .literal(true)
            .optional()
            .describe('只查本轮待查对象，不能同时指定 elementId'),
        }),
        types: z.array(z.enum(types)).min(1).optional(),
        limit: pagination.limit,
        cursor: versionedCursor,
      }),
    },
    async (input) => {
      const { elementId, review, types, limit, cursor } = input;
      if (review && elementId) throw new Error('不能同时指定检查范围和元素');
      const evidence = taskReview?.evidence;
      const { document, revision, assertReadable } = await query.read(input);
      const targets = review ? new Set(taskReview!.pendingIds()) : undefined;
      const { elements, findings } = inspectLayout(document);
      const covered = new Set<string>();
      for (const { id, parentId } of elements) {
        if (
          targets
            ? targets.has(id)
            : !elementId ||
              id === elementId ||
              (parentId && covered.has(parentId))
        ) {
          covered.add(id);
        }
      }
      if (elementId && !covered.size) throw new Error('元素不存在或不可见');
      const matches = findings.filter(
        (finding) =>
          (!types || types.includes(finding.type)) &&
          (covered.has(finding.elementId) ||
            (finding.type === 'overlap' &&
              finding.relatedIds.some((id) => covered.has(id)))),
      );
      const version = documentVersion(document, revision);
      const coveredIds = [...covered];
      const cursorPrefix =
        createHash('sha256')
          .update(JSON.stringify([version, coveredIds, types]))
          .digest('hex') + '.';
      assertReadable();
      const response = paginate(
        matches,
        { limit, cursor, cursorPrefix },
        (page) => ({
          version,
          revision,
          coveredIds,
          findings: page,
        }),
      );
      if (
        evidence &&
        evidence === taskReview?.evidence &&
        !response.isError &&
        !types
      )
        evidence.recordPage(
          version,
          coveredIds,
          cursorPrefix,
          cursor,
          response.structuredContent.nextCursor,
        );
      return response;
    },
  );
}
