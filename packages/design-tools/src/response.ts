import type { Diagnostic } from '@design-ai/design-schema';

export type DesignOperationErrorCode =
  | 'INVALID_OPERATION'
  | 'BATCH_LIMIT_EXCEEDED'
  | 'INVALID_REFERENCE'
  | 'ELEMENT_NOT_FOUND'
  | 'INVALID_PARENT'
  | 'INVALID_INDEX'
  | 'OUT_OF_EDIT_SCOPE'
  | 'INVALID_DOCUMENT'
  | 'DOCUMENT_BUSY'
  | 'TASK_INACTIVE'
  | 'STALE_REVISION';

export type DesignOperationError = {
  message: string;
  path?: string;
  operationIndex?: number;
} & (
  | { code: Exclude<DesignOperationErrorCode, 'INVALID_DOCUMENT'> }
  | { code: 'INVALID_DOCUMENT'; diagnostics: readonly Diagnostic[] }
);

export interface DesignOperationSummary {
  created: number;
  updated: number;
  deleted: number;
}

export type DesignOperationResponse =
  | {
      success: true;
      revision: number;
      references: Record<string, string>;
      summary: DesignOperationSummary;
    }
  | { success: false; revision: number; error: DesignOperationError };

export function designOperationSuccess(
  revision: number,
  references: Record<string, string>,
  summary: DesignOperationSummary,
): DesignOperationResponse {
  return { success: true, revision, references, summary };
}

/** The session supplies its unchanged revision, never a value from the request. */
export function designOperationFailure(
  revision: number,
  error: DesignOperationError,
): DesignOperationResponse {
  return { success: false, revision, error };
}

export function invalidDocumentError(
  diagnostics: readonly Diagnostic[],
): DesignOperationError {
  return {
    code: 'INVALID_DOCUMENT',
    message: '设计稿未通过 v2 校验',
    diagnostics,
  };
}
