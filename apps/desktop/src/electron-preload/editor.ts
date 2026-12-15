import type { CommittedSnapshot } from '@design-ai/mcp-server';

export const EDITOR_SYNC = 'design-ai:editor-sync';
export const EDITOR_REQUEST = 'design-ai:editor-request';
export const EDITOR_RESPONSE = 'design-ai:editor-response';
export const RENAME_REQUEST = 'design-ai:rename-request';
export const RENAME_COMMIT = 'design-ai:rename-commit';
export const RENAME_RESPONSE = 'design-ai:rename-response';

export interface EditorSessionTarget {
  readonly windowId: string;
  /** Window-local tab identity, stable across renames. */
  readonly documentId: string;
  readonly sessionId: string;
}

export interface EditorWorkspace {
  windowId: string;
  activeTabId?: string;
  tabs: {
    filePath: string;
    documentId: string;
    sessionId: string | null;
    linkIdentity?: string;
    taskId?: string;
    agent?: boolean;
  }[];
}

/** Renames also apply to unopened documents and tabs still loading. */
export interface RenameTarget {
  windowId: string;
  documentId: string | null;
  sessionId: string | null;
  previousPath: string;
  filePath: string;
}

export type RenameListener = (
  target: RenameTarget,
  commit: () => Promise<void>,
) => Promise<void>;

export interface RenameRequest {
  command: 'rename-document';
  requestId: string;
  payload: RenameTarget;
}

export interface EditorRequest {
  requestId: string;
  command: 'read-session';
  payload: EditorSessionTarget &
    (
      | { filePath: string; taskId?: never }
      | { taskId: string; filePath?: never }
    );
}

export type EditorResponse = EditorRequest &
  ({ result: CommittedSnapshot } | { error: 'SESSION_INACTIVE' });
