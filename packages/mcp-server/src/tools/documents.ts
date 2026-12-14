import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { McpIdentity } from '../auth/access';
import type { McpDocuments } from '../documents';
import { paginate, pagination } from './pagination';

export function registerDocumentTools(
  server: McpServer,
  documents: McpDocuments,
  identity: McpIdentity,
) {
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
