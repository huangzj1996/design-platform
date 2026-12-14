import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { McpAccess, McpIdentity } from '../auth/access';

export function registerDirectoryTool(
  server: McpServer,
  access: McpAccess,
  identity: McpIdentity,
) {
  server.registerTool(
    'list_directories',
    {
      description: '列出已授权的目录及访问权限',
      inputSchema: z.strictObject({}),
    },
    () => {
      const directories = access
        .directories(identity)
        .map(({ id, path: folder, permission }) => ({
          id,
          name: path.basename(folder) || '根目录',
          permission,
        }));
      const result = { directories };
      return {
        structuredContent: result,
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );
}
