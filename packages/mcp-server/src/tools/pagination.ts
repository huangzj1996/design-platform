import { z } from 'zod';
import { result } from './result';

export const pagination = {
  limit: z.int().min(1).max(200).default(50),
  cursor: z
    .string()
    .regex(/^\d{1,15}(:\d{1,15})?$/)
    .optional()
    .describe(
      '保持原查询参数，传入 nextCursor 续读。若返回 fragment，依次拼接 fragment.data 至 fragment.last 为真，按 JSON 解析得到这一页。',
    ),
};

export const MAX_QUERY_BYTES = 256 * 1024;

export function paginate<T, R extends Record<string, unknown>>(
  items: readonly T[],
  {
    limit,
    cursor,
    budget = MAX_QUERY_BYTES,
  }: { limit: number; cursor?: string; budget?: number },
  build: (page: T[], start: number) => R,
) {
  const total = items.length;
  const [row, offset = 0] = (cursor ?? '0').split(':').map(Number);
  const start = Math.min(row, total);
  const page = (end: number) => ({
    ...build(items.slice(start, end), start),
    total,
    truncated: end < total,
    nextCursor: end < total ? String(end) : null,
  });
  let end = Math.min(start + (offset ? 1 : limit), total);
  for (;;) {
    const data = page(end);
    const response = result(data);
    if (!offset && Buffer.byteLength(JSON.stringify(response)) <= budget)
      return response;
    if (end <= start + 1) return fragmentPage(data, start, offset, budget);
    end = start + Math.floor((end - start) / 2);
  }
}

// A single row (e.g. a text element) may exceed the budget. Measure the
// complete response again because embedding a JSON string adds escaping.
function fragmentPage(
  page: { total: number; truncated: boolean; nextCursor: string | null },
  row: number,
  offset: number,
  budget: number,
) {
  const json = JSON.stringify(page);
  if (offset >= json.length) throw new Error('分页游标已失效');
  let end = Math.min(json.length, offset + budget);
  for (;;) {
    if (/[\uD800-\uDBFF]/.test(json[end - 1])) end--;
    const last = end === json.length;
    const response = result({
      total: page.total,
      fragment: { data: json.slice(offset, end), last },
      truncated: !last || page.truncated,
      nextCursor: last ? page.nextCursor : `${row}:${end}`,
    });
    if (Buffer.byteLength(JSON.stringify(response)) <= budget) return response;
    end = offset + Math.floor((end - offset) / 2);
  }
}
