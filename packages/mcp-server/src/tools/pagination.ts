import { createHash } from 'node:crypto';
import { z } from 'zod';
import { result } from './result';

const cursorPattern = /\d{1,15}(:[1-9]\d{0,14}:[a-f0-9]{64})?/;
const cursorHelp =
  '保持原查询参数，传入 nextCursor 续读。若返回 fragment，依次拼接 fragment.data 至 fragment.last 为真，按 JSON 解析得到这一页。遇到 STALE_CURSOR 时丢弃分片并重新查询。';
export const versionedCursor = z
  .string()
  .regex(new RegExp(`^[a-f0-9]{64}\\.${cursorPattern.source}$`))
  .optional()
  .describe(cursorHelp);

export const pagination = {
  limit: z.int().min(1).max(200).default(50),
  cursor: z
    .string()
    .regex(new RegExp(`^${cursorPattern.source}$`))
    .optional()
    .describe(cursorHelp),
};

export const MAX_QUERY_BYTES = 256 * 1024;

function staleCursor(message: string) {
  const error = { code: 'STALE_CURSOR', message };
  return { ...result({ error }), isError: true };
}

export function paginate<T, R extends Record<string, unknown>>(
  items: readonly T[],
  {
    limit,
    cursor,
    cursorPrefix = '',
    budget = MAX_QUERY_BYTES,
  }: { limit: number; cursor?: string; cursorPrefix?: string; budget?: number },
  build: (page: T[], start: number) => R,
): ReturnType<typeof result> & { isError?: boolean } {
  const total = items.length;
  if (cursor && !cursor.startsWith(cursorPrefix))
    return staleCursor('查询版本或检查范围已变，请重新查询');
  const [row, position = '0', digest] = (
    cursor?.slice(cursorPrefix.length) ?? '0'
  ).split(':');
  const offset = Number(position);
  const start = Math.min(Number(row), total);
  const page = (end: number) => ({
    ...build(items.slice(start, end), start),
    total,
    truncated: end < total,
    nextCursor: end < total ? cursorPrefix + end : null,
  });
  let end = Math.min(start + (offset ? 1 : limit), total);
  for (;;) {
    const data = page(end);
    const response = result(data);
    if (!offset && Buffer.byteLength(JSON.stringify(response)) <= budget)
      return response;
    if (end <= start + 1)
      return fragmentPage(data, cursorPrefix + start, offset, budget, digest);
    end = start + Math.floor((end - start) / 2);
  }
}

// A single row (e.g. a text element) may exceed the budget. Measure the
// complete response again because embedding a JSON string adds escaping.
function fragmentPage(
  page: { total: number; truncated: boolean; nextCursor: string | null },
  row: string,
  offset: number,
  budget: number,
  expectedDigest?: string,
) {
  const json = JSON.stringify(page);
  // Disk reads can share revision 0 even when the document has changed.
  const digest = createHash('sha256').update(json).digest('hex');
  if (offset >= json.length || (offset && digest !== expectedDigest)) {
    return staleCursor('分片游标已失效，请重新查询');
  }
  let end = Math.min(json.length, offset + budget);
  for (;;) {
    if (/[\uD800-\uDBFF]/.test(json[end - 1])) end--;
    const last = end === json.length;
    const response = result({
      total: page.total,
      fragment: { data: json.slice(offset, end), last },
      truncated: !last || page.truncated,
      nextCursor: last ? page.nextCursor : `${row}:${end}:${digest}`,
    });
    if (Buffer.byteLength(JSON.stringify(response)) <= budget) return response;
    end = offset + Math.floor((end - offset) / 2);
  }
}
