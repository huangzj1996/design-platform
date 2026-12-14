import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { McpIdentity } from '../auth/access';
import type { McpDocuments } from '../documents';
import { registerBatchGet } from './batch-get';
import { paginate, pagination } from './pagination';
import { registerSearchElements } from './search-elements';
import { registerVariablesTool } from './variables';

export function registerDocumentTools(
  server: McpServer,
  documents: McpDocuments,
  identity: McpIdentity,
) {
  registerBatchGet(server, documents, identity);
  registerSearchElements(server, documents, identity);
  registerVariablesTool(server, documents, identity);
  server.registerTool(
    'get_editor_state',
    {
      description: '读取指定设计稿的已提交版本、选区、顶层元素及任务状态',
      inputSchema: z.strictObject({
        documentId: z.string().min(1),
        cursor: pagination.cursor,
      }),
    },
    async ({ documentId, cursor }) => {
      const {
        document,
        name,
        revision,
        permission,
        isOpen,
        isActive,
        selection,
        task,
      } = await documents.read(identity, documentId);
      const topLevelElements = document.children.map((element) => ({
        id: element.id,
        type: element.type,
        name: element.name,
        width:
          element.type === 'text' ? element.textStyle.width : element.width,
        height:
          element.type === 'text' ? element.textStyle.height : element.height,
        childCount:
          element.type === 'frame' ? (element.children?.length ?? 0) : 0,
      }));
      // The selection can be larger than the set of top-level elements.
      // Page both arrays at the same offset so neither can bypass the cap.
      const rows = Math.max(selection.length, topLevelElements.length);
      const result = paginate<unknown, Record<string, unknown>>(
        selection.length > topLevelElements.length
          ? selection
          : topLevelElements,
        { limit: rows, cursor },
        (page, start) => ({
          documentId,
          name,
          revision,
          isOpen,
          isActive,
          permission,
          task,
          selection: selection.slice(start, start + page.length),
          topLevelElements: topLevelElements.slice(start, start + page.length),
        }),
      );
      return {
        structuredContent: result,
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );
  server.registerTool(
    'create_document',
    {
      description: '在授权目录中创建空白设计稿',
      inputSchema: z.strictObject({
        directoryId: z.string().min(1),
        name: z.string().min(1),
      }),
    },
    async ({ directoryId, name }) => {
      const result = await documents.create(identity, directoryId, name);
      return {
        structuredContent: result,
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );
  server.registerTool(
    'rename_document',
    {
      description: '在原目录重命名设计稿，保留设计稿 ID 和编辑会话',
      inputSchema: z.strictObject({
        documentId: z.string().min(1),
        newName: z.string().min(1),
      }),
    },
    async ({ documentId, newName }) => {
      const result = await documents.rename(identity, documentId, newName);
      return {
        structuredContent: result,
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );
  server.registerTool(
    'search_documents',
    {
      description: '在授权目录中按名称搜索原生设计稿',
      inputSchema: z.strictObject({
        query: z.string().optional(),
        match: z.enum(['exact', 'fuzzy']).default('fuzzy'),
        ...pagination,
      }),
    },
    async ({ query, match, ...page }) => {
      const matches = await documents.search(identity, query, match);
      const result = paginate(matches, page, (documents) => ({ documents }));
      return {
        structuredContent: result,
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );
}
