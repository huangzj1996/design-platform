import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { McpIdentity } from '../auth/access';
import { WriteResultUnknown } from '../contracts/write-result';
import type { McpDocuments } from '../documents';
import { registerBatchGet } from './batch-get';
import type { DocumentQuery } from './document-query';
import { paginate, pagination } from './pagination';
import { result } from './result';
import { registerSearchElements } from './search-elements';
import { registerVariablesTool } from './variables';

export function registerDocumentTools(server: McpServer, query: DocumentQuery) {
  registerBatchGet(server, query);
  registerSearchElements(server, query);
  registerVariablesTool(server, query);
  server.registerTool(
    'get_editor_state',
    {
      description:
        'documentId' in query.fields
          ? '读取指定设计稿的已提交版本、选区、顶层元素及任务状态'
          : '读取当前设计稿的已提交版本、顶层元素及任务状态',
      inputSchema: z.strictObject({
        ...query.fields,
        cursor: pagination.cursor,
      }),
    },
    async (input) => {
      const { cursor } = input;
      const {
        documentId,
        document,
        name,
        revision,
        permission,
        isOpen,
        isActive,
        selection,
        task,
      } = await query.read(input);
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
      const rows =
        selection && selection.length > topLevelElements.length
          ? selection
          : topLevelElements;
      const response = paginate<unknown, Record<string, unknown>>(
        rows,
        { limit: rows.length, cursor },
        (page, start) => ({
          documentId,
          name,
          revision,
          isOpen,
          isActive,
          permission,
          task,
          ...(selection && {
            selection: selection.slice(start, start + page.length),
          }),
          topLevelElements: topLevelElements.slice(start, start + page.length),
        }),
      );
      query.handoff?.record(
        revision,
        'root',
        cursor,
        response.structuredContent.nextCursor,
      );
      return response;
    },
  );
}

export function registerFileTools(
  server: McpServer,
  documents: McpDocuments,
  identity: McpIdentity,
) {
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
      return result(await documents.create(identity, directoryId, name));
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
      try {
        return result(await documents.rename(identity, documentId, newName));
      } catch (cause) {
        if (!(cause instanceof WriteResultUnknown)) throw cause;
        const { code, message } = cause;
        return { ...result({ error: { code, message } }), isError: true };
      }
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
      return paginate(matches, page, (documents) => ({ documents }));
    },
  );
}
