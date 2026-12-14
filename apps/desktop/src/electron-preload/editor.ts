import type { CommittedSnapshot } from '@design-ai/mcp-server';

export const EDITOR_SYNC = 'design-ai:editor-sync';
export const EDITOR_REQUEST = 'design-ai:editor-request';
export const EDITOR_RESPONSE = 'design-ai:editor-response';

export interface EditorWorkspace {
  windowId: string;
  tabs: {
    filePath: string;
    documentId: string;
    sessionId: string | null;
    taskId?: string;
  }[];
}

export interface EditorRequest {
  requestId: string;
  command: 'read-session';
  payload: {
    windowId: string;
    documentId: string;
    sessionId: string;
    filePath: string;
  };
}

export type EditorResponse = EditorRequest &
  ({ result: CommittedSnapshot } | { error: 'SESSION_INACTIVE' });
