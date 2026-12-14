import {
  DESIGN_DOCUMENT_VERSION,
  type ElementType,
} from '@design-ai/design-schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

export function registerSchemaTool(server: McpServer) {
  server.registerTool(
    'get_schema',
    {
      description: '查询设计稿 DSL 版本、元素类型与编辑操作',
      inputSchema: z.strictObject({}),
    },
    () => {
      const overview = {
        version: DESIGN_DOCUMENT_VERSION,
        elementTypes: [
          'frame',
          'rectangle',
          'ellipse',
          'polygon',
          'icon',
          'text',
        ] satisfies ElementType[],
        operations: ['insert', 'update', 'copy', 'replace', 'move', 'delete'],
      };
      return {
        structuredContent: overview,
        content: [{ type: 'text', text: JSON.stringify(overview) }],
      };
    },
  );
}
