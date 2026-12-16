import {
  elementIdSchema,
  resolveVariableValue,
  type DesignVariables,
} from '@design-ai/design-schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { DocumentQuery } from './document-query';
import { mapProperty, walkElements, type ElementNode } from './elements';
import { paginate, pagination } from './pagination';

type Item = Record<string, unknown> & { children?: Item[] };

function buildTree(
  nodes: Iterable<ElementNode>,
  fields?: string[],
  variables?: DesignVariables,
) {
  const elements: Item[] = [];
  const byNode = new Map<ElementNode, Item>();
  for (const node of nodes) {
    const { element, hiddenBy, parent } = node;
    const item: Item = {
      id: element.id,
      type: element.type,
      enabled: element.enabled ?? true,
      isVisible: hiddenBy === undefined,
      hiddenBy,
    };
    for (const [key, value] of Object.entries(element)) {
      if (key === 'children' || key === 'id' || key === 'type') continue;
      if (fields && key !== 'name' && !fields.includes(key)) continue;
      item[key] =
        variables && key !== 'context'
          ? mapProperty(value, (part) => resolveVariableValue(part, variables))
          : value;
    }
    if (element.type === 'frame') {
      item.childCount = element.children?.length ?? 0;
    }
    const container = parent && byNode.get(parent);
    if (container) (container.children ??= []).push(item);
    else {
      if (node.depth > 0 && parent) item.parentId = parent.element.id;
      elements.push(item);
    }
    byNode.set(node, item);
  }
  return elements;
}

export function registerBatchGet(server: McpServer, source: DocumentQuery) {
  server.registerTool(
    'batch_get',
    {
      description:
        '按请求顺序读取已提交的原生属性与子树。续页缺少父节点时用 parentId 接回前页。',
      inputSchema: z.strictObject({
        ...source.fields,
        elementIds: z.array(elementIdSchema).min(1).max(50),
        depth: z
          .int()
          .min(-1)
          .default(1)
          .describe('0 只取自身，正整数按层展开，-1 展开完整子树'),
        includeHidden: z.boolean().default(true),
        fields: z
          .array(z.string().min(1))
          .optional()
          .describe('要保留的原生属性，省略时全部返回'),
        resolveVariables: z.boolean().default(false),
        cursor: pagination.cursor,
      }),
    },
    async (input) => {
      const { document, revision } = await source.read(input);
      const {
        elementIds,
        depth,
        includeHidden,
        fields,
        resolveVariables,
        cursor,
      } = input;
      const targets = new Map<string, ElementNode>();
      for (const node of walkElements(document.children)) {
        if (elementIds.includes(node.element.id))
          targets.set(node.element.id, node);
      }
      const nodes = elementIds.flatMap((id) => {
        const target = targets.get(id);
        if (!target) throw new Error('元素不存在');
        return Array.from(
          walkElements([target.element], {
            depth,
            includeHidden,
            parent: target.parent,
          }),
        );
      });
      const response = paginate(nodes, { limit: 500, cursor }, (page) => ({
        revision,
        elements: buildTree(
          page,
          fields,
          resolveVariables ? document.variables : undefined,
        ),
      }));
      source.handoff?.record(
        revision,
        JSON.stringify([
          elementIds,
          depth,
          includeHidden,
          fields,
          resolveVariables,
        ]),
        cursor,
        response.structuredContent.nextCursor,
        nodes,
      );
      return response;
    },
  );
}
