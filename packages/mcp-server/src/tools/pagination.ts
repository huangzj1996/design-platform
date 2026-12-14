import { z } from 'zod';

export const pagination = {
  limit: z.int().min(1).max(200).default(50),
  cursor: z
    .string()
    .regex(/^\d{1,15}$/)
    .optional(),
};

export const MAX_QUERY_BYTES = 256 * 1024;

export function paginate<T, R>(
  items: readonly T[],
  { limit, cursor }: { limit: number; cursor?: string },
  build: (page: T[]) => R,
) {
  const total = items.length;
  const start = Math.min(Number(cursor ?? 0), total);
  const page = (end: number) => ({
    ...build(items.slice(start, end)),
    total,
    truncated: end < total,
    nextCursor: end < total ? String(end) : null,
  });
  let end = Math.min(start + limit, total);
  let result = page(end);
  while (Buffer.byteLength(JSON.stringify(result)) > MAX_QUERY_BYTES) {
    if (end <= start + 1)
      throw new Error('单项查询结果超过 256 KB，请缩小查询范围');
    end = start + Math.floor((end - start) / 2);
    result = page(end);
  }
  return result;
}
