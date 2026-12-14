import {
  elementIdSchema,
  type DesignDocument,
  type DesignElement,
  type LayoutBox,
  type LayoutIssue,
} from '@design-ai/design-schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { McpIdentity } from '../auth/access';
import type { McpDocuments } from '../documents';
import { paginate, pagination } from './pagination';

export interface LayoutEntry extends LayoutBox {
  id: string;
  name?: string;
  type: DesignElement['type'];
  absoluteX: number;
  absoluteY: number;
  rotation: number;
  parentId?: string;
}

export type MeasureLayout = (input: {
  document: DesignDocument;
  elementId?: string;
  depth: number;
}) => Promise<{ entries: LayoutEntry[]; issues: LayoutIssue[] }>;

interface LayoutTree extends LayoutEntry {
  children?: LayoutTree[];
}

function layoutTree(entries: LayoutEntry[]) {
  const roots: LayoutTree[] = [];
  const nodes = new Map<string, LayoutTree>();
  for (const { parentId, ...entry } of entries) {
    const parent = parentId && nodes.get(parentId);
    const node: LayoutTree = entry;
    if (parent) (parent.children ??= []).push(node);
    else {
      if (parentId) node.parentId = parentId;
      roots.push(node);
    }
    nodes.set(node.id, node);
  }
  return roots;
}

export function registerLayoutTool(
  server: McpServer,
  documents: McpDocuments,
  identity: McpIdentity,
  measure?: MeasureLayout,
) {
  server.registerTool(
    'snapshot_layout',
    {
      description:
        '查询实际布局、画布坐标与布局诊断。指定可见元素时首页返回该节点，整稿和续页返回节点数组，续页用 parentId 接回前页。',
      inputSchema: z.strictObject({
        documentId: z.string().min(1),
        elementId: elementIdSchema.optional(),
        cursor: pagination.cursor,
        depth: z
          .int()
          .min(-1)
          .default(2)
          .describe('0 只取起点，正整数按层展开，-1 展开完整子树'),
      }),
    },
    async ({ documentId, elementId, depth, cursor }) => {
      const { document, revision } = await documents.read(identity, documentId);
      if (!measure) throw new Error('布局服务不可用');
      const { entries, issues } = await measure({ document, elementId, depth });
      if (!documents.resolve(identity, documentId))
        throw new Error('设计稿不存在或无权读取');
      if (elementId && !entries.length) throw new Error('元素不存在或不可见');
      const result = paginate(
        entries,
        { limit: entries.length, cursor },
        (page, start) => {
          const roots = layoutTree(page);
          return {
            revision,
            issues,
            layout: elementId && start === 0 ? roots[0] : roots,
          };
        },
      );
      return {
        structuredContent: result,
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );
}
