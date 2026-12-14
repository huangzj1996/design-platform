/** An IPC timeout after a write started does not imply a rollback. */
export class WriteResultUnknown extends Error {
  constructor(readonly code: 'BATCH_RESULT_UNKNOWN' | 'RENAME_RESULT_UNKNOWN') {
    super(
      code === 'BATCH_RESULT_UNKNOWN'
        ? '批次提交结果未定，请重新读取设计稿'
        : '改名结果未定，请按原设计稿 ID 核对名称，勿直接重试',
    );
  }
}
