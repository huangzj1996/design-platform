import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { McpAccess, McpIdentity } from '../auth/access';
import { MAX_QUERY_BYTES, paginate, pagination } from './pagination';
import { result } from './result';

export function registerDirectoryTool(
  server: McpServer,
  access: McpAccess,
  identity: McpIdentity,
) {
  server.registerTool(
    'list_directories',
    {
      description: '列出已授权的目录及访问权限',
      inputSchema: z.strictObject({ cursor: pagination.cursor }),
    },
    ({ cursor }) => {
      const directories = access
        .directories(identity)
        .map(({ id, path: folder, permission }) => ({
          id,
          name: path.basename(folder) || '根目录',
          permission,
        }));
      if (!cursor) {
        const all = result({ directories });
        if (Buffer.byteLength(JSON.stringify(all)) <= MAX_QUERY_BYTES)
          return all;
      }
      return paginate(
        directories,
        { limit: directories.length, cursor },
        (page) => ({
          directories: page,
        }),
      );
    },
  );
}
