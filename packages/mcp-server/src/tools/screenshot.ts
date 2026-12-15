import { elementIdSchema, type DesignDocument } from '@design-ai/design-schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { TaskReview } from '../review/task';
import type { DocumentQuery } from './document-query';
import { MAX_QUERY_BYTES, paginate, pagination } from './pagination';
import { documentVersion } from './version';

const regionSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
});

const inputSchema = z.strictObject({
  elementId: elementIdSchema.optional(),
  region: regionSchema
    .optional()
    .describe(
      '画布坐标矩形，保留祖先裁剪和其他图层遮挡。不能与 elementId 同用',
    ),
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
  bounds: z.output<typeof regionSchema>;
  width: number;
  height: number;
  scale: number;
  warnings: string[];
}

export type RenderScreenshot = (input: ScreenshotInput) => Promise<Screenshot>;

export function registerScreenshotTool(
  server: McpServer,
  query: DocumentQuery,
  render?: RenderScreenshot,
  taskReview?: TaskReview,
) {
  server.registerTool(
    'get_screenshot',
    {
      description:
        '离屏生成 PNG 截图。默认整稿，region 截取真实画布区域，elementId 单独绘制可见子树。返回取景 bounds、版本、像素尺寸、倍率和资源警告。',
      inputSchema: inputSchema.extend({
        ...query.fields,
        cursor: pagination.cursor,
      }),
    },
    async ({ cursor, ...input }) => {
      if (input.region && input.elementId)
        throw new Error('region 与 elementId 不能同时指定');
      const evidence = taskReview?.evidence;
      const { document, revision, assertReadable } = await query.read(input);
      if (!render) throw new Error('截图服务不可用');
      const { data, warnings, ...image } = await render({ ...input, document });
      assertReadable();
      const version = documentVersion(document, revision);
      const response = paginate(
        warnings,
        { limit: warnings.length, cursor, budget },
        (page) => ({
          revision,
          version,
          ...image,
          warnings: page,
          incomplete: warnings.length > 0,
        }),
      );
      if (response.isError) return response;
      if (
        evidence &&
        evidence === taskReview?.evidence &&
        !input.elementId &&
        data
      )
        evidence.recordScreenshot(version, image, warnings.length > 0);
      return {
        ...response,
        content: [{ ...imageBlock, data }, ...response.content],
      };
    },
  );
}
