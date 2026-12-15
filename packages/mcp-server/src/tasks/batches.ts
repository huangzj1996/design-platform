import { createHash } from 'node:crypto';
import { designOperationFailure } from '@design-ai/design-tools';
import type { TaskSession } from '../contracts/tasks';

export interface Batch {
  taskId: string;
  batchId: string;
  operations: unknown[];
}

// JSON object key order is immaterial. Preserve array order, including nested
// children, and keep only a digest once the operation has finished.
function orderedKeys(_key: string, value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, Reflect.get(value, key)]),
      )
    : value;
}

async function execute(
  session: TaskSession,
  operations: unknown[],
  bytes: number,
  previous?: ReturnType<TaskSession['submit']>,
) {
  const oversized = bytes > 512 * 1024;
  if (oversized || operations.length > 100) {
    // The editor serializes submissions. A local rejection needs the preceding
    // result, even when that submission is still in flight.
    const revision = (await previous)?.revision ?? session.revision;
    return designOperationFailure(revision, {
      code: 'BATCH_LIMIT_EXCEEDED',
      message: oversized
        ? '每批请求最多 512 KB，请拆分批次'
        : '每批最多 100 条操作，请拆分批次',
    });
  }
  return session.submit(operations);
}

export class TaskBatches {
  private latest?: ReturnType<typeof execute>;
  private readonly records = new Map<
    string,
    { digest: string; result: ReturnType<typeof execute> }
  >();

  async submit(
    session: TaskSession,
    batch: Pick<Batch, 'batchId' | 'operations'>,
  ) {
    const { batchId, operations } = batch;
    const json = JSON.stringify(batch, orderedKeys);
    const digest = createHash('sha256').update(json).digest('hex');
    const previous = this.records.get(batchId);
    if (previous) {
      if (previous.digest === digest) return previous.result;
      return {
        success: false,
        error: {
          code: 'BATCH_ID_CONFLICT',
          message: '此 batchId 已用于不同操作，请使用新的 batchId',
        },
      };
    }
    const result = execute(
      session,
      operations,
      Buffer.byteLength(json),
      this.latest,
    );
    this.latest = result;
    this.records.set(batchId, { digest, result });
    return result;
  }
}
