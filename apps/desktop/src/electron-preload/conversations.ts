import type { DesignDocument, ElementType } from '@design-ai/design-schema';
import type { ElementChanges } from '@design-ai/editor-core';
import type { TaskBinding } from './tasks';
import type { AgentResult } from './contract';
import { sanitizeText } from './redact';

export const HISTORY = 'design-ai:conversation';
export const HISTORY_WRITE = 'design-ai:conversation-write';
export const TOOL_DETAIL = 'design-ai:tool-detail';

export function conversationTitle(prompt: string): string {
  return [...prompt].slice(0, 20).join('');
}

export function publicPrompt(prompt: string) {
  const text = sanitizeText(prompt);
  return { text, title: conversationTitle(text) };
}

export type HistoryWrite =
  | { type: 'draft'; sessionId: string; id: string; text: string }
  | { type: 'collaboratorLimit'; sessionId: string; id: string; limit: number }
  | { type: 'elements'; sessionId: string; changes: ElementChanges }
  | { type: 'release'; sessionId: string }
  | {
      type: 'finish';
      binding: TaskBinding;
      outcome: AgentResult;
      document?: DesignDocument;
    };

export type ToolEvent = {
  type: 'tool';
  assignmentId?: string;
  id: string;
  text: string;
  status: 'running' | 'completed' | 'failed' | 'interrupted';
};
export type ToolDetail = {
  args: unknown;
  durationMs?: number;
  result?: unknown;
  error?: string;
  screenshot?: {
    width: number;
    height: number;
    scale: number;
    warnings: unknown[];
    dataUrl?: string;
  };
};
export type AttemptEvent = {
  type: 'attempt';
  subtaskId: string;
  text: string;
  assignmentId: string;
  workerId: string;
  status:
    | 'running'
    | 'completed'
    | 'failed'
    | 'paused'
    | 'stopped'
    | 'interrupted';
  startedAt: number;
  durationMs?: number;
  reply?: string;
  error?: string;
};
export type SubtaskEvent = {
  type: 'subtask';
  subtaskId: string;
  text: string;
  status: 'queued' | 'paused' | 'retrying' | 'stopped' | 'failed';
};
export type MessageEvent = {
  type: 'message' | 'error' | 'review';
  text: string;
  assignmentId?: string;
};
export type TurnEvent = MessageEvent | ToolEvent | AttemptEvent | SubtaskEvent;
export type TurnOutcome =
  | { status: 'interrupted' }
  | (AgentResult & { changed: boolean });
export type Turn = {
  endedAt?: number;
  taskId: string;
  prompt: string;
  events: TurnEvent[];
} & ({ status: 'running'; phase?: string } | TurnOutcome);

export const collaboratorLimits: readonly number[] = [1, 2, 3, 4, 5];
export const defaultCollaboratorLimit = 5;
export type Conversation = {
  id: string;
  title: string;
  draft: string;
  collaboratorLimit: number;
};
export type HistoryPage = {
  current: Conversation;
  conversations: Conversation[];
  moreConversations: boolean;
  turns: Turn[];
  moreTurns: boolean;
};
export type HistoryCommand = {
  sessionId: string;
  turnLimit?: number;
  conversationLimit?: number;
} & (
  | { type: 'open'; filePath: string; document?: DesignDocument }
  | { type: 'new'; occupied?: string }
  | { type: 'read' }
  | { type: 'select' | 'delete'; id: string }
  | { type: 'rename'; id: string; title: string }
);
export type Change = {
  id: string;
  retired?: boolean;
  name: string;
  type?: ElementType;
  parentId?: string | null;
  property: string;
  before?: unknown;
  after?: unknown;
};
export type HistoryTurn = { prompt: string; reply: string; changes: Change[] };
