import { elementIdSchema, type DesignDocument } from '@design-ai/design-schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { McpIdentity } from '../auth/access';
import type { McpDocuments } from '../documents';
import { MAX_QUERY_BYTES, paginate, pagination } from './pagination';

const inputSchema = z.strictObject({
  documentId: z.string().min(1),
  elementId: elementIdSchema.optional(),
  background: z
    .string()
    .regex(/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i)
    .optional()
    .describe('十六进制背景色，默认透明'),
  scale: z.union([z.literal(1), z.literal(2)]).default(1),
  maxSize: z
    .int()
    .min(1)
    .max(2048)
    .default(1440)
    .describe('输出最长边的像素上限'),
});

const imageBlock = { type: 'image' as const, mimeType: 'image/png', data: '' };
// Include the block and its separating comma, excluding only PNG bytes.
const budget =
  MAX_QUERY_BYTES - Buffer.byteLength(JSON.stringify(imageBlock)) - 1;

export type ScreenshotInput = z.output<typeof inputSchema> & {
  document: DesignDocument & { filePath: string };
};

export interface Screenshot {
  data: string;
  width: number;
  height: number;
  scale: number;
  warnings: string[];
}

export type RenderScreenshot = (input: ScreenshotInput) => Promise<Screenshot>;

export function registerScreenshotTool(
  server: McpServer,
  documents: McpDocuments,
  identity: McpIdentity,
  render?: RenderScreenshot,
) {
  server.registerTool(
    'get_screenshot',
    {
      description: '离屏生成整稿或指定可见元素及其子树的 PNG 截图',
      inputSchema: inputSchema.extend({ cursor: pagination.cursor }),
    },
    async ({ cursor, ...input }) => {
      const { document, revision } = await documents.read(
        identity,
        input.documentId,
      );
      if (!render) throw new Error('截图服务不可用');
      const { data, warnings, ...image } = await render({ ...input, document });
      if (!documents.resolve(identity, input.documentId))
        throw new Error('设计稿不存在或无权读取');
      const response = paginate(
        warnings,
        { limit: warnings.length, cursor, budget },
        (page) => ({
          revision,
          ...image,
          warnings: page,
          incomplete: warnings.length > 0,
        }),
      );
      if (response.isError) return response;
      return {
        ...response,
        content: [{ ...imageBlock, data }, ...response.content],
      };
    },
  );
}
