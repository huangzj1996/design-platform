import {
  elementIdSchema,
  resolveVariableValue,
  type DesignDocument,
} from '@design-ai/design-schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { McpIdentity } from '../auth/access';
import type { McpDocuments } from '../documents';
import { elementTypes, walkElements, type ElementNode } from './elements';
import { paginate, pagination } from './pagination';

function searchScope(
  document: DesignDocument,
  parentId: string | undefined,
  includeHidden: boolean,
) {
  if (!parentId) return walkElements(document.children, { includeHidden });
  for (const { element, parent } of walkElements(document.children)) {
    if (element.id !== parentId) continue;
    if (element.type !== 'frame') throw new Error('搜索起点必须是画框');
    return walkElements([element], { parent, includeHidden });
  }
  throw new Error('画框不存在');
}

export function registerSearchElements(
  server: McpServer,
  documents: McpDocuments,
  identity: McpIdentity,
) {
  server.registerTool(
    'search_elements',
    {
      description:
        '按元素树顺序搜索已提交的元素，匹配解析变量后的名称和文字内容。',
      inputSchema: z.strictObject({
        documentId: z.string().min(1),
        parentId: elementIdSchema
          .optional()
          .describe('限定搜索该画框自身及其后代'),
        name: z.string().optional(),
        text: z.string().optional(),
        types: z.array(z.enum(elementTypes)).min(1).optional(),
        match: z.enum(['exact', 'fuzzy']).default('fuzzy'),
        includeHidden: z.boolean().default(true),
        ...pagination,
      }),
    },
    async ({
      documentId,
      parentId,
      includeHidden,
      name,
      text,
      types,
      match,
      limit,
      cursor,
    }) => {
      const { document, revision } = await documents.read(identity, documentId);
      function resolve(value: string) {
        const resolved = resolveVariableValue(value, document.variables);
        return typeof resolved === 'string' ? resolved : value;
      }
      function matchesString(value: string, query: string) {
        const actual = resolve(value);
        return match === 'exact'
          ? actual === query
          : actual.toLowerCase().includes(query.toLowerCase());
      }
      const matches: ElementNode[] = [];
      for (const node of searchScope(document, parentId, includeHidden)) {
        const { element } = node;
        if (types && !types.includes(element.type)) continue;
        if (name !== undefined && !matchesString(element.name ?? '', name))
          continue;
        if (
          text !== undefined &&
          (element.type !== 'text' ||
            !matchesString(element.textStyle.content, text))
        )
          continue;
        matches.push(node);
      }
      const result = paginate(matches, { limit, cursor }, (page) => ({
        revision,
        results: page.map(({ element, parent, hiddenBy }) => {
          const path: string[] = [];
          for (let ancestor = parent; ancestor; ancestor = ancestor.parent) {
            path.push(
              ancestor.element.name
                ? resolve(ancestor.element.name)
                : ancestor.element.id,
            );
          }
          return {
            id: element.id,
            type: element.type,
            name: resolve(element.name ?? ''),
            text:
              element.type === 'text'
                ? resolve(element.textStyle.content)
                : undefined,
            parentId: parent?.element.id ?? null,
            path: path.reverse(),
            enabled: element.enabled ?? true,
            isVisible: hiddenBy === undefined,
            hiddenBy,
            childCount:
              element.type === 'frame' ? (element.children?.length ?? 0) : 0,
          };
        }),
      }));
      return {
        structuredContent: result,
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );
}
