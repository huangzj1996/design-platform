import {
  frameLayouts,
  type DesignDocument,
  type DesignElement,
} from '@design-ai/design-schema';
import {
  canvasObstacle,
  createBlankDocument,
  inspectLayout,
} from '@design-ai/editor-core';
import { designOperationFailure } from '@design-ai/design-tools';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { AgentGrant } from '../auth/agents';
import { batchResponse } from './tasks';

// A leading @ would escape a batch reference and target a real element.
const ref = z.string().trim().regex(/^[^@]/);
const inset = z.number().nonnegative();
const size = z.union([z.number().positive(), z.literal('fit_content')]);
const regionSize = z.union([size, z.literal('fill_container')]);
const frame = z.strictObject({
  ref,
  name: z.string().trim().min(1).optional(),
  x: z.number(),
  y: z.number(),
  width: size,
  height: size,
  layout: z.enum(frameLayouts).optional(),
  gap: inset.optional(),
  padding: z
    .union([
      inset,
      z.tuple([inset, inset]),
      z.tuple([inset, inset, inset, inset]),
    ])
    .optional(),
});
const input = z.strictObject({
  batchId: z.string().regex(/\S/),
  page: frame,
  regions: z
    .array(
      frame.extend({
        parentRef: ref
          .optional()
          .describe('默认直属页面，也可引用本次排在前面的区域 ref'),
        x: z.number().optional(),
        y: z.number().optional(),
        width: regionSize,
        height: regionSize,
      }),
    )
    .max(99)
    .optional(),
});
export type PageFrame = z.infer<typeof input>;

export function pageBatch({ batchId, page, regions = [] }: PageFrame) {
  const { ref, ...properties } = page;
  return {
    batchId,
    operations: [
      {
        type: 'insert',
        ref,
        parentId: null,
        element: { type: 'frame' as const, ...properties },
      },
      ...regions.map(({ ref, parentRef, ...region }) => ({
        type: 'insert',
        ref,
        parentId: '@' + (parentRef ?? page.ref),
        element: { type: 'frame' as const, ...region },
      })),
    ],
  };
}

export function checkPageSpace(
  document: DesignDocument,
  revision: number,
  { operations }: ReturnType<typeof pageBatch>,
) {
  // Layout only the new hierarchy, using local refs as temporary IDs.
  type Frame = Extract<DesignElement, { type: 'frame' }>;
  const [root, ...regions] = operations;
  const page: Frame = { ...root.element, id: root.ref };
  const frames = new Map<string, Frame>([[page.id, page]]);
  for (const { element, ref, parentId } of regions) {
    const parent = parentId && frames.get(parentId.slice(1));
    if (!parent || frames.has(ref)) {
      return designOperationFailure(revision, {
        code: 'INVALID_REFERENCE',
        message: '每个 ref 须唯一，parentRef 只可引用本次页面或之前的区域',
      });
    }
    const child: Frame = { ...element, id: ref };
    (parent.children ??= []).push(child);
    frames.set(ref, child);
  }
  const { elements, findings } = inspectLayout({
    ...createBlankDocument(),
    children: [page],
  });
  const { bounds } = elements[0];
  if (
    !bounds.width ||
    !bounds.height ||
    elements.some(
      (entry) => !Object.values(entry.bounds).every(Number.isFinite),
    ) ||
    findings.some((f) => f.type === 'overflow' && f.containerId === page.id)
  ) {
    return designOperationFailure(revision, {
      code: 'INVALID_OPERATION',
      message: '新页面须有有效尺寸且包含全部区域',
    });
  }
  const existing = canvasObstacle(document, bounds);
  if (existing) {
    return designOperationFailure(revision, {
      code: 'OUT_OF_EDIT_SCOPE',
      message: '新页面与已有元素 ' + existing + ' 重叠，请改用空闲位置',
    });
  }
}

export function registerPageFrame(server: McpServer, agent: AgentGrant) {
  server.registerTool(
    'create_page_frame',
    {
      description:
        '在空闲画布新建一页和有序的空白区域画框，返回各 ref 的真实 ID（references）。首次分派或检查前建完所有新页。每页使用新 batchId，原样重试可复用。用返回的 ID 分派绘制和样式调整。',
      inputSchema: input,
    },
    (plan) => batchResponse(() => agent.review.createPageFrame(plan)),
  );
}
