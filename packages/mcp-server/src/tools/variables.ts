import {
  elementIdSchema,
  variableReferenceName,
  type DesignElement,
} from '@design-ai/design-schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { McpIdentity } from '../auth/access';
import type { McpDocuments } from '../documents';
import { mapProperty, walkElements } from './elements';
import { paginate, pagination } from './pagination';

function boundNames(
  elements: readonly DesignElement[],
  elementIds: string[],
  includeDescendants: boolean,
) {
  const missing = new Set(elementIds);
  const included = new Set<string>();
  const names = new Set<string>();
  for (const { element, parent } of walkElements(elements)) {
    const selected = missing.delete(element.id);
    if (
      !selected &&
      !(includeDescendants && parent && included.has(parent.element.id))
    )
      continue;
    if (includeDescendants && element.type === 'frame')
      included.add(element.id);
    for (const [key, value] of Object.entries(element)) {
      if (
        key === 'children' ||
        key === 'id' ||
        key === 'type' ||
        key === 'context'
      )
        continue;
      mapProperty(value, (part) => {
        const name = variableReferenceName(part);
        if (name !== undefined) names.add(name);
      });
    }
  }
  if (missing.size) throw new Error('元素不存在');
  return names;
}

export function registerVariablesTool(
  server: McpServer,
  documents: McpDocuments,
  identity: McpIdentity,
) {
  server.registerTool(
    'get_variables',
    {
      description: '读取已提交设计稿的设计变量定义，各筛选条件取交集',
      inputSchema: z.strictObject({
        documentId: z.string().min(1),
        names: z.array(z.string().min(1)).optional(),
        types: z
          .array(z.enum(['color', 'number', 'string', 'boolean']))
          .optional(),
        query: z.string().optional().describe('按变量名称模糊搜索'),
        elementIds: z
          .array(elementIdSchema)
          .min(1)
          .optional()
          .describe('只返回指定元素实际绑定的变量'),
        includeDescendants: z
          .boolean()
          .default(false)
          .describe('一并查询指定元素的后代，含隐藏元素'),
        cursor: pagination.cursor,
      }),
    },
    async ({
      documentId,
      names,
      types,
      query,
      elementIds,
      includeDescendants,
      cursor,
    }) => {
      const { document, revision } = await documents.read(identity, documentId);
      const bound =
        elementIds &&
        boundNames(document.children, elementIds, includeDescendants);
      const requested = names && new Set(names);
      const keyword = query?.toLowerCase();
      const entries = Object.entries(document.variables).filter(
        ([name, variable]) =>
          (!requested || requested.has(name)) &&
          (!bound || bound.has(name)) &&
          (!types || types.includes(variable.type)) &&
          (!keyword || name.includes(keyword)),
      );
      const result = paginate(
        entries,
        { limit: entries.length, cursor },
        (page) => ({
          revision,
          variables: Object.fromEntries(page),
        }),
      );
      return {
        structuredContent: result,
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );
}
